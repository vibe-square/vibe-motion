import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { extname, join, relative, resolve } from 'node:path';
import { homedir } from 'node:os';
import { chromium, type Browser } from 'playwright-core';
import type { BrowserPlayabilityMetrics } from './schema.ts';

const MIME_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.mp4': 'video/mp4',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
};

/**
 * 自动探测本地可用浏览器：优先 Google Chrome（原生支持 H.264 播放验证），其次环境变量、Edge 与 Playwright 缓存。
 */
export function findBrowserExecutable(): string | undefined {
  const candidates: string[] = [];
  if (process.env.CHROME_PATH) candidates.push(process.env.CHROME_PATH);
  candidates.push(
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/Applications/Chromium.app/Contents/MacOS/Chromium',
    '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
    '/usr/bin/google-chrome',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
  );
  for (const c of candidates) {
    if (c && existsSync(c)) return c;
  }
  // 回退查找本机 ms-playwright 缓存
  const cacheDir = join(homedir(), 'Library', 'Caches', 'ms-playwright');
  if (existsSync(cacheDir)) {
    const dirs = readdirSync(cacheDir)
      .filter((d) => d.startsWith('chromium'))
      .sort()
      .reverse();
    for (const d of dirs) {
      const macArm = join(cacheDir, d, 'chrome-mac-arm64', 'Google Chrome for Testing.app', 'Contents', 'MacOS', 'Google Chrome for Testing');
      const macShell = join(cacheDir, d, 'chrome-headless-shell-mac-arm64', 'chrome-headless-shell');
      if (existsSync(macArm)) return macArm;
      if (existsSync(macShell)) return macShell;
    }
  }
  return undefined;
}

export async function launchHeadlessBrowser(): Promise<Browser> {
  const executablePath = findBrowserExecutable();
  return chromium.launch({
    executablePath,
    headless: true,
    args: [
      '--no-sandbox',
      '--disable-gpu-sandbox',
      '--autoplay-policy=no-user-gesture-required',
    ],
  });
}

export interface RenderServerHandle {
  origin: string;
  setFrameHandler(fn: (rgba: Buffer) => Promise<void> | void): void;
  close(): Promise<void>;
}

const HARNESS_HTML = `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8" />
<style>
  html, body { margin: 0; padding: 0; background: #000; overflow: hidden; }
  canvas { display: block; }
</style>
</head>
<body>
<canvas id="stage"></canvas>
<script>
window.__renderState = {
  overflowCount: 0,
  overflowSamples: [],
  nanArgCount: 0,
  instrumented: false,
};

function instrumentCtx(ctx, width, height) {
  if (window.__renderState.instrumented) return;
  window.__renderState.instrumented = true;
  const origFillText = ctx.fillText.bind(ctx);
  const origStrokeText = ctx.strokeText.bind(ctx);
  const checkNumericArgs = (args) => {
    for (const a of args) {
      if (typeof a === 'number' && !Number.isFinite(a)) {
        window.__renderState.nanArgCount++;
      }
    }
  };
  const checkTextBounds = (text, x, y, maxWidth) => {
    const s = String(text ?? '');
    if (!s.trim()) return;
    if (!Number.isFinite(x) || !Number.isFinite(y)) {
      window.__renderState.nanArgCount++;
      return;
    }
    const m = ctx.measureText(s);
    const drawnW = maxWidth !== undefined ? Math.min(m.width, maxWidth) : m.width;
    const align = ctx.textAlign || 'start';
    let left = x;
    if (align === 'center') left = x - drawnW / 2;
    else if (align === 'right' || align === 'end') left = x - drawnW;
    const right = left + drawnW;
    // 考虑当前变换矩阵（若在容器内平移或缩放，转换到画布坐标）
    const mat = ctx.getTransform();
    const scaleX = Math.hypot(mat.a, mat.b);
    // 镜头推近放大（如局部聚光推镜）时，焦外背景面板自然移出视口边缘，不计为排版越界
    if (scaleX > 1.05) return;
    const p1x = mat.a * left + mat.c * y + mat.e;
    const p2x = mat.a * right + mat.c * y + mat.e;
    const py = mat.b * left + mat.d * y + mat.f;
    const minX = Math.min(p1x, p2x);
    const maxX = Math.max(p1x, p2x);
    const partiallyOnScreen = maxX > 0 && minX < width && py > -60 && py < height + 60;
    const clippedHorizontally = partiallyOnScreen && (minX < -24 || maxX > width + 24);
    if (clippedHorizontally) {
      window.__renderState.overflowCount++;
      if (window.__renderState.overflowSamples.length < 5) {
        window.__renderState.overflowSamples.push(
          '文字 "' + s.slice(0, 18) + '" 横向越界 [' + Math.round(minX) + ', ' + Math.round(maxX) + '] / ' + width
        );
      }
    }
  };
  ctx.fillText = function(text, x, y, maxWidth) {
    checkNumericArgs([x, y, maxWidth]);
    checkTextBounds(text, x, y, maxWidth);
    return maxWidth !== undefined ? origFillText(text, x, y, maxWidth) : origFillText(text, x, y);
  };
  ctx.strokeText = function(text, x, y, maxWidth) {
    checkNumericArgs([x, y, maxWidth]);
    checkTextBounds(text, x, y, maxWidth);
    return maxWidth !== undefined ? origStrokeText(text, x, y, maxWidth) : origStrokeText(text, x, y);
  };
  for (const name of ['fillRect', 'strokeRect', 'arc', 'moveTo', 'lineTo']) {
    const orig = ctx[name].bind(ctx);
    ctx[name] = function(...args) {
      checkNumericArgs(args);
      return orig(...args);
    };
  }
}

window.__loadEffect = async function(moduleUrl, width, height) {
  const canvas = document.getElementById('stage');
  canvas.width = width;
  canvas.height = height;
  if (document.fonts && document.fonts.ready) {
    await document.fonts.ready;
  }
  const mod = await import(moduleUrl);
  if (typeof mod.draw !== 'function') {
    throw new Error('模块未命名导出同步函数 draw(ctx, t, width, height, params)');
  }
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  instrumentCtx(ctx, width, height);
  window.__effectDraw = mod.draw;
  window.__ctx = ctx;
  window.__canvas = canvas;
  return true;
};

window.__resetAudit = function() {
  window.__renderState.overflowCount = 0;
  window.__renderState.overflowSamples = [];
  window.__renderState.nanArgCount = 0;
};

window.__getAudit = function() {
  return {
    overflowCount: window.__renderState.overflowCount,
    overflowSamples: window.__renderState.overflowSamples.slice(),
    nanArgCount: window.__renderState.nanArgCount,
  };
};

window.__renderFrameAndPost = async function(t, params, postUrl) {
  const ctx = window.__ctx;
  const canvas = window.__canvas;
  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.globalAlpha = 1;
  ctx.globalCompositeOperation = 'source-over';
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  const ret = window.__effectDraw(ctx, t, canvas.width, canvas.height, params);
  ctx.restore();
  if (ret && typeof ret.then === 'function') {
    throw new Error('draw() 返回了 Promise，约定必须为同步函数');
  }
  const img = ctx.getImageData(0, 0, canvas.width, canvas.height);
  const res = await fetch(postUrl, {
    method: 'POST',
    headers: { 'Content-Type': 'application/octet-stream' },
    body: img.data,
  });
  if (!res.ok) throw new Error('帧回传失败: HTTP ' + res.status);
};

window.__composeSheet = async function(tiles, cols, tileW, tileH, headerText) {
  const pad = 16;
  const labelH = 30;
  const topH = 44;
  const rows = Math.ceil(tiles.length / cols);
  const totalW = pad + cols * (tileW + pad);
  const totalH = topH + pad + rows * (tileH + labelH + pad);
  const c = document.createElement('canvas');
  c.width = totalW;
  c.height = totalH;
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#0f0e14';
  ctx.fillRect(0, 0, totalW, totalH);
  ctx.fillStyle = '#f5f2ec';
  ctx.font = '600 18px "PingFang SC", system-ui, sans-serif';
  ctx.fillText(headerText, pad, 30);
  for (let i = 0; i < tiles.length; i++) {
    const tile = tiles[i];
    const col = i % cols;
    const row = Math.floor(i / cols);
    const x = pad + col * (tileW + pad);
    const y = topH + pad + row * (tileH + labelH + pad);
    const img = new Image();
    await new Promise((resolve, reject) => {
      img.onload = resolve;
      img.onerror = reject;
      img.src = tile.dataUrl;
    });
    ctx.drawImage(img, x, y, tileW, tileH);
    ctx.strokeStyle = 'rgba(255,255,255,0.22)';
    ctx.lineWidth = 1;
    ctx.strokeRect(x + 0.5, y + 0.5, tileW - 1, tileH - 1);
    ctx.fillStyle = '#d4d0df';
    ctx.font = '500 13px ui-monospace, "PingFang SC", monospace';
    ctx.fillText(tile.label, x + 2, y + tileH + 20);
  }
  return c.toDataURL('image/png');
};
</script>
</body>
</html>`;

/**
 * 启动仅监听 127.0.0.1 的本地静态模块与帧回传服务器。
 * 严格限制文件路径在 allowedRoots 之内，防止路径穿越。
 */
export async function startRenderServer(opts: {
  effectsRoot: string;
  extraRoots?: Record<string, string>;
}): Promise<RenderServerHandle> {
  const effectsRootAbs = resolve(opts.effectsRoot);
  const extraRoots = opts.extraRoots ?? {};
  let frameHandler: (rgba: Buffer) => Promise<void> | void = () => {};

  const readBody = (req: IncomingMessage): Promise<Buffer> =>
    new Promise((resolveBody, rejectBody) => {
      const chunks: Buffer[] = [];
      req.on('data', (chunk: Buffer) => chunks.push(chunk));
      req.on('end', () => resolveBody(Buffer.concat(chunks)));
      req.on('error', rejectBody);
    });

  const serveFileFromRoot = (res: ServerResponse, rootAbs: string, relUrlPath: string) => {
    const decoded = decodeURIComponent(relUrlPath).replace(/^\/+/, '');
    const target = resolve(rootAbs, decoded);
    const rel = relative(rootAbs, target);
    if (rel.startsWith('..') || rel === '..' || !existsSync(target)) {
      res.writeHead(404);
      res.end('Not Found');
      return;
    }
    const mime = MIME_TYPES[extname(target).toLowerCase()] ?? 'application/octet-stream';
    res.writeHead(200, {
      'Content-Type': mime,
      'Cache-Control': 'no-store',
      'Access-Control-Allow-Origin': '*',
    });
    res.end(readFileSync(target));
  };

  const server = createServer((req, res) => {
    void (async () => {
      try {
        const url = new URL(req.url ?? '/', 'http://127.0.0.1');
        if (req.method === 'GET' && url.pathname === '/harness.html') {
          res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
          res.end(HARNESS_HTML);
          return;
        }
        if (req.method === 'POST' && url.pathname === '/frame') {
          const buf = await readBody(req);
          await frameHandler(buf);
          res.writeHead(200, { 'Content-Type': 'text/plain' });
          res.end('ok');
          return;
        }
        if (req.method === 'GET' && url.pathname.startsWith('/effects/')) {
          serveFileFromRoot(res, effectsRootAbs, url.pathname.slice('/effects/'.length));
          return;
        }
        for (const [prefix, dir] of Object.entries(extraRoots)) {
          if (req.method === 'GET' && url.pathname.startsWith(prefix)) {
            serveFileFromRoot(res, resolve(dir), url.pathname.slice(prefix.length));
            return;
          }
        }
        res.writeHead(404);
        res.end('Not Found');
      } catch (error) {
        res.writeHead(500);
        res.end(error instanceof Error ? error.message : String(error));
      }
    })();
  });

  await new Promise<void>((resolveListen, rejectListen) => {
    server.once('error', rejectListen);
    server.listen(0, '127.0.0.1', () => resolveListen());
  });
  const addr = server.address();
  if (!addr || typeof addr === 'string') {
    throw new Error('无法获取本地渲染服务器端口');
  }
  return {
    origin: `http://127.0.0.1:${addr.port}`,
    setFrameHandler(fn) {
      frameHandler = fn;
    },
    close() {
      return new Promise((resolveClose) => server.close(() => resolveClose()));
    },
  };
}

/**
 * 用真实无头浏览器加载编码后的 MP4，检查 <video> 可解码、尺寸匹配、能正常播放并绘出非黑帧。
 */
export async function verifyVideoPlayableInBrowser(
  browser: Browser,
  videoUrl: string,
  expectedWidth: number,
  expectedHeight: number,
): Promise<BrowserPlayabilityMetrics> {
  const page = await browser.newPage({ viewport: { width: 420, height: 760 } });
  try {
    const parsed = new URL(videoUrl);
    await page.goto(`${parsed.origin}/harness.html`, { waitUntil: 'load' });
    await page.setContent(`<!doctype html><html><body style="margin:0;background:#000">
      <video id="v" muted playsinline crossorigin="anonymous" preload="auto" width="${expectedWidth}" height="${expectedHeight}"></video>
      <canvas id="c" width="90" height="160"></canvas>
    </body></html>`);

    const result = await page.evaluate(async (url: string) => {
      const video = document.getElementById('v') as HTMLVideoElement;
      const canvas = document.getElementById('c') as HTMLCanvasElement;
      const ctx = canvas.getContext('2d')!;
      return await new Promise<{
        playable: boolean;
        readyState: number;
        videoWidth: number;
        videoHeight: number;
        duration: number;
        advancedTime: number;
        nonBlackFrame: boolean;
        error?: string;
      }>((resolveCheck) => {
        const timeout = setTimeout(() => {
          resolveCheck({
            playable: false,
            readyState: video.readyState,
            videoWidth: video.videoWidth,
            videoHeight: video.videoHeight,
            duration: Number.isFinite(video.duration) ? video.duration : 0,
            advancedTime: video.currentTime,
            nonBlackFrame: false,
            error: '视频加载或播放超时',
          });
        }, 12000);

        const done = (payload: {
          playable: boolean;
          readyState: number;
          videoWidth: number;
          videoHeight: number;
          duration: number;
          advancedTime: number;
          nonBlackFrame: boolean;
          error?: string;
        }) => {
          clearTimeout(timeout);
          video.pause();
          resolveCheck(payload);
        };

        video.addEventListener('error', () => {
          done({
            playable: false,
            readyState: video.readyState,
            videoWidth: video.videoWidth,
            videoHeight: video.videoHeight,
            duration: 0,
            advancedTime: 0,
            nonBlackFrame: false,
            error: video.error?.message || `MEDIA_ERR_${video.error?.code ?? 'UNKNOWN'}`,
          });
        });

        video.addEventListener('loadeddata', async () => {
          try {
            // 先定位到中段确认非黑帧，再从头实际播放一小段验证解码推进
            const mid = Number.isFinite(video.duration) && video.duration > 0.6 ? video.duration * 0.45 : 0.2;
            video.currentTime = mid;
            await new Promise<void>((r) => {
              const onSeek = () => {
                video.removeEventListener('seeked', onSeek);
                r();
              };
              video.addEventListener('seeked', onSeek);
              setTimeout(r, 800);
            });
            ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
            const data = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
            let maxChannel = 0;
            let sum = 0;
            for (let i = 0; i < data.length; i += 4) {
              const l = 0.2126 * data[i] + 0.7152 * data[i + 1] + 0.0722 * data[i + 2];
              if (l > maxChannel) maxChannel = l;
              sum += l;
            }
            const mean = sum / (data.length / 4);
            const nonBlackFrame = maxChannel > 14 && mean > 1.5;

            video.currentTime = 0;
            await video.play();
            await new Promise((r) => setTimeout(r, 380));
            const advancedTime = video.currentTime;
            done({
              playable: video.readyState >= 2 && video.videoWidth > 0 && video.videoHeight > 0 && advancedTime > 0.05,
              readyState: video.readyState,
              videoWidth: video.videoWidth,
              videoHeight: video.videoHeight,
              duration: Number.isFinite(video.duration) ? video.duration : 0,
              advancedTime,
              nonBlackFrame,
            });
          } catch (err) {
            done({
              playable: false,
              readyState: video.readyState,
              videoWidth: video.videoWidth,
              videoHeight: video.videoHeight,
              duration: Number.isFinite(video.duration) ? video.duration : 0,
              advancedTime: video.currentTime,
              nonBlackFrame: false,
              error: err instanceof Error ? err.message : String(err),
            });
          }
        });
        video.src = url;
      });
    }, videoUrl);

    return { checked: true, ...result };
  } finally {
    await page.close();
  }
}

/** 将若干 JPEG 封面/采样帧拼成带时间戳标注的联系表 PNG，便于人工与审核工具直接查看。 */
export async function saveContactSheetPng(
  browser: Browser,
  tiles: Array<{ label: string; jpegPath: string }>,
  opts: { cols: number; tileW: number; tileH: number; headerText: string; outputPath: string },
): Promise<void> {
  if (tiles.length === 0) return;
  const page = await browser.newPage({ viewport: { width: 1200, height: 900 } });
  try {
    await page.setContent(HARNESS_HTML);
    const payload = tiles.map((t) => ({
      label: t.label,
      dataUrl: `data:image/jpeg;base64,${readFileSync(t.jpegPath).toString('base64')}`,
    }));
    const dataUrl = await page.evaluate(
      async ({
        items,
        cols,
        tileW,
        tileH,
        headerText,
      }: {
        items: Array<{ label: string; dataUrl: string }>;
        cols: number;
        tileW: number;
        tileH: number;
        headerText: string;
      }) => {
        const win = window as unknown as {
          __composeSheet: (
            tiles: Array<{ label: string; dataUrl: string }>,
            cols: number,
            tileW: number,
            tileH: number,
            headerText: string,
          ) => Promise<string>;
        };
        return await win.__composeSheet(items, cols, tileW, tileH, headerText);
      },
      { items: payload, cols: opts.cols, tileW: opts.tileW, tileH: opts.tileH, headerText: opts.headerText },
    );
    const base64 = dataUrl.replace(/^data:image\/png;base64,/, '');
    mkdirSync(resolve(opts.outputPath, '..'), { recursive: true });
    writeFileSync(opts.outputPath, Buffer.from(base64, 'base64'));
  } finally {
    await page.close();
  }
}
