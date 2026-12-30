import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync, realpathSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

const RECORD_ID_RE = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,79}$/;
const DEFAULT_PREVIEW_ORIGIN = 'http://127.0.0.1:4181';

/**
 * 剪法家族与可执行性元数据（保证选出 A/B/C 三种真正不同且如实标注渲染边界的剪法）。
 * - executionCapability:
 *   - 'direct-dedicated': impl-motion 拥有专用高还原引擎（仅在所需视频素材齐备时可直接渲染）
 *   - 'direct-beat-sequence': impl-motion 可用 beat-sequence 按节拍/变速/聚光灯/字幕卡直接渲染（仅在有真实视频素材时）
 *   - 'host-tool-or-manual': 核心效果依赖图形动效/3D/多机位/遮罩交互，需宿主工具（Remotion/AE/Canvas/剪辑软件）或补拍，绝不可伪装成可直接渲染
 */
export const BUILTIN_CASE_META = {
  'diagonal-dual-compare': {
    family: 'dual-compare',
    familyLabel: '双窗同屏对照',
    implMotionEngine: 'diagonal-dual-compare',
    executionCapability: 'direct-dedicated',
    requiredRoles: ['clipA', 'clipB'],
    assetProfile: 'two-clips',
    executionNote: '两段可对齐动作起点的横屏/对比视频齐备时，可直接交 impl-motion 的 diagonal-dual-compare 引擎渲染。',
    tags: ['横评', '对比', '两版', '双窗', '同屏', '录屏', '16:9', '横屏', '高低', '差距', '实测', 'A/B'],
  },
  'split-seam-motion': {
    family: 'dual-compare',
    familyLabel: '双窗同屏对照',
    implMotionEngine: 'split-seam-motion',
    executionCapability: 'direct-dedicated',
    requiredRoles: ['clipA', 'clipB'],
    assetProfile: 'two-clips',
    executionNote: '两段同向动作或前后操作视频齐备时，可直接交 impl-motion 的 split-seam-motion 引擎渲染。',
    tags: ['分屏', '中缝', '动作对位', '双画面', '左右对比', '连贯', '切换', '两版', '录屏', '触发'],
  },
  'corner-pip-walkthrough': {
    family: 'pip-walkthrough',
    familyLabel: '画中画讲解联动',
    implMotionEngine: 'corner-pip-walkthrough',
    executionCapability: 'direct-dedicated',
    requiredRoles: ['speaker', 'screen'],
    assetProfile: 'speaker-and-screen',
    executionNote: '同时具备讲解者口播画面（speaker）与操作录屏（screen）时，可直接交 impl-motion 的 corner-pip-walkthrough 引擎渲染。',
    tags: ['画中画', '录屏', '演示', '讲解', '口播', '教程', '软件操作', '真人', '同步', '左下角'],
  },
  'prompt-bar-live-verify': {
    family: 'text-verify',
    familyLabel: '字幕条/清单同步核验',
    implMotionEngine: 'prompt-bar-live-verify',
    executionCapability: 'direct-dedicated',
    requiredRoles: ['main'],
    assetProfile: 'single-video',
    executionNote: '有 1 段真实实测/演示视频与 3 条可核对短语时，可直接交 impl-motion 的 prompt-bar-live-verify 引擎渲染。',
    tags: ['核验', '指令条', '逐句对照', '录屏', '成片', '验货', '检查项', '要点', '打勾', '横评', '演示'],
  },
  'point-first': {
    family: 'structure-narrative',
    familyLabel: '叙事结构重排',
    implMotionEngine: 'beat-sequence',
    executionCapability: 'direct-beat-sequence',
    requiredRoles: ['main'],
    assetProfile: 'talking-head-or-screen',
    executionNote: '有真实口播或操作视频时，可用 impl-motion 的 beat-sequence 按切点先抛结论再切展开；纯文稿阶段需先拍/录或进剪辑软件排轨。',
    tags: ['口播', '开头', '结论前置', '先说重点', '绕太久', '铺垫', '结构', '改稿', '复盘', '观点', '切入'],
  },
  'question-contrast': {
    family: 'structure-narrative',
    familyLabel: '叙事结构重排',
    implMotionEngine: 'beat-sequence',
    executionCapability: 'direct-beat-sequence',
    requiredRoles: ['main'],
    assetProfile: 'talking-head-or-cards',
    executionNote: '有真实口播视频时可用 beat-sequence 叠加提问与双例句对照卡；无视频时需用宿主工具或剪辑软件制作纯字卡。',
    tags: ['口播', '对比', '例句', '提问', '抽象', '区别', '改稿', '前后对照', '文案', '字卡', '解释'],
  },
  'rhythmic-type-layout': {
    family: 'text-verify',
    familyLabel: '字幕条/清单同步核验',
    implMotionEngine: 'beat-sequence',
    executionCapability: 'direct-beat-sequence',
    requiredRoles: ['main'],
    assetProfile: 'talking-head-or-cards',
    executionNote: '有口播底片时可用 beat-sequence 做节拍分句重音卡；若要无底片纯动态排版成片，需使用 Remotion/AE/剪辑软件。',
    tags: ['口播', '三句', '三次', '改稿', '节拍', '重音', '排版', '大字', '重点句', '顿挫', '递进', '清单'],
  },
  'local-focus-spotlight': {
    family: 'focus-framing',
    familyLabel: '局部聚焦与景别引导',
    implMotionEngine: 'beat-sequence',
    executionCapability: 'direct-beat-sequence',
    requiredRoles: ['main'],
    assetProfile: 'screen-or-dense-visual',
    executionNote: '有清晰界面录屏或信息图视频时，可用 impl-motion 的 beat-sequence 配合 spotlight 坐标逐处压暗提亮。',
    tags: ['聚焦', '局部', '聚光灯', '遮罩', '推镜', '录屏', '界面', '信息太多', '重点', '横评', '细节', '引导'],
  },
  'progressive-cuts-slowmo': {
    family: 'rhythm-pacing',
    familyLabel: '快切与变速节奏',
    implMotionEngine: 'beat-sequence',
    executionCapability: 'direct-beat-sequence',
    requiredRoles: ['main'],
    assetProfile: 'multi-clips-or-action',
    executionNote: '有 3–5 段动态短镜与 1 段高光镜头时，可用 beat-sequence 的 segments + speed 变速剪出蓄势与慢放反差。',
    tags: ['快切', '慢放', '反差', '高潮', '节奏太平', '蓄势', '释放', '过程', '加速', '高光'],
  },
  'double-action-impact': {
    family: 'rhythm-pacing',
    familyLabel: '快切与变速节奏',
    implMotionEngine: 'beat-sequence',
    executionCapability: 'direct-beat-sequence',
    requiredRoles: ['main'],
    assetProfile: 'two-angles-or-action',
    executionNote: '有同一动作的两段景别素材（或 4K 单机位可裁切中近景）时，可用 beat-sequence 按 sourceStart 重叠切出分量感。',
    tags: ['动作重叠', '分量', '切镜', '发飘', '冲击', '转折', '重演', '落点', '特写'],
  },
  'whip-silhouette-release': {
    family: 'rhythm-pacing',
    familyLabel: '快切与变速节奏',
    implMotionEngine: 'beat-sequence',
    executionCapability: 'direct-beat-sequence',
    requiredRoles: ['main'],
    assetProfile: 'multi-clips',
    executionNote: '需 4–5 段同向移动短镜 + 1 段亮色留白镜头才可完整落地；缺动势素材时不可直接渲染。',
    tags: ['快切', '留白', '呼吸感', '同向', '转场', '情绪释放', '多镜头', '节奏'],
  },
  'speech-trim-broll-cover': {
    family: 'rhythm-pacing',
    familyLabel: '快切与变速节奏',
    implMotionEngine: 'beat-sequence',
    executionCapability: 'direct-beat-sequence',
    requiredRoles: ['main'],
    assetProfile: 'talking-head-or-screen',
    executionNote: '有带口播原声的主视频（及 1–2 段匹配空镜/录屏）时，可先按词边界剥离停顿、水词与重来段，再用 beat-sequence 或宿主剪辑工具在跳切缝处压入空镜与重点大字；纯文稿阶段需先拍/录素材。',
    tags: ['口播', '访谈', '停顿', '水词', '口误', '卡壳', '说错', '重来', '气口', '精剪', '粗剪', '收缩', '时长', '跳切', '生硬', '空镜压切', 'B-roll', '大字', '提速'],
  },
  'dual-angle-gaze-cut': {
    family: 'focus-framing',
    familyLabel: '局部聚焦与景别引导',
    implMotionEngine: null,
    executionCapability: 'host-tool-or-manual',
    requiredRoles: ['cameraA', 'cameraB', 'cards'],
    assetProfile: 'two-angles-and-cards',
    executionNote: '需要同一人物正/侧双机位素材与 3 张配图卡，需在剪辑软件或宿主工程中按视线切镜排布，不可单步直接渲染。',
    tags: ['口播', '双机位', '切镜', '配图', '三段', '改稿', '举证', '一镜到底', '太闷', '观点', '卡片'],
  },
  'asset-grid-closeup': {
    family: 'focus-framing',
    familyLabel: '局部聚焦与景别引导',
    implMotionEngine: null,
    executionCapability: 'host-tool-or-manual',
    requiredRoles: ['fourViews'],
    assetProfile: 'four-stills',
    executionNote: '需要同一主体 4 张对齐视角/版本图及 2×2 网格推近动画，需宿主图形/剪辑工具制作。',
    tags: ['多版本', '网格', '拼屏', '特写', '对齐', '细节', '四格', '素材对比', '横评', '改稿'],
  },
  'kinetic-type-interact': {
    family: 'text-verify',
    familyLabel: '字幕条/清单同步核验',
    implMotionEngine: null,
    executionCapability: 'host-tool-or-manual',
    requiredRoles: ['interactiveClip', 'shortVerbs'],
    assetProfile: 'ui-interaction',
    executionNote: '需要手部/图标与大字逐帧互动合成，需宿主剪辑或动效工具（AE/Remotion）精细对帧，不可单步直接渲染。',
    tags: ['大字', '标题', '动词', '交互', '手部', '界面', '静态贴图', '改稿', '删改'],
  },
  'shape-match-transition': {
    family: 'focus-framing',
    familyLabel: '局部聚焦与景别引导',
    implMotionEngine: null,
    executionCapability: 'host-tool-or-manual',
    requiredRoles: ['clipA', 'clipB'],
    assetProfile: 'two-clips',
    executionNote: '需要同形主体缩放遮罩匹配转场，需在 NLE/AE/Remotion 中手调缩放与遮罩曲线。',
    tags: ['转场', '同形', '硬切太跳', '顺滑', '圆形', '匹配剪辑', '衔接'],
  },
  'timeline-compress-expand': {
    family: 'data-diagram',
    familyLabel: '过程与数据可视化动效',
    implMotionEngine: null,
    executionCapability: 'host-tool-or-manual',
    requiredRoles: ['timelineData'],
    assetProfile: 'data-graphics',
    executionNote: '属于信息图形/时间轴动效，需使用 Remotion/Canvas/AE 等宿主图形工具生成，不可直接用 impl-motion 渲染。',
    tags: ['时间轴', '过程', '三次', '改稿', '迭代', '阶段', '展开', '全局', '节点', '复盘', '关键瞬间'],
  },
  'depth-card-spotlight': {
    family: 'focus-framing',
    familyLabel: '局部聚焦与景别引导',
    implMotionEngine: null,
    executionCapability: 'host-tool-or-manual',
    requiredRoles: ['cardsData'],
    assetProfile: 'data-graphics',
    executionNote: '需要带透视纵深与前后遮挡的 3D/2.5D 卡片舞台，需使用 Remotion/Canvas/AE 等宿主工具制作。',
    tags: ['选项', '多版本', '主角', '背景', '卡片', '纵深', '列举', '对比', '改稿', '开头'],
  },
  'component-explode-reassemble': {
    family: 'data-diagram',
    familyLabel: '过程与数据可视化动效',
    implMotionEngine: null,
    executionCapability: 'host-tool-or-manual',
    requiredRoles: ['componentData'],
    assetProfile: 'data-graphics',
    executionNote: '属于结构爆炸视图动效，需使用 Remotion/Canvas/AE 等宿主图形工具生成。',
    tags: ['拆解', '构成', '占比', '瓶颈', '成本', '耗时', '结构', '重组', '黑盒'],
  },
  'matrix-anchor-sweep': {
    family: 'data-diagram',
    familyLabel: '过程与数据可视化动效',
    implMotionEngine: null,
    executionCapability: 'host-tool-or-manual',
    requiredRoles: ['matrixData'],
    assetProfile: 'data-graphics',
    executionNote: '属于多维矩阵热力动效，需使用 Remotion/Canvas/AE 等宿主图形工具生成。',
    tags: ['矩阵', '多维', '横评', '表格', '评分', '对比', '能力', '锁栏', '谁最强'],
  },
  'area-proportion-sieve': {
    family: 'data-diagram',
    familyLabel: '过程与数据可视化动效',
    implMotionEngine: null,
    executionCapability: 'host-tool-or-manual',
    requiredRoles: ['ratioData'],
    assetProfile: 'data-graphics',
    executionNote: '属于面积筛选比例动效，需使用 Remotion/Canvas/AE 等宿主图形工具生成。',
    tags: ['比例', '占比', '筛选', '条件概率', '漏斗', '数据', '反直觉'],
  },
  'causal-loop-polarity': {
    family: 'data-diagram',
    familyLabel: '过程与数据可视化动效',
    implMotionEngine: null,
    executionCapability: 'host-tool-or-manual',
    requiredRoles: ['loopData'],
    assetProfile: 'data-graphics',
    executionNote: '属于因果环路系统图动效，需使用 Remotion/Canvas/AE 等宿主图形工具生成。',
    tags: ['因果', '反馈', '循环', '失控', '收敛', '系统', '逻辑'],
  },
  'unit-recluster-shift': {
    family: 'data-diagram',
    familyLabel: '过程与数据可视化动效',
    implMotionEngine: null,
    executionCapability: 'host-tool-or-manual',
    requiredRoles: ['distributionData'],
    assetProfile: 'data-graphics',
    executionNote: '属于粒子重排分布动效，需使用 Remotion/Canvas/AE 等宿主图形工具生成。',
    tags: ['分布', '迁移', '粒子', '前后对比', '优化', '数据', '直方图'],
  },
  'sankey-flow-conserve': {
    family: 'data-diagram',
    familyLabel: '过程与数据可视化动效',
    implMotionEngine: null,
    executionCapability: 'host-tool-or-manual',
    requiredRoles: ['flowData'],
    assetProfile: 'data-graphics',
    executionNote: '属于桑基流向动效，需使用 Remotion/Canvas/AE 等宿主图形工具生成。',
    tags: ['流向', '去向', '转化', '分流', '汇聚', '桑基', '占比'],
  },
  'tree-branch-drilldown': {
    family: 'data-diagram',
    familyLabel: '过程与数据可视化动效',
    implMotionEngine: null,
    executionCapability: 'host-tool-or-manual',
    requiredRoles: ['treeData'],
    assetProfile: 'data-graphics',
    executionNote: '属于树状分支路径动效，需使用 Remotion/Canvas/AE 等宿主图形工具生成。',
    tags: ['树状', '层级', '分支', '决策路径', '拆解', '从属'],
  },
  'sliding-window-aggregate': {
    family: 'data-diagram',
    familyLabel: '过程与数据可视化动效',
    implMotionEngine: null,
    executionCapability: 'host-tool-or-manual',
    requiredRoles: ['seriesData'],
    assetProfile: 'data-graphics',
    executionNote: '属于双轨滑窗数据动效，需使用 Remotion/Canvas/AE 等宿主图形工具生成。',
    tags: ['滑窗', '波动', '趋势', '平滑', '卷积', '异常', '曲线'],
  },
  'chart-collapse-reveal': {
    family: 'data-diagram',
    familyLabel: '过程与数据可视化动效',
    implMotionEngine: null,
    executionCapability: 'host-tool-or-manual',
    requiredRoles: ['chartData'],
    assetProfile: 'data-graphics',
    executionNote: '属于跨图表连续变形动效，需使用 Remotion/Canvas/AE 等宿主图形工具生成，不可直接用 impl-motion 渲染。',
    tags: ['数据变形', '图表', '散点', '三组', '坍缩', '质心', '圆点', '原地生长', '连线', '翻页', '割裂', '教学图解', '颜色连续', '连续变形', '多张图表'],
  },
  'counter-mask-reveal': {
    family: 'focus-framing',
    familyLabel: '局部聚焦与景别引导',
    implMotionEngine: null,
    executionCapability: 'host-tool-or-manual',
    requiredRoles: ['counterData', 'resultCards'],
    assetProfile: 'data-graphics',
    executionNote: '需要行内数字滚动胶囊与放大遮罩转场合成，需使用 Remotion/Canvas/AE 或支持遮罩关键帧的剪辑软件制作，不可单步直接渲染。',
    tags: ['计数', '数字', '滚数', '胶囊', '标签', '放大转场', '遮罩', '遮罩转场', '开场钩子', '结果清单', '证据卡', '一一对应', '硬切生硬', '数据开场'],
  },
  'thread-workflow-guide': {
    family: 'structure-narrative',
    familyLabel: '叙事结构重排',
    implMotionEngine: null,
    executionCapability: 'host-tool-or-manual',
    requiredRoles: ['workflowStates'],
    assetProfile: 'ui-interaction',
    executionNote: '需要强调色线条跨多界面状态连续变形（下划线→光标→人工选定连线→时间线）与场景绘制，需使用 Remotion/Canvas/AE 等宿主工具制作，不可单步直接渲染。',
    tags: ['一根线', '主线', '工作流', '多步骤', '串联', '下划线', '光标', '三选一', '人工选定', '时间线', '界面演示', '切面太碎', '工具流程', '连贯', '灵感库', '收集', '查询'],
  },
};

export function isValidLibraryRoot(dirPath) {
  if (!dirPath || typeof dirPath !== 'string') return false;
  const full = resolve(dirPath);
  return (
    existsSync(join(full, 'README.md')) &&
    existsSync(join(full, 'examples')) &&
    existsSync(join(full, 'examples', 'TEMPLATE.md'))
  );
}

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

function readLocalUserConfig(homeDir = homedir()) {
  const candidates = [
    join(homeDir, '.config', 'vibe-motion', 'config.json'),
    join(homeDir, '.vibe-motion.json'),
  ];
  for (const cfgPath of candidates) {
    if (!existsSync(cfgPath)) continue;
    try {
      const parsed = JSON.parse(readFileSync(cfgPath, 'utf8'));
      const libPath = parsed?.libraryPath || parsed?.repoPath || parsed?.vibeMotionPath;
      if (typeof libPath === 'string' && libPath.trim()) {
        return { path: libPath.trim(), source: 'local-config' };
      }
    } catch {
      // 忽略损坏的外部配置文件
    }
  }
  return null;
}

function locateViaOrcaRegistry() {
  try {
    const out = execFileSync('orca', ['repo', 'list', '--json'], {
      encoding: 'utf8',
      timeout: 3500,
      stdio: ['ignore', 'pipe', 'ignore'],
    });
    const parsed = JSON.parse(out);
    const repos = parsed?.result?.repos ?? parsed?.repos ?? [];
    if (!Array.isArray(repos)) return null;

    const byCanonical = repos.find(
      (r) =>
        typeof r?.path === 'string' &&
        (r?.gitRemoteIdentity?.canonicalKey === 'github.com/vibe-square/vibe-motion' ||
          /vibe-square[/:]vibe-motion(?:\.git)?$/i.test(String(r?.gitRemoteIdentity?.remoteUrl ?? ''))),
    );
    if (byCanonical && isValidLibraryRoot(byCanonical.path)) {
      return { path: resolve(byCanonical.path), source: 'orca-registry' };
    }

    const byName = repos.find(
      (r) => typeof r?.path === 'string' && String(r?.displayName ?? '').toLowerCase() === 'vibe-motion',
    );
    if (byName && isValidLibraryRoot(byName.path)) {
      return { path: resolve(byName.path), source: 'orca-registry' };
    }
  } catch {
    // 非 Orca 环境或离线时静默跳过
  }
  return null;
}

function findLibraryAncestor(startDir, maxLevels = 6) {
  let cur = resolve(startDir);
  for (let i = 0; i <= maxLevels; i++) {
    if (isValidLibraryRoot(cur)) return cur;
    const parent = dirname(cur);
    if (parent === cur) break;
    cur = parent;
  }
  return null;
}

/**
 * 定位 vibe-motion 灵感库根目录；支持离线/缺失场景不抛错，供上层平滑降级。
 */
export function locateLibrary({
  explicitPath = null,
  offline = false,
  noLibrary = false,
  noOrca = false,
  skipSkillAncestor = false,
  cwd = process.cwd(),
  env = process.env,
  homeDir = homedir(),
} = {}) {
  if (offline || noLibrary) {
    return { found: false, path: null, source: 'offline-disabled', error: null };
  }

  if (explicitPath) {
    const resolved = resolve(explicitPath);
    if (isValidLibraryRoot(resolved)) {
      return { found: true, path: resolved, source: 'explicit', error: null };
    }
    return {
      found: false,
      path: null,
      source: 'explicit-invalid',
      error: `指定的灵感库目录无效（缺少 README.md 或 examples/TEMPLATE.md）`,
    };
  }

  for (const key of ['VIBE_MOTION_HOME', 'VIBE_MOTION_LIBRARY', 'VIBE_MOTION_LIB', 'VIBE_MOTION_DIR']) {
    if (env[key] && isValidLibraryRoot(env[key])) {
      return { found: true, path: resolve(env[key]), source: `env:${key}`, error: null };
    }
  }

  const cfg = readLocalUserConfig(homeDir);
  if (cfg && isValidLibraryRoot(cfg.path)) {
    return { found: true, path: resolve(cfg.path), source: cfg.source, error: null };
  }

  if (!noOrca) {
    const orca = locateViaOrcaRegistry();
    if (orca) return { found: true, path: orca.path, source: orca.source, error: null };
  }

  const cwdAncestor = findLibraryAncestor(cwd);
  if (cwdAncestor) {
    return { found: true, path: cwdAncestor, source: 'cwd-ancestor', error: null };
  }

  if (!skipSkillAncestor) {
    let realScriptDir = __dirname;
    try {
      realScriptDir = realpathSync(__dirname);
    } catch {
      realScriptDir = __dirname;
    }
    const skillAncestor = findLibraryAncestor(realScriptDir, 5);
    if (skillAncestor) {
      return { found: true, path: skillAncestor, source: 'skill-ancestor', error: null };
    }
  }

  return { found: false, path: null, source: 'not-found', error: null };
}

function parseSourceFallback(raw) {
  const text = String(raw || '').trim();
  const link = /^\[(.+?)\]\((https?:\/\/[^\s)]+)\)\s*(.*)$/.exec(text);
  if (!link) return { kind: 'text', note: text };
  const [, linkLabel, url, tail] = link;
  const timeMatch = /[（(]\s*(\d{1,2}:\d{2})\s*[–\-—~至]\s*(\d{1,2}:\d{2})\s*[）)]/.exec(linkLabel);
  const timeRange = timeMatch ? `${timeMatch[1]}–${timeMatch[2]}` : undefined;
  const title = linkLabel.replace(/[（(]\s*\d{1,2}:\d{2}\s*[–\-—~至]\s*\d{1,2}:\d{2}\s*[）)]\s*$/, '').trim();
  const authorNote = tail.replace(/^[，,。；;\s]+/, '').replace(/`/g, '').trim();
  const authorMatch =
    /官方发布频道\s+([^（(，,]+)/.exec(authorNote) ?? /作者\s+([^（(，,]+)/.exec(authorNote);
  return {
    kind: 'external',
    title: title || linkLabel,
    url,
    timeRange,
    author: authorMatch ? authorMatch[1].trim() : authorNote || undefined,
    note: authorNote,
  };
}

function fallbackParseCaseFile(fileName, markdown, order) {
  const id = fileName.replace(/\.md$/i, '');
  const lines = markdown.replace(/\r\n?/g, '\n').replace(/^\uFEFF/, '').split('\n');
  const head = [];
  const sections = new Map();
  let cur = null;
  for (const line of lines) {
    const m = /^##\s+(.+?)\s*$/.exec(line);
    if (m) {
      cur = [];
      sections.set(m[1].trim(), cur);
    } else if (cur) {
      cur.push(line);
    } else {
      head.push(line);
    }
  }
  const readBullets = (arr) => {
    const out = [];
    for (const l of arr) {
      const m = /^-\s+\*\*(.+?)\*\*\s*(.*)$/.exec(l.trim());
      if (m) out.push([m[1].trim(), m[2].trim()]);
    }
    return out;
  };
  const field = (bullets, label) => bullets.find(([k]) => k === label)?.[1] ?? '';
  const titleLine = head.find((l) => /^#\s+/.test(l));
  const title = titleLine ? titleLine.replace(/^#\s+/, '').trim() : id;
  const colon = title.indexOf('：');
  const shortTitle = colon >= 0 ? title.slice(0, colon).trim() : title.replace(/[？?]\s*$/, '').trim();
  const problem = colon >= 0 ? title.slice(colon + 1).trim() : '';
  const headBullets = readBullets(head);
  const beforeAfter = readBullets(sections.get('剪前与剪后') ?? []);
  const beforePair = beforeAfter.find(([l]) => l.startsWith('剪前'));
  const afterPair = beforeAfter.find(([l]) => l.startsWith('剪后'));

  const timelineLines = sections.get('节奏与切点') ?? [];
  const rows = [];
  let seenSep = false;
  for (const l of timelineLines) {
    const t = l.trim();
    if (!t.startsWith('|')) continue;
    if (/^\|?[\s:|-]+\|?$/.test(t) && t.includes('-')) {
      seenSep = true;
      continue;
    }
    if (!seenSep) continue;
    const cells = t.replace(/^\|/, '').replace(/\|$/, '').split('|').map((c) => c.trim());
    rows.push({ time: cells[0] ?? '', source: cells[1] ?? '', action: cells[2] ?? '' });
  }

  const promptLines = sections.get('可复制提示词') ?? [];
  const variables = [];
  const codeLines = [];
  let inFence = false;
  for (const l of promptLines) {
    if (/^\s*```/.test(l)) {
      inFence = !inFence;
      continue;
    }
    if (inFence) {
      codeLines.push(l);
      continue;
    }
    const vm = /^-\s+`\{\{\s*([^{}]+?)\s*\}\}`\s*=\s*(.+)$/.exec(l.trim());
    if (vm) {
      const description = vm[2].trim();
      const ex = /如\s*[“"]([^”"]+)[”"]/.exec(description);
      variables.push({ name: vm[1].trim(), description, example: ex ? ex[1] : undefined });
    }
  }
  const reviewBullets = readBullets(sections.get('回看与实测') ?? []);
  const statusRaw = field(headBullets, '状态');
  const status = ['示意', '参考', '已复现'].includes(statusRaw) ? statusRaw : '示意';

  return {
    id,
    order,
    title,
    shortTitle,
    problem,
    expectedEffect: field(headBullets, '预期效果'),
    technique: field(headBullets, '怎么剪'),
    status,
    source: parseSourceFallback(field(headBullets, '参考来源')),
    displayScope: field(headBullets, '展示范围'),
    materials: field(headBullets, '需要的素材'),
    before: { label: beforePair?.[0] ?? '剪前', text: beforePair?.[1] ?? '' },
    after: { label: afterPair?.[0] ?? '剪后', text: afterPair?.[1] ?? '' },
    timelineIntro: '',
    timeline: rows,
    promptIntro: '',
    promptTemplate: codeLines.join('\n').trim(),
    variables,
    review: field(reviewBullets, '怎么回看'),
    testRecord: field(reviewBullets, '实测记录'),
    contributors: [],
    demos: [],
  };
}

function fallbackParseLibrary(readme, files) {
  const ordered = [];
  const linkRe = /\]\(examples\/([A-Za-z0-9_-]+)\.md\)/g;
  let m;
  while ((m = linkRe.exec(readme))) {
    if (!ordered.includes(m[1])) ordered.push(m[1]);
  }
  const contents = new Map(
    files
      .filter((f) => f.name.endsWith('.md') && f.name !== 'TEMPLATE.md')
      .map((f) => [f.name.replace(/\.md$/i, ''), f.content]),
  );
  const out = [];
  let order = 1;
  for (const id of ordered) {
    const c = contents.get(id);
    if (c === undefined) continue;
    out.push(fallbackParseCaseFile(`${id}.md`, c, order++));
    contents.delete(id);
  }
  for (const id of [...contents.keys()].sort()) {
    out.push(fallbackParseCaseFile(`${id}.md`, contents.get(id), order++));
  }
  return out;
}

function fallbackAttachDemoManifest(records, manifest) {
  if (!manifest || !Array.isArray(manifest.items)) return records.map((r) => ({ ...r }));
  const map = new Map();
  for (const item of manifest.items) {
    if (item?.caseId && item?.verification?.renderPassed && item?.verification?.variantPassed) {
      map.set(item.caseId, item);
    }
  }
  return records.map((r) => (map.has(r.id) ? { ...r, demo: map.get(r.id) } : { ...r }));
}

async function tryLoadRepoTools(libraryRoot) {
  try {
    const casesModUrl = pathToFileURL(join(libraryRoot, 'scripts', 'cases.ts')).href;
    const casesMod = await import(casesModUrl);
    if (typeof casesMod.parseLibrary === 'function') {
      return {
        parseLibrary: casesMod.parseLibrary,
        parseCaseFile: casesMod.parseCaseFile ?? fallbackParseCaseFile,
        attachDemoManifest: casesMod.attachDemoManifest ?? fallbackAttachDemoManifest,
        source: 'repo-cases-ts',
      };
    }
  } catch {
    // 回退到内置解析器
  }
  return {
    parseLibrary: fallbackParseLibrary,
    parseCaseFile: fallbackParseCaseFile,
    attachDemoManifest: fallbackAttachDemoManifest,
    source: 'builtin-fallback',
  };
}

export function extractCaseBeats(record) {
  if (record?.demo?.beats && Array.isArray(record.demo.beats) && record.demo.beats.length > 0) {
    return record.demo.beats.map((b) => ({
      at: Number(b.at) || 0,
      action: String(b.action || '').trim(),
    }));
  }
  const rows = record?.timeline ?? [];
  const beats = [];
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i];
    const m = /(\d{1,2}):(\d{2}(?:\.\d+)?)/.exec(String(row.time || ''));
    const at = m ? Number(m[1]) * 60 + Number(m[2]) : i * 2;
    beats.push({
      at: Math.round(at * 100) / 100,
      action: String(row.action || row.source || `阶段 ${i + 1}`).trim(),
    });
  }
  return beats;
}

export function extractCaseDefaults(record) {
  const out = {};
  if (record?.demo?.defaults && typeof record.demo.defaults === 'object') {
    for (const [k, v] of Object.entries(record.demo.defaults)) {
      if (typeof v === 'string') out[k] = v;
    }
  }
  for (const v of record?.variables ?? []) {
    if (!out[v.name] && v.example) out[v.name] = v.example;
  }
  return out;
}

function inferLocalCaseFamily(motion, parsed) {
  const linked = motion?.caseId && BUILTIN_CASE_META[motion.caseId];
  if (linked) {
    return {
      family: linked.family,
      familyLabel: linked.familyLabel,
      implMotionEngine: linked.implMotionEngine || 'beat-sequence',
      executionCapability: linked.executionCapability === 'host-tool-or-manual' ? 'direct-beat-sequence' : linked.executionCapability,
      requiredRoles: linked.requiredRoles,
      assetProfile: linked.assetProfile,
      executionNote: `本机收录剪法（关联案例 ${motion.caseId}），素材齐备时可经 impl-motion 复用节奏模板。`,
      tags: [...linked.tags, '本机收录'],
    };
  }
  const text = `${motion?.title || ''} ${motion?.intent || ''} ${motion?.technique || ''} ${parsed?.technique || ''}`;
  if (/双窗|分屏|同屏对比|左右对比/.test(text)) {
    return {
      family: 'dual-compare',
      familyLabel: '双窗同屏对照',
      implMotionEngine: motion?.renderHint?.engine || 'beat-sequence',
      executionCapability: 'direct-beat-sequence',
      requiredRoles: ['main'],
      assetProfile: 'two-clips',
      executionNote: '本机收录剪法，真实视频素材齐备时可经 impl-motion 按其 motion.json 节拍复用。',
      tags: ['本机收录', '对比', '分屏'],
    };
  }
  if (/画中画|录屏|演示/.test(text)) {
    return {
      family: 'pip-walkthrough',
      familyLabel: '画中画讲解联动',
      implMotionEngine: motion?.renderHint?.engine || 'beat-sequence',
      executionCapability: 'direct-beat-sequence',
      requiredRoles: ['main'],
      assetProfile: 'speaker-and-screen',
      executionNote: '本机收录剪法，真实视频素材齐备时可经 impl-motion 按其 motion.json 节拍复用。',
      tags: ['本机收录', '画中画', '录屏'],
    };
  }
  if (/字幕|排版|指令条|核验|大字/.test(text)) {
    return {
      family: 'text-verify',
      familyLabel: '字幕条/清单同步核验',
      implMotionEngine: motion?.renderHint?.engine || 'beat-sequence',
      executionCapability: 'direct-beat-sequence',
      requiredRoles: ['main'],
      assetProfile: 'single-video',
      executionNote: '本机收录剪法，真实视频素材齐备时可经 impl-motion 按其 motion.json 节拍复用。',
      tags: ['本机收录', '排版', '字幕'],
    };
  }
  if (/快切|慢放|变速|节奏|卡点/.test(text)) {
    return {
      family: 'rhythm-pacing',
      familyLabel: '快切与变速节奏',
      implMotionEngine: motion?.renderHint?.engine || 'beat-sequence',
      executionCapability: 'direct-beat-sequence',
      requiredRoles: ['main'],
      assetProfile: 'single-video',
      executionNote: '本机收录剪法，真实视频素材齐备时可经 impl-motion 按其 motion.json 节拍复用。',
      tags: ['本机收录', '快切', '节奏'],
    };
  }
  return {
    family: 'local-custom',
    familyLabel: '本机收录剪法',
    implMotionEngine: motion?.renderHint?.engine || 'beat-sequence',
    executionCapability: 'direct-beat-sequence',
    requiredRoles: ['main'],
    assetProfile: 'single-video',
    executionNote: '本机收录剪法，真实视频素材齐备时可经 impl-motion 按其 motion.json 节拍复用。',
    tags: ['本机收录'],
  };
}

/**
 * 仅加载本机持久库中的已授权条目（不暴露本机绝对路径到外发字段）。
 */
function loadLocalStoreEntries({
  localStoreDir,
  parseCaseFileFn = fallbackParseCaseFile,
  baseOrderStart = 26,
}) {
  const indexPath = join(localStoreDir, 'index.json');
  if (!existsSync(indexPath)) return [];
  let indexData;
  try {
    indexData = JSON.parse(readFileSync(indexPath, 'utf8'));
  } catch {
    return [];
  }
  if (!Array.isArray(indexData?.entries)) return [];

  const records = [];
  let order = baseOrderStart;
  for (const entry of indexData.entries) {
    const id = typeof entry?.id === 'string' ? entry.id.trim() : '';
    if (!id || !RECORD_ID_RE.test(id)) continue;
    const pkgDir = join(localStoreDir, 'packages', id);
    const motionPath = join(pkgDir, 'motion.json');
    if (!existsSync(motionPath)) continue;

    let motion;
    try {
      motion = JSON.parse(readFileSync(motionPath, 'utf8'));
    } catch {
      continue;
    }

    const draftPath = join(pkgDir, 'case-draft.md');
    let parsed = null;
    if (existsSync(draftPath)) {
      try {
        parsed = parseCaseFileFn(`${id}.md`, readFileSync(draftPath, 'utf8'), order);
      } catch {
        parsed = null;
      }
    }

    const vars = Object.entries(motion.variables ?? {}).map(([name, val]) => ({
      name,
      description: `示例：${val}`,
      example: String(val),
    }));
    const baseTitle =
      parsed?.title ||
      (String(motion.title || id).includes('：') ? motion.title : `${motion.title || id}：${motion.intent || ''}`);
    const colon = baseTitle.indexOf('：');
    const shortTitle = parsed?.shortTitle || (colon >= 0 ? baseTitle.slice(0, colon).trim() : String(motion.title || id));
    const problem = parsed?.problem || (colon >= 0 ? baseTitle.slice(colon + 1).trim() : String(motion.intent || ''));
    const duration = Number(entry.duration ?? (motion.end - motion.start) ?? 0);
    const meta = inferLocalCaseFamily(motion, parsed);

    const reviewLinks = [
      {
        kind: 'local-portal',
        label: '本地灵感库详情（本机收录，需 4181 在线）',
        url: `${DEFAULT_PREVIEW_ORIGIN}/#/case/${encodeURIComponent(id)}`,
      },
    ];
    if (parsed?.source?.kind === 'external' && parsed.source.url) {
      reviewLinks.push({
        kind: 'external-ref',
        label: parsed.source.timeRange ? `原片参考（${parsed.source.timeRange}）` : '原片参考',
        url: parsed.source.url,
        author: parsed.source.author || null,
      });
    }

    records.push({
      id,
      order: order++,
      origin: 'local-store',
      localOnly: true,
      linkedCaseId: typeof motion.caseId === 'string' && motion.caseId.trim() ? motion.caseId.trim() : null,
      rights: motion.rights || 'local-only',
      contentSha256: entry.contentSha256 || null,
      clipSha256: entry.clipSha256 || null,
      sourceRef: motion.sourceRef || null,
      title: baseTitle,
      shortTitle,
      problem,
      expectedEffect: parsed?.expectedEffect || motion.intent || '',
      technique: parsed?.technique || motion.technique || (motion.beats ?? []).map((b) => b.action).join('；'),
      status: parsed?.status || '示意',
      source: parsed?.source || { kind: 'text', note: motion.sourceRef || `本机授权收录（${id}）` },
      displayScope: parsed?.displayScope || `仅本机留存（${motion.rights || 'local-only'}）`,
      materials: parsed?.materials || `按下方 ${vars.length || 1} 个变量准备对应自有素材。`,
      before: parsed?.before || { label: '剪前', text: motion.before || '' },
      after: parsed?.after || { label: '剪后', text: motion.after || motion.intent || '' },
      timeline: parsed?.timeline ?? [],
      promptTemplate: parsed?.promptTemplate || motion.prompt?.template || '',
      variables: parsed?.variables && parsed.variables.length > 0 ? parsed.variables : vars,
      defaults: { ...(motion.variables ?? {}) },
      beats: Array.isArray(motion.beats)
        ? motion.beats.map((b) => ({ at: Number(b.at) || 0, action: String(b.action || '').trim() }))
        : [],
      duration: Number.isFinite(duration) && duration > 0 ? Number(duration.toFixed(2)) : null,
      review: parsed?.review || motion.review || '',
      reviewLinks,
      ...meta,
    });
  }
  return records;
}

function enrichRepoCase(record) {
  const meta = BUILTIN_CASE_META[record.id] || {
    family: 'structure-narrative',
    familyLabel: '叙事与结构剪法',
    implMotionEngine: 'beat-sequence',
    executionCapability: 'direct-beat-sequence',
    requiredRoles: ['main'],
    assetProfile: 'single-video',
    executionNote: '真实视频素材齐备时可交 impl-motion 按节拍尝试落地。',
    tags: [],
  };

  const reviewLinks = [
    {
      kind: 'repo-doc',
      label: '库内案例拆解',
      target: `examples/${record.id}.md`,
    },
    {
      kind: 'local-portal',
      label: '本地灵感库详情（需 4181 在线）',
      url: `${DEFAULT_PREVIEW_ORIGIN}/#/case/${encodeURIComponent(record.id)}`,
    },
  ];
  if (record.source?.kind === 'external' && record.source?.url) {
    reviewLinks.push({
      kind: 'external-ref',
      label: record.source.timeRange ? `原片参考（${record.source.timeRange}）` : '原片参考',
      url: record.source.url,
      author: record.source.author || null,
    });
  }

  return {
    id: record.id,
    order: record.order,
    origin: 'builtin',
    localOnly: false,
    linkedCaseId: record.id,
    rights: 'builtin',
    contentSha256: null,
    clipSha256: null,
    sourceRef: record.source?.url || record.source?.note || null,
    title: record.title,
    shortTitle: record.shortTitle,
    problem: record.problem,
    expectedEffect: record.expectedEffect,
    technique: record.technique,
    status: record.status,
    source: record.source,
    displayScope: record.displayScope,
    materials: record.materials,
    before: record.before,
    after: record.after,
    timeline: record.timeline ?? [],
    promptTemplate: record.promptTemplate || '',
    variables: record.variables ?? [],
    defaults: extractCaseDefaults(record),
    beats: extractCaseBeats(record),
    duration: record.demo?.duration ?? null,
    review: record.review || '',
    reviewLinks,
    ...meta,
  };
}

function normalizeExternalUrlKey(source) {
  if (!source || source.kind !== 'external' || !source.url) return null;
  try {
    const u = new URL(String(source.url).trim());
    const host = u.hostname.toLowerCase().replace(/^www\./, '');
    const path = u.pathname.replace(/\/+$/, '');
    const query = u.searchParams.toString();
    const range = source.timeRange ? `|${String(source.timeRange).trim()}` : '';
    return `${host}${path}${query ? `?${query}` : ''}${range}`;
  } catch {
    return String(source.url).trim().toLowerCase();
  }
}

function normalizeLocalSourceSignature(record) {
  if (!record.localOnly) return null;
  const src = String(record.sourceRef || '').trim().toLowerCase();
  const tech = String(record.technique || '').trim().toLowerCase().replace(/\s+/g, '');
  if (!src || /^本机(?:持久)?收录/.test(src)) return null;
  return `${record.linkedCaseId || 'custom'}::${src}::${tech.slice(0, 80)}`;
}

/**
 * 同一来源去重：
 * 1. 同 ID 去重（内置与本机同 ID 或重复条目只保留 1 条）
 * 2. 本机收录同 contentSha256 / 同 clipSha256 去重
 * 3. 同外部参考原片链接 + 时间段去重
 * 4. 本机收录同来源引用 + 同关联案例 + 同手法去重
 */
export function deduplicateCatalog(records) {
  const kept = [];
  const deduped = [];
  const seenIds = new Map();
  const seenContentHash = new Map();
  const seenClipHash = new Map();
  const seenUrls = new Map();
  const seenLocalSig = new Map();

  for (const rec of records) {
    const idKey = String(rec.id || '').toLowerCase();
    if (seenIds.has(idKey)) {
      deduped.push({ id: rec.id, origin: rec.origin, reason: 'duplicate-id', keptId: seenIds.get(idKey) });
      continue;
    }
    if (rec.contentSha256 && seenContentHash.has(rec.contentSha256)) {
      deduped.push({
        id: rec.id,
        origin: rec.origin,
        reason: 'duplicate-content-sha256',
        keptId: seenContentHash.get(rec.contentSha256),
      });
      continue;
    }
    if (rec.clipSha256 && seenClipHash.has(rec.clipSha256)) {
      deduped.push({
        id: rec.id,
        origin: rec.origin,
        reason: 'duplicate-clip-sha256',
        keptId: seenClipHash.get(rec.clipSha256),
      });
      continue;
    }
    const urlKey = normalizeExternalUrlKey(rec.source);
    if (urlKey && seenUrls.has(urlKey)) {
      deduped.push({
        id: rec.id,
        origin: rec.origin,
        reason: 'duplicate-source-url',
        keptId: seenUrls.get(urlKey),
      });
      continue;
    }
    const localSig = normalizeLocalSourceSignature(rec);
    if (localSig && seenLocalSig.has(localSig)) {
      deduped.push({
        id: rec.id,
        origin: rec.origin,
        reason: 'duplicate-local-source',
        keptId: seenLocalSig.get(localSig),
      });
      continue;
    }

    seenIds.set(idKey, rec.id);
    if (rec.contentSha256) seenContentHash.set(rec.contentSha256, rec.id);
    if (rec.clipSha256) seenClipHash.set(rec.clipSha256, rec.id);
    if (urlKey) seenUrls.set(urlKey, rec.id);
    if (localSig) seenLocalSig.set(localSig, rec.id);
    kept.push(rec);
  }

  return { records: kept, deduped };
}

/**
 * 加载内置案例 + 本机持久收录库并去重。
 * 绝不依赖 cwd 在库内、4181 在线或外部模型 API；库离线时返回空集合与清晰状态标记。
 */
export async function loadCatalog({
  libraryPath = null,
  localStoreDir = null,
  includeLocalStore = true,
  offline = false,
  noLibrary = false,
  noOrca = false,
  skipSkillAncestor = false,
  cwd = process.cwd(),
  env = process.env,
  homeDir = homedir(),
} = {}) {
  const located = locateLibrary({
    explicitPath: libraryPath,
    offline,
    noLibrary,
    noOrca,
    skipSkillAncestor,
    cwd,
    env,
    homeDir,
  });

  let repoCases = [];
  let parserSource = 'none';
  let parseCaseFn = fallbackParseCaseFile;

  if (located.found && located.path) {
    const tools = await tryLoadRepoTools(located.path);
    parserSource = tools.source;
    parseCaseFn = tools.parseCaseFile;

    const readme = readFileSync(join(located.path, 'README.md'), 'utf8');
    const examplesDir = join(located.path, 'examples');
    const files = readdirSync(examplesDir)
      .filter((name) => name.endsWith('.md'))
      .sort()
      .map((name) => ({ name, content: readFileSync(join(examplesDir, name), 'utf8') }));

    const baseRecords = tools.parseLibrary(readme, files);
    const manifestPath = join(located.path, 'public', 'demos', 'manifest.json');
    let manifest = null;
    if (existsSync(manifestPath)) {
      try {
        manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
      } catch {
        manifest = null;
      }
    }
    const attached = tools.attachDemoManifest(baseRecords, manifest);
    repoCases = attached.map(enrichRepoCase);
  }

  let localCases = [];
  const resolvedLocalDir = includeLocalStore && !offline ? resolveLocalStoreDir({ explicitDir: localStoreDir, env, homeDir }) : null;
  if (resolvedLocalDir && existsSync(join(resolvedLocalDir, 'index.json'))) {
    localCases = loadLocalStoreEntries({
      localStoreDir: resolvedLocalDir,
      parseCaseFileFn: parseCaseFn,
      baseOrderStart: repoCases.length + 1,
    });
  }

  const { records, deduped } = deduplicateCatalog([...repoCases, ...localCases]);
  const builtinCount = records.filter((r) => r.origin === 'builtin').length;
  const localCount = records.filter((r) => r.origin === 'local-store').length;

  let libraryStatus = 'offline';
  if (builtinCount > 0 && localCount > 0) libraryStatus = 'builtin+local';
  else if (builtinCount > 0) libraryStatus = 'builtin-only';
  else if (localCount > 0) libraryStatus = 'local-only';

  return {
    libraryStatus,
    locatedBy: located.source,
    libraryFound: located.found,
    libraryError: located.error,
    parserSource,
    totalCount: records.length,
    builtinCount,
    localCount,
    dedupedCount: deduped.length,
    deduped,
    records,
  };
}
