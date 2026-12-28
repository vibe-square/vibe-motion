import { execFile } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

/** 按 orca-cli 规范解析本机 Orca 可执行命令，避免硬编码路径。 */
export function resolveOrcaCommand(env = process.env, platform = process.platform) {
  if (env.ORCA_CLI_COMMAND && env.ORCA_CLI_COMMAND.trim()) {
    return env.ORCA_CLI_COMMAND.trim();
  }
  if (env.ORCA_DEV_REPO_ROOT && env.ORCA_DEV_REPO_ROOT.trim()) {
    return 'orca-dev';
  }
  if (platform === 'darwin' && existsSync('/Applications/Orca.app/Contents/Resources/bin/orca')) {
    return '/Applications/Orca.app/Contents/Resources/bin/orca';
  }
  if (platform === 'linux' && !env.ORCA_TERMINAL_HANDLE && !env.ORCA_SESSION_ID) {
    return 'orca-ide';
  }
  return 'orca';
}

export function loadMockOrca(mockOrcaPath) {
  if (!mockOrcaPath) return null;
  const abs = resolve(mockOrcaPath);
  if (!existsSync(abs)) {
    throw new Error(`找不到 mock Orca 配置文件：${abs}`);
  }
  return JSON.parse(readFileSync(abs, 'utf8'));
}

export async function listOrcaRepos({ env = process.env, mockOrca = null, noOrca = false } = {}) {
  if (noOrca) return { ok: false, repos: [], error: '已通过 --no-orca 禁用 Orca 查询' };
  if (mockOrca) {
    const repos = Array.isArray(mockOrca.repos) ? mockOrca.repos : [];
    return { ok: true, repos, source: 'mock' };
  }
  const bin = resolveOrcaCommand(env);
  try {
    const { stdout } = await execFileAsync(bin, ['repo', 'list', '--json'], { timeout: 8000 });
    const parsed = JSON.parse(stdout);
    const repos = parsed?.result?.repos ?? [];
    return { ok: Boolean(parsed?.ok), repos, source: bin };
  } catch (err) {
    return {
      ok: false,
      repos: [],
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

export async function listOrcaBots({ env = process.env, mockOrca = null, noOrca = false } = {}) {
  if (noOrca) return { ok: false, bots: [], orcaBin: null, error: '已通过 --no-orca 禁用 Orca' };
  if (mockOrca) {
    if (mockOrca.available === false) {
      return { ok: false, bots: [], orcaBin: 'mock-orca', error: mockOrca.error || 'mock Orca 不可用' };
    }
    const bots = Array.isArray(mockOrca.bots) ? mockOrca.bots : [{ name: 'Motion', paused: false }];
    return { ok: true, bots, orcaBin: 'mock-orca' };
  }
  const bin = resolveOrcaCommand(env);
  try {
    const { stdout } = await execFileAsync(bin, ['bot', 'list', '--json'], { timeout: 8000 });
    const parsed = JSON.parse(stdout);
    const bots = parsed?.result?.bots ?? [];
    return { ok: Boolean(parsed?.ok), bots, orcaBin: bin };
  } catch (err) {
    return {
      ok: false,
      bots: [],
      orcaBin: bin,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

function rightsNotice(rights) {
  if (rights === 'local-only') {
    return '授权范围为 local-only：仅限本机审阅与入库评估，切勿将原视频提交进 Git 仓库、推送远端或对外公开。';
  }
  return `授权范围为 ${rights}：接收与入库前请再次核对授权边界，禁止未经许可搬运或公开用户原片。`;
}

/** 构造发给 bot:Motion 的本机 handoff 摘要文本（仅本机接收用，不写入分享版 motion.json）。 */
export function buildHandoffMessage({ packageDir, motionRecord, libraryPath = null, deliveryContext = null }) {
  const absPkg = resolve(packageDir);
  const duration = Number((motionRecord.end - motionRecord.start).toFixed(3));
  const caseLabel = motionRecord.caseId ? `关联既有案例：${motionRecord.caseId}` : '新剪法候选（caseId: null）';
  const alreadyIngested = Boolean(deliveryContext?.alreadyIngestedLocally);
  const lead = alreadyIngested
    ? '同步通知：一条本地剪辑灵感收录包已由 motion-collect 自动完成严格校验并持久入库到本机灵感库（仅登记同步，无需二次派发重复收录或触发生成循环）：'
    : '请接收一条由 motion-collect 整理的本地剪辑灵感收录包，并决定是否合入 vibe-motion 灵感库：';
  const lines = [
    lead,
    '',
    `- 记录 ID：${motionRecord.id}`,
    `- 案例归属：${caseLabel}`,
    `- 标题：${motionRecord.title}`,
    `- 预期效果：${motionRecord.intent}`,
    `- 片段时长：${duration}s（相对区间 ${motionRecord.start}s–${motionRecord.end}s）`,
    `- 提示词来历：${motionRecord.prompt.origin}（原始提示词${motionRecord.prompt.original ? '已保留' : '缺失，已填 null'}）`,
    `- 衍生父记录：${motionRecord.parentId ?? '无（独立收录）'}`,
    `- 授权范围：${motionRecord.rights}`,
  ];
  if (alreadyIngested) {
    lines.push(`- 本机持久入库状态：已持久保存独立副本（deduplicated=${String(Boolean(deliveryContext?.deduplicated))}，contentSha256=${String(deliveryContext?.contentSha256 ?? '').slice(0, 16)}）`);
    if (deliveryContext?.deepLink) {
      lines.push(`- 本地预览入口深链：${deliveryContext.deepLink}`);
    }
    if (deliveryContext?.taskContext) {
      lines.push(`- 上下文备注：${deliveryContext.taskContext}`);
    }
    lines.push('- 防重复与防循环约定：本条已在本机灵感库完成自动入库与去重，请仅记录状态，切勿再次派发重复收录任务或反向触发 impl-motion 生成循环。');
  } else {
    lines.push(`- 本地收录包位置：${absPkg}`);
    lines.push(`- 结构化交换文件：${join(absPkg, 'motion.json')}`);
    lines.push(`- 案例草稿：${join(absPkg, 'case-draft.md')}`);
    lines.push(`- 索引建议行：${join(absPkg, 'readme-row.txt')}`);
  }
  if (libraryPath) {
    lines.push(`- 定位到的本地灵感库：${resolve(libraryPath)}`);
  }
  lines.push(
    '',
    `安全与授权提醒：${rightsNotice(motionRecord.rights)}`,
    '说明：本包代表片段已通过解码与抽帧核验，但“渲染/截取成功”不等于换素材复现（promptReproduced=false），暂不标为“已复现”。',
  );
  return lines.join('\n') + '\n';
}

/** 写出本地可导入包清单（无 Orca 或仅本地留存时使用）。 */
export function writeLocalImportBundle({ packageDir, motionRecord, libraryPath = null, reason, handoffDir: explicitHandoffDir = null }) {
  const absPkg = resolve(packageDir);
  const handoffDir = explicitHandoffDir ? resolve(explicitHandoffDir) : join(absPkg, '.handoff');
  mkdirSync(handoffDir, { recursive: true });
  const bundlePath = join(handoffDir, 'import-bundle.json');
  const bundle = {
    version: 1,
    collectionStatus: 'local-saved-pending-import',
    reason,
    createdAt: new Date().toISOString(),
    recordId: motionRecord.id,
    caseId: motionRecord.caseId,
    rights: motionRecord.rights,
    packageFiles: {
      motionJson: 'motion.json',
      video: motionRecord.video,
      caseDraft: existsSync(join(absPkg, 'case-draft.md')) ? 'case-draft.md' : null,
      readmeRow: existsSync(join(absPkg, 'readme-row.txt')) ? 'readme-row.txt' : null,
      assets: motionRecord.assets,
    },
    targetLibraryHint: libraryPath ? 'located-locally' : 'not-located',
    nextSteps: [
      '把本目录直接交给 impl-motion 即可读取 motion.json 复用或二次变体试剪。',
      '当本机 Orca 可用时，可运行 motion-collect.mjs handoff --package <目录> --send 移交 bot:Motion 完成灵感库收录。',
      '也可手动审阅 case-draft.md 与 readme-row.txt，按授权范围决定是否合入 vibe-motion。',
    ],
  };
  writeFileSync(bundlePath, JSON.stringify(bundle, null, 2) + '\n', 'utf8');
  return bundlePath;
}

/**
 * 执行或预演给 bot:Motion 的本机 Orca handoff。
 * 默认 mode='dry-run'，绝不暗中发消息；测试可用 mode='mock'；仅在用户明确要求时使用 mode='send'。
 */
export async function runOrcaHandoff({
  packageDir,
  motionRecord,
  targetBot = 'Motion',
  mode = 'dry-run',
  libraryPath = null,
  mockOrca = null,
  noOrca = false,
  deliveryContext = null,
  handoffDir: explicitHandoffDir = null,
  env = process.env,
}) {
  const absPkg = resolve(packageDir);
  const handoffDir = explicitHandoffDir ? resolve(explicitHandoffDir) : join(absPkg, '.handoff');
  mkdirSync(handoffDir, { recursive: true });

  const subjectPrefix = deliveryContext?.alreadyIngestedLocally ? '[motion-collect] 已本机入库同步' : '[motion-collect] 收录候选';
  const subject = `${subjectPrefix}：${motionRecord.title} (${motionRecord.id})`.slice(0, 140);
  const messageBody = buildHandoffMessage({ packageDir: absPkg, motionRecord, libraryPath, deliveryContext });
  const messagePath = join(handoffDir, 'handoff-message.txt');
  writeFileSync(messagePath, messageBody, 'utf8');

  const botCheck = await listOrcaBots({ env, mockOrca, noOrca });
  const targetBotInfo = botCheck.bots.find(
    (b) => String(b?.name ?? '').toLowerCase() === String(targetBot).toLowerCase(),
  );
  const botFound = Boolean(targetBotInfo);
  const orcaBin = botCheck.orcaBin || resolveOrcaCommand(env);
  const sendArgs = [
    'orchestration',
    'send',
    '--to',
    `bot:${targetBotInfo?.name || targetBot}`,
    '--type',
    'handoff',
    '--subject',
    subject,
    '--body-file',
    messagePath,
    '--json',
  ];

  // 无 Orca 或目标 bot 不可达：保存本地可导入包并明确收录状态
  if (!botCheck.ok || !botFound) {
    const reason = !botCheck.ok
      ? `Orca 不可用（${botCheck.error || '未检测到运行中的 Orca'}）`
      : `本机 Orca 未找到目标 bot:${targetBot}`;
    const bundlePath = writeLocalImportBundle({
      packageDir: absPkg,
      motionRecord,
      libraryPath,
      reason,
      handoffDir,
    });
    return {
      ok: mode !== 'send' ? true : false,
      status: 'local-import-ready',
      collectionStatus: 'local-saved-pending-import',
      sent: false,
      targetBot: `bot:${targetBot}`,
      botFound,
      orcaAvailable: botCheck.ok,
      reason,
      messagePath,
      bundlePath,
      commandPreview: [orcaBin, ...sendArgs],
    };
  }

  if (mode === 'dry-run') {
    const planPath = join(handoffDir, 'handoff-plan.json');
    const plan = {
      mode: 'dry-run',
      collectionStatus: 'local-saved-ready-for-handoff',
      targetBot: `bot:${targetBotInfo.name}`,
      subject,
      messagePath,
      commandPreview: [orcaBin, ...sendArgs],
      rights: motionRecord.rights,
      checkedAt: new Date().toISOString(),
    };
    writeFileSync(planPath, JSON.stringify(plan, null, 2) + '\n', 'utf8');
    return {
      ok: true,
      status: 'dry-run',
      collectionStatus: 'local-saved-ready-for-handoff',
      sent: false,
      targetBot: `bot:${targetBotInfo.name}`,
      botFound: true,
      orcaAvailable: true,
      messagePath,
      planPath,
      commandPreview: [orcaBin, ...sendArgs],
    };
  }

  if (mode === 'mock') {
    const receipt = mockOrca?.sendResponse ?? {
      ok: true,
      result: {
        messageId: `mock-handoff-${motionRecord.id}`,
        recipient: `bot:${targetBotInfo.name}`,
        type: 'handoff',
        subject,
      },
    };
    const receiptPath = join(handoffDir, 'handoff-receipt.json');
    writeFileSync(
      receiptPath,
      JSON.stringify(
        {
          mode: 'mock',
          sentAt: new Date().toISOString(),
          targetBot: `bot:${targetBotInfo.name}`,
          subject,
          messagePath,
          commandPreview: [orcaBin, ...sendArgs],
          receipt,
        },
        null,
        2,
      ) + '\n',
      'utf8',
    );
    return {
      ok: Boolean(receipt?.ok),
      status: 'mock-sent',
      collectionStatus: 'mock-handed-off-to-motion',
      sent: false,
      mockSent: true,
      targetBot: `bot:${targetBotInfo.name}`,
      botFound: true,
      orcaAvailable: true,
      messagePath,
      receiptPath,
      receipt,
      commandPreview: [orcaBin, ...sendArgs],
    };
  }

  // 真实发送（仅当用户明确要求 --send 时）
  try {
    const { stdout } = await execFileAsync(orcaBin, sendArgs, { timeout: 15000 });
    let receipt;
    try {
      receipt = JSON.parse(stdout);
    } catch {
      receipt = { ok: true, raw: stdout.trim() };
    }
    const receiptPath = join(handoffDir, 'handoff-receipt.json');
    writeFileSync(
      receiptPath,
      JSON.stringify(
        {
          mode: 'send',
          sentAt: new Date().toISOString(),
          targetBot: `bot:${targetBotInfo.name}`,
          subject,
          messagePath,
          receipt,
        },
        null,
        2,
      ) + '\n',
      'utf8',
    );
    return {
      ok: Boolean(receipt?.ok ?? true),
      status: 'handed-off',
      collectionStatus: 'handed-off-to-motion',
      sent: true,
      targetBot: `bot:${targetBotInfo.name}`,
      botFound: true,
      orcaAvailable: true,
      messagePath,
      receiptPath,
      receipt,
    };
  } catch (err) {
    const errText = err instanceof Error ? err.message : String(err);
    // 若当前进程本身是由目标 bot 启动的受管 worker，Orca 禁止反向 handoff 给自身协调者，需通过常规 worker_done/ask 回报
    if (/chat that started you/i.test(errText)) {
      return {
        ok: true,
        status: 'deferred-to-coordinator-channel',
        collectionStatus: 'ingested-report-via-coordinator',
        sent: false,
        targetBot: `bot:${targetBotInfo.name}`,
        botFound: true,
        orcaAvailable: true,
        reason: '当前会话由目标协调者派发，按 Orca 规则改由常规 ask / worker_done 通道同步结果，避免重复派发与循环',
        messagePath,
      };
    }
    const reason = `Orca handoff 发送失败：${errText}`;
    const bundlePath = writeLocalImportBundle({
      packageDir: absPkg,
      motionRecord,
      libraryPath,
      reason,
      handoffDir,
    });
    return {
      ok: false,
      status: 'send-failed-saved-locally',
      collectionStatus: 'local-saved-pending-import',
      sent: false,
      targetBot: `bot:${targetBotInfo.name}`,
      botFound: true,
      orcaAvailable: true,
      reason,
      messagePath,
      bundlePath,
    };
  }
}
