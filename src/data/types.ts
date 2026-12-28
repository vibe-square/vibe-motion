export type CaseStatus = '示意' | '参考' | '已复现';

/** 库内贡献者标识。与「原片作者」分开：前者整理或补充库里的记录，后者是原片出处。 */
export interface CaseContributor {
  /** 稳定贡献者标识，后续多用户时用于关联；当前记录可省略。 */
  id?: string;
  name: string;
  /** 可选署名角色，如“整理”“提示词”“复现演示”。 */
  role?: string;
}

/** 复现演示：挂在同一内容 ID 下，可与提示词来自不同贡献者（用于真实素材试剪成片）。 */
export interface CaseDemo {
  label: string;
  url?: string;
  contributor?: CaseContributor;
  note?: string;
}

/** Demo 节拍切点，用于详情页播放器定位回看。 */
export interface DemoBeat {
  at: number;
  action: string;
}

/** 渲染、变体与提示词复现三类状态严格分开记录。 */
export interface DemoVerification {
  renderPassed: boolean;
  variantPassed: boolean;
  promptReproduced: boolean;
  verifiedAt?: string;
}

/** 站内可播放的原创视觉演示元数据（由批处理入库生成，构建时按 caseId 自动关联）。 */
export interface PlayableDemo {
  id: string;
  caseId: string;
  videoUrl: string;
  posterUrl: string;
  width: number;
  height: number;
  fps: number;
  duration: number;
  sizeBytes: number;
  source: string;
  promptOrigin: string;
  prompt: string;
  defaults: Record<string, string>;
  variant: Record<string, string>;
  beats: DemoBeat[];
  verification: DemoVerification;
  /** 可选音轨信息（本地收录片段可能包含原声）。 */
  audioStreams?: number;
  hasAudio?: boolean;
  /** 标记来自本机持久收录库（local-only，不进入公开构建）。 */
  localOnly?: boolean;
  rights?: string;
  contentSha256?: string;
  clipSha256?: string;
}

/** public/demos/manifest.json 的结构。 */
export interface DemoManifest {
  version: 1;
  generatedAt: string;
  items: PlayableDemo[];
}

export interface PromptVariable {
  /** 变量名，不含花括号，如：短语一 */
  name: string;
  description: string;
  /** 从说明里提取的示例值，如：换风格 */
  example?: string;
}

export interface TimelineRow {
  /** 成片时间 */
  time: string;
  /** 取自原素材 */
  source: string;
  /** 画面与声音 */
  action: string;
}

export interface CaseSource {
  kind: 'external' | 'text';
  /** 原片标题（不含括号内的时间段） */
  title?: string;
  /** 原片链接，带准确时间点参数 */
  url?: string;
  /** 原片展示时间段，如 00:16–00:23 */
  timeRange?: string;
  /** 原片作者或发布频道名 */
  author?: string;
  /** 原片出处的完整署名说明 */
  authorNote?: string;
  /** 文字示意时的说明，或外部出处的补充说明 */
  note: string;
}

export interface CaseRecord {
  /** 稳定内容 ID：examples/ 下的文件名（不含 .md），标题改动也不变。 */
  id: string;
  /** 在 README 索引中的顺序，从 1 开始。 */
  order: number;
  title: string;
  /** 标题冒号前的剪法短名；没有冒号时取去掉问号后的标题。 */
  shortTitle: string;
  /** 标题冒号后的具体问题；没有冒号时为空。 */
  problem: string;
  expectedEffect: string;
  technique: string;
  status: CaseStatus;
  source: CaseSource;
  displayScope: string;
  materials: string;
  before: { label: string; text: string };
  after: { label: string; text: string };
  timelineIntro: string;
  timeline: TimelineRow[];
  promptIntro: string;
  promptTemplate: string;
  variables: PromptVariable[];
  review: string;
  testRecord: string;
  /** 可选的库内贡献者；当前 Markdown 未填写时为空数组，界面不占位。 */
  contributors: CaseContributor[];
  /** 可选的复现演示；当前 Markdown 未填写时为空数组，界面不占位。 */
  demos: CaseDemo[];
  /** 可选的站内可播放原创视觉演示；由构建时读取 public/demos/manifest.json 自动挂载。 */
  demo?: PlayableDemo;
  /** 本机持久收录扩展字段（仅回环预览动态加载，不进入公开静态构建）。 */
  localOnly?: boolean;
  rights?: string;
  promptOrigin?: string;
  promptOriginal?: string | null;
  contentSha256?: string;
  clipSha256?: string;
}

/** 数据读取边界：界面只依赖这个接口，后续换静态 JSON 或接口时不必改页面。 */
export interface CaseRepository {
  list(): CaseRecord[];
  get(id: string): CaseRecord | undefined;
}
