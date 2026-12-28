import { spawnSync } from 'node:child_process';
import {
  cpSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmdirSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { request as httpRequest } from 'node:http';
import { basename, dirname, join, relative, resolve } from 'node:path';
import {
  computePackageContentSnapshot,
  ingestPackageToLocalStore,
  isValidRecordId,
  readDeliveryState,
  resolveLocalStoreDir,
  verifyLocalStorePackage,
  writeDeliveryState,
} from './local-store.mjs';
import { extractVariableNames } from './motion-schema.mjs';
import { runOrcaHandoff } from './orca.mjs';

export const DEFAULT_PREVIEW_URL = 'http://127.0.0.1:4181';
const ALLOWED_LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost', '::1', '[::1]']);

export function assertLoopbackPreviewUrl(rawUrl = DEFAULT_PREVIEW_URL) {
  let parsed;
  try {
    parsed = new URL(String(rawUrl || DEFAULT_PREVIEW_URL));
  } catch {
    throw new Error(`无效的预览地址：${String(rawUrl)}`);
  }
  if (parsed.protocol !== 'http:') {
    throw new Error(`仅允许本地 http 回环预览地址，拒绝：${parsed.protocol}`);
  }
  if (!ALLOWED_LOOPBACK_HOSTS.has(parsed.hostname)) {
    throw new Error(`拒绝访问非回环地址 "${parsed.hostname}"，仅允许 127.0.0.1 / localhost / ::1`);
  }
  const port = parsed.port ? Number(parsed.port) : 80;
  return {
    origin: `${parsed.protocol}//${parsed.hostname}:${port}`,
    hostname: parsed.hostname.replace(/^\[|\]$/g, ''),
    port,
  };
}

function httpGetLoopback({ hostname, port, path, headers = {}, timeoutMs = 4000 }) {
  return new Promise((resolvePromise) => {
    const req = httpRequest(
      {
        hostname,
        port,
        path,
        method: 'GET',
        headers: { Connection: 'close', ...headers },
        timeout: timeoutMs,
      },
      (res) => {
        const chunks = [];
        let total = 0;
        const limit = 2 * 1024 * 1024;
        res.on('data', (chunk) => {
          if (total < limit) {
            chunks.push(chunk.subarray(0, limit - total));
            total += chunk.length;
          }
        });
        res.on('end', () => {
          const buf = Buffer.concat(chunks);
          const contentType = String(res.headers['content-type'] ?? '');
          const isBinary = contentType.includes('video/') || contentType.includes('image/');
          const text = isBinary ? '' : buf.toString('utf8');
          let json = null;
          if (!isBinary && (contentType.includes('application/json') || text.trim().startsWith('{'))) {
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
            contentRange: String(res.headers['content-range'] ?? ''),
            byteLength: buf.length,
            text,
            json,
          });
        });
      },
    );
    req.on('timeout', () => req.destroy(new Error(`HTTP timeout after ${timeoutMs}ms`)));
    req.on('error', (err) => {
      resolvePromise({
        reachable: false,
        statusCode: null,
        contentType: '',
        contentRange: '',
        byteLength: 0,
        text: '',
        json: null,
        error: err.message,
      });
    });
    req.end();
  });
}

/**
 * 严格核验正式本地预览服务（默认 127.0.0.1:4181）：
 * 1. 确认目标为受管 vibe-motion-local-preview 服务（/__preview_meta.json）；
 * 2. 确认门户首页可达；
 * 3. 确认 /__local_library/cases.json 可查到确切 id 且 contentSha256 / clipSha256 严格一致（不凭旧版同名条目）；
 * 4. 确认可读取匹配提示词模板与全部变量；
 * 5. 确认视频可 Range 播放（206/200 video/mp4）且封面可达（200 image/*）。
 */
export async function verifyLivePreview({
  id,
  previewUrl = DEFAULT_PREVIEW_URL,
  expectedContentSha256 = null,
  expectedClipSha256 = null,
  expectedTemplate = null,
  expectedVariableNames = [],
}) {
  if (!isValidRecordId(id)) {
    return { ok: false, status: 'failed-invalid-id', reason: `非法记录 ID：${String(id)}` };
  }
  const target = assertLoopbackPreviewUrl(previewUrl);
  const deepLink = `${target.origin}/#/case/${encodeURIComponent(id)}`;

  const metaRes = await httpGetLoopback({ ...target, path: '/__preview_meta.json' });
  if (!metaRes.reachable) {
    return {
      ok: false,
      status: 'failed-unreachable',
      previewUrl: target.origin,
      deepLink,
      reason: `本地预览服务 ${target.origin} 不可达：${metaRes.error || 'connection refused'}`,
    };
  }
  if (metaRes.statusCode !== 200 || metaRes.json?.service !== 'vibe-motion-local-preview') {
    return {
      ok: false,
      status: 'failed-wrong-service',
      previewUrl: target.origin,
      deepLink,
      reason: `目标端口 ${target.origin} 不是受管的 vibe-motion-local-preview 服务（status=${metaRes.statusCode}）`,
    };
  }

  const homeRes = await httpGetLoopback({ ...target, path: '/' });
  if (!homeRes.reachable || homeRes.statusCode !== 200 || !homeRes.text.includes('<html')) {
    return {
      ok: false,
      status: 'failed-home',
      previewUrl: target.origin,
      deepLink,
      serviceSha: metaRes.json.sha,
      releaseId: metaRes.json.releaseId,
      reason: `本地预览首页返回异常（status=${homeRes.statusCode ?? 'unreachable'}）`,
    };
  }

  const casesRes = await httpGetLoopback({ ...target, path: '/__local_library/cases.json' });
  const isSpaFallbackHtml =
    casesRes.statusCode === 200 &&
    !casesRes.contentType.includes('application/json') &&
    casesRes.text.toLowerCase().includes('<html');
  if (casesRes.statusCode === 404 || isSpaFallbackHtml) {
    return {
      ok: false,
      status: 'pending-preview-refresh',
      previewUrl: target.origin,
      deepLink,
      serviceSha: metaRes.json.sha,
      releaseId: metaRes.json.releaseId,
      reason: `${target.origin} 当前运行版本（sha=${String(metaRes.json.sha).slice(0, 7)}）尚未启用 /__local_library JSON 接口，需由专管本地预览会话同步并重启刷新 4181 后再复验并清理源包`,
    };
  }
  if (!casesRes.reachable || casesRes.statusCode !== 200 || !Array.isArray(casesRes.json?.cases)) {
    return {
      ok: false,
      status: 'failed-cases-endpoint',
      previewUrl: target.origin,
      deepLink,
      serviceSha: metaRes.json.sha,
      releaseId: metaRes.json.releaseId,
      reason: `/__local_library/cases.json 响应异常（status=${casesRes.statusCode ?? 'unreachable'}）`,
    };
  }

  const found = casesRes.json.cases.find((item) => item && item.id === id);
  if (!found) {
    return {
      ok: false,
      status: 'failed-not-found',
      previewUrl: target.origin,
      deepLink,
      serviceSha: metaRes.json.sha,
      releaseId: metaRes.json.releaseId,
      reason: `在 ${target.origin}/__local_library/cases.json 中未查到记录 "${id}"`,
    };
  }

  if (expectedContentSha256 && found.contentSha256 !== expectedContentSha256) {
    return {
      ok: false,
      status: 'failed-content-mismatch',
      previewUrl: target.origin,
      deepLink,
      serviceSha: metaRes.json.sha,
      releaseId: metaRes.json.releaseId,
      reason: `${target.origin} 中的同名条目 "${id}" 内容哈希与本次入库不一致（live=${String(found.contentSha256).slice(0, 12)}, expected=${expectedContentSha256.slice(0, 12)}），已拒绝清理`,
    };
  }
  if (expectedClipSha256 && found.clipSha256 !== expectedClipSha256) {
    return {
      ok: false,
      status: 'failed-content-mismatch',
      previewUrl: target.origin,
      deepLink,
      serviceSha: metaRes.json.sha,
      releaseId: metaRes.json.releaseId,
      reason: `${target.origin} 中的同名条目 "${id}" 视频哈希与本次入库不一致，已拒绝清理`,
    };
  }

  const liveTemplate = String(found.promptTemplate ?? '').trim();
  if (!liveTemplate) {
    return {
      ok: false,
      status: 'failed-prompt-missing',
      previewUrl: target.origin,
      deepLink,
      serviceSha: metaRes.json.sha,
      releaseId: metaRes.json.releaseId,
      reason: `${target.origin} 返回的条目 "${id}" 缺少可读提示词模板`,
    };
  }
  if (expectedTemplate && liveTemplate !== String(expectedTemplate).trim()) {
    return {
      ok: false,
      status: 'failed-prompt-mismatch',
      previewUrl: target.origin,
      deepLink,
      serviceSha: metaRes.json.sha,
      releaseId: metaRes.json.releaseId,
      reason: `${target.origin} 返回的提示词模板与本次入库内容不一致`,
    };
  }
  const liveVarNames = new Set((found.variables ?? []).map((v) => v?.name).filter(Boolean));
  const missingVars = (expectedVariableNames ?? []).filter((name) => !liveVarNames.has(name));
  if (missingVars.length > 0) {
    return {
      ok: false,
      status: 'failed-prompt-vars-missing',
      previewUrl: target.origin,
      deepLink,
      serviceSha: metaRes.json.sha,
      releaseId: metaRes.json.releaseId,
      reason: `${target.origin} 返回的条目缺少提示词变量：${missingVars.join(', ')}`,
    };
  }

  const videoUrl = found.demo?.videoUrl;
  if (typeof videoUrl !== 'string' || !videoUrl.startsWith('/__local_library/files/')) {
    return {
      ok: false,
      status: 'failed-media-unplayable',
      previewUrl: target.origin,
      deepLink,
      reason: `条目 "${id}" 缺少合法的本地媒体 URL`,
    };
  }
  const videoRes = await httpGetLoopback({
    ...target,
    path: videoUrl,
    headers: { Range: 'bytes=0-1023' },
  });
  if (
    !videoRes.reachable ||
    (videoRes.statusCode !== 206 && videoRes.statusCode !== 200) ||
    !videoRes.contentType.includes('video/mp4') ||
    videoRes.byteLength === 0
  ) {
    return {
      ok: false,
      status: 'failed-media-unplayable',
      previewUrl: target.origin,
      deepLink,
      serviceSha: metaRes.json.sha,
      releaseId: metaRes.json.releaseId,
      reason: `视频播放探测失败（${videoUrl}，status=${videoRes.statusCode ?? 'unreachable'}，type=${videoRes.contentType}）`,
    };
  }

  let posterStatus = null;
  const posterUrl = found.demo?.posterUrl;
  if (typeof posterUrl === 'string' && posterUrl.startsWith('/__local_library/files/')) {
    const posterRes = await httpGetLoopback({ ...target, path: posterUrl });
    posterStatus = posterRes.statusCode;
    if (!posterRes.reachable || posterRes.statusCode !== 200 || !posterRes.contentType.includes('image/')) {
      return {
        ok: false,
        status: 'failed-poster-unreachable',
        previewUrl: target.origin,
        deepLink,
        serviceSha: metaRes.json.sha,
        releaseId: metaRes.json.releaseId,
        reason: `封面图探测失败（${posterUrl}，status=${posterRes.statusCode ?? 'unreachable'}）`,
      };
    }
  }

  return {
    ok: true,
    status: 'passed',
    previewUrl: target.origin,
    deepLink,
    serviceSha: metaRes.json.sha,
    releaseId: metaRes.json.releaseId,
    caseId: found.id,
    title: found.title,
    videoUrl,
    videoStatus: videoRes.statusCode,
    videoContentType: videoRes.contentType,
    videoContentRange: videoRes.contentRange,
    posterUrl: posterUrl || null,
    posterStatus,
    promptVerified: true,
    variableCount: liveVarNames.size,
    contentSha256Matched: true,
    clipSha256Matched: true,
    verifiedAt: new Date().toISOString(),
  };
}

function checkGitTrackedOrStaged(targetDir) {
  const top = spawnSync('git', ['rev-parse', '--show-toplevel'], {
    cwd: targetDir,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'ignore'],
  });
  if (top.status !== 0 || !top.stdout.trim()) {
    return { inGitRepo: false, trackedOrStaged: false, files: [] };
  }
  const repoRoot = realpathSync(top.stdout.trim());
  const realTarget = realpathSync(targetDir);
  const relPath = relative(repoRoot, realTarget).replace(/\\/g, '/');
  if (!relPath || relPath.startsWith('..')) {
    return { inGitRepo: false, trackedOrStaged: false, files: [] };
  }
  const lsFiles = spawnSync('git', ['ls-files', '--', relPath], {
    cwd: repoRoot,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'ignore'],
  });
  const staged = spawnSync('git', ['diff', '--cached', '--name-only', '--', relPath], {
    cwd: repoRoot,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'ignore'],
  });
  const files = [
    ...new Set(
      `${lsFiles.stdout || ''}\n${staged.stdout || ''}`
        .split('\n')
        .map((s) => s.trim())
        .filter(Boolean),
    ),
  ];
  return {
    inGitRepo: true,
    repoRoot,
    trackedOrStaged: files.length > 0,
    files,
  };
}

/**
 * 清理前安全门禁：仅允许可信本机发起方移除确切 `.motion-collect/<id>` 未被跟踪/暂存且未发生新改动的生成包。
 */
export function assessSourceCleanupSafety({
  sourcePackageDir,
  expectedId,
  expectedSnapshot,
  localStoreDir,
}) {
  const absSrc = resolve(sourcePackageDir);
  if (!existsSync(absSrc)) {
    return { ok: false, status: 'already-cleaned', reason: '源收录包已不存在' };
  }

  const lst = lstatSync(absSrc);
  if (lst.isSymbolicLink()) {
    return { ok: false, status: 'kept-unsafe-path', reason: '拒绝清理符号链接目录，保留原状' };
  }
  if (!lst.isDirectory()) {
    return { ok: false, status: 'kept-unsafe-path', reason: '源路径不是目录，拒绝清理' };
  }

  const pkgBase = basename(absSrc);
  const parentDir = dirname(absSrc);
  const parentBase = basename(parentDir);
  if (parentBase !== '.motion-collect' || pkgBase !== expectedId || !isValidRecordId(expectedId)) {
    return {
      ok: false,
      status: 'kept-unsafe-path',
      reason: `仅允许清理 .motion-collect/<id> 目录（期望 .motion-collect/${expectedId}，实际 ${parentBase}/${pkgBase}），已拒绝清理`,
    };
  }

  // 绝不允许清理持久库目录自身内部
  const realSrc = realpathSync(absSrc);
  if (localStoreDir && existsSync(localStoreDir)) {
    const realStore = realpathSync(localStoreDir);
    const relStore = relative(realStore, realSrc);
    if (!relStore.startsWith('..') && !relStore.startsWith('/')) {
      return { ok: false, status: 'kept-unsafe-path', reason: '目标路径位于本机持久库内部，拒绝清理' };
    }
  }

  // Git 跟踪/暂存保护
  const gitCheck = checkGitTrackedOrStaged(absSrc);
  if (gitCheck.trackedOrStaged) {
    return {
      ok: false,
      status: 'kept-git-tracked',
      reason: `源包内存在已被 Git 跟踪或暂存的文件（${gitCheck.files.slice(0, 3).join(', ')}），已保留原状`,
    };
  }

  // 核对源包内容自入库校验以来未发生任何新改动（同时拦截包内软链接）
  let currentSnapshot;
  try {
    currentSnapshot = computePackageContentSnapshot(absSrc);
  } catch (err) {
    return {
      ok: false,
      status: 'kept-unsafe-path',
      reason: `清理前复核源包失败：${err instanceof Error ? err.message : String(err)}`,
    };
  }

  if (
    currentSnapshot.id !== expectedId ||
    currentSnapshot.contentSha256 !== expectedSnapshot.contentSha256 ||
    currentSnapshot.clipSha256 !== expectedSnapshot.clipSha256
  ) {
    return {
      ok: false,
      status: 'kept-source-modified',
      reason: '检测到源收录包在入库校验后有新改动或内容不一致，已中止清理并保留源包',
    };
  }

  return {
    ok: true,
    status: 'safe',
    absSrc,
    parentDir,
  };
}

function moveDirRecoverably(srcDir, dstDir) {
  mkdirSync(dirname(dstDir), { recursive: true });
  try {
    renameSync(srcDir, dstDir);
  } catch (err) {
    if (err && typeof err === 'object' && err.code === 'EXDEV') {
      cpSync(srcDir, dstDir, { recursive: true });
      rmSync(srcDir, { recursive: true, force: true });
    } else {
      throw err;
    }
  }
}

/**
 * 严格先入库+4181实测通过后才执行可恢复清理：
 * - 将 `.motion-collect/<id>` 移入本机持久库 `cleanup-trash/<id>-<stamp>/`（可恢复，不直接硬删）；
 * - 仅移除该条索引项；仅当外层 `.motion-collect/` 已空（不含其他包或用户文件）时才移除外层目录；
 * - 绝不触碰源工程原片、时间线、impl-motion 输出、Git 索引或 `.gitignore`。
 */
export function cleanupVerifiedSourcePackage({
  sourcePackageDir,
  expectedId,
  expectedSnapshot,
  localStoreDir,
  previewVerification,
}) {
  // 1. 绝不凭旧回执/退出码清理：当场复验持久库副本与 4181 验收结论
  if (!previewVerification?.ok || previewVerification?.status !== 'passed' || !previewVerification?.contentSha256Matched) {
    return {
      ok: false,
      cleaned: false,
      status: 'kept-pending-preview-verify',
      reason: previewVerification?.reason || '4181 实时验收尚未通过，已保留源收录包',
    };
  }

  const storeVerify = verifyLocalStorePackage({
    id: expectedId,
    localStoreDir,
    expectedContentSha256: expectedSnapshot.contentSha256,
    expectedClipSha256: expectedSnapshot.clipSha256,
  });
  if (!storeVerify.ok) {
    return {
      ok: false,
      cleaned: false,
      status: 'kept-store-verify-failed',
      reason: `清理前复验本机持久库副本失败（${storeVerify.reason}），已保留源收录包`,
    };
  }

  // 2. 路径、Git 与未变更门禁
  const safety = assessSourceCleanupSafety({
    sourcePackageDir,
    expectedId,
    expectedSnapshot,
    localStoreDir,
  });
  if (!safety.ok) {
    return {
      ok: safety.status === 'already-cleaned',
      cleaned: false,
      status: safety.status,
      reason: safety.reason,
    };
  }

  // 3. 可恢复移出源工程
  const stamp = new Date().toISOString().replace(/[-:TZ.]/g, '').slice(0, 14);
  const trashBase = join(resolve(localStoreDir), 'cleanup-trash', `${expectedId}-${stamp}`);
  const trashPkgDir = join(trashBase, expectedId);
  moveDirRecoverably(safety.absSrc, trashPkgDir);

  // 4. 更新 .motion-collect/.collect-index.json，仅空时移除外层 .motion-collect 目录
  const parentDir = safety.parentDir;
  const collectIndexPath = join(parentDir, '.collect-index.json');
  let outerDirRemoved = false;

  if (existsSync(collectIndexPath)) {
    try {
      const idxData = JSON.parse(readFileSync(collectIndexPath, 'utf8'));
      if (Array.isArray(idxData?.entries)) {
        const remainingEntries = idxData.entries.filter((e) => e?.id !== expectedId);
        if (remainingEntries.length > 0) {
          writeFileSync(
            collectIndexPath,
            JSON.stringify({ ...idxData, entries: remainingEntries }, null, 2) + '\n',
            'utf8',
          );
        } else {
          // 若外层目录除 .collect-index.json（及 .DS_Store）外无任何其他包或用户文件，一并可恢复移走并移除空目录
          const others = readdirSync(parentDir).filter(
            (name) => name !== '.collect-index.json' && name !== '.DS_Store',
          );
          if (others.length === 0) {
            renameSync(collectIndexPath, join(trashBase, '.collect-index.json'));
            const ds = join(parentDir, '.DS_Store');
            if (existsSync(ds)) rmSync(ds, { force: true });
            rmdirSync(parentDir);
            outerDirRemoved = true;
          } else {
            writeFileSync(
              collectIndexPath,
              JSON.stringify({ ...idxData, entries: [] }, null, 2) + '\n',
              'utf8',
            );
          }
        }
      }
    } catch {
      // 保留非标准索引文件不误删
    }
  } else {
    const remaining = readdirSync(parentDir).filter((name) => name !== '.DS_Store');
    if (remaining.length === 0) {
      const ds = join(parentDir, '.DS_Store');
      if (existsSync(ds)) rmSync(ds, { force: true });
      rmdirSync(parentDir);
      outerDirRemoved = true;
    }
  }

  writeFileSync(
    join(trashBase, 'recovery-manifest.json'),
    JSON.stringify(
      {
        version: 1,
        recoverable: true,
        id: expectedId,
        cleanedAt: new Date().toISOString(),
        contentSha256: expectedSnapshot.contentSha256,
        clipSha256: expectedSnapshot.clipSha256,
        outerDirRemoved,
        localStoreTarget: storeVerify.targetDir,
        previewVerifiedAt: previewVerification.verifiedAt,
        previewServiceSha: previewVerification.serviceSha,
      },
      null,
      2,
    ) + '\n',
    'utf8',
  );

  return {
    ok: true,
    cleaned: true,
    status: 'cleaned-recoverable',
    recoverableDir: trashBase,
    outerDirRemoved,
    localStoreTarget: storeVerify.targetDir,
  };
}

/**
 * 在单一指定项目目录内安全定位已有 `.motion-collect/<id>` 包（不跨盘扫描；多包歧义时拒绝猜测）。
 */
export function discoverProjectPackages(projectDir) {
  const absProject = resolve(projectDir);
  if (!existsSync(absProject)) {
    return { ok: false, packages: [], reason: `项目目录不存在：${absProject}` };
  }

  const collectRoots = [];
  const rootCollect = join(absProject, '.motion-collect');
  if (existsSync(rootCollect) && statSync(rootCollect).isDirectory()) {
    collectRoots.push(rootCollect);
  }
  const projectsDir = join(absProject, 'projects');
  if (existsSync(projectsDir) && statSync(projectsDir).isDirectory()) {
    for (const sub of readdirSync(projectsDir, { withFileTypes: true })) {
      if (!sub.isDirectory()) continue;
      const candidate = join(projectsDir, sub.name, '.motion-collect');
      if (existsSync(candidate) && statSync(candidate).isDirectory()) {
        collectRoots.push(candidate);
      }
    }
  }

  const found = [];
  for (const root of collectRoots) {
    for (const entry of readdirSync(root, { withFileTypes: true })) {
      if (!entry.isDirectory() || entry.name.startsWith('.')) continue;
      const pkgDir = join(root, entry.name);
      if (existsSync(join(pkgDir, 'motion.json'))) {
        found.push({
          id: entry.name,
          packageDir: pkgDir,
          collectRoot: root,
        });
      }
    }
  }

  return { ok: true, packages: found, collectRoots };
}

/**
 * 端到端正式流转流水线（适用于已有收录包或刚生成的收录包）：
 * 校验 -> 持久入库（去重） -> Orca handoff 通知（附防循环上下文，幂等不重发） -> 正式 4181 实测验收 -> 严格守卫的可恢复清理。
 */
export async function runDeliveryPipeline({
  packageDir,
  localStoreDir = null,
  previewUrl = DEFAULT_PREVIEW_URL,
  libraryPath = null,
  targetBot = 'Motion',
  dryRun = false,
  keepSource = false,
  skipHandoff = false,
  noOrca = false,
  mockOrca = null,
  forceUpdate = false,
  taskContext = null,
  env = process.env,
}) {
  const absPkg = resolve(packageDir);
  const storeRoot = resolveLocalStoreDir({ explicitDir: localStoreDir, env });
  const targetPreview = assertLoopbackPreviewUrl(previewUrl);

  // 0. 预检模式（--dry-run）：只校验与预览计划，不入库、不发消息、不清理
  if (dryRun) {
    const preCheck = await strictValidatePackage(absPkg);
    if (!preCheck.ok || !preCheck.record) {
      return {
        ok: false,
        deliveryStatus: 'failed',
        stage: 'validate',
        error: '预检校验未通过',
        errors: preCheck.errors,
        warnings: preCheck.warnings,
      };
    }
    const snapshot = computePackageContentSnapshot(absPkg);
    const handoffPreview = await runOrcaHandoff({
      packageDir: absPkg,
      motionRecord: preCheck.record,
      targetBot,
      mode: 'dry-run',
      libraryPath,
      mockOrca,
      noOrca,
      env,
      deliveryContext: {
        alreadyIngestedLocally: false,
        plannedLocalStore: true,
        deepLink: `${targetPreview.origin}/#/case/${encodeURIComponent(preCheck.record.id)}`,
        noRedundantDispatch: true,
        taskContext,
      },
    });
    return {
      ok: true,
      mode: 'dry-run',
      deliveryStatus: 'dry-run-ready',
      id: preCheck.record.id,
      caseId: preCheck.record.caseId,
      rights: preCheck.record.rights,
      contentSha256: snapshot.contentSha256,
      clipSha256: snapshot.clipSha256,
      deepLink: `${targetPreview.origin}/#/case/${encodeURIComponent(preCheck.record.id)}`,
      handoff: handoffPreview,
      cleanup: { cleaned: false, status: 'skipped-dry-run' },
    };
  }

  // 1. 持久入库（内部包含严格校验、解码核验、隐私拦截、逐文件 SHA-256 与幂等去重）
  const ingestRes = await ingestPackageToLocalStore({
    packageDir: absPkg,
    localStoreDir: storeRoot,
    forceUpdate,
    sourceProjectHint: basename(dirname(dirname(absPkg))),
  });
  if (!ingestRes.ok) {
    return {
      ok: false,
      deliveryStatus: 'failed',
      stage: 'ingest',
      error: ingestRes.error,
      conflict: Boolean(ingestRes.conflict),
      errors: ingestRes.errors ?? [],
      warnings: ingestRes.warnings ?? [],
      cleanup: { cleaned: false, status: 'kept-ingest-failed' },
    };
  }

  const record = ingestRes.snapshot.record;
  const id = ingestRes.id;
  const deepLink = `${targetPreview.origin}/#/case/${encodeURIComponent(id)}`;
  const prevState = readDeliveryState(storeRoot, id);

  // 2. Orca handoff 通知（已持久入库 + 附防二次派发与防循环上下文；同内容已发过则幂等跳过）
  let handoffRes;
  const alreadyHandedOffSameContent =
    prevState?.contentSha256 === ingestRes.contentSha256 &&
    (prevState?.handoff?.status === 'handed-off' ||
      prevState?.handoff?.status === 'mock-sent' ||
      prevState?.handoff?.status === 'skipped-already-sent');

  if (skipHandoff) {
    handoffRes = { ok: true, status: 'skipped-by-flag', sent: false };
  } else if (alreadyHandedOffSameContent) {
    handoffRes = {
      ok: true,
      status: 'skipped-already-sent',
      sent: false,
      previousSentAt: prevState.handoff.sentAt ?? prevState.updatedAt,
      previousReceipt: prevState.handoff.receipt ?? null,
    };
  } else {
    const handoffMode = mockOrca ? 'mock' : 'send';
    handoffRes = await runOrcaHandoff({
      packageDir: ingestRes.targetDir,
      handoffDir: join(storeRoot, 'delivery-state', `${id}-handoff`),
      motionRecord: record,
      targetBot,
      mode: handoffMode,
      libraryPath,
      mockOrca,
      noOrca,
      env,
      deliveryContext: {
        alreadyIngestedLocally: true,
        deduplicated: ingestRes.deduplicated,
        contentSha256: ingestRes.contentSha256,
        deepLink,
        previewUrl: targetPreview.origin,
        noRedundantDispatch: true,
        taskContext,
      },
    });
  }

  // 3. 正式本地预览服务实时验收（绝不凭退出码或 handoff 回执直接清理）
  const expectedVarNames = extractVariableNames(record.prompt?.template ?? '');
  const previewRes = await verifyLivePreview({
    id,
    previewUrl: targetPreview.origin,
    expectedContentSha256: ingestRes.contentSha256,
    expectedClipSha256: ingestRes.clipSha256,
    expectedTemplate: record.prompt?.template ?? '',
    expectedVariableNames: expectedVarNames,
  });

  // 4. 严格先入库+4181实测通过后再执行可恢复清理
  let cleanupRes;
  if (keepSource) {
    cleanupRes = { ok: true, cleaned: false, status: 'kept-by-flag', reason: '调用方指定保留源包' };
  } else if (!previewRes.ok) {
    cleanupRes = {
      ok: false,
      cleaned: false,
      status: 'kept-pending-preview-verify',
      reason: previewRes.reason,
    };
  } else {
    cleanupRes = cleanupVerifiedSourcePackage({
      sourcePackageDir: absPkg,
      expectedId: id,
      expectedSnapshot: ingestRes.snapshot,
      localStoreDir: storeRoot,
      previewVerification: previewRes,
    });
  }

  // 5. 汇总清晰分层的流转状态（严格区分已发送、待处理、已完成）
  let deliveryStatus;
  if (previewRes.ok && (cleanupRes.cleaned || keepSource || cleanupRes.status === 'already-cleaned')) {
    deliveryStatus = 'completed';
  } else if (!previewRes.ok) {
    deliveryStatus =
      previewRes.status === 'pending-preview-refresh'
        ? 'ingested-pending-preview-refresh'
        : 'ingested-pending-preview-verify';
  } else {
    deliveryStatus = 'ingested-cleanup-blocked';
  }

  const persisted = writeDeliveryState(storeRoot, id, {
    deliveryStatus,
    contentSha256: ingestRes.contentSha256,
    clipSha256: ingestRes.clipSha256,
    rights: record.rights,
    deepLink,
    targetDir: ingestRes.targetDir,
    ingested: {
      ok: true,
      action: ingestRes.action,
      deduplicated: ingestRes.deduplicated,
      fileCount: ingestRes.fileCount,
    },
    handoff: {
      status: handoffRes.status,
      sent: Boolean(handoffRes.sent),
      mockSent: Boolean(handoffRes.mockSent),
      sentAt: handoffRes.sent || handoffRes.mockSent ? new Date().toISOString() : prevState?.handoff?.sentAt ?? null,
      receipt: handoffRes.receipt ?? prevState?.handoff?.receipt ?? null,
    },
    previewVerification: previewRes,
    cleanup: cleanupRes,
  });

  return {
    ok: deliveryStatus === 'completed',
    ingestedOk: true,
    deliveryStatus,
    id,
    caseId: record.caseId,
    rights: record.rights,
    deepLink,
    localStoreDir: storeRoot,
    targetDir: ingestRes.targetDir,
    contentSha256: ingestRes.contentSha256,
    clipSha256: ingestRes.clipSha256,
    deduplicated: ingestRes.deduplicated,
    ingestAction: ingestRes.action,
    handoff: handoffRes,
    previewVerification: previewRes,
    cleanup: cleanupRes,
    statePath: persisted.path,
  };
}
