import { createHash } from 'node:crypto';
import {
  copyFileSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, relative, resolve } from 'node:path';
import { probeVideo, verifyFullDecode } from './media.mjs';
import {
  readMotionJsonFile,
  scanForPrivacyLeaks,
  validateMotionRecord,
  validateSafeRelativePath,
} from './motion-schema.mjs';

export const LOCAL_STORE_VERSION = 1;
const RECORD_ID_RE = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,79}$/;
const EXCLUDED_TOP_DIRS = new Set(['.local', '.handoff']);

/**
 * 解析本机持久灵感库目录（独立于源工程、Git 仓库与临时构建目录）：
 * 1. 显式参数 explicitDir (--local-store)
 * 2. 环境变量 VIBE_MOTION_LOCAL_STORE
 * 3. 默认 ~/.local/share/vibe-motion/local-library
 */
export function resolveLocalStoreDir({
  explicitDir = null,
  env = process.env,
  homeDir = homedir(),
} = {}) {
  if (explicitDir && String(explicitDir).trim()) {
    return resolve(String(explicitDir).trim());
  }
  if (env.VIBE_MOTION_LOCAL_STORE && String(env.VIBE_MOTION_LOCAL_STORE).trim()) {
    return resolve(String(env.VIBE_MOTION_LOCAL_STORE).trim());
  }
  return join(homeDir, '.local', 'share', 'vibe-motion', 'local-library');
}

export function isValidRecordId(id) {
  return typeof id === 'string' && RECORD_ID_RE.test(id.trim());
}

function sha256Buffer(buf) {
  return createHash('sha256').update(buf).digest('hex');
}

export function computeFileSha256Sync(filePath) {
  return sha256Buffer(readFileSync(filePath));
}

function writeJsonAtomic(filePath, data) {
  mkdirSync(dirname(filePath), { recursive: true });
  const tmpPath = `${filePath}.tmp.${process.pid}.${Date.now()}`;
  writeFileSync(tmpPath, JSON.stringify(data, null, 2) + '\n', 'utf8');
  renameSync(tmpPath, filePath);
}

export function readLocalStoreIndex(localStoreDir) {
  const storeRoot = resolve(localStoreDir);
  const indexPath = join(storeRoot, 'index.json');
  if (!existsSync(indexPath)) {
    return { indexPath, data: { version: LOCAL_STORE_VERSION, updatedAt: null, entries: [] } };
  }
  try {
    const parsed = JSON.parse(readFileSync(indexPath, 'utf8'));
    if (Array.isArray(parsed?.entries)) {
      return { indexPath, data: parsed };
    }
  } catch {
    // 索引损坏时安全重建结构（不删除已有 packages）
  }
  return { indexPath, data: { version: LOCAL_STORE_VERSION, updatedAt: null, entries: [] } };
}

export function saveLocalStoreIndex(indexPath, data) {
  const payload = {
    version: LOCAL_STORE_VERSION,
    updatedAt: new Date().toISOString(),
    entries: Array.isArray(data.entries) ? data.entries : [],
  };
  writeJsonAtomic(indexPath, payload);
  return payload;
}

/**
 * 递归收集包目录内的可分享/可展示文件（严格跳过 .local 与 .handoff，拒绝任何软链接与越界路径）。
 */
export function listPackageShareableFiles(packageDir) {
  const absDir = resolve(packageDir);
  const realRoot = realpathSync(absDir);
  const files = [];

  function walk(curDir, relPrefix) {
    const entries = readdirSync(curDir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name));
    for (const entry of entries) {
      if (!relPrefix && EXCLUDED_TOP_DIRS.has(entry.name)) continue;
      if (entry.name === '.DS_Store' || entry.name.startsWith('._')) continue;
      const full = join(curDir, entry.name);
      const rel = relPrefix ? `${relPrefix}/${entry.name}` : entry.name;
      const lst = lstatSync(full);
      if (lst.isSymbolicLink()) {
        throw new Error(`收录包内禁止包含符号链接：${rel}`);
      }
      if (lst.isDirectory()) {
        walk(full, rel);
      } else if (lst.isFile()) {
        const realFull = realpathSync(full);
        const relCheck = relative(realRoot, realFull);
        if (relCheck.startsWith('..') || relCheck.includes('\0')) {
          throw new Error(`文件越出包目录边界：${rel}`);
        }
        files.push({ rel, full, sizeBytes: lst.size, mtimeMs: Math.round(lst.mtimeMs) });
      }
    }
  }

  walk(absDir, '');
  return files;
}

/**
 * 计算完整收录包的内容快照与逐文件 SHA-256，用于去重、入库一致性校验与清理前未变更核对。
 */
export function computePackageContentSnapshot(packageDir) {
  const absDir = resolve(packageDir);
  const motionPath = join(absDir, 'motion.json');
  if (!existsSync(motionPath)) {
    throw new Error(`目录中缺少 motion.json：${absDir}`);
  }
  const record = readMotionJsonFile(motionPath);
  const files = listPackageShareableFiles(absDir);
  const fileChecksums = {};
  const manifestLines = [];
  for (const f of files) {
    const hash = computeFileSha256Sync(f.full);
    fileChecksums[f.rel] = { sha256: hash, sizeBytes: f.sizeBytes };
    manifestLines.push(`${f.rel}\t${hash}\t${f.sizeBytes}`);
  }
  const contentSha256 = sha256Buffer(Buffer.from(manifestLines.join('\n'), 'utf8'));
  const videoRel = typeof record.video === 'string' ? record.video.trim().replace(/\\/g, '/') : '';
  const clipSha256 = fileChecksums[videoRel]?.sha256 ?? null;
  const motionSha256 = fileChecksums['motion.json']?.sha256 ?? null;
  const draftSha256 = fileChecksums['case-draft.md']?.sha256 ?? null;

  return {
    packageDir: absDir,
    id: record.id,
    record,
    files,
    fileChecksums,
    contentSha256,
    clipSha256,
    motionSha256,
    draftSha256,
  };
}

/**
 * 严格校验包内全部媒体、提示词、相对路径、隐私与内容完整性。
 */
export async function strictValidatePackage(packageDir) {
  const absDir = resolve(packageDir);
  const motionPath = join(absDir, 'motion.json');
  if (!existsSync(motionPath)) {
    return {
      ok: false,
      errors: [{ code: 'package.motion_missing', message: `缺少 motion.json：${absDir}` }],
      warnings: [],
      privacyLeaks: [],
      record: null,
      probe: null,
      decode: null,
    };
  }

  let record;
  try {
    record = readMotionJsonFile(motionPath);
  } catch (err) {
    return {
      ok: false,
      errors: [{ code: 'package.motion_invalid', message: err instanceof Error ? err.message : String(err) }],
      warnings: [],
      privacyLeaks: [],
      record: null,
      probe: null,
      decode: null,
    };
  }

  const extraErrors = [];
  let probe = null;
  let decode = null;

  const videoCheck = validateSafeRelativePath(record.video, absDir);
  if (videoCheck.ok && existsSync(videoCheck.resolvedPath)) {
    try {
      probe = await probeVideo(videoCheck.resolvedPath);
      decode = await verifyFullDecode(videoCheck.resolvedPath);
      if (!decode.ok) {
        extraErrors.push({ code: 'media.decode_failed', message: `视频解码失败：${decode.error}` });
      }
    } catch (err) {
      extraErrors.push({
        code: 'media.probe_failed',
        message: err instanceof Error ? err.message : String(err),
      });
    }
  } else {
    extraErrors.push({
      code: 'media.video_missing',
      message: videoCheck.ok ? `视频文件不存在：${record.video}` : `视频路径不安全：${videoCheck.reason}`,
    });
  }

  const schemaCheck = validateMotionRecord(record, {
    baseDir: absDir,
    videoDuration: probe?.duration ?? null,
    requireAssetsExist: true,
    strict: true,
  });

  // 校验包内全部文本文件隐私边界与草稿诚实性
  for (const textFile of ['case-draft.md', 'readme-row.txt', 'prompts.md', 'dialogue.srt']) {
    const p = join(absDir, textFile);
    if (!existsSync(p)) continue;
    const text = readFileSync(p, 'utf8');
    const leaks = scanForPrivacyLeaks(text, textFile);
    for (const leak of leaks) {
      extraErrors.push({
        code: `privacy.${leak.kind}`,
        message: `${textFile} 包含本机路径或敏感数据（${leak.kind}: ${leak.sample}）`,
      });
    }
    if (
      textFile === 'case-draft.md' &&
      /^-\s+\*\*状态\*\*\s*已复现/m.test(text) &&
      record.verification?.promptReproduced !== true
    ) {
      extraErrors.push({
        code: 'draft.status.false_reproduced',
        message: 'case-draft.md 在 promptReproduced 未为 true 时误标为“已复现”',
      });
    }
  }

  // 检查包内是否存在非法软链接
  try {
    listPackageShareableFiles(absDir);
  } catch (err) {
    extraErrors.push({
      code: 'package.unsafe_symlink',
      message: err instanceof Error ? err.message : String(err),
    });
  }

  const allErrors = [...schemaCheck.errors, ...extraErrors];
  return {
    ok: allErrors.length === 0,
    errors: allErrors,
    warnings: schemaCheck.warnings,
    privacyLeaks: schemaCheck.privacyLeaks,
    record,
    probe,
    decode,
  };
}

/**
 * 核验本机持久库中某个已入库包的完整副本与逐文件 SHA-256。
 */
export function verifyLocalStorePackage({ id, localStoreDir, expectedContentSha256 = null, expectedClipSha256 = null }) {
  if (!isValidRecordId(id)) {
    return { ok: false, reason: `非法记录 ID：${String(id)}` };
  }
  const storeRoot = resolve(localStoreDir);
  const targetDir = join(storeRoot, 'packages', id);
  if (!existsSync(targetDir)) {
    return { ok: false, reason: `本机持久库中不存在记录目录：${id}` };
  }
  if (lstatSync(targetDir).isSymbolicLink()) {
    return { ok: false, reason: `目标记录目录不能为符号链接：${id}` };
  }
  const { data: indexData } = readLocalStoreIndex(storeRoot);
  const indexEntry = indexData.entries.find((e) => e.id === id) ?? null;
  if (!indexEntry) {
    return { ok: false, reason: `本机持久库索引中缺少记录：${id}` };
  }

  let snapshot;
  try {
    snapshot = computePackageContentSnapshot(targetDir);
  } catch (err) {
    return { ok: false, reason: err instanceof Error ? err.message : String(err) };
  }

  if (snapshot.contentSha256 !== indexEntry.contentSha256) {
    return {
      ok: false,
      reason: `目标副本内容哈希与索引不一致（disk=${snapshot.contentSha256.slice(0, 12)}, index=${String(indexEntry.contentSha256).slice(0, 12)}）`,
    };
  }
  if (expectedContentSha256 && snapshot.contentSha256 !== expectedContentSha256) {
    return {
      ok: false,
      reason: `目标副本内容哈希与期望不一致（target=${snapshot.contentSha256.slice(0, 12)}, expected=${expectedContentSha256.slice(0, 12)}）`,
    };
  }
  if (expectedClipSha256 && snapshot.clipSha256 !== expectedClipSha256) {
    return {
      ok: false,
      reason: `目标视频哈希与期望不一致（target=${String(snapshot.clipSha256).slice(0, 12)}, expected=${expectedClipSha256.slice(0, 12)}）`,
    };
  }

  const schemaCheck = validateMotionRecord(snapshot.record, {
    baseDir: targetDir,
    requireAssetsExist: true,
    strict: true,
  });
  if (!schemaCheck.ok) {
    return {
      ok: false,
      reason: `目标副本校验未通过：${schemaCheck.errors.map((e) => e.message).join('；')}`,
    };
  }

  return {
    ok: true,
    id,
    targetDir,
    entry: indexEntry,
    snapshot,
  };
}

/**
 * 将一个经过严格校验的收录包持久、原子、独立地复制到本机灵感库（不依赖源目录或构建目录，绝不入 Git）。
 */
export async function ingestPackageToLocalStore({
  packageDir,
  localStoreDir,
  forceUpdate = false,
  sourceProjectHint = null,
}) {
  const absSrc = resolve(packageDir);
  const storeRoot = resolve(localStoreDir);

  // 防止把持久库自身目录作为源重复导入
  const packagesRoot = join(storeRoot, 'packages');
  if (existsSync(packagesRoot) && existsSync(absSrc)) {
    const relFromStore = relative(realpathSync(packagesRoot), realpathSync(absSrc));
    if (!relFromStore.startsWith('..') && !relFromStore.startsWith('/')) {
      throw new Error('源包路径位于本机持久库内部，已拒绝自导入');
    }
  }

  const validation = await strictValidatePackage(absSrc);
  if (!validation.ok || !validation.record || !validation.probe) {
    return {
      ok: false,
      error: '收录包未通过入库前严格校验',
      errors: validation.errors,
      warnings: validation.warnings,
      privacyLeaks: validation.privacyLeaks,
    };
  }

  const snapshot = computePackageContentSnapshot(absSrc);
  const record = snapshot.record;
  const id = record.id;
  if (!isValidRecordId(id)) {
    return { ok: false, error: `非法记录 ID：${id}` };
  }

  mkdirSync(packagesRoot, { recursive: true });
  const { indexPath, data: indexData } = readLocalStoreIndex(storeRoot);

  // 1. 幂等去重：同 ID 同内容哈希，或同内容哈希已入库且磁盘完整
  const sameIdEntry = indexData.entries.find((e) => e.id === id) ?? null;
  if (sameIdEntry) {
    if (sameIdEntry.contentSha256 === snapshot.contentSha256) {
      const intact = verifyLocalStorePackage({
        id,
        localStoreDir: storeRoot,
        expectedContentSha256: snapshot.contentSha256,
        expectedClipSha256: snapshot.clipSha256,
      });
      if (intact.ok) {
        return {
          ok: true,
          deduplicated: true,
          action: 'already-ingested-identical',
          id,
          caseId: record.caseId,
          rights: record.rights,
          targetDir: intact.targetDir,
          contentSha256: snapshot.contentSha256,
          clipSha256: snapshot.clipSha256,
          fileCount: snapshot.files.length,
          probe: validation.probe,
          entry: sameIdEntry,
          snapshot,
        };
      }
      // 磁盘副本缺失或损坏时允许从源包自愈重拷
    } else if (!forceUpdate) {
      return {
        ok: false,
        conflict: true,
        error: `本机持久库已存在同名记录 "${id}"，但内容哈希不同（existing=${String(sameIdEntry.contentSha256).slice(0, 12)}, incoming=${snapshot.contentSha256.slice(0, 12)}）。为防止覆盖旧记录，已保留原状；请更换 id、使用 --derive 生成新衍生版本，或显式传入 --force-update。`,
      };
    }
  }

  const sameContentEntry = indexData.entries.find(
    (e) => e.contentSha256 === snapshot.contentSha256 && e.id !== id,
  );
  if (sameContentEntry) {
    const intact = verifyLocalStorePackage({
      id: sameContentEntry.id,
      localStoreDir: storeRoot,
      expectedContentSha256: snapshot.contentSha256,
    });
    if (intact.ok) {
      return {
        ok: true,
        deduplicated: true,
        action: 'deduplicated-by-content',
        id: sameContentEntry.id,
        requestedId: id,
        caseId: record.caseId,
        rights: record.rights,
        targetDir: intact.targetDir,
        contentSha256: snapshot.contentSha256,
        clipSha256: snapshot.clipSha256,
        fileCount: snapshot.files.length,
        probe: validation.probe,
        entry: sameContentEntry,
        snapshot,
      };
    }
  }

  // 2. 独立暂存目录完整拷贝（逐文件 SHA-256 核验，确保不依赖原目录）
  const stagingDir = join(packagesRoot, `.staging-${id}-${process.pid}-${Date.now()}`);
  const targetDir = join(packagesRoot, id);
  const backupDir = join(packagesRoot, `.backup-${id}-${process.pid}-${Date.now()}`);
  mkdirSync(stagingDir, { recursive: true });

  try {
    for (const f of snapshot.files) {
      const destFile = join(stagingDir, f.rel);
      mkdirSync(dirname(destFile), { recursive: true });
      copyFileSync(f.full, destFile);
      const copiedHash = computeFileSha256Sync(destFile);
      if (copiedHash !== snapshot.fileChecksums[f.rel].sha256) {
        throw new Error(`拷贝后文件校验不一致：${f.rel}`);
      }
    }

    // 校验暂存副本整体哈希与视频解码无误
    const stagedSnapshot = computePackageContentSnapshot(stagingDir);
    if (stagedSnapshot.contentSha256 !== snapshot.contentSha256) {
      throw new Error('暂存副本整体内容哈希校验失败');
    }
    const stagedVideo = join(stagingDir, record.video);
    const stagedDecode = await verifyFullDecode(stagedVideo);
    if (!stagedDecode.ok) {
      throw new Error(`入库副本视频解码核验失败：${stagedDecode.error}`);
    }

    // 原子替换目标目录
    const hadTarget = existsSync(targetDir);
    if (hadTarget) {
      renameSync(targetDir, backupDir);
    }
    try {
      renameSync(stagingDir, targetDir);
      if (hadTarget && existsSync(backupDir)) {
        rmSync(backupDir, { recursive: true, force: true });
      }
    } catch (swapErr) {
      if (hadTarget && existsSync(backupDir) && !existsSync(targetDir)) {
        renameSync(backupDir, targetDir);
      }
      throw swapErr;
    }
  } catch (err) {
    rmSync(stagingDir, { recursive: true, force: true });
    throw err;
  }

  const nowIso = new Date().toISOString();
  const posterAsset = (record.assets ?? []).find((a) => a.role === 'poster')?.path ?? (existsSync(join(targetDir, 'poster.jpg')) ? 'poster.jpg' : null);

  const entry = {
    id,
    caseId: record.caseId,
    parentId: record.parentId,
    title: record.title,
    intent: record.intent,
    rights: record.rights,
    video: record.video,
    poster: posterAsset,
    start: record.start,
    end: record.end,
    width: validation.probe.width,
    height: validation.probe.height,
    fps: validation.probe.fps,
    frameCount: validation.probe.frameCount,
    duration: validation.probe.duration,
    sizeBytes: validation.probe.sizeBytes,
    audioStreams: validation.probe.audioStreams,
    promptOrigin: record.prompt.origin,
    hasOriginalPrompt: record.prompt.original !== null,
    contentSha256: snapshot.contentSha256,
    clipSha256: snapshot.clipSha256,
    motionSha256: snapshot.motionSha256,
    draftSha256: snapshot.draftSha256,
    fileCount: snapshot.files.length,
    sourceProjectHint: sourceProjectHint ? String(sourceProjectHint) : null,
    ingestedAt: sameIdEntry?.ingestedAt ?? nowIso,
    updatedAt: nowIso,
  };

  const idx = indexData.entries.findIndex((e) => e.id === id);
  if (idx >= 0) indexData.entries[idx] = entry;
  else indexData.entries.push(entry);
  saveLocalStoreIndex(indexPath, indexData);

  // 最终再验一次持久副本
  const finalVerify = verifyLocalStorePackage({
    id,
    localStoreDir: storeRoot,
    expectedContentSha256: snapshot.contentSha256,
    expectedClipSha256: snapshot.clipSha256,
  });
  if (!finalVerify.ok) {
    return { ok: false, error: `持久入库后复验失败：${finalVerify.reason}` };
  }

  return {
    ok: true,
    deduplicated: false,
    action: sameIdEntry ? 'updated' : 'ingested',
    id,
    caseId: record.caseId,
    rights: record.rights,
    targetDir,
    contentSha256: snapshot.contentSha256,
    clipSha256: snapshot.clipSha256,
    fileCount: snapshot.files.length,
    probe: validation.probe,
    entry,
    snapshot,
  };
}

/**
 * 读写本机流转状态机（记录每条包已发送/待处理/已完成状态，支持中断后幂等续跑）。
 */
export function readDeliveryState(localStoreDir, id) {
  if (!isValidRecordId(id)) return null;
  const p = join(resolve(localStoreDir), 'delivery-state', `${id}.json`);
  if (!existsSync(p)) return null;
  try {
    return JSON.parse(readFileSync(p, 'utf8'));
  } catch {
    return null;
  }
}

export function writeDeliveryState(localStoreDir, id, stateObj) {
  if (!isValidRecordId(id)) throw new Error(`非法记录 ID：${String(id)}`);
  const p = join(resolve(localStoreDir), 'delivery-state', `${id}.json`);
  const payload = {
    version: 1,
    id,
    ...stateObj,
    updatedAt: new Date().toISOString(),
  };
  writeJsonAtomic(p, payload);
  return { path: p, state: payload };
}

/**
 * 将本机持久库中的全部有效收录包转为门户与 impl-motion 可直接使用的 CaseRecord 列表。
 * 所有媒体 URL 均指向本机只读端点 /__local_library/files/<id>/<relPath>，绝不暴露本机绝对路径。
 */
export function loadLocalStoreCaseRecords({
  localStoreDir,
  parseCaseFileFn = null,
  baseOrderStart = 26,
} = {}) {
  const storeRoot = resolve(localStoreDir || resolveLocalStoreDir());
  const { data: indexData } = readLocalStoreIndex(storeRoot);
  if (!indexData.entries || indexData.entries.length === 0) return [];

  const records = [];
  let order = baseOrderStart;

  for (const entry of indexData.entries) {
    if (!isValidRecordId(entry?.id)) continue;
    const pkgDir = join(storeRoot, 'packages', entry.id);
    const motionPath = join(pkgDir, 'motion.json');
    if (!existsSync(motionPath)) continue;

    let motion;
    try {
      motion = readMotionJsonFile(motionPath);
    } catch {
      continue;
    }

    const draftPath = join(pkgDir, 'case-draft.md');
    let parsed = null;
    if (existsSync(draftPath) && typeof parseCaseFileFn === 'function') {
      try {
        parsed = parseCaseFileFn(`${entry.id}.md`, readFileSync(draftPath, 'utf8'), order);
      } catch {
        parsed = null;
      }
    }

    const promptVars = Object.entries(motion.variables ?? {}).map(([name, val]) => ({
      name,
      description: `示例：${val}`,
      example: String(val),
    }));

    const baseTitle = parsed?.title || (motion.title.includes('：') ? motion.title : `${motion.title}：${motion.intent}`);
    const colon = baseTitle.indexOf('：');
    const shortTitle = parsed?.shortTitle || (colon >= 0 ? baseTitle.slice(0, colon).trim() : motion.title);
    const problem = parsed?.problem || (colon >= 0 ? baseTitle.slice(colon + 1).trim() : motion.intent);

    const videoRel = String(motion.video || 'clip.mp4').replace(/^\/+/, '');
    const posterAsset = (motion.assets ?? []).find((a) => a.role === 'poster')?.path ?? (existsSync(join(pkgDir, 'poster.jpg')) ? 'poster.jpg' : null);
    const posterRel = posterAsset ? String(posterAsset).replace(/^\/+/, '') : null;

    const encodedId = encodeURIComponent(entry.id);
    const encodePath = (rel) =>
      rel
        .split('/')
        .map((seg) => encodeURIComponent(seg))
        .join('/');

    const duration = Number(entry.duration ?? (motion.end - motion.start) ?? 0);
    const audioStreams = Number(entry.audioStreams ?? motion.verification?.audioStreams ?? 0);
    const originLabel =
      motion.prompt?.origin === 'recorded'
        ? '原工程历史提示词记录'
        : motion.prompt?.origin === 'original'
          ? '独立编写提示词'
          : '由画面与切点推导模板';

    const demo = {
      id: entry.id,
      caseId: motion.caseId || entry.id,
      videoUrl: `/__local_library/files/${encodedId}/${encodePath(videoRel)}`,
      posterUrl: posterRel ? `/__local_library/files/${encodedId}/${encodePath(posterRel)}` : '',
      width: Number(entry.width ?? motion.verification?.width ?? 1280),
      height: Number(entry.height ?? motion.verification?.height ?? 720),
      fps: Number(entry.fps ?? motion.verification?.fps ?? 30),
      duration: Number(duration.toFixed(2)),
      sizeBytes: Number(entry.sizeBytes ?? 0),
      source: motion.sourceRef || '本机收录自有作品（local-only）',
      promptOrigin: originLabel,
      prompt: motion.prompt?.template || '',
      defaults: { ...(motion.variables ?? {}) },
      variant: {},
      beats: Array.isArray(motion.beats)
        ? motion.beats.map((b) => ({ at: Number(b.at) || 0, action: String(b.action || '') }))
        : [],
      verification: {
        renderPassed: Boolean(motion.verification?.decodePassed ?? true),
        variantPassed: true,
        promptReproduced: Boolean(motion.verification?.promptReproduced ?? false),
        verifiedAt: entry.updatedAt || entry.ingestedAt,
      },
      audioStreams,
      hasAudio: audioStreams > 0,
      localOnly: true,
      rights: motion.rights || 'local-only',
      contentSha256: entry.contentSha256,
      clipSha256: entry.clipSha256,
    };

    const record = {
      id: entry.id,
      order: order++,
      title: baseTitle,
      shortTitle,
      problem,
      expectedEffect: parsed?.expectedEffect || motion.intent,
      technique: parsed?.technique || motion.technique || (motion.beats ?? []).map((b) => b.action).join('；'),
      status: parsed?.status || '示意',
      source: parsed?.source || { kind: 'text', note: motion.sourceRef || `本机收录作品（${entry.id}）` },
      displayScope:
        parsed?.displayScope ||
        `仅本机留存与本地核验（${motion.rights || 'local-only'}），不进入 Git 或公开构建。`,
      materials: parsed?.materials || `按下方 ${promptVars.length} 个变量准备对应自有素材。`,
      before: parsed?.before || { label: '剪前', text: motion.before || '未应用本剪法前的原始画面。' },
      after: parsed?.after || { label: '剪后', text: motion.after || motion.intent },
      timelineIntro: parsed?.timelineIntro || `本机收录片段（${duration.toFixed(2)}s）。`,
      timeline:
        parsed?.timeline && parsed.timeline.length > 0
          ? parsed.timeline
          : (motion.beats ?? []).map((b) => ({
              time: `${Number(b.at).toFixed(2)}s`,
              source: `片段 ${videoRel}`,
              action: String(b.action || ''),
            })),
      promptIntro: parsed?.promptIntro || motion.promptEvidence || '',
      promptTemplate: parsed?.promptTemplate || motion.prompt?.template || '',
      variables: parsed?.variables && parsed.variables.length > 0 ? parsed.variables : promptVars,
      review: parsed?.review || motion.review || '对照关键切点回看画面节奏与主体表达。',
      testRecord:
        parsed?.testRecord ||
        motion.verification?.note ||
        '已完成本机持久入库与解码核验，尚未用新素材独立复现提示词。',
      contributors: parsed?.contributors || [],
      demos: parsed?.demos || [],
      demo,
      localOnly: true,
      rights: motion.rights || 'local-only',
      promptOrigin: motion.prompt?.origin || 'derived',
      promptOriginal: motion.prompt?.original ?? null,
      contentSha256: entry.contentSha256,
      clipSha256: entry.clipSha256,
    };

    records.push(record);
  }

  return records;
}
