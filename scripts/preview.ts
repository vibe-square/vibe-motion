import { execFileSync, spawn, spawnSync } from 'node:child_process';
import {
  existsSync,
  lstatSync,
  mkdirSync,
  openSync,
  readdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  statSync,
  symlinkSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { request as httpRequest } from 'node:http';
import type { AddressInfo } from 'node:net';
import { basename, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { preview, type Plugin, type PreviewServer } from 'vite';
import { createLocalLibraryPlugin } from './local-library-server.ts';
// @ts-expect-error shared zero-dep ESM skill helper
import { resolveLocalStoreDir } from '../skills/motion-collect/scripts/lib/local-store.mjs';

export const SERVICE_ID = 'vibe-motion-local-preview';
export const DEFAULT_HOST = '127.0.0.1';
export const DEFAULT_PORT = 4181;
export const DEFAULT_STATE_DIR = '.preview';
export const META_ENDPOINT = '/__preview_meta.json';
const ALLOWED_LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost', '::1']);
const KEEP_RELEASES = 3;

export interface ReleaseMetadata {
  id: string;
  sha: string;
  ref: string;
  commitSubject: string;
  builtAt: string;
  verifiedAt: string;
  caseCount: number;
  demoCount: number;
  sourceMode: 'git-ref' | 'workdir';
}

export interface PreviewState {
  service: string;
  repoRoot: string;
  stateDir: string;
  host: string;
  port: number;
  pid: number;
  releaseId: string;
  releaseDir: string;
  sha: string;
  ref: string;
  commitSubject: string;
  caseCount: number;
  demoCount: number;
  startedAt: string;
  reloadedAt: string;
}

export interface ProcessInfo {
  pid: number;
  ppid: number | null;
  pgid: number | null;
  tty: string;
  started: string;
  command: string;
  cwd: string | null;
}

export interface HttpProbeResult {
  reachable: boolean;
  statusCode: number | null;
  contentType: string;
  bodySnippet: string;
  json: unknown;
  error?: string;
}

export interface PortInspection {
  status: 'free' | 'managed' | 'conflict';
  host: string;
  port: number;
  url: string;
  listeners: ProcessInfo[];
  activeConnections: number;
  stateFile: PreviewState | null;
  statePidAlive: boolean;
  metaProbe: HttpProbeResult | null;
  manifestProbe: HttpProbeResult | null;
  managedMeta: PreviewState | null;
  conflictReason: string | null;
}

export interface PreviewOptions {
  host: string;
  port: number;
  repoRoot: string;
  stateDir: string;
  localStoreDir?: string;
  ref?: string;
  fromWorkdir?: boolean;
  shouldFetch?: boolean;
  noStart?: boolean;
  json?: boolean;
}

export function assertLoopbackHost(host: string): string {
  const normalized = host.trim();
  if (!ALLOWED_LOOPBACK_HOSTS.has(normalized)) {
    throw new Error(
      `拒绝绑定非回环地址 "${host}"：本地预览仅允许绑定 127.0.0.1 / localhost / ::1。`,
    );
  }
  return normalized;
}

export function assertValidPort(port: number): number {
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error(`无效端口 "${String(port)}"：必须是 1–65535 的整数。`);
  }
  return port;
}

function safeRealpath(targetPath: string): string {
  try {
    return realpathSync(targetPath);
  } catch {
    return resolve(targetPath);
  }
}

export function isPidAlive(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code;
    return code === 'EPERM';
  }
}

function listChildPids(pid: number): number[] {
  const res = spawnSync('pgrep', ['-P', String(pid)], { encoding: 'utf8' });
  if (res.status !== 0 || !res.stdout.trim()) return [];
  return res.stdout
    .trim()
    .split(/\s+/)
    .map((v) => Number(v))
    .filter((v) => Number.isInteger(v) && v > 0);
}

function readProcessCwd(pid: number): string | null {
  const res = spawnSync('lsof', ['-a', '-d', 'cwd', '-Fn', '-p', String(pid)], {
    encoding: 'utf8',
  });
  if (res.status !== 0 || !res.stdout) return null;
  for (const line of res.stdout.split('\n')) {
    if (line.startsWith('n')) {
      return line.slice(1).trim() || null;
    }
  }
  return null;
}

export function readProcessInfo(pid: number): ProcessInfo | null {
  const res = spawnSync(
    'ps',
    ['-o', 'pid=,ppid=,pgid=,tty=,lstart=,command=', '-p', String(pid)],
    { encoding: 'utf8' },
  );
  if (res.status !== 0 || !res.stdout.trim()) return null;
  const line = res.stdout.trim().split('\n')[0]?.trim() ?? '';
  // Format: PID PPID PGID TTY Dow Mon DD HH:MM:SS YYYY COMMAND...
  const match = line.match(
    /^(\d+)\s+(\d+)\s+(\d+)\s+(\S+)\s+([A-Z][a-z]{2}\s+[A-Z][a-z]{2}\s+\d+\s+\d{2}:\d{2}:\d{2}\s+\d{4})\s+(.*)$/,
  );
  if (!match) {
    return {
      pid,
      ppid: null,
      pgid: null,
      tty: '?',
      started: '',
      command: line,
      cwd: readProcessCwd(pid),
    };
  }
  return {
    pid: Number(match[1]),
    ppid: Number(match[2]),
    pgid: Number(match[3]),
    tty: match[4],
    started: match[5],
    command: match[6].trim(),
    cwd: readProcessCwd(pid),
  };
}

export function findPortListeners(port: number): ProcessInfo[] {
  const res = spawnSync(
    'lsof',
    ['-nP', `-iTCP:${String(port)}`, '-sTCP:LISTEN', '-Fp'],
    { encoding: 'utf8' },
  );
  if (res.status !== 0 || !res.stdout.trim()) return [];
  const pids = Array.from(
    new Set(
      res.stdout
        .split('\n')
        .filter((line) => line.startsWith('p'))
        .map((line) => Number(line.slice(1).trim()))
        .filter((pid) => Number.isInteger(pid) && pid > 0),
    ),
  );
  return pids
    .map((pid) => readProcessInfo(pid))
    .filter((info): info is ProcessInfo => info !== null);
}

function countActiveConnections(port: number): number {
  const res = spawnSync(
    'lsof',
    ['-nP', `-iTCP:${String(port)}`, '-sTCP:ESTABLISHED', '-Fp'],
    { encoding: 'utf8' },
  );
  if (res.status !== 0 || !res.stdout.trim()) return 0;
  return res.stdout
    .split('\n')
    .filter((line) => line.startsWith('p')).length;
}

export function httpGet(
  host: string,
  port: number,
  path: string,
  headers: Record<string, string> = {},
  timeoutMs = 1500,
): Promise<HttpProbeResult> {
  return new Promise((resolvePromise) => {
    const req = httpRequest(
      {
        hostname: host,
        port,
        path,
        method: 'GET',
        headers: { Connection: 'close', ...headers },
        timeout: timeoutMs,
      },
      (res) => {
        const chunks: Buffer[] = [];
        let total = 0;
        const limit = 256 * 1024;
        res.on('data', (chunk: Buffer) => {
          if (total < limit) {
            chunks.push(chunk.subarray(0, limit - total));
            total += chunk.length;
          }
        });
        res.on('end', () => {
          const buf = Buffer.concat(chunks);
          const contentType = String(res.headers['content-type'] ?? '');
          const text = contentType.includes('video/') || contentType.includes('image/')
            ? `<binary ${buf.length} bytes>`
            : buf.toString('utf8');
          let json: unknown = null;
          if (contentType.includes('application/json') || text.trim().startsWith('{')) {
            try {
              json = JSON.parse(text);
            } catch {
              json = null;
            }
          }
          resolvePromise({
            reachable: true,
            statusCode: res.statusCode ?? null,
            contentType,
            bodySnippet: text.slice(0, 200),
            json,
          });
        });
      },
    );
    req.on('timeout', () => {
      req.destroy(new Error(`HTTP timeout after ${timeoutMs}ms`));
    });
    req.on('error', (err) => {
      resolvePromise({
        reachable: false,
        statusCode: null,
        contentType: '',
        bodySnippet: '',
        json: null,
        error: err.message,
      });
    });
    req.end();
  });
}

function stateFilePath(stateDir: string): string {
  return join(stateDir, 'state.json');
}

function readStateFile(stateDir: string): PreviewState | null {
  const file = stateFilePath(stateDir);
  if (!existsSync(file)) return null;
  try {
    return JSON.parse(readFileSync(file, 'utf8')) as PreviewState;
  } catch {
    return null;
  }
}

function writeJsonAtomic(filePath: string, data: unknown): void {
  mkdirSync(resolve(filePath, '..'), { recursive: true });
  const tmpPath = `${filePath}.tmp.${process.pid}.${Date.now()}`;
  writeFileSync(tmpPath, JSON.stringify(data, null, 2) + '\n', 'utf8');
  renameSync(tmpPath, filePath);
}

function updateSymlinkAtomic(linkPath: string, targetPath: string): void {
  mkdirSync(resolve(linkPath, '..'), { recursive: true });
  const tmpLink = `${linkPath}.tmp.${process.pid}.${Date.now()}`;
  if (existsSync(tmpLink)) unlinkSync(tmpLink);
  symlinkSync(targetPath, tmpLink);
  renameSync(tmpLink, linkPath);
}

function readSymlinkReleaseDir(linkPath: string): string | null {
  try {
    lstatSync(linkPath);
    const resolved = realpathSync(linkPath);
    if (existsSync(resolved) && statSync(resolved).isDirectory()) {
      return resolved;
    }
    return null;
  } catch {
    return null;
  }
}

export function readReleaseMeta(releaseDir: string): ReleaseMetadata | null {
  const metaPath = join(releaseDir, 'release.json');
  if (!existsSync(metaPath)) return null;
  try {
    return JSON.parse(readFileSync(metaPath, 'utf8')) as ReleaseMetadata;
  } catch {
    return null;
  }
}

function isPreviewStateObject(value: unknown): value is PreviewState {
  if (!value || typeof value !== 'object') return false;
  const v = value as Record<string, unknown>;
  return (
    v.service === SERVICE_ID &&
    typeof v.pid === 'number' &&
    typeof v.port === 'number' &&
    typeof v.repoRoot === 'string' &&
    typeof v.stateDir === 'string' &&
    typeof v.releaseDir === 'string'
  );
}

export async function inspectPort(opts: {
  host: string;
  port: number;
  repoRoot: string;
  stateDir: string;
}): Promise<PortInspection> {
  const host = assertLoopbackHost(opts.host);
  const port = assertValidPort(opts.port);
  const repoRoot = safeRealpath(opts.repoRoot);
  const stateDir = safeRealpath(opts.stateDir);
  const url = `http://${host}:${port}/`;

  const listeners = findPortListeners(port);
  const activeConnections = countActiveConnections(port);
  const stateFile = readStateFile(stateDir);
  const statePidAlive = stateFile ? isPidAlive(stateFile.pid) : false;

  if (listeners.length === 0) {
    return {
      status: 'free',
      host,
      port,
      url,
      listeners: [],
      activeConnections,
      stateFile,
      statePidAlive,
      metaProbe: null,
      manifestProbe: null,
      managedMeta: null,
      conflictReason: null,
    };
  }

  const metaProbe = await httpGet(host, port, META_ENDPOINT);
  const manifestProbe = await httpGet(host, port, '/demos/manifest.json');

  const meta =
    metaProbe.statusCode === 200 && isPreviewStateObject(metaProbe.json)
      ? metaProbe.json
      : null;

  if (meta) {
    const listener = listeners.find((l) => l.pid === meta.pid);
    const repoMatches = safeRealpath(meta.repoRoot) === repoRoot;
    const stateDirMatches = safeRealpath(meta.stateDir) === stateDir;
    const portMatches = meta.port === port;
    const cmdMatches = Boolean(
      listener &&
        listener.command.includes('scripts/preview.ts') &&
        listener.command.includes('serve'),
    );
    const cwdMatches = Boolean(
      listener?.cwd && safeRealpath(listener.cwd) === repoRoot,
    );

    if (listener && repoMatches && stateDirMatches && portMatches && cmdMatches && cwdMatches) {
      return {
        status: 'managed',
        host,
        port,
        url,
        listeners,
        activeConnections,
        stateFile,
        statePidAlive,
        metaProbe,
        manifestProbe,
        managedMeta: meta,
        conflictReason: null,
      };
    }

    const mismatchReasons: string[] = [];
    if (!listener) mismatchReasons.push(`HTTP 声明 PID=${meta.pid} 与端口监听进程不一致`);
    if (!repoMatches) mismatchReasons.push(`归属仓库不一致 (${meta.repoRoot})`);
    if (!stateDirMatches) mismatchReasons.push(`状态目录不一致 (${meta.stateDir})`);
    if (!portMatches) mismatchReasons.push(`端口声明不一致 (${meta.port})`);
    if (!cmdMatches) mismatchReasons.push(`进程命令不匹配 (${listener?.command ?? 'unknown'})`);
    if (!cwdMatches) mismatchReasons.push(`工作目录不匹配 (${listener?.cwd ?? 'unknown'})`);

    return {
      status: 'conflict',
      host,
      port,
      url,
      listeners,
      activeConnections,
      stateFile,
      statePidAlive,
      metaProbe,
      manifestProbe,
      managedMeta: null,
      conflictReason: mismatchReasons.join('；'),
    };
  }

  const primary = listeners[0];
  return {
    status: 'conflict',
    host,
    port,
    url,
    listeners,
    activeConnections,
    stateFile,
    statePidAlive,
    metaProbe,
    manifestProbe,
    managedMeta: null,
    conflictReason: `端口 ${host}:${port} 已被非本工具托管进程占用 (PID=${primary.pid}, CWD=${primary.cwd ?? 'unknown'}, CMD=${primary.command})`,
  };
}

export function formatConflictMessage(info: PortInspection): string {
  const lines = [
    `[冲突保护] 端口 ${info.host}:${info.port} 已被占用且非当前受管实例，已保留现场（严禁自动递增端口或盲杀进程）。`,
    `原因：${info.conflictReason ?? '未知占用'}`,
  ];
  for (const proc of info.listeners) {
    lines.push(
      `  - PID=${proc.pid} PPID=${proc.ppid ?? '?'} PGID=${proc.pgid ?? '?'} TTY=${proc.tty}`,
    );
    lines.push(`    CWD: ${proc.cwd ?? '(unknown)'}`);
    lines.push(`    CMD: ${proc.command}`);
  }
  lines.push(`  - 活动连接数：${info.activeConnections}`);
  if (info.metaProbe) {
    lines.push(
      `  - HTTP ${META_ENDPOINT}: status=${info.metaProbe.statusCode ?? 'unreachable'}${info.metaProbe.error ? ` (${info.metaProbe.error})` : ''}`,
    );
  }
  if (info.manifestProbe && info.manifestProbe.statusCode === 200) {
    const items = (info.manifestProbe.json as { items?: unknown[] } | null)?.items;
    lines.push(
      `  - HTTP /demos/manifest.json: 200 (${Array.isArray(items) ? `${items.length} 条` : 'non-array'})`,
    );
  }
  return lines.join('\n');
}

function gitStdout(repoRoot: string, args: string[]): string {
  return execFileSync('git', args, {
    cwd: repoRoot,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  }).trim();
}

function tryGitStdout(repoRoot: string, args: string[]): string | null {
  try {
    return gitStdout(repoRoot, args);
  } catch {
    return null;
  }
}

export function resolveDefaultMainRef(repoRoot: string): string {
  if (tryGitStdout(repoRoot, ['rev-parse', '--verify', 'refs/remotes/origin/main^{commit}'])) {
    return 'origin/main';
  }
  if (tryGitStdout(repoRoot, ['rev-parse', '--verify', 'refs/heads/main^{commit}'])) {
    return 'main';
  }
  throw new Error('未找到 origin/main 或 main 分支，请使用 --ref <ref> 显式指定已验收提交。');
}

function checkManifestInDir(releaseDir: string): {
  caseCount: number;
  demoCount: number;
  firstVideoUrl: string | null;
  firstPosterUrl: string | null;
} {
  const indexPath = join(releaseDir, 'index.html');
  if (!existsSync(indexPath)) {
    throw new Error(`构建产物缺少 index.html: ${indexPath}`);
  }
  const indexHtml = readFileSync(indexPath, 'utf8');
  if (!indexHtml.includes('<title>')) {
    throw new Error(`index.html 内容异常（缺少 <title>）: ${indexPath}`);
  }

  const manifestPath = join(releaseDir, 'demos', 'manifest.json');
  if (!existsSync(manifestPath)) {
    throw new Error(`构建产物缺少 demos/manifest.json: ${manifestPath}`);
  }
  const manifest = JSON.parse(readFileSync(manifestPath, 'utf8')) as {
    items?: Array<{ id?: string; videoUrl?: string; posterUrl?: string }>;
  };
  if (!Array.isArray(manifest.items) || manifest.items.length === 0) {
    throw new Error(`demos/manifest.json 缺少有效条目: ${manifestPath}`);
  }

  for (const item of manifest.items) {
    if (!item.videoUrl || !item.posterUrl) {
      throw new Error(`demos/manifest.json 条目缺少 videoUrl/posterUrl: ${item.id ?? 'unknown'}`);
    }
    const videoFile = join(releaseDir, item.videoUrl.replace(/^\/+/, ''));
    const posterFile = join(releaseDir, item.posterUrl.replace(/^\/+/, ''));
    if (!existsSync(videoFile) || statSync(videoFile).size === 0) {
      throw new Error(`构建产物缺少或为空的视频文件: ${videoFile}`);
    }
    if (!existsSync(posterFile) || statSync(posterFile).size === 0) {
      throw new Error(`构建产物缺少或为空的封面文件: ${posterFile}`);
    }
  }

  return {
    caseCount: manifest.items.length,
    demoCount: manifest.items.length,
    firstVideoUrl: manifest.items[0]?.videoUrl ?? null,
    firstPosterUrl: manifest.items[0]?.posterUrl ?? null,
  };
}

export async function verifyReleaseDir(repoRoot: string, releaseDir: string): Promise<{
  caseCount: number;
  demoCount: number;
}> {
  const summary = checkManifestInDir(releaseDir);

  // Start an ephemeral loopback preview server on OS-assigned port 0 to verify real HTTP & Range serving
  const probeServer = await preview({
    configFile: false,
    root: repoRoot,
    logLevel: 'silent',
    build: { outDir: releaseDir },
    preview: {
      host: '127.0.0.1',
      port: 0,
      strictPort: false,
      open: false,
    },
  });

  try {
    const addr = probeServer.httpServer.address() as AddressInfo | null;
    if (!addr || typeof addr === 'string') {
      throw new Error('预验证临时预览未能获取监听端口。');
    }
    const probePort = addr.port;

    const homeRes = await httpGet('127.0.0.1', probePort, '/');
    if (homeRes.statusCode !== 200 || !homeRes.bodySnippet.includes('<html')) {
      throw new Error(`预验证首页失败：status=${homeRes.statusCode ?? 'unreachable'}`);
    }

    const manifestRes = await httpGet('127.0.0.1', probePort, '/demos/manifest.json');
    const items = (manifestRes.json as { items?: unknown[] } | null)?.items;
    if (manifestRes.statusCode !== 200 || !Array.isArray(items) || items.length !== summary.demoCount) {
      throw new Error(
        `预验证清单失败：status=${manifestRes.statusCode ?? 'unreachable'}, items=${Array.isArray(items) ? items.length : 'invalid'}`,
      );
    }

    if (summary.firstVideoUrl) {
      const mp4Res = await httpGet('127.0.0.1', probePort, summary.firstVideoUrl, {
        Range: 'bytes=0-1023',
      });
      if (
        (mp4Res.statusCode !== 206 && mp4Res.statusCode !== 200) ||
        !mp4Res.contentType.includes('video/mp4')
      ) {
        throw new Error(
          `预验证 MP4 失败 (${summary.firstVideoUrl})：status=${mp4Res.statusCode ?? 'unreachable'}, type=${mp4Res.contentType}`,
        );
      }
    }

    if (summary.firstPosterUrl) {
      const posterRes = await httpGet('127.0.0.1', probePort, summary.firstPosterUrl);
      if (posterRes.statusCode !== 200) {
        throw new Error(
          `预验证封面失败 (${summary.firstPosterUrl})：status=${posterRes.statusCode ?? 'unreachable'}`,
        );
      }
    }
  } finally {
    await closePreviewServerGracefully(probeServer);
  }

  return { caseCount: summary.caseCount, demoCount: summary.demoCount };
}

export async function buildAndVerifyRelease(opts: {
  repoRoot: string;
  stateDir: string;
  ref?: string;
  fromWorkdir?: boolean;
  shouldFetch?: boolean;
}): Promise<{ releaseDir: string; meta: ReleaseMetadata }> {
  const repoRoot = safeRealpath(opts.repoRoot);
  const stateDir = resolve(opts.stateDir);
  mkdirSync(join(stateDir, 'releases'), { recursive: true });

  const nodeModulesDir = join(repoRoot, 'node_modules');
  if (!existsSync(nodeModulesDir)) {
    throw new Error(`缺少依赖目录 ${nodeModulesDir}，请先在服务工作树运行 npm ci 或 npm install。`);
  }

  let buildCwd = repoRoot;
  let tmpBuildDir: string | null = null;
  let sha: string;
  let targetRef: string;
  let commitSubject: string;
  let sourceMode: 'git-ref' | 'workdir' = 'git-ref';

  if (opts.fromWorkdir) {
    sourceMode = 'workdir';
    sha = tryGitStdout(repoRoot, ['rev-parse', 'HEAD']) ?? 'workdir';
    const dirty = tryGitStdout(repoRoot, ['status', '--porcelain']) ?? '';
    if (dirty.length > 0) sha = `${sha}-dirty`;
    targetRef = tryGitStdout(repoRoot, ['rev-parse', '--abbrev-ref', 'HEAD']) ?? 'workdir';
    commitSubject = tryGitStdout(repoRoot, ['log', '-1', '--pretty=%s']) ?? 'workdir';
  } else {
    if (opts.shouldFetch !== false && tryGitStdout(repoRoot, ['remote', 'get-url', 'origin'])) {
      const fetchRes = spawnSync('git', ['fetch', '--quiet', 'origin', 'main'], {
        cwd: repoRoot,
        encoding: 'utf8',
      });
      if (fetchRes.status !== 0) {
        throw new Error(`git fetch origin main 失败：${fetchRes.stderr.trim() || fetchRes.stdout.trim()}`);
      }
    }
    targetRef = opts.ref ?? resolveDefaultMainRef(repoRoot);
    sha = gitStdout(repoRoot, ['rev-parse', '--verify', `${targetRef}^{commit}`]);
    commitSubject = gitStdout(repoRoot, ['show', '-s', '--format=%s', sha]);

    tmpBuildDir = join(stateDir, `.tmp-src-${sha.slice(0, 7)}-${process.pid}-${Date.now()}`);
    mkdirSync(tmpBuildDir, { recursive: true });

    const archive = spawnSync('git', ['archive', '--format=tar', sha], {
      cwd: repoRoot,
      maxBuffer: 256 * 1024 * 1024,
    });
    if (archive.status !== 0) {
      rmSync(tmpBuildDir, { recursive: true, force: true });
      throw new Error(`git archive ${sha} 失败：${archive.stderr.toString('utf8')}`);
    }
    const untar = spawnSync('tar', ['-xf', '-', '-C', tmpBuildDir], {
      input: archive.stdout,
    });
    if (untar.status !== 0) {
      rmSync(tmpBuildDir, { recursive: true, force: true });
      throw new Error(`解压源码快照失败：${untar.stderr.toString('utf8')}`);
    }

    const repoLock = join(repoRoot, 'package-lock.json');
    const snapLock = join(tmpBuildDir, 'package-lock.json');
    if (existsSync(repoLock) && existsSync(snapLock)) {
      if (readFileSync(repoLock, 'utf8') !== readFileSync(snapLock, 'utf8')) {
        rmSync(tmpBuildDir, { recursive: true, force: true });
        throw new Error(
          `目标提交 ${sha.slice(0, 7)} 的 package-lock.json 与当前工作树依赖不一致，请先同步工作树并运行 npm ci。`,
        );
      }
    }

    symlinkSync(nodeModulesDir, join(tmpBuildDir, 'node_modules'));
    buildCwd = tmpBuildDir;
  }

  const stamp = new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14);
  const shortSha = sha.replace(/[^a-zA-Z0-9]/g, '').slice(0, 8);
  const releaseId = `${shortSha}-${stamp}-${Math.random().toString(36).slice(2, 6)}`;
  const stagedDir = join(stateDir, 'releases', releaseId);

  try {
    const tscBin = join(nodeModulesDir, '.bin', 'tsc');
    const viteBin = join(nodeModulesDir, '.bin', 'vite');

    const tscRes = spawnSync(tscBin, ['--noEmit'], {
      cwd: buildCwd,
      encoding: 'utf8',
    });
    if (tscRes.status !== 0) {
      throw new Error(`类型检查失败:\n${tscRes.stdout}\n${tscRes.stderr}`);
    }

    const buildRes = spawnSync(
      viteBin,
      ['build', '--outDir', stagedDir, '--emptyOutDir'],
      {
        cwd: buildCwd,
        encoding: 'utf8',
      },
    );
    if (buildRes.status !== 0) {
      throw new Error(`Vite 构建失败:\n${buildRes.stdout}\n${buildRes.stderr}`);
    }

    const builtAt = new Date().toISOString();
    const verified = await verifyReleaseDir(repoRoot, stagedDir);
    const meta: ReleaseMetadata = {
      id: releaseId,
      sha,
      ref: targetRef,
      commitSubject,
      builtAt,
      verifiedAt: new Date().toISOString(),
      caseCount: verified.caseCount,
      demoCount: verified.demoCount,
      sourceMode,
    };
    writeJsonAtomic(join(stagedDir, 'release.json'), meta);
    return { releaseDir: safeRealpath(stagedDir), meta };
  } catch (err) {
    rmSync(stagedDir, { recursive: true, force: true });
    throw err;
  } finally {
    if (tmpBuildDir) {
      rmSync(tmpBuildDir, { recursive: true, force: true });
    }
  }
}

export function promoteRelease(stateDir: string, releaseDir: string): {
  current: string;
  previous: string | null;
} {
  const absStateDir = resolve(stateDir);
  const currentLink = join(absStateDir, 'current');
  const previousLink = join(absStateDir, 'previous');
  const prevTarget = readSymlinkReleaseDir(currentLink);
  const newTarget = safeRealpath(releaseDir);

  if (prevTarget && prevTarget !== newTarget) {
    updateSymlinkAtomic(previousLink, prevTarget);
  }
  updateSymlinkAtomic(currentLink, newTarget);
  return {
    current: newTarget,
    previous: readSymlinkReleaseDir(previousLink),
  };
}

export function pruneOldReleases(stateDir: string): void {
  const releasesDir = join(stateDir, 'releases');
  if (!existsSync(releasesDir)) return;
  const keep = new Set<string>();
  const current = readSymlinkReleaseDir(join(stateDir, 'current'));
  const previous = readSymlinkReleaseDir(join(stateDir, 'previous'));
  if (current) keep.add(basename(current));
  if (previous) keep.add(basename(previous));

  const entries = readdirSync(releasesDir)
    .map((name) => {
      const full = join(releasesDir, name);
      try {
        return { name, full, mtimeMs: statSync(full).mtimeMs };
      } catch {
        return null;
      }
    })
    .filter((entry): entry is { name: string; full: string; mtimeMs: number } => entry !== null)
    .sort((a, b) => b.mtimeMs - a.mtimeMs);

  for (const entry of entries.slice(0, KEEP_RELEASES)) {
    keep.add(entry.name);
  }
  for (const entry of entries) {
    if (!keep.has(entry.name)) {
      rmSync(entry.full, { recursive: true, force: true });
    }
  }
}

function createMetaPlugin(getState: () => PreviewState): Plugin {
  return {
    name: 'vibe-motion-preview-meta',
    configurePreviewServer(server) {
      server.middlewares.use((req, res, next) => {
        const reqPath = (req.url ?? '').split('?')[0];
        if (reqPath !== META_ENDPOINT) {
          next();
          return;
        }
        const payload = JSON.stringify(getState(), null, 2);
        res.statusCode = 200;
        res.setHeader('Content-Type', 'application/json; charset=utf-8');
        res.setHeader('Cache-Control', 'no-store');
        res.end(payload);
      });
    },
  };
}

async function closePreviewServerGracefully(server: PreviewServer): Promise<void> {
  const httpServer = server.httpServer as PreviewServer['httpServer'] & {
    closeIdleConnections?: () => void;
    closeAllConnections?: () => void;
  };
  httpServer.closeIdleConnections?.();
  const forceTimer = setTimeout(() => {
    httpServer.closeAllConnections?.();
  }, 300);
  forceTimer.unref();
  try {
    await server.close();
  } finally {
    clearTimeout(forceTimer);
  }
}

async function sleep(ms: number): Promise<void> {
  await new Promise((r) => setTimeout(r, ms));
}

async function runServe(opts: PreviewOptions): Promise<void> {
  const host = assertLoopbackHost(opts.host);
  const port = assertValidPort(opts.port);
  const repoRoot = safeRealpath(opts.repoRoot);
  const stateDir = resolve(opts.stateDir);
  mkdirSync(stateDir, { recursive: true });

  const inspection = await inspectPort({ host, port, repoRoot, stateDir });
  if (inspection.status === 'conflict') {
    console.error(formatConflictMessage(inspection));
    process.exitCode = 1;
    return;
  }
  if (inspection.status === 'managed' && inspection.managedMeta) {
    console.log(
      `[preview] 已在 ${inspection.url} 运行受管实例 (PID=${inspection.managedMeta.pid}, release=${inspection.managedMeta.releaseId}, sha=${inspection.managedMeta.sha.slice(0, 7)})，直接复用。`,
    );
    return;
  }

  let activeReleaseDir = readSymlinkReleaseDir(join(stateDir, 'current'));
  if (!activeReleaseDir) {
    throw new Error(
      `未找到已验收构建产物 (${join(stateDir, 'current')})，请先运行 npm run preview:update 或 npm run preview:start。`,
    );
  }

  const startedAt = new Date().toISOString();
  const makeState = (releaseDir: string, reloadedAt: string): PreviewState => {
    const relMeta = readReleaseMeta(releaseDir);
    return {
      service: SERVICE_ID,
      repoRoot,
      stateDir: safeRealpath(stateDir),
      host,
      port,
      pid: process.pid,
      releaseId: relMeta?.id ?? basename(releaseDir),
      releaseDir: safeRealpath(releaseDir),
      sha: relMeta?.sha ?? 'unknown',
      ref: relMeta?.ref ?? 'unknown',
      commitSubject: relMeta?.commitSubject ?? '',
      caseCount: relMeta?.caseCount ?? 0,
      demoCount: relMeta?.demoCount ?? 0,
      startedAt,
      reloadedAt,
    };
  };

  let currentState = makeState(activeReleaseDir, startedAt);
  let activeServer: PreviewServer | null = null;
  let reloading = false;
  let shuttingDown = false;

  const effectiveLocalStoreDir = opts.localStoreDir ?? resolveLocalStoreDir();
  const startViteForRelease = async (releaseDir: string): Promise<PreviewServer> => {
    return preview({
      configFile: false,
      root: repoRoot,
      logLevel: 'warn',
      build: { outDir: releaseDir },
      preview: {
        host,
        port,
        strictPort: true,
        open: false,
      },
      plugins: [
        createMetaPlugin(() => currentState),
        createLocalLibraryPlugin({
          getLocalStoreDir: () => effectiveLocalStoreDir,
          getBaseCaseCount: () => currentState.caseCount || 25,
        }),
      ],
    });
  };

  activeServer = await startViteForRelease(activeReleaseDir);
  writeJsonAtomic(stateFilePath(stateDir), currentState);
  console.log(
    `[preview] serving http://${host}:${port}/ (PID=${process.pid}, release=${currentState.releaseId}, sha=${currentState.sha.slice(0, 7)}, cases=${currentState.caseCount})`,
  );

  const shutdown = async (signal: string): Promise<void> => {
    if (shuttingDown) return;
    shuttingDown = true;
    console.log(`[preview] received ${signal}, shutting down http://${host}:${port}/ ...`);
    try {
      if (activeServer) {
        await closePreviewServerGracefully(activeServer);
        activeServer = null;
      }
    } finally {
      const saved = readStateFile(stateDir);
      if (saved && saved.pid === process.pid && existsSync(stateFilePath(stateDir))) {
        try {
          unlinkSync(stateFilePath(stateDir));
        } catch {
          // ignore cleanup race
        }
      }
    }
    process.exit(0);
  };

  const handleReload = async (): Promise<void> => {
    if (reloading || shuttingDown) return;
    reloading = true;
    const prevReleaseDir = activeReleaseDir!;
    const prevState = currentState;
    try {
      const nextReleaseDir = readSymlinkReleaseDir(join(stateDir, 'current'));
      if (!nextReleaseDir) {
        console.error('[preview] reload skipped: current symlink missing');
        return;
      }
      const nextState = makeState(nextReleaseDir, new Date().toISOString());
      console.log(
        `[preview] reloading http://${host}:${port}/ : ${prevState.releaseId} (${prevState.sha.slice(0, 7)}) -> ${nextState.releaseId} (${nextState.sha.slice(0, 7)})`,
      );
      if (activeServer) {
        await closePreviewServerGracefully(activeServer);
        activeServer = null;
      }
      currentState = nextState;
      activeReleaseDir = nextReleaseDir;
      try {
        activeServer = await startViteForRelease(nextReleaseDir);
        writeJsonAtomic(stateFilePath(stateDir), currentState);
        console.log(
          `[preview] reloaded http://${host}:${port}/ (release=${currentState.releaseId}, sha=${currentState.sha.slice(0, 7)}, cases=${currentState.caseCount})`,
        );
      } catch (switchErr) {
        console.error(
          `[preview] reload failed (${switchErr instanceof Error ? switchErr.message : String(switchErr)}), restoring ${prevState.releaseId} ...`,
        );
        currentState = { ...prevState, reloadedAt: new Date().toISOString() };
        activeReleaseDir = prevReleaseDir;
        activeServer = await startViteForRelease(prevReleaseDir);
        writeJsonAtomic(stateFilePath(stateDir), currentState);
      }
    } finally {
      reloading = false;
    }
  };

  process.on('SIGINT', () => void shutdown('SIGINT'));
  process.on('SIGTERM', () => void shutdown('SIGTERM'));
  process.on('SIGHUP', () => void handleReload());

  // Keep process alive cleanly until signal
  await new Promise(() => {});
}

export async function runStart(opts: PreviewOptions): Promise<void> {
  const host = assertLoopbackHost(opts.host);
  const port = assertValidPort(opts.port);
  const repoRoot = safeRealpath(opts.repoRoot);
  const stateDir = resolve(opts.stateDir);
  mkdirSync(stateDir, { recursive: true });

  const inspection = await inspectPort({ host, port, repoRoot, stateDir });
  if (inspection.status === 'conflict') {
    console.error(formatConflictMessage(inspection));
    process.exitCode = 1;
    return;
  }
  if (inspection.status === 'managed' && inspection.managedMeta) {
    console.log(
      `[start] 复用已有受管实例：${inspection.url} (PID=${inspection.managedMeta.pid}, release=${inspection.managedMeta.releaseId}, sha=${inspection.managedMeta.sha.slice(0, 7)}, cases=${inspection.managedMeta.caseCount})`,
    );
    return;
  }

  // Clean stale state file if port is free
  if (inspection.stateFile && !inspection.statePidAlive && existsSync(stateFilePath(stateDir))) {
    unlinkSync(stateFilePath(stateDir));
  }

  if (!readSymlinkReleaseDir(join(stateDir, 'current'))) {
    console.log('[start] 尚无已验收版本，先准备并验证构建...');
    const built = await buildAndVerifyRelease({
      repoRoot,
      stateDir,
      ref: opts.ref,
      fromWorkdir: opts.fromWorkdir,
      shouldFetch: opts.shouldFetch,
    });
    promoteRelease(stateDir, built.releaseDir);
    pruneOldReleases(stateDir);
  }

  const logPath = join(stateDir, 'server.log');
  const logFd = openSync(logPath, 'a');
  const scriptPath = fileURLToPath(import.meta.url);
  const childArgs = [
    scriptPath,
    'serve',
    '--host',
    host,
    '--port',
    String(port),
    '--state-dir',
    stateDir,
  ];
  if (opts.localStoreDir) {
    childArgs.push('--local-store', opts.localStoreDir);
  }
  const child = spawn(
    process.execPath,
    childArgs,
    {
      cwd: repoRoot,
      detached: true,
      stdio: ['ignore', logFd, logFd],
    },
  );
  child.unref();

  const deadline = Date.now() + 10_000;
  while (Date.now() < deadline) {
    await sleep(150);
    if (!isPidAlive(child.pid ?? -1)) {
      const tail = existsSync(logPath) ? readFileSync(logPath, 'utf8').slice(-800) : '';
      throw new Error(`预览进程启动后提前退出。\n最近日志：\n${tail}`);
    }
    const check = await inspectPort({ host, port, repoRoot, stateDir });
    if (check.status === 'managed' && check.managedMeta && check.managedMeta.pid === child.pid) {
      console.log(
        `[start] 已启动受管预览：${check.url} (PID=${check.managedMeta.pid}, release=${check.managedMeta.releaseId}, sha=${check.managedMeta.sha.slice(0, 7)}, cases=${check.managedMeta.caseCount})`,
      );
      return;
    }
  }
  throw new Error(`等待 ${host}:${port} 就绪超时（10s），请检查 ${logPath}。`);
}

export async function runStop(opts: PreviewOptions): Promise<void> {
  const host = assertLoopbackHost(opts.host);
  const port = assertValidPort(opts.port);
  const repoRoot = safeRealpath(opts.repoRoot);
  const stateDir = resolve(opts.stateDir);

  const inspection = await inspectPort({ host, port, repoRoot, stateDir });
  if (inspection.status === 'conflict') {
    console.error(formatConflictMessage(inspection));
    console.error('[stop] 身份核对未通过，已拒绝停止外部或不明进程。');
    process.exitCode = 1;
    return;
  }
  if (inspection.status === 'free') {
    if (inspection.stateFile && !inspection.statePidAlive && existsSync(stateFilePath(stateDir))) {
      unlinkSync(stateFilePath(stateDir));
    }
    console.log(`[stop] ${inspection.url} 当前无受管实例运行。`);
    return;
  }

  const targetPid = inspection.managedMeta!.pid;
  const childPids = listChildPids(targetPid);
  process.kill(targetPid, 'SIGTERM');

  const deadline = Date.now() + 6000;
  while (Date.now() < deadline) {
    await sleep(100);
    const mainAlive = isPidAlive(targetPid);
    const aliveChildren = childPids.filter((p) => isPidAlive(p));
    const remainingListeners = findPortListeners(port);
    if (!mainAlive && aliveChildren.length === 0 && remainingListeners.length === 0) {
      const saved = readStateFile(stateDir);
      if (saved && saved.pid === targetPid && existsSync(stateFilePath(stateDir))) {
        unlinkSync(stateFilePath(stateDir));
      }
      console.log(
        `[stop] 已优雅停止受管预览 ${inspection.url} (PID=${targetPid} 及子进程已退出，端口已释放)。`,
      );
      return;
    }
  }

  const stillListeners = findPortListeners(port).map((l) => l.pid);
  throw new Error(
    `优雅停止超时：PID=${targetPid} (alive=${isPidAlive(targetPid)}), 剩余监听 PID=${stillListeners.join(',') || 'none'}。未执行强杀，请人工核对。`,
  );
}

export async function runRestart(opts: PreviewOptions): Promise<void> {
  const inspection = await inspectPort(opts);
  if (inspection.status === 'conflict') {
    console.error(formatConflictMessage(inspection));
    process.exitCode = 1;
    return;
  }
  if (inspection.status === 'managed') {
    await runStop(opts);
    if (process.exitCode && process.exitCode !== 0) return;
  }
  await runStart(opts);
}

async function waitForReloadedRelease(
  opts: { host: string; port: number; repoRoot: string; stateDir: string },
  expectedReleaseId: string,
  timeoutMs = 8000,
): Promise<PreviewState | null> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    await sleep(120);
    const probe = await inspectPort(opts);
    if (
      probe.status === 'managed' &&
      probe.managedMeta &&
      probe.managedMeta.releaseId === expectedReleaseId &&
      probe.manifestProbe?.statusCode === 200
    ) {
      return probe.managedMeta;
    }
  }
  return null;
}

export async function runUpdate(opts: PreviewOptions): Promise<void> {
  const host = assertLoopbackHost(opts.host);
  const port = assertValidPort(opts.port);
  const repoRoot = safeRealpath(opts.repoRoot);
  const stateDir = resolve(opts.stateDir);
  mkdirSync(stateDir, { recursive: true });

  // 1. Check for port conflict BEFORE switching
  const preCheck = await inspectPort({ host, port, repoRoot, stateDir });
  if (preCheck.status === 'conflict') {
    console.error(formatConflictMessage(preCheck));
    console.error('[update] 目标端口被非受管进程占用，中止更新并保留现场。');
    process.exitCode = 1;
    return;
  }

  // 2. Stage, build, and verify new release WITHOUT touching the live service
  console.log('[update] 正在独立准备并验证新构建（期间不影响线上本地预览）...');
  const built = await buildAndVerifyRelease({
    repoRoot,
    stateDir,
    ref: opts.ref,
    fromWorkdir: opts.fromWorkdir,
    shouldFetch: opts.shouldFetch,
  });
  console.log(
    `[update] 新构建预验证通过：release=${built.meta.id}, ref=${built.meta.ref}, sha=${built.meta.sha.slice(0, 7)}, cases=${built.meta.caseCount}`,
  );

  // 3. Re-check port before atomic promotion
  const midCheck = await inspectPort({ host, port, repoRoot, stateDir });
  if (midCheck.status === 'conflict') {
    console.error(formatConflictMessage(midCheck));
    process.exitCode = 1;
    return;
  }

  const promoted = promoteRelease(stateDir, built.releaseDir);

  if (midCheck.status === 'managed' && midCheck.managedMeta) {
    const pid = midCheck.managedMeta.pid;
    process.kill(pid, 'SIGHUP');
    const verified = await waitForReloadedRelease(
      { host, port, repoRoot, stateDir },
      built.meta.id,
    );
    if (!verified) {
      if (promoted.previous) {
        console.error('[update] 热切换校验失败，正在自动回滚到上一可用版本...');
        updateSymlinkAtomic(join(stateDir, 'current'), promoted.previous);
        if (isPidAlive(pid)) {
          process.kill(pid, 'SIGHUP');
        }
      }
      throw new Error(`切换到新版本 ${built.meta.id} 失败，已尝试恢复上一版本。`);
    }
    pruneOldReleases(stateDir);
    console.log(
      `[update] 已平滑切换到新版本：http://${host}:${port}/ (PID=${verified.pid}, release=${verified.releaseId}, sha=${verified.sha.slice(0, 7)}, cases=${verified.caseCount})`,
    );
    return;
  }

  pruneOldReleases(stateDir);
  if (opts.noStart) {
    console.log(
      `[update] 新版本已就绪（--no-start 未拉起服务）：release=${built.meta.id}, sha=${built.meta.sha.slice(0, 7)}`,
    );
    return;
  }
  await runStart({ ...opts, host, port, repoRoot, stateDir });
}

export async function runRollback(opts: PreviewOptions): Promise<void> {
  const host = assertLoopbackHost(opts.host);
  const port = assertValidPort(opts.port);
  const repoRoot = safeRealpath(opts.repoRoot);
  const stateDir = resolve(opts.stateDir);

  const currentDir = readSymlinkReleaseDir(join(stateDir, 'current'));
  const previousDir = readSymlinkReleaseDir(join(stateDir, 'previous'));
  if (!previousDir) {
    throw new Error('没有可恢复的上一版本（.preview/previous 不存在）。');
  }
  const prevMeta = readReleaseMeta(previousDir);
  if (!prevMeta) {
    throw new Error(`上一版本元数据缺失：${previousDir}`);
  }

  const check = await inspectPort({ host, port, repoRoot, stateDir });
  if (check.status === 'conflict') {
    console.error(formatConflictMessage(check));
    process.exitCode = 1;
    return;
  }

  // Swap current <-> previous
  updateSymlinkAtomic(join(stateDir, 'current'), previousDir);
  if (currentDir && currentDir !== previousDir) {
    updateSymlinkAtomic(join(stateDir, 'previous'), currentDir);
  }

  if (check.status === 'managed' && check.managedMeta) {
    process.kill(check.managedMeta.pid, 'SIGHUP');
    const verified = await waitForReloadedRelease(
      { host, port, repoRoot, stateDir },
      prevMeta.id,
    );
    if (!verified) {
      throw new Error(`回滚后等待版本 ${prevMeta.id} 就绪超时。`);
    }
    console.log(
      `[rollback] 已恢复到上一可用版本：http://${host}:${port}/ (PID=${verified.pid}, release=${verified.releaseId}, sha=${verified.sha.slice(0, 7)}, cases=${verified.caseCount})`,
    );
    return;
  }

  console.log(
    `[rollback] 已将当前版本指针恢复到 ${prevMeta.id} (sha=${prevMeta.sha.slice(0, 7)}, cases=${prevMeta.caseCount})；服务当前未运行。`,
  );
}

export async function runStatus(opts: PreviewOptions): Promise<void> {
  const host = assertLoopbackHost(opts.host);
  const port = assertValidPort(opts.port);
  const repoRoot = safeRealpath(opts.repoRoot);
  const stateDir = resolve(opts.stateDir);

  const inspection = await inspectPort({ host, port, repoRoot, stateDir });
  const currentDir = readSymlinkReleaseDir(join(stateDir, 'current'));
  const previousDir = readSymlinkReleaseDir(join(stateDir, 'previous'));
  const currentRelease = currentDir ? readReleaseMeta(currentDir) : null;
  const previousRelease = previousDir ? readReleaseMeta(previousDir) : null;
  const mainSha = tryGitStdout(repoRoot, ['rev-parse', 'main']);
  const originMainSha = tryGitStdout(repoRoot, ['rev-parse', 'origin/main']);
  const manifestItems = (inspection.manifestProbe?.json as { items?: unknown[] } | null)?.items;
  const liveCaseCount = Array.isArray(manifestItems) ? manifestItems.length : null;

  const summary = {
    url: inspection.url,
    status: inspection.status,
    activeConnections: inspection.activeConnections,
    listeners: inspection.listeners,
    managed: inspection.managedMeta,
    liveCaseCount,
    conflictReason: inspection.conflictReason,
    currentRelease,
    previousRelease,
    git: {
      mainSha,
      originMainSha,
      upToDateWithOriginMain: Boolean(
        inspection.managedMeta && originMainSha && inspection.managedMeta.sha === originMainSha,
      ),
    },
  };

  if (opts.json) {
    console.log(JSON.stringify(summary, null, 2));
    if (inspection.status === 'conflict') process.exitCode = 2;
    return;
  }

  console.log(`入口地址：${summary.url}`);
  console.log(`运行状态：${summary.status}`);
  if (inspection.status === 'managed' && inspection.managedMeta) {
    const m = inspection.managedMeta;
    console.log(`服务进程：PID=${m.pid}（活动连接 ${inspection.activeConnections}）`);
    console.log(`当前版本：release=${m.releaseId} sha=${m.sha.slice(0, 7)} ref=${m.ref} cases=${liveCaseCount ?? m.caseCount}`);
    console.log(`启动时间：${m.startedAt}（最近切换 ${m.reloadedAt}）`);
  } else if (inspection.status === 'conflict') {
    console.log(formatConflictMessage(inspection));
    process.exitCode = 2;
  } else {
    console.log('服务进程：未运行');
  }
  if (currentRelease) {
    console.log(`本地已备当前版：${currentRelease.id} (${currentRelease.sha.slice(0, 7)}, ${currentRelease.caseCount} 条)`);
  }
  if (previousRelease) {
    console.log(`可回滚上一版：${previousRelease.id} (${previousRelease.sha.slice(0, 7)}, ${previousRelease.caseCount} 条)`);
  }
  if (originMainSha || mainSha) {
    console.log(
      `主分支参考：main=${mainSha?.slice(0, 7) ?? 'n/a'} origin/main=${originMainSha?.slice(0, 7) ?? 'n/a'}`,
    );
  }
}

function parseCliArgs(argv: string[]): { command: string; opts: PreviewOptions } {
  const command = argv[0] ?? 'status';
  const rest = argv.slice(1);
  const getFlag = (name: string): string | undefined => {
    const idx = rest.indexOf(`--${name}`);
    if (idx >= 0 && idx + 1 < rest.length) return rest[idx + 1];
    return undefined;
  };
  const hasFlag = (name: string): boolean => rest.includes(`--${name}`);

  const repoRoot = resolve(getFlag('repo-root') ?? process.cwd());
  const host = assertLoopbackHost(getFlag('host') ?? DEFAULT_HOST);
  const port = assertValidPort(Number(getFlag('port') ?? DEFAULT_PORT));
  const stateDir = resolve(repoRoot, getFlag('state-dir') ?? DEFAULT_STATE_DIR);
  const localStoreFlag = getFlag('local-store');

  return {
    command,
    opts: {
      host,
      port,
      repoRoot,
      stateDir,
      localStoreDir: localStoreFlag ? resolve(localStoreFlag) : undefined,
      ref: getFlag('ref'),
      fromWorkdir: hasFlag('from-workdir'),
      shouldFetch: !hasFlag('no-fetch'),
      noStart: hasFlag('no-start'),
      json: hasFlag('json'),
    },
  };
}

function printHelp(): void {
  console.log(`vibe-motion 本地预览管理工具（固定回环入口 http://127.0.0.1:4181/）

用法：
  node scripts/preview.ts <command> [options]

命令：
  status     查看 4181 监听状态、进程归属、活动连接、当前与可回滚版本
  serve      前台运行预览服务（用于专管 Orca --keep-open 终端，支持 SIGHUP 平滑切换）
  start      幂等启动（已运行同实例则复用，冲突时报错并保留现场）
  stop       核验服务身份后优雅停止并确认进程与端口释放
  restart    核验身份后优雅重启
  update     基于已验收主分支独立构建并预验证，通过后再平滑切换（失败自动保留/回滚）
  rollback   回滚到上一可用版本并校验恢复

常用选项：
  --host <127.0.0.1>     仅允许回环地址（默认 127.0.0.1）
  --port <4181>          严格指定端口，冲突不递增（默认 4181）
  --state-dir <.preview> 运行态与构建快照目录（默认 .preview，已 gitignore）
  --ref <ref>            update/start 构建源 Git ref（默认 origin/main 或 main）
  --no-fetch             update 时跳过 git fetch origin main
  --from-workdir         仅用于本地隔离测试：从当前工作区构建
  --no-start             update 时仅备好并切换版本指针，不自动拉起服务
  --json                 status 输出 JSON`);
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const argv = process.argv.slice(2);
  if (argv.includes('--help') || argv.includes('-h')) {
    printHelp();
  } else {
    const { command, opts } = parseCliArgs(argv);
    const run = async () => {
      switch (command) {
        case 'status':
          await runStatus(opts);
          break;
        case 'serve':
          await runServe(opts);
          break;
        case 'start':
          await runStart(opts);
          break;
        case 'stop':
          await runStop(opts);
          break;
        case 'restart':
          await runRestart(opts);
          break;
        case 'update':
          await runUpdate(opts);
          break;
        case 'rollback':
          await runRollback(opts);
          break;
        default:
          throw new Error(`未知命令 "${command}"，请运行 --help 查看用法。`);
      }
    };
    run().catch((err) => {
      console.error(`[preview] ${err instanceof Error ? err.message : String(err)}`);
      process.exitCode = 1;
    });
  }
}
