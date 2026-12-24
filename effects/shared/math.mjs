// 共用数学与缓动工具：所有效果只用确定性的时间函数，禁止 Math.random / Date。

export const TAU = Math.PI * 2;

export const clamp = (v, min = 0, max = 1) => Math.min(max, Math.max(min, v));
export const lerp = (a, b, t) => a + (b - a) * t;

export function invLerp(a, b, v) {
  if (a === b) return v >= b ? 1 : 0;
  return clamp((v - a) / (b - a));
}

export function remap(v, a, b, c, d) {
  return lerp(c, d, invLerp(a, b, v));
}

export function smoothstep(a, b, v) {
  const t = invLerp(a, b, v);
  return t * t * (3 - 2 * t);
}

export function mod(v, m) {
  return ((v % m) + m) % m;
}

export const ease = {
  linear: (t) => t,
  inQuad: (t) => t * t,
  outQuad: (t) => 1 - (1 - t) * (1 - t),
  inOutQuad: (t) => (t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2),
  inCubic: (t) => t * t * t,
  outCubic: (t) => 1 - Math.pow(1 - t, 3),
  inOutCubic: (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2),
  inQuart: (t) => t * t * t * t,
  outQuart: (t) => 1 - Math.pow(1 - t, 4),
  outQuint: (t) => 1 - Math.pow(1 - t, 5),
  outExpo: (t) => (t >= 1 ? 1 : 1 - Math.pow(2, -10 * t)),
  inExpo: (t) => (t <= 0 ? 0 : Math.pow(2, 10 * t - 10)),
  inOutSine: (t) => -(Math.cos(Math.PI * t) - 1) / 2,
  outBack: (t, s = 1.70158) => 1 + (s + 1) * Math.pow(t - 1, 3) + s * Math.pow(t - 1, 2),
  inBack: (t, s = 1.70158) => (s + 1) * t * t * t - s * t * t,
};

/** 0→1 的局部进度，超出范围会自动夹紧。 */
export function ramp(t, start, duration, easing = ease.outCubic) {
  if (duration <= 0) return t >= start ? 1 : 0;
  return easing(clamp((t - start) / duration));
}

/** [start, end] 内的 0→1 进度。 */
export function tween(t, start, end, easing = ease.outCubic) {
  if (end <= start) return t >= end ? 1 : 0;
  return easing(clamp((t - start) / (end - start)));
}

/** 在 center 附近对称隆起、两端归零的钟形脉冲，用来做按压 / 重音。 */
export function bell(t, center, halfWidth) {
  const d = clamp(Math.abs(t - center) / Math.max(halfWidth, 0.0001));
  return Math.pow(1 - d, 2);
}

/** 匀速循环的 0..1 相位。 */
export function phase(t, period, offset = 0) {
  return mod((t + offset) / period, 1);
}

/** FNV-1a 字符串散列，用于根据素材名稳定地选择图案 / 颜色。 */
export function hashString(str) {
  let h = 2166136261;
  const text = String(str ?? '');
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

/** 可复现的伪随机序列。 */
export function seededRandom(seed) {
  let a = (Number(seed) || 1) >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function pickText(params, key, fallback = '') {
  const value = params && typeof params === 'object' ? params[key] : undefined;
  if (typeof value === 'string' && value.trim()) return value.trim();
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  return fallback;
}

export function parseSeconds(value, fallback = 1) {
  const text = String(value ?? '');
  const match = /(\d+(?:\.\d+)?)/.exec(text);
  if (!match) return fallback;
  const n = Number(match[1]);
  if (!Number.isFinite(n) || n <= 0) return fallback;
  return /毫秒|ms/i.test(text) ? n / 1000 : n;
}

export function parsePercent(value, fallback = 0.5) {
  const text = String(value ?? '');
  const match = /(\d+(?:\.\d+)?)/.exec(text);
  if (!match) return fallback;
  const n = Number(match[1]);
  if (!Number.isFinite(n) || n < 0) return fallback;
  return /%/.test(text) ? n / 100 : (n <= 1 ? n : n / 100);
}

/** 将 "更快｜2.3×" / "更快：2.3×" / "更快|2.3×" 拆成 [标签, 数值]。 */
export function splitCue(value, fallbackLabel = '亮点', fallbackValue = '') {
  const text = String(value ?? '').trim();
  const parts = text.split(/\s*[｜|：:]\s*/).filter(Boolean);
  if (parts.length >= 2) return { label: parts[0], value: parts.slice(1).join(' · ') };
  if (parts.length === 1) return { label: fallbackLabel, value: parts[0] };
  return { label: fallbackLabel, value: fallbackValue };
}

/** 取素材描述的首个短名，放在小标签里，避免整句溢出。 */
export function shortName(value, maxLength = 8) {
  const text = String(value ?? '').replace(/[（(].*?[）)]/g, '').replace(/\s+/g, ' ').trim();
  if (!text) return '';
  const head = text.split(/[，,；;、→]/)[0].trim() || text;
  return head.length > maxLength ? head.slice(0, maxLength) : head;
}

export function hasAny(text, words) {
  const s = String(text ?? '').toLowerCase();
  return words.some((w) => s.includes(String(w).toLowerCase()));
}
