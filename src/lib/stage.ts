import {
  CanvasTexture,
  LinearFilter,
  Mesh,
  NoColorSpace,
  OrthographicCamera,
  PlaneGeometry,
  Scene,
  ShaderMaterial,
  Texture,
  Vector2,
  Vector3,
  VideoTexture,
  WebGLRenderer,
  WebGLRenderTarget,
} from 'three';
import type { CaseRecord } from '../data/types.ts';
import { coverLabel, getPosterCanvas } from './posters.ts';
import { createPreviewVideoController, isCoarsePointer } from './videoPreview.ts';

export interface StageCallbacks {
  onCenterChange(index: number, record: CaseRecord): void;
  onOpen(record: CaseRecord): void;
  onContextLost?(): void;
  onPreviewChange?(caseId: string | null): void;
}

export interface StageOptions extends StageCallbacks {
  canvas: HTMLCanvasElement;
  labelsEl: HTMLElement;
  /** 案例库总数，只用于海报页码与标签 */
  total: number;
  reducedMotion: boolean;
}

/** WebGL 海报带与静态回退带共用的控制接口，main.ts 只依赖这个接口。 */
export interface BandController {
  readonly kind: 'webgl' | 'fallback';
  setCases(records: CaseRecord[], initialIndex?: number): void;
  next(): void;
  prev(): void;
  goTo(index: number): void;
  getCenterIndex(): number;
  openCenter(): void;
  toggleCenterPreview(): boolean;
  startCenterPreview(pinned?: boolean): void;
  stopPreview(): void;
  getPreviewCaseId(): string | null;
  setReducedMotion(reduced: boolean): void;
  setActive(active: boolean): void;
  dispose(): void;
}

export class StageUnsupportedError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'StageUnsupportedError';
  }
}

export function isWebGLAvailable(): boolean {
  try {
    const probe = document.createElement('canvas');
    return Boolean(probe.getContext('webgl2'));
  } catch {
    return false;
  }
}

// 卡片宽度、间距与步距（视口宽度比例）；手机端在 resize() 里加宽，保证单张海报可读
let cardW = 0.172;
let gap = 0.005;
let pitch = cardW + gap;

const CARD_VERTEX = /* glsl */ `
uniform float uX;
uniform vec2 uRes;
uniform float uCW;
uniform float uS;
uniform float uMob;
varying vec2 vUv;
void main() {
  vUv = uv;
  float W = uRes.x;
  float H = uRes.y;
  float xv = (uX + (uv.x - .5) * uCW * uS) * W;
  float dxn = xv / W;
  float k = uMob > .5 ? 1.6 : 1.;
  // 弧形“微笑”带：中间最高，越靠两侧越矮；上沿只在远侧微微抬起
  float topY = H * ((uMob > .5 ? .24 : .217) - .03 * smoothstep(.3, .45, abs(dxn) * k));
  float botY = H * ((uMob > .5 ? .54 : .659) - .135 * smoothstep(.12, .39, abs(uX) * k));
  float cy = (topY + botY) * .5;
  float hh = (botY - topY) * .5 * uS;
  float y = mix(cy + hh, cy - hh, uv.y);
  vec2 cyl = vec2(xv, H * .5 - y);
  gl_Position = projectionMatrix * modelViewMatrix * vec4(cyl, 0., 1.);
}`;

const CARD_FRAGMENT = /* glsl */ `
precision highp float;
uniform sampler2D uTex;
uniform float uRev;
uniform float uSeed;
uniform float uL;
uniform float uHov;
uniform float uFocus;
uniform float uTexAspect;
uniform vec2 uSize;
varying vec2 vUv;
float h(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float rb(vec2 p, vec2 b, float r) {
  vec2 q = abs(p) - b + r;
  return length(max(q, 0.)) + min(max(q.x, q.y), 0.) - r;
}
vec3 sampleCardTex(vec2 uv) {
  if (uTexAspect > 0.01 && uSize.y > 0.01) {
    float cardAspect = uSize.x / uSize.y;
    if (cardAspect > uTexAspect * 1.18) {
      // 较宽的卡片（如移动端）用等比完整展示，避免裁切竖版 Demo 标题
      float scale = cardAspect / uTexAspect;
      float nx = (uv.x - 0.5) * scale + 0.5;
      if (nx < 0.0 || nx > 1.0) return vec3(0.055, 0.052, 0.075);
      return texture2D(uTex, vec2(nx, uv.y)).rgb;
    }
    if (cardAspect > uTexAspect) {
      float scale = uTexAspect / cardAspect;
      return texture2D(uTex, vec2(uv.x, (uv.y - 0.5) * scale + 0.5)).rgb;
    }
    float scale = cardAspect / uTexAspect;
    return texture2D(uTex, vec2((uv.x - 0.5) * scale + 0.5, uv.y)).rgb;
  }
  return texture2D(uTex, uv).rgb;
}
void main() {
  // 入场时的 5×7 方块揭示；平时 uRev=1 完全显示
  vec2 cell = floor(vUv * vec2(5., 7.));
  float r = h(cell + uSeed) * .92 + .04;
  float rev = clamp(uRev, 0., 1.);
  float revealing = 1. - step(.999, rev); // 揭示结束后所有方块都消失
  float covered = step(rev, r) * revealing;
  vec3 col = sampleCardTex(vUv);
  float edgeB = step(rev - .12, r) * (1. - covered) * revealing;
  vec3 px = sampleCardTex((cell + .5) / vec2(5., 7.));
  col = mix(col, px * .8, edgeB * .85);
  col = mix(col, vec3(.043, .043, .058), covered);
  col = mix(vec3(.05), col, uL);
  // 中央聚焦：非中心卡略暗，中心卡保持原亮
  col *= mix(.84, 1., uFocus);
  col *= 1. + uHov * .08;
  vec2 p = (vUv - .5) * uSize;
  float d = rb(p, uSize * .5, uSize.x * .052);
  gl_FragColor = vec4(col, 1. - smoothstep(-.8, .8, d));
}`;

const BG_FRAGMENT = /* glsl */ `
precision highp float;
varying vec2 v;
uniform float uT;
uniform vec2 uRes;
uniform vec3 uBase;
float hash(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
void main() {
  vec2 p = v;
  float ar = uRes.x / uRes.y;
  vec3 col = uBase * (1. + .25 * (1. - length((p - .5) * vec2(ar, 1.))));
  col += (hash(p * uRes + fract(uT)) - .5) * .012;
  gl_FragColor = vec4(col, 1.);
}`;

const POST_FRAGMENT = /* glsl */ `
precision highp float;
varying vec2 v;
uniform sampler2D tS;
uniform vec2 uRes;
uniform float uT;
float sdRR(vec2 p, vec2 b, float r) {
  vec2 q = abs(p) - b + r;
  return length(max(q, 0.)) + min(max(q.x, q.y), 0.) - r;
}
float D(vec2 px) {
  float m = min(uRes.x, uRes.y);
  return -sdRR(px - uRes * .5, uRes * .5, m * .22);
}
void main() {
  vec2 px = v * uRes;
  float m = min(uRes.x, uRes.y);
  float d = D(px); // 距圆角玻璃边缘的距离
  float e = 1.;
  vec2 g = vec2(D(px + vec2(e, 0.)) - D(px - vec2(e, 0.)), D(px + vec2(0., e)) - D(px - vec2(0., e)));
  vec2 n = length(g) > 1e-4 ? -normalize(g) : vec2(0.);
  float rim = m * .17 * (1. + .3 * smoothstep(.25, 0., v.y));
  float t = clamp(1. - d / rim, 0., 1.);
  // 折射：贴近边缘处向内取样，内容被放大并沿圆角弯曲
  vec2 off = -n * pow(t, 2.) * rim * .46;
  vec2 tg = vec2(-n.y, n.x);
  vec3 col = vec3(0.);
  for (int i = -2; i <= 2; i++) {
    float f = float(i) / 2.;
    vec2 b = tg * f * pow(t, 3.) * m * .003;
    col.r += texture2D(tS, (px + off * 1.06 + b) / uRes).r;
    col.g += texture2D(tS, (px + off * 1.00 + b) / uRes).g;
    col.b += texture2D(tS, (px + off * 0.94 + b) / uRes).b;
  }
  col /= 5.;
  // 沿屏幕边缘缓慢漂移的红 / 绿 / 蓝三团色光，相遇处混合成薄荷、青、薰衣草与粉
  float ang = atan((px.y - uRes.y * .5) / uRes.y, (px.x - uRes.x * .5) / uRes.x);
  float T = uT;
  float lr = .5 + .5 * (.62 * sin(ang * 2. + T * .55) + .38 * sin(ang * 3. - T * .41 + 1.7));
  float lg = .5 + .5 * (.62 * sin(ang * 2. - T * .47 + 2.3) + .38 * sin(ang * 1. - T * .33 + 4.1));
  float lb = .5 + .5 * (.62 * sin(ang * 1. + T * .38 + 4.6) + .38 * sin(ang * 3. + T * .52 + .9));
  vec3 L = vec3(smoothstep(.32, .9, lr), smoothstep(.32, .9, lg), smoothstep(.32, .9, lb));
  float ex = min(px.x, uRes.x - px.x) / (uRes.x * .12);
  float eyb = px.y / (uRes.y * .19);
  float eyt = (uRes.y - px.y) / (uRes.y * .09);
  float k = clamp(min(ex, min(eyb, eyt)), 0., 1.);
  float mask = pow(1. - k, 1.7);
  L.g *= 1. - .65 * L.r;
  vec3 light = L + vec3(.16, .15, .34);
  light = mix(light, vec3(dot(light, vec3(.333))), .12);
  col += light * mask * .34;
  gl_FragColor = vec4(col, 1.);
}`;

const FULLSCREEN_VERTEX = /* glsl */ `
varying vec2 v;
void main() {
  v = uv;
  gl_Position = vec4(position, 1.);
}`;

interface CardState {
  mesh: Mesh;
  material: ShaderMaterial;
  labelEl: HTMLSpanElement;
  k: number;
  i: number;
  rev: number;
  revT: number;
  vis: boolean;
  hov: number;
  hovT: number;
  focus: number;
  labelH: number;
  texture: Texture;
  texAspect: number;
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, v));
}

function smoothstep(a: number, b: number, x: number): number {
  const t = clamp((x - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
}

function wrapDelta(value: number, period: number): number {
  let d = ((value % period) + period) % period;
  if (d > period / 2) d -= period;
  return d;
}

export function createWebGLStage(options: StageOptions): BandController {
  const { canvas, labelsEl, total, callbacks } = { ...options, callbacks: options };
  let renderer: WebGLRenderer;
  try {
    renderer = new WebGLRenderer({ canvas, antialias: false, alpha: false, powerPreference: 'high-performance' });
  } catch (error) {
    throw new StageUnsupportedError(error instanceof Error ? error.message : 'WebGL unavailable');
  }
  if (!renderer.getContext()) throw new StageUnsupportedError('WebGL context unavailable');
  renderer.autoClear = false;
  renderer.setClearColor(0x0f0e14, 1);

  /* ---------- 背景着色器场景 ---------- */
  const baseColor = new Vector3(0.059, 0.055, 0.078);
  const bgScene = new Scene();
  const bgCamera = new OrthographicCamera(-1, 1, 1, -1, 0, 1);
  const bgMaterial = new ShaderMaterial({
    uniforms: {
      uT: { value: 0 },
      uRes: { value: new Vector2(1, 1) },
      uBase: { value: baseColor },
    },
    vertexShader: FULLSCREEN_VERTEX,
    fragmentShader: BG_FRAGMENT,
    depthTest: false,
    depthWrite: false,
  });
  const quadGeometry = new PlaneGeometry(2, 2);
  bgScene.add(new Mesh(quadGeometry, bgMaterial));

  /* ---------- 后处理：整屏玻璃边缘与色散 ---------- */
  const renderTarget = new WebGLRenderTarget(4, 4, { minFilter: LinearFilter, magFilter: LinearFilter });
  const postScene = new Scene();
  const postCamera = new OrthographicCamera(-1, 1, 1, -1, 0, 1);
  const postMaterial = new ShaderMaterial({
    uniforms: {
      tS: { value: renderTarget.texture },
      uRes: { value: new Vector2(1, 1) },
      uT: { value: 0 },
    },
    vertexShader: FULLSCREEN_VERTEX,
    fragmentShader: POST_FRAGMENT,
    depthTest: false,
    depthWrite: false,
  });
  postScene.add(new Mesh(new PlaneGeometry(2, 2), postMaterial));

  /* ---------- 海报带场景 ---------- */
  const cardScene = new Scene();
  let cardCamera = new OrthographicCamera(-1, 1, 1, -1, -10, 10);
  const cardGeometry = new PlaneGeometry(1, 1, 48, 1);
  const textureCache = new Map<string, { texture: Texture; aspect: number }>();
  const previewVideo = createPreviewVideoController();
  let videoTexture: VideoTexture | null = null;
  let previewCard: CardState | null = null;
  let previewCaseId: string | null = null;
  let previewPinned = false;
  let hoverPreviewTimer = 0;
  let pendingHoverCard: CardState | null = null;

  function textureFor(record: CaseRecord): { texture: Texture; aspect: number } {
    const cached = textureCache.get(record.id);
    if (cached) return cached;
    const poster = getPosterCanvas(record, total);
    const texture = new CanvasTexture(poster);
    texture.colorSpace = NoColorSpace;
    texture.minFilter = LinearFilter;
    texture.magFilter = LinearFilter;
    texture.generateMipmaps = false;
    texture.needsUpdate = true;
    const entry: { texture: Texture; aspect: number } = { texture, aspect: 0 };
    textureCache.set(record.id, entry);

    // 若该案例已关联原创 Demo 封面，异步加载封面并无闪烁替换贴图
    if (record.demo?.posterUrl) {
      const img = new Image();
      img.decoding = 'async';
      img.onload = () => {
        if (!textureCache.has(record.id)) return;
        const imgTex = new Texture(img);
        imgTex.colorSpace = NoColorSpace;
        imgTex.minFilter = LinearFilter;
        imgTex.magFilter = LinearFilter;
        imgTex.generateMipmaps = false;
        imgTex.needsUpdate = true;
        const aspect = img.naturalHeight > 0 ? img.naturalWidth / img.naturalHeight : 9 / 16;
        entry.texture.dispose();
        entry.texture = imgTex;
        entry.aspect = aspect;
        for (const card of cards) {
          if (records[card.k]?.id === record.id) {
            card.texture = imgTex;
            card.texAspect = aspect;
            if (previewCard !== card) {
              card.material.uniforms.uTex.value = imgTex;
              card.material.uniforms.uTexAspect.value = aspect;
            }
          }
        }
        if (!running) renderCurrent(performance.now());
      };
      img.src = record.demo.posterUrl;
    }
    return entry;
  }

  function clearHoverTimer() {
    window.clearTimeout(hoverPreviewTimer);
    hoverPreviewTimer = 0;
    pendingHoverCard = null;
  }

  function restoreCardTexture(card: CardState) {
    card.material.uniforms.uTex.value = card.texture;
    card.material.uniforms.uTexAspect.value = card.texAspect;
    card.labelEl.classList.remove('is-previewing');
  }

  function stopPreview() {
    clearHoverTimer();
    const hadPreview = previewCaseId !== null || previewCard !== null;
    if (previewCard) {
      restoreCardTexture(previewCard);
      previewCard = null;
    }
    if (videoTexture) {
      videoTexture.dispose();
      videoTexture = null;
    }
    previewCaseId = null;
    previewPinned = false;
    previewVideo.stop();
    if (hadPreview) {
      callbacks.onPreviewChange?.(null);
      if (!running) renderCurrent(performance.now());
    }
  }

  function startPreviewOnCard(card: CardState, pinned: boolean) {
    const record = records[card.k];
    const demo = record?.demo;
    if (!record || !demo?.videoUrl) return;
    clearHoverTimer();
    if (previewCard === card && previewCaseId === record.id) {
      previewPinned = previewPinned || pinned;
      return;
    }
    stopPreview();
    previewCard = card;
    previewCaseId = record.id;
    previewPinned = pinned;
    callbacks.onPreviewChange?.(record.id);

    const aspect = demo.height > 0 ? demo.width / demo.height : 9 / 16;
    previewVideo.start(demo.videoUrl, {
      onReady: (videoEl) => {
        if (previewCard !== card || previewCaseId !== record.id) return;
        const vt = new VideoTexture(videoEl);
        vt.colorSpace = NoColorSpace;
        vt.minFilter = LinearFilter;
        vt.magFilter = LinearFilter;
        vt.generateMipmaps = false;
        videoTexture?.dispose();
        videoTexture = vt;
        card.material.uniforms.uTex.value = vt;
        card.material.uniforms.uTexAspect.value = aspect;
        card.labelEl.classList.add('is-previewing');
      },
      onError: () => {
        if (previewCard === card) stopPreview();
      },
    });
  }

  function findCenterCard(): CardState | null {
    if (centerK < 0) return null;
    let best: CardState | null = null;
    let bestDist = Infinity;
    for (const card of cards) {
      if (card.k !== centerK || !card.vis) continue;
      const dist = Math.abs(card.material.uniforms.uX.value as number);
      if (dist < bestDist) {
        bestDist = dist;
        best = card;
      }
    }
    return best ?? cards.find((c) => c.k === centerK) ?? null;
  }

  function startCenterPreview(pinned = true) {
    const card = findCenterCard();
    if (!card) return;
    startPreviewOnCard(card, pinned);
  }

  function toggleCenterPreview(): boolean {
    const record = centerK >= 0 ? records[centerK] : undefined;
    if (!record?.demo) return false;
    if (previewCaseId === record.id) {
      stopPreview();
      return false;
    }
    startCenterPreview(true);
    return true;
  }

  let records: CaseRecord[] = [];
  let cards: CardState[] = [];
  let copies = 1;
  let wrap = false;
  // 整条带子的总宽度（3 份副本 × N × pitch）：副本只在整条带子范围内环绕，保证同一案例同一时刻只露出一个副本
  let span = 0;
  let viewW = 1;
  let viewH = 1;
  let mobile = false;
  let reduced = options.reducedMotion;
  let active = true;
  let running = false;
  let raf = 0;
  let lastFrame = 0;
  let introStart = 0;
  let pos = 0;
  let target = 0;
  let centerK = -1;
  let hoverPointer: { x: number; y: number } | null = null;
  let hoverCard: CardState | null = null;
  let drag: { pointerId: number; x: number; startTarget: number; moved: boolean; samples: Array<{ x: number; t: number }>; lastX: number; lastT: number } | null = null;

  function clearCards() {
    stopPreview();
    for (const card of cards) {
      cardScene.remove(card.mesh);
      card.material.dispose();
      card.labelEl.remove();
    }
    cards = [];
    centerK = -1;
  }

  function limits(): [number, number] {
    if (wrap) return [-Infinity, Infinity];
    return [0, Math.max(0, (records.length - 1) * pitch)];
  }

  function applyTargetClamp() {
    const [lo, hi] = limits();
    target = clamp(target, lo, hi);
  }

  function setCases(nextRecords: CaseRecord[], initialIndex = 0): void {
    records = nextRecords.slice();
    clearCards();
    const n = records.length;
    copies = n >= 3 ? 3 : 1;
    wrap = n >= 3;
    const meshTotal = n * copies;
    for (let i = 0; i < meshTotal; i++) {
      const k = i % n;
      const record = records[k];
      const texEntry = textureFor(record);
      const material = new ShaderMaterial({
        vertexShader: CARD_VERTEX,
        fragmentShader: CARD_FRAGMENT,
        transparent: true,
        uniforms: {
          uTex: { value: texEntry.texture },
          uTexAspect: { value: texEntry.aspect },
          uX: { value: 0 },
          uRes: { value: new Vector2(1, 1) },
          uCW: { value: cardW },
          uS: { value: 1 },
          uMob: { value: 0 },
          uRev: { value: 0 },
          uSeed: { value: i * 7.31 + 1.7 },
          uL: { value: 1 },
          uHov: { value: 0 },
          uFocus: { value: 0 },
          uSize: { value: new Vector2(100, 140) },
        },
      });
      const mesh = new Mesh(cardGeometry, material);
      mesh.frustumCulled = false;
      cardScene.add(mesh);
      const labelEl = document.createElement('span');
      labelEl.className = 'card-label';
      const demoTag = record.demo ? ' · DEMO' : '';
      labelEl.textContent = `${String(record.order).padStart(2, '0')} · ${coverLabel(record)}${demoTag}`;
      labelsEl.appendChild(labelEl);
      cards.push({
        mesh,
        material,
        labelEl,
        k,
        i,
        rev: 0,
        revT: 0,
        vis: false,
        hov: 0,
        hovT: 0,
        focus: 0,
        labelH: 0,
        texture: texEntry.texture,
        texAspect: texEntry.aspect,
      });
    }
    introStart = performance.now();
    resize();
    span = meshTotal * pitch;
    pos = 0;
    target = 0;
    if (n > 0) {
      const index = clamp(Math.round(initialIndex), 0, n - 1);
      target = index * pitch;
      pos = target;
    }
    if (!running) renderCurrent(performance.now());
  }

  /* ---------- 尺寸与坐标换算 ---------- */
  function resize(): void {
    viewW = Math.max(1, window.innerWidth);
    viewH = Math.max(1, window.innerHeight);
    mobile = viewW < 760;
    cardW = mobile ? 0.56 : 0.172;
    gap = mobile ? 0.05 : 0.005;
    pitch = cardW + gap;
    span = cards.length * pitch;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    renderer.setPixelRatio(dpr);
    renderer.setSize(viewW, viewH, false);
    renderTarget.setSize(Math.max(2, Math.round(viewW * dpr)), Math.max(2, Math.round(viewH * dpr)));
    postMaterial.uniforms.uRes.value.set(viewW * dpr, viewH * dpr);
    bgMaterial.uniforms.uRes.value.set(viewW, viewH);
    cardCamera = new OrthographicCamera(-viewW / 2, viewW / 2, viewH / 2, -viewH / 2, -10, 10);
    if (cards.length > 0) {
      // 尺寸变化后让当前居中的案例继续居中
      const keep = centerK >= 0 ? Math.min(records.length - 1, centerK) : 0;
      target = keep * pitch;
      pos = target;
      for (const card of cards) card.material.uniforms.uCW.value = cardW;
    }
  }

  /** CPU 端镜像顶点着色器：返回卡片上 (u, v) 点在屏幕上的像素坐标。 */
  function cardPt(card: CardState, u: number, v: number): [number, number] {
    const w = viewW;
    const h = viewH;
    const uu = card.material.uniforms;
    const uX = uu.uX.value as number;
    const uS = uu.uS.value as number;
    const xv = (uX + (u - 0.5) * cardW * uS) * w;
    const dxn = xv / w;
    const k = mobile ? 1.6 : 1;
    const top = h * ((mobile ? 0.24 : 0.217) - 0.03 * smoothstep(0.3, 0.45, Math.abs(dxn) * k));
    const bot = h * ((mobile ? 0.54 : 0.659) - 0.135 * smoothstep(0.12, 0.39, Math.abs(uX) * k));
    const cy = (top + bot) / 2;
    const hh = ((bot - top) / 2) * uS;
    const y = cy - hh + (1 - v) * 2 * hh;
    return [w / 2 + xv, y];
  }

  function pick(px: number, py: number): CardState | null {
    let best: CardState | null = null;
    for (const card of cards) {
      if (!card.vis) continue;
      const a = cardPt(card, 0, 1);
      const b = cardPt(card, 1, 0);
      if (px >= Math.min(a[0], b[0]) && px <= Math.max(a[0], b[0]) && py >= a[1] && py <= b[1]) best = card;
    }
    return best;
  }

  /* ---------- 交互 ---------- */
  function onWheel(event: WheelEvent) {
    if (!active) return;
    event.preventDefault();
    let delta = Math.abs(event.deltaX) > Math.abs(event.deltaY) ? event.deltaX : event.deltaY;
    if (event.deltaMode === 1) delta *= 32;
    else if (event.deltaMode === 2) delta *= viewW;
    delta = clamp(delta, -140, 140);
    target += delta * 0.00095 * (mobile ? 1.6 : 1);
    applyTargetClamp();
  }

  function onPointerDown(event: PointerEvent) {
    if (!active || (event.pointerType === 'mouse' && event.button !== 0)) return;
    drag = {
      pointerId: event.pointerId,
      x: event.clientX,
      startTarget: target,
      moved: false,
      samples: [{ x: event.clientX, t: performance.now() }],
      lastX: event.clientX,
      lastT: performance.now(),
    };
    try {
      canvas.setPointerCapture(event.pointerId);
    } catch {
      // 忽略：部分环境不支持指针捕获
    }
    hoverCard = null;
    stopPreview();
    canvas.classList.add('is-dragging');
  }

  function onPointerMove(event: PointerEvent) {
    if (drag && drag.pointerId === event.pointerId) {
      const dx = event.clientX - drag.x;
      if (Math.abs(dx) > 5) drag.moved = true;
      target = drag.startTarget - (dx / viewW) * 1.08;
      applyTargetClamp();
      const now = performance.now();
      drag.samples.push({ x: event.clientX, t: now });
      while (drag.samples.length > 6) drag.samples.shift();
      drag.lastX = event.clientX;
      drag.lastT = now;
      return;
    }
    if (event.pointerType === 'mouse') {
      hoverPointer = { x: event.clientX, y: event.clientY };
    }
  }

  function onPointerUp(event: PointerEvent) {
    if (!drag || drag.pointerId !== event.pointerId) return;
    const finished = drag;
    drag = null;
    canvas.classList.remove('is-dragging');
    try {
      canvas.releasePointerCapture(event.pointerId);
    } catch {
      // 忽略
    }
    if (!finished.moved) {
      const card = pick(event.clientX, event.clientY);
      if (card) {
        if (card.k === centerK) callbacks.onOpen(records[card.k]);
        else goTo(card.k);
      }
      return;
    }
    if (!reduced && finished.samples.length >= 2) {
      const first = finished.samples[0];
      const last = finished.samples[finished.samples.length - 1];
      const dt = last.t - first.t;
      if (dt > 0 && dt < 220) {
        const velocity = (last.x - first.x) / dt; // px/ms
        const fling = clamp((-velocity / viewW) * 1.08 * 210, -1.6, 1.6);
        target += fling;
        applyTargetClamp();
      }
    }
  }

  function onPointerLeave() {
    hoverPointer = null;
    clearHoverTimer();
    if (!previewPinned) stopPreview();
  }

  function onContextLostEvent(event: Event) {
    event.preventDefault();
    stopPreview();
    stopLoop();
    callbacks.onContextLost?.();
  }

  function goTo(index: number): void {
    const n = records.length;
    if (n === 0) return;
    const k = clamp(Math.round(index), 0, n - 1);
    if (wrap) {
      const period = n * pitch;
      target += wrapDelta(k * pitch - target, period);
    } else {
      target = k * pitch;
    }
    applyTargetClamp();
  }

  function next(): void {
    if (records.length === 0) return;
    const nearest = Math.round(target / pitch);
    target = (nearest + 1) * pitch;
    applyTargetClamp();
  }

  function prev(): void {
    if (records.length === 0) return;
    const nearest = Math.round(target / pitch);
    target = (nearest - 1) * pitch;
    applyTargetClamp();
  }

  function openCenter(): void {
    if (records.length > 0 && centerK >= 0 && centerK < records.length) callbacks.onOpen(records[centerK]);
  }

  function getCenterIndex(): number {
    return centerK;
  }

  /* ---------- 渲染循环 ---------- */
  function frame(now: number) {
    if (!running) return;
    raf = requestAnimationFrame(frame);
    const dt = lastFrame ? Math.min(0.05, (now - lastFrame) / 1000) : 0;
    lastFrame = now;

    if (reduced) {
      pos = target;
    } else {
      pos += (target - pos) * (1 - Math.pow(1 - 0.12, dt * 30));
    }

    const elapsedIntro = (now - introStart) / 1000;
    let bestDist = Infinity;
    let bestCard: CardState | null = null;
    const anyCard = cards.length > 0;
    const wrapSpan = span || records.length * pitch;

    if (hoverPointer && !drag) {
      hoverCard = pick(hoverPointer.x, hoverPointer.y);
    } else if (!drag) {
      hoverCard = null;
    }
    canvas.style.cursor = drag ? 'grabbing' : hoverCard ? 'pointer' : 'grab';

    // 桌面鼠标悬停自动预览（尊重减少动态偏好，防抖 120ms，移出立刻停止）
    if (!reduced && !isCoarsePointer() && !drag && active && !previewPinned) {
      const hoveredDemo = hoverCard && records[hoverCard.k]?.demo ? hoverCard : null;
      if (hoveredDemo) {
        if (previewCard !== hoveredDemo && pendingHoverCard !== hoveredDemo) {
          clearHoverTimer();
          pendingHoverCard = hoveredDemo;
          hoverPreviewTimer = window.setTimeout(() => {
            if (pendingHoverCard === hoveredDemo && active && !reduced && !drag) {
              startPreviewOnCard(hoveredDemo, false);
            }
          }, 120);
        }
      } else {
        clearHoverTimer();
        if (previewCard && !previewPinned) stopPreview();
      }
    }

    for (const card of cards) {
      const u = card.material.uniforms;
      const rawX = card.i * pitch - pos;
      const x = wrap ? wrapDelta(rawX, wrapSpan) : rawX;
      const vis = Math.abs(x) < 0.62;
      if (vis && !card.vis && !reduced) {
        card.rev = 0;
        card.revT = now + Math.random() * 120;
      }
      card.vis = vis;
      if (reduced) {
        card.rev = 1;
      } else {
        card.rev = clamp((now - card.revT) / 750, 0, 1);
      }
      const intro = reduced ? 1 : clamp((elapsedIntro - 0.15 - Math.abs(x) * 0.7) / 0.85, 0, 1);
      u.uRev.value = Math.min(card.rev, intro * 1.05);
      u.uX.value = x;
      u.uRes.value.set(viewW, viewH);
      u.uMob.value = mobile ? 1 : 0;
      card.hovT = hoverCard === card ? 1 : 0;
      card.hov += (card.hovT - card.hov) * (reduced ? 1 : 0.18);
      const absX = Math.abs(x);
      if (vis && absX < bestDist) {
        bestDist = absX;
        bestCard = card;
      }
      const isCenter = bestCard === card;
      const focusTarget = isCenter ? 1 : 0;
      card.focus += (focusTarget - card.focus) * (reduced ? 1 : 0.2);
      u.uS.value = 1 + card.hov * 0.015 + card.focus * 0.02;
      u.uHov.value = card.hov;
      u.uFocus.value = card.focus;
      const tl = cardPt(card, 0, 1);
      const br = cardPt(card, 1, 0);
      u.uSize.value.set(Math.abs(br[0] - tl[0]), Math.abs(br[1] - tl[1]));
      if (!card.labelH) card.labelH = card.labelEl.offsetHeight || 16;
      card.labelEl.style.display = vis && active ? '' : 'none';
      if (vis) {
        const tr = cardPt(card, 1, 1);
        const angle = (Math.atan2(tr[1] - tl[1], tr[0] - tl[0]) * 180) / Math.PI;
        card.labelEl.style.transform = `translate(${tl[0] + 2}px, ${tl[1] - card.labelH - viewH * 0.006}px) rotate(${angle}deg)`;
        card.labelEl.style.opacity = String(clamp(intro * 1.4, 0, 1));
        card.labelEl.classList.toggle('is-center', isCenter);
      }
    }

    if (anyCard && bestCard) {
      if (bestCard.k !== centerK) {
        centerK = bestCard.k;
        if (previewPinned) stopPreview();
        callbacks.onCenterChange(centerK, records[centerK]);
      }
    } else if (centerK !== -1 && !anyCard) {
      centerK = -1;
    }

    if (videoTexture && previewVideo.element.readyState >= 2) {
      videoTexture.needsUpdate = true;
    }
    renderCurrent(now);
  }

  function renderCurrent(now: number) {
    const tSec = reduced ? 14 : now / 1000;
    bgMaterial.uniforms.uT.value = reduced ? 0 : tSec;
    postMaterial.uniforms.uT.value = tSec;
    renderer.setRenderTarget(renderTarget);
    renderer.clear();
    renderer.render(bgScene, bgCamera);
    renderer.render(cardScene, cardCamera);
    renderer.setRenderTarget(null);
    renderer.clear();
    renderer.render(postScene, postCamera);
  }

  function startLoop() {
    if (running || !active) return;
    running = true;
    lastFrame = 0;
    raf = requestAnimationFrame(frame);
  }

  function stopLoop() {
    running = false;
    cancelAnimationFrame(raf);
  }

  function onVisibility() {
    if (document.hidden) {
      stopPreview();
      stopLoop();
    } else if (active) startLoop();
  }

  window.addEventListener('resize', resize);
  window.addEventListener('wheel', onWheel, { passive: false });
  canvas.addEventListener('pointerdown', onPointerDown);
  canvas.addEventListener('pointermove', onPointerMove);
  canvas.addEventListener('pointerup', onPointerUp);
  canvas.addEventListener('pointercancel', onPointerUp);
  canvas.addEventListener('pointerleave', onPointerLeave);
  canvas.addEventListener('webglcontextlost', onContextLostEvent);
  document.addEventListener('visibilitychange', onVisibility);

  resize();
  startLoop();

  return {
    kind: 'webgl',
    setCases,
    next,
    prev,
    goTo,
    getCenterIndex,
    openCenter,
    toggleCenterPreview,
    startCenterPreview,
    stopPreview,
    getPreviewCaseId: () => previewCaseId,
    setReducedMotion(value: boolean) {
      reduced = value;
      if (reduced) {
        pos = target;
        for (const card of cards) card.rev = 1;
        if (!previewPinned) stopPreview();
      }
    },
    setActive(value: boolean) {
      active = value;
      labelsEl.style.display = active ? '' : 'none';
      if (active) startLoop();
      else {
        stopPreview();
        stopLoop();
      }
    },
    dispose() {
      stopPreview();
      previewVideo.dispose();
      stopLoop();
      window.removeEventListener('resize', resize);
      window.removeEventListener('wheel', onWheel);
      canvas.removeEventListener('pointerdown', onPointerDown);
      canvas.removeEventListener('pointermove', onPointerMove);
      canvas.removeEventListener('pointerup', onPointerUp);
      canvas.removeEventListener('pointercancel', onPointerUp);
      canvas.removeEventListener('pointerleave', onPointerLeave);
      canvas.removeEventListener('webglcontextlost', onContextLostEvent);
      document.removeEventListener('visibilitychange', onVisibility);
      clearCards();
      for (const entry of textureCache.values()) entry.texture.dispose();
      textureCache.clear();
      cardGeometry.dispose();
      quadGeometry.dispose();
      bgMaterial.dispose();
      postMaterial.dispose();
      renderTarget.dispose();
      renderer.dispose();
    },
  } satisfies BandController;
}
