import { createReadStream, existsSync, realpathSync, statSync } from 'node:fs';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { extname, isAbsolute, join, normalize, relative } from 'node:path';
import type { Plugin } from 'vite';
import { parseCaseFile } from './cases.ts';
// @ts-expect-error shared zero-dep ESM skill helper
import { isValidRecordId, loadLocalStoreCaseRecords, resolveLocalStoreDir } from '../skills/motion-collect/scripts/lib/local-store.mjs';

export const LOCAL_CASES_ENDPOINT = '/__local_library/cases.json';
export const LOCAL_FILES_PREFIX = '/__local_library/files/';

const MIME_BY_EXT: Record<string, string> = {
  '.mp4': 'video/mp4',
  '.mov': 'video/quicktime',
  '.webm': 'video/webm',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.json': 'application/json; charset=utf-8',
  '.md': 'text/markdown; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.srt': 'text/plain; charset=utf-8',
};

function sendJson(res: ServerResponse, statusCode: number, data: unknown): void {
  res.statusCode = statusCode;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.end(JSON.stringify(data));
}

function serveSafePackageFile(
  req: IncomingMessage,
  res: ServerResponse,
  localStoreDir: string,
  rawSubPath: string,
): void {
  const method = (req.method ?? 'GET').toUpperCase();
  if (method !== 'GET' && method !== 'HEAD') {
    res.statusCode = 405;
    res.setHeader('Allow', 'GET, HEAD');
    res.end('Method Not Allowed');
    return;
  }

  let decodedSegments: string[];
  try {
    decodedSegments = rawSubPath.split('/').map((seg) => decodeURIComponent(seg));
  } catch {
    res.statusCode = 400;
    res.end('Bad Request');
    return;
  }

  if (decodedSegments.length < 2) {
    res.statusCode = 404;
    res.end('Not Found');
    return;
  }

  const [id, ...rest] = decodedSegments;
  if (!isValidRecordId(id)) {
    res.statusCode = 403;
    res.end('Forbidden');
    return;
  }

  const relJoined = rest.join('/');
  if (!relJoined || relJoined.includes('\0') || relJoined.includes('\\') || isAbsolute(relJoined)) {
    res.statusCode = 403;
    res.end('Forbidden');
    return;
  }

  const normalizedRel = normalize(relJoined).replace(/\\/g, '/');
  if (
    normalizedRel === '.' ||
    normalizedRel === '..' ||
    normalizedRel.startsWith('../') ||
    normalizedRel.includes('/../') ||
    normalizedRel === '.local' ||
    normalizedRel.startsWith('.local/') ||
    normalizedRel === '.handoff' ||
    normalizedRel.startsWith('.handoff/')
  ) {
    res.statusCode = 403;
    res.end('Forbidden');
    return;
  }

  const pkgDir = join(localStoreDir, 'packages', id);
  if (!existsSync(pkgDir)) {
    res.statusCode = 404;
    res.end('Not Found');
    return;
  }

  let realPkgRoot: string;
  let realTarget: string;
  try {
    realPkgRoot = realpathSync(pkgDir);
    const candidate = join(realPkgRoot, normalizedRel);
    if (!existsSync(candidate)) {
      res.statusCode = 404;
      res.end('Not Found');
      return;
    }
    realTarget = realpathSync(candidate);
  } catch {
    res.statusCode = 404;
    res.end('Not Found');
    return;
  }

  const relCheck = relative(realPkgRoot, realTarget);
  if (relCheck.startsWith('..') || isAbsolute(relCheck)) {
    res.statusCode = 403;
    res.end('Forbidden');
    return;
  }

  let st;
  try {
    st = statSync(realTarget);
  } catch {
    res.statusCode = 404;
    res.end('Not Found');
    return;
  }
  if (!st.isFile()) {
    res.statusCode = 404;
    res.end('Not Found');
    return;
  }

  const totalSize = st.size;
  const contentType = MIME_BY_EXT[extname(realTarget).toLowerCase()] ?? 'application/octet-stream';
  res.setHeader('Accept-Ranges', 'bytes');
  res.setHeader('Content-Type', contentType);
  res.setHeader('Cache-Control', 'no-store');

  const rangeHeader = req.headers.range;
  if (typeof rangeHeader === 'string' && rangeHeader.startsWith('bytes=')) {
    const match = /^bytes=(\d*)-(\d*)$/.exec(rangeHeader.trim());
    if (!match) {
      res.statusCode = 416;
      res.setHeader('Content-Range', `bytes */${totalSize}`);
      res.end();
      return;
    }
    let start = match[1] ? Number(match[1]) : 0;
    let end = match[2] ? Number(match[2]) : totalSize - 1;
    if (!match[1] && match[2]) {
      const suffix = Number(match[2]);
      start = Math.max(0, totalSize - suffix);
      end = totalSize - 1;
    }
    if (!Number.isInteger(start) || !Number.isInteger(end) || start < 0 || start > end || start >= totalSize) {
      res.statusCode = 416;
      res.setHeader('Content-Range', `bytes */${totalSize}`);
      res.end();
      return;
    }
    end = Math.min(end, totalSize - 1);
    const chunkSize = end - start + 1;
    res.statusCode = 206;
    res.setHeader('Content-Range', `bytes ${start}-${end}/${totalSize}`);
    res.setHeader('Content-Length', String(chunkSize));
    if (method === 'HEAD') {
      res.end();
      return;
    }
    const stream = createReadStream(realTarget, { start, end });
    stream.on('error', () => {
      if (!res.headersSent) res.statusCode = 500;
      res.end();
    });
    stream.pipe(res);
    return;
  }

  res.statusCode = 200;
  res.setHeader('Content-Length', String(totalSize));
  if (method === 'HEAD') {
    res.end();
    return;
  }
  const stream = createReadStream(realTarget);
  stream.on('error', () => {
    if (!res.headersSent) res.statusCode = 500;
    res.end();
  });
  stream.pipe(res);
}

function attachLocalLibraryMiddleware(
  middlewares: { use: (fn: (req: IncomingMessage, res: ServerResponse, next: () => void) => void) => void },
  getLocalStoreDir: () => string,
  getBaseCaseCount: () => number,
): void {
  middlewares.use((req, res, next) => {
    const reqPath = (req.url ?? '').split('?')[0];
    if (reqPath === LOCAL_CASES_ENDPOINT) {
      const method = (req.method ?? 'GET').toUpperCase();
      if (method !== 'GET' && method !== 'HEAD') {
        res.statusCode = 405;
        res.setHeader('Allow', 'GET, HEAD');
        res.end('Method Not Allowed');
        return;
      }
      const storeDir = getLocalStoreDir();
      const baseCount = getBaseCaseCount();
      const cases = loadLocalStoreCaseRecords({
        localStoreDir: storeDir,
        parseCaseFileFn: parseCaseFile,
        baseOrderStart: baseCount + 1,
      });
      if (method === 'HEAD') {
        res.statusCode = 200;
        res.setHeader('Content-Type', 'application/json; charset=utf-8');
        res.setHeader('Cache-Control', 'no-store');
        res.end();
        return;
      }
      sendJson(res, 200, {
        version: 1,
        storeReady: true,
        count: cases.length,
        cases,
      });
      return;
    }

    if (reqPath.startsWith(LOCAL_FILES_PREFIX)) {
      const subPath = reqPath.slice(LOCAL_FILES_PREFIX.length);
      serveSafePackageFile(req, res, getLocalStoreDir(), subPath);
      return;
    }

    next();
  });
}

/**
 * 本机持久灵感库只读服务中间件（仅用于本地回环预览与 dev，绝不打包进 dist/ 或暴露删除/写入接口）。
 */
export function createLocalLibraryPlugin(options: {
  getLocalStoreDir?: () => string;
  getBaseCaseCount?: () => number;
} = {}): Plugin {
  const getDir = options.getLocalStoreDir ?? (() => resolveLocalStoreDir());
  const getCount = options.getBaseCaseCount ?? (() => 25);
  return {
    name: 'vibe-motion-local-library',
    configurePreviewServer(server) {
      attachLocalLibraryMiddleware(server.middlewares, getDir, getCount);
    },
    configureServer(server) {
      attachLocalLibraryMiddleware(server.middlewares, getDir, getCount);
    },
  };
}
