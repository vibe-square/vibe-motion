/**
 * 多维检索与跨剪法家族多样性筛选：
 * - 不直接输出机械关键词得分或固定前三名；
 * - 区分强相关/中相关/弱相关/无关，不足 3 条不同剪法时明确提示用原创建议补足；
 * - 如实评估素材契合度与是否可直接交给 impl-motion 渲染（缺素材或需宿主工具绝不标为可直接渲染）。
 */

const STOP_WORDS = new Set([
  '我不知道',
  '不知道',
  '怎么剪',
  '怎么处理',
  '给我',
  '三个',
  '三种',
  '思路',
  '方案',
  '剪法',
  '这一段',
  '这段',
  '片段',
  '视频',
  '项目',
  '当前',
  '工程',
  '帮我',
  '一下',
  '可以',
  '想要',
  '我想',
  '一个',
  '一段',
  '应该',
  '感觉',
  '有点',
  '但是',
  '然后',
  '因为',
  '所以',
  '如果',
  '需要',
  '什么',
  '如何',
  '没有',
  '上的',
  '中的',
  '里的',
  '观众',
  '让观',
  '画面',
  '的',
  '了',
  '把',
  '和',
  '与',
  '在',
  '从',
  '到',
  '让',
  '是',
  '很',
  '太',
  '就',
  '都',
  '也',
]);

const NEGATION_CLAUSE_RE =
  /(?:也不|而不|并不)?(?:不需要|不要|不做|不用|不加|不想用|不想|不用做|别用|别加|无需|没有|并非|非)[^，。！？?!、；;\s]{1,12}/g;

function splitPositiveAndNegated(text) {
  const norm = normalizeText(text);
  const negated = [];
  const positive = norm.replace(NEGATION_CLAUSE_RE, (m) => {
    negated.push(m);
    return ' ';
  });
  return {
    positive: positive.replace(/\s+/g, ' ').trim(),
    negatedText: negated.join(' '),
  };
}

/** 常见剪辑表达困难 -> 语义概念同义扩展（用于提高自然语言问题召回，而不靠硬编码结果） */
const CONCEPT_EXPANSIONS = [
  { pattern: /横评|对比|两版|两个版本|双版|a\/b|ab测试|pk|比出高低|哪个更好/i, terms: ['对比', '两版', '横评', '同屏', '双窗', '区分'] },
  { pattern: /录屏|界面|软件|操作|演示|网页|app|工具/i, terms: ['录屏', '操作', '界面', '演示', '聚焦'] },
  { pattern: /改稿|三次|三版|迭代|复盘|修改过程|三轮|三步|三点/i, terms: ['三句', '阶段', '过程', '时间轴', '重音', '排版', '前后对照', '递进'] },
  { pattern: /口播|讲解|独白|说话|对着镜头|念稿|讲故事|访谈/i, terms: ['口播', '讲解', '观点', '重点', '节拍', '开头'] },
  { pattern: /停顿|水词|嗯啊|口误|卡壳|说错|重来|气口|精剪|粗剪|跳切|磕巴|剪干净/i, terms: ['停顿', '水词', '重来', '气口', '精剪', '收缩', '跳切', '口播', '节奏'] },
  { pattern: /太平|太闷|没节奏|拖沓|太长|绕太久|抓不住重点|无聊/i, terms: ['重点', '先说', '节奏', '顿挫', '快切', '反差', '切镜'] },
  { pattern: /信息太多|看不清|找不到重点|字太小|细节/i, terms: ['聚焦', '局部', '特写', '放大', '重点', '遮罩'] },
  { pattern: /提示词|指令|要求|兑现|验货|核对|照着做/i, terms: ['核验', '指令条', '逐句', '提示词', '对照'] },
  { pattern: /转场|硬切|太跳|衔接|过渡/i, terms: ['转场', '顺滑', '衔接', '同向', '留白'] },
  { pattern: /动作|发飘|没力量|冲击|高潮|慢动作/i, terms: ['动作', '分量', '慢放', '快切', '冲击'] },
  { pattern: /数据|比例|占比|成本|耗时|流程|因果|分布|转化|拆解/i, terms: ['占比', '拆解', '数据', '流程', '矩阵', '因果'] },
  { pattern: /图表|散点|变形|坍缩|质心|连线|翻页|原地生长|科学插画/i, terms: ['图表', '散点', '数据变形', '坍缩', '连续变形', '连线', '翻页'] },
  { pattern: /计数|滚数|数字标签|胶囊|遮罩转场|放大转场|报数字|证据卡|结果清单/i, terms: ['计数', '数字', '标签', '胶囊', '遮罩', '放大转场', '结果清单', '一一对应'] },
  { pattern: /工作流|一根线|一条线|主线|串联|多步骤|下划线|光标|三选一|应用到时间线|工具流程/i, terms: ['工作流', '一根线', '主线', '串联', '多步骤', '光标', '三选一', '时间线', '界面演示'] },
];

const ASSET_ALIASES = {
  'text-only': 'script-only',
  'script': 'script-only',
  'transcript': 'script-only',
  '文稿': 'script-only',
  '纯文稿': 'script-only',
  '无素材': 'script-only',
  'talking-head': 'talking-head',
  '口播': 'talking-head',
  '单机位口播': 'talking-head',
  'single-talking-head': 'talking-head',
  'single-video': 'single-video',
  '单段视频': 'single-video',
  '单视频': 'single-video',
  'two-clips': 'two-clips',
  '两段视频': 'two-clips',
  '两版录屏': 'two-screen-clips',
  'two-screen-clips': 'two-screen-clips',
  'screen': 'screen-recording',
  'screen-recording': 'screen-recording',
  '录屏': 'screen-recording',
  'speaker': 'talking-head',
  'dual-cam': 'two-angles',
  '双机位': 'two-angles',
  'two-angles': 'two-angles',
  'b-roll': 'multi-clips',
  '多镜头': 'multi-clips',
  'multi-clips': 'multi-clips',
  'cards': 'cards',
  '配图': 'cards',
  'stills': 'four-stills',
  '多图': 'four-stills',
};

export function normalizeAssetTokens(rawAssets) {
  if (!rawAssets) return [];
  const list = Array.isArray(rawAssets)
    ? rawAssets
    : String(rawAssets)
        .split(/[,，、;\s]+/)
        .filter(Boolean);
  const normalized = new Set();
  for (const item of list) {
    const key = String(item).trim().toLowerCase();
    if (!key) continue;
    const mapped = ASSET_ALIASES[key] || key;
    normalized.add(mapped);
    if (mapped === 'two-screen-clips') {
      normalized.add('two-clips');
      normalized.add('screen-recording');
    }
  }
  return [...normalized];
}

function normalizeText(str) {
  return String(str || '')
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[\u3000\s]+/g, ' ')
    .trim();
}

function tokenizeQuery(text) {
  const { positive, negatedText } = splitPositiveAndNegated(text);
  const norm = positive;
  const rawWords = norm
    .split(/[\s,，。！？?!、；;：:（）()《》【】\[\]"'“”‘’/\\|+-]+/)
    .filter((w) => w.length > 0 && !STOP_WORDS.has(w));

  const grams = [];
  for (const w of rawWords) {
    if (/^[a-z0-9_-]+$/.test(w)) {
      if (w.length >= 2) grams.push(w);
    } else {
      const chars = [...w];
      if (chars.length <= 2) {
        if (!STOP_WORDS.has(w)) grams.push(w);
      } else {
        for (let i = 0; i < chars.length - 1; i++) {
          const g2 = chars[i] + chars[i + 1];
          if (!STOP_WORDS.has(g2)) grams.push(g2);
        }
        for (let i = 0; i < chars.length - 2; i++) {
          const g3 = chars[i] + chars[i + 1] + chars[i + 2];
          if (!STOP_WORDS.has(g3)) grams.push(g3);
        }
      }
    }
  }

  const expandedConcepts = [];
  for (const rule of CONCEPT_EXPANSIONS) {
    if (rule.pattern.test(norm)) {
      expandedConcepts.push(...rule.terms);
    }
  }

  return {
    norm,
    negatedText,
    words: [...new Set(rawWords)],
    grams: [...new Set(grams)],
    concepts: [...new Set(expandedConcepts)],
  };
}

/**
 * 如实评估素材匹配度与是否可直接交给 impl-motion 渲染。
 * 核心底线：
 * - 仅有文稿（script-only）绝不标为 directRenderable；
 * - 宿主图形/动效/多机位案例（host-tool-or-manual）绝不标为 directRenderable；
 * - 双素材引擎缺第二段素材时明确列出缺口并标 directRenderable: false。
 */
export function assessAssetFit(record, assetTokens) {
  const hasAnyAssetsDeclared = assetTokens.length > 0;
  const isScriptOnly =
    assetTokens.includes('script-only') &&
    !assetTokens.some((t) =>
      ['talking-head', 'single-video', 'two-clips', 'two-screen-clips', 'screen-recording', 'multi-clips', 'two-angles'].includes(t),
    );
  const hasTwoClips = assetTokens.includes('two-clips') || assetTokens.includes('two-screen-clips');
  const hasSpeaker = assetTokens.includes('talking-head') || assetTokens.includes('two-angles');
  const hasScreen = assetTokens.includes('screen-recording') || assetTokens.includes('two-screen-clips');
  const hasAnyVideo =
    hasTwoClips || hasSpeaker || hasScreen || assetTokens.includes('single-video') || assetTokens.includes('multi-clips');

  if (record.executionCapability === 'host-tool-or-manual') {
    const gaps = [];
    if (isScriptOnly) gaps.push('当前仅有文稿，尚无实拍或成图素材');
    if (record.id === 'dual-angle-gaze-cut' && !assetTokens.includes('two-angles')) {
      gaps.push('缺少正/侧双机位画面（需两机位实拍或改用单机位景别方案）');
    }
    if (record.id === 'asset-grid-closeup' && !assetTokens.includes('four-stills')) {
      gaps.push('需要同一主体的 4 张多角度/多版本素材');
    }
    gaps.push('核心动效/合成需宿主工具（Remotion / AE / 剪辑软件）制作');
    return {
      assetFit: 'host-tool-required',
      directRenderable: false,
      missingSummary: gaps.join('；'),
    };
  }

  if (isScriptOnly) {
    return {
      assetFit: 'missing',
      directRenderable: false,
      missingSummary: `当前仅有文稿，缺少对应视频素材（需要：${(record.requiredRoles || ['main']).join(' / ')}）；选定后需先补素材或先按切点表在剪辑软件排轨。`,
    };
  }

  if (!hasAnyAssetsDeclared) {
    return {
      assetFit: 'unverified',
      directRenderable: false,
      missingSummary: `尚未确认手头素材是否齐备（需要：${(record.requiredRoles || ['main']).join(' / ')}）；选定前需核对素材路径。`,
    };
  }

  if (record.implMotionEngine === 'diagonal-dual-compare' || record.implMotionEngine === 'split-seam-motion') {
    if (hasTwoClips) {
      return { assetFit: 'ready', directRenderable: true, missingSummary: null };
    }
    return {
      assetFit: 'missing',
      directRenderable: false,
      missingSummary: '缺少第二段可同步对比的视频素材（需 clipA 与 clipB 两段真实视频）。',
    };
  }

  if (record.implMotionEngine === 'corner-pip-walkthrough') {
    if (hasSpeaker && hasScreen) {
      return { assetFit: 'ready', directRenderable: true, missingSummary: null };
    }
    const missing = [];
    if (!hasSpeaker) missing.push('讲解者口播画面（speaker）');
    if (!hasScreen) missing.push('主画面操作录屏（screen）');
    return {
      assetFit: 'partial',
      directRenderable: false,
      missingSummary: `缺少 ${missing.join(' 与 ')}，补齐前不可直接渲染画中画方案。`,
    };
  }

  if (record.id === 'whip-silhouette-release' && !assetTokens.includes('multi-clips')) {
    return {
      assetFit: 'partial',
      directRenderable: false,
      missingSummary: '需要 4–5 段同向移动短镜与 1 段留白释放镜头；单段素材无法直接出完整效果。',
    };
  }

  if (hasAnyVideo) {
    return { assetFit: 'ready', directRenderable: true, missingSummary: null };
  }

  return {
    assetFit: 'missing',
    directRenderable: false,
    missingSummary: '缺少可解码的视频素材文件，补齐前不可直接渲染。',
  };
}

function scoreRecord(record, queryTokens, assetTokens, context = {}) {
  const fields = {
    shortTitle: normalizeText(record.shortTitle),
    problem: normalizeText(`${record.problem} ${record.before?.text ?? ''}`),
    technique: normalizeText(
      `${record.technique} ${record.after?.text ?? ''} ${(record.beats ?? []).map((b) => b.action).join(' ')}`,
    ),
    effect: normalizeText(record.expectedEffect),
    tags: normalizeText((record.tags ?? []).join(' ')),
    materials: normalizeText(record.materials),
  };

  let semanticScore = 0;
  let strongSignals = 0;
  const matchedSignals = new Set();

  for (const term of queryTokens.concepts) {
    let hit = false;
    if (fields.tags.includes(term)) {
      semanticScore += 6.5;
      hit = true;
    }
    if (fields.shortTitle.includes(term)) {
      semanticScore += 5.5;
      hit = true;
    }
    if (fields.problem.includes(term) || fields.technique.includes(term)) {
      semanticScore += 4.0;
      hit = true;
    }
    if (fields.effect.includes(term)) {
      semanticScore += 2.5;
      hit = true;
    }
    if (hit) {
      strongSignals++;
      matchedSignals.add(term);
    }
  }

  for (const w of queryTokens.words) {
    if (w.length < 2) continue;
    let hit = false;
    if (fields.shortTitle.includes(w) || fields.tags.includes(w)) {
      semanticScore += w.length >= 3 ? 6 : 4;
      hit = true;
    }
    if (fields.problem.includes(w) || fields.technique.includes(w)) {
      semanticScore += w.length >= 3 ? 4.5 : 3;
      hit = true;
    }
    if (fields.effect.includes(w)) {
      semanticScore += 2.5;
      hit = true;
    }
    if (hit) {
      strongSignals++;
      matchedSignals.add(w);
    }
  }

  for (const g of queryTokens.grams) {
    if (matchedSignals.has(g)) continue;
    const bonus = g.length >= 3 ? 2.4 : 1.1;
    let hit = false;
    if (fields.shortTitle.includes(g) || fields.tags.includes(g)) {
      semanticScore += bonus * 2.2;
      hit = true;
    } else if (fields.problem.includes(g) || fields.technique.includes(g) || fields.effect.includes(g)) {
      semanticScore += bonus * 1.4;
      hit = true;
    }
    if (hit) matchedSignals.add(g);
  }

  // 若用户明确排除了某类手法（例如“不加字”“不做对比”“单机位”），做温和降权避免误推
  if (queryTokens.negatedText) {
    if (/字|字幕|标题/.test(queryTokens.negatedText) && record.family === 'text-verify') {
      semanticScore = Math.max(0, semanticScore - 10);
    }
    if (/对比|横评|双窗|分屏/.test(queryTokens.negatedText) && record.family === 'dual-compare') {
      semanticScore = Math.max(0, semanticScore - 10);
    }
    if (/双机位/.test(queryTokens.negatedText) && record.id === 'dual-angle-gaze-cut') {
      semanticScore = Math.max(0, semanticScore - 10);
    }
  }
  if (/单机位/.test(queryTokens.norm) && record.id === 'dual-angle-gaze-cut') {
    semanticScore = Math.max(0, semanticScore - 8);
  }

  const fit = assessAssetFit(record, assetTokens);

  // 素材契合度只作温和排序微调，绝不把无关案例硬拉成高相关！
  let rankingScore = semanticScore;
  if (semanticScore > 0) {
    if (fit.assetFit === 'ready') rankingScore += 4.5;
    else if (fit.assetFit === 'partial') rankingScore += 1.0;
    else if (fit.assetFit === 'host-tool-required' && assetTokens.includes('script-only')) rankingScore += 1.2;
    else if (fit.assetFit === 'missing' && !assetTokens.includes('script-only')) rankingScore -= 3.5;

    // 针对画幅微调（例如横屏两版录屏放进 9:16 竖屏时斜对角双窗优势明显）
    if (context.aspect === '9:16' && record.id === 'diagonal-dual-compare' && assetTokens.includes('two-clips')) {
      rankingScore += 3.0;
    }
  }

  // 根据纯语义得分判定相关强度，防止无关片段误用库内案例
  let matchStrength = 'none';
  if (semanticScore >= 14 && (strongSignals >= 2 || matchedSignals.size >= 3)) {
    matchStrength = 'strong';
  } else if (semanticScore >= 8 && matchedSignals.size >= 2) {
    matchStrength = 'moderate';
  } else if (semanticScore >= 3.5) {
    matchStrength = 'weak';
  }

  return {
    record,
    semanticScore: Math.round(semanticScore * 10) / 10,
    rankingScore: Math.round(rankingScore * 10) / 10,
    matchStrength,
    matchedSignals: [...matchedSignals].slice(0, 8),
    ...fit,
  };
}

/**
 * 跨家族多样性筛选：
 * 优先保证前几条候选覆盖不同剪法家族，同时给当前助手足够的真实候选用以比较与适配。
 */
function pickDiverseCandidates(scored, limit) {
  const sorted = [...scored].sort(
    (a, b) =>
      b.rankingScore - a.rankingScore ||
      b.semanticScore - a.semanticScore ||
      a.record.order - b.record.order,
  );

  const selected = [];
  const usedIds = new Set();
  const usedFamilies = new Set();

  // 第一轮：按家族去重，先挑出每个家族里最贴合的代表
  for (const item of sorted) {
    if (selected.length >= limit) break;
    if (usedFamilies.has(item.record.family)) continue;
    selected.push(item);
    usedIds.add(item.record.id);
    usedFamilies.add(item.record.family);
  }

  // 第二轮：如果本机授权收录有中高相关命中但被同家族内置案例挤掉，补进候选池供助手权衡
  for (const item of sorted) {
    if (selected.length >= limit) break;
    if (usedIds.has(item.record.id)) continue;
    if (item.record.origin === 'local-store' && (item.matchStrength === 'strong' || item.matchStrength === 'moderate')) {
      selected.push(item);
      usedIds.add(item.record.id);
    }
  }

  // 第三轮：按综合得分补齐剩余候选位
  for (const item of sorted) {
    if (selected.length >= limit) break;
    if (usedIds.has(item.record.id)) continue;
    selected.push(item);
    usedIds.add(item.record.id);
  }

  return selected;
}

/**
 * 在目录中检索并整理候选剪法，供当前助手筛选并适配为 A/B/C 三个真正不同的剪法。
 */
export function searchEditingOptions(catalog, options = {}) {
  const queryParts = [options.query, options.problem, options.goal, options.segmentText].filter(Boolean);
  const combinedQuery = queryParts.join(' ').trim();
  const assetTokens = normalizeAssetTokens(options.assets);
  const excludeIds = new Set(
    (Array.isArray(options.excludeIds) ? options.excludeIds : String(options.excludeIds || '').split(/[,，\s]+/))
      .map((s) => s.trim().toLowerCase())
      .filter(Boolean),
  );
  const limit = Number.isFinite(Number(options.limit)) && Number(options.limit) > 0 ? Math.min(20, Number(options.limit)) : 9;

  const availableRecords = (catalog.records || []).filter((r) => !excludeIds.has(r.id.toLowerCase()));

  if (!combinedQuery) {
    const fallbackPool = availableRecords.slice(0, limit).map((record) => {
      const fit = assessAssetFit(record, assetTokens);
      return {
        record,
        semanticScore: 0,
        rankingScore: 0,
        matchStrength: 'none',
        matchedSignals: [],
        ...fit,
      };
    });
    return {
      query: '',
      assetTokens,
      excludedIds: [...excludeIds],
      libraryStatus: catalog.libraryStatus,
      coverage: {
        matchedRelevantCount: 0,
        distinctRelevantFamilies: 0,
        needsOriginalSuggestions: 3,
        advisory: '未提供片段表达困难或目标效果描述；请先结合当前段落内容提炼想解决的问题，再筛选或生成 A/B/C 方案。',
      },
      candidates: fallbackPool.map(formatCandidateForAssistant),
    };
  }

  const queryTokens = tokenizeQuery(combinedQuery);
  const scored = availableRecords.map((record) =>
    scoreRecord(record, queryTokens, assetTokens, {
      aspect: options.aspect || null,
      duration: options.duration || null,
    }),
  );

  const relevant = scored.filter((item) => item.matchStrength === 'strong' || item.matchStrength === 'moderate');
  const weak = scored.filter((item) => item.matchStrength === 'weak');

  const diverseRelevant = pickDiverseCandidates(relevant, limit);
  const distinctFamilies = new Set(diverseRelevant.map((x) => x.record.family));
  const shortfall = Math.max(0, 3 - Math.min(diverseRelevant.length, distinctFamilies.size));

  // 仅当相关命中很少时附带少量弱参考（明确标 matchStrength: 'weak'），绝不冒充强命中
  const weakExtras =
    diverseRelevant.length < 3
      ? pickDiverseCandidates(weak, Math.min(3, Math.max(0, 4 - diverseRelevant.length)))
      : [];

  let advisory;
  if (catalog.libraryStatus === 'offline' || availableRecords.length === 0) {
    advisory =
      '当前灵感库离线或无可用案例：请完全基于该片段的文案、素材与前后衔接推导 A/B/C 三种不同剪法，并全部明确标注“原创建议（未关联库内案例）”，严禁编造库内案例名或链接。';
  } else if (diverseRelevant.length === 0) {
    advisory =
      '库内未命中与该片段表达困难明显相符的案例：请不要强行套用无关案例，直接从片段本身推导 A/B/C 三种不同原创建议，明确标注“原创建议（无库内案例引用）”。';
  } else if (shortfall > 0) {
    advisory = `库内仅命中 ${diverseRelevant.length} 条（覆盖 ${distinctFamilies.size} 个剪法家族）较贴合案例，不足 3 种真正不同的剪法；请用其中贴合的案例并补足 ${shortfall} 个“原创建议（未关联库内案例）”，保证 A/B/C 差异清晰且不编造案例。`;
  } else {
    advisory = `库内命中 ${diverseRelevant.length} 条候选（覆盖 ${distinctFamilies.size} 个不同剪法家族）；请结合当前片段具体上下文、前后衔接与可用素材，从中筛选并适配为 A/B/C 三个真正不同、可比较的剪法，切勿直接照搬关键词排序前三。`;
  }

  return {
    query: combinedQuery,
    assetTokens,
    excludedIds: [...excludeIds],
    libraryStatus: catalog.libraryStatus,
    counts: {
      totalCatalog: catalog.totalCount,
      builtin: catalog.builtinCount,
      localStore: catalog.localCount,
      deduped: catalog.dedupedCount,
      strongMatches: scored.filter((x) => x.matchStrength === 'strong').length,
      moderateMatches: scored.filter((x) => x.matchStrength === 'moderate').length,
      weakMatches: weak.length,
    },
    coverage: {
      matchedRelevantCount: diverseRelevant.length,
      distinctRelevantFamilies: distinctFamilies.size,
      needsOriginalSuggestions: shortfall,
      advisory,
    },
    candidates: [...diverseRelevant, ...weakExtras].map(formatCandidateForAssistant),
  };
}

function formatCandidateForAssistant(item) {
  const r = item.record;
  return {
    id: r.id,
    origin: r.origin,
    localOnly: r.localOnly,
    linkedCaseId: r.linkedCaseId,
    shortTitle: r.shortTitle,
    title: r.title,
    family: r.family,
    familyLabel: r.familyLabel,
    status: r.status,
    matchStrength: item.matchStrength,
    matchedSignals: item.matchedSignals,
    problem: r.problem,
    expectedEffect: r.expectedEffect,
    technique: r.technique,
    before: r.before?.text || '',
    after: r.after?.text || '',
    materials: r.materials,
    requiredRoles: r.requiredRoles,
    implMotionEngine: r.implMotionEngine,
    executionCapability: r.executionCapability,
    assetFit: item.assetFit,
    directRenderable: item.directRenderable,
    missingSummary: item.missingSummary,
    executionNote: r.executionNote,
    beats: r.beats,
    variables: (r.variables || []).map((v) => ({
      name: v.name,
      description: v.description || '',
      example: v.example || r.defaults?.[v.name] || '',
    })),
    duration: r.duration,
    review: r.review,
    reviewLinks: r.reviewLinks,
  };
}
