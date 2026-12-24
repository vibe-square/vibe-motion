import type {
  CaseContributor,
  CaseDemo,
  CaseRecord,
  CaseSource,
  CaseStatus,
  DemoManifest,
  PlayableDemo,
  PromptVariable,
  TimelineRow,
} from '../src/data/types.ts';

export interface CaseFile {
  name: string;
  content: string;
}

const STATUSES: readonly CaseStatus[] = ['示意', '参考', '已复现'];

function splitSections(markdown: string): { head: string[]; sections: Map<string, string[]> } {
  const lines = markdown.replace(/\r\n?/g, '\n').replace(/^\uFEFF/, '').split('\n');
  const head: string[] = [];
  const sections = new Map<string, string[]>();
  let current: string[] | null = null;
  for (const line of lines) {
    const m = /^##\s+(.+?)\s*$/.exec(line);
    if (m) {
      current = [];
      sections.set(m[1].trim(), current);
    } else if (current) {
      current.push(line);
    } else {
      head.push(line);
    }
  }
  return { head, sections };
}

/** 读取 `- **标签** 内容` 形式的列表项；返回保留顺序的 [标签, 内容] 对。 */
function readBullets(lines: string[]): Array<[string, string]> {
  const out: Array<[string, string]> = [];
  for (const line of lines) {
    const m = /^-\s+\*\*(.+?)\*\*\s*(.*)$/.exec(line.trim());
    if (m) out.push([m[1].trim(), m[2].trim()]);
  }
  return out;
}

function field(bullets: Array<[string, string]>, label: string): string {
  return bullets.find(([key]) => key === label)?.[1] ?? '';
}

function parseSource(raw: string): CaseSource {
  const text = raw.trim();
  const link = /^\[(.+?)\]\((https?:\/\/[^\s)]+)\)\s*(.*)$/.exec(text);
  if (!link) {
    return { kind: 'text', note: text };
  }
  const [, linkLabel, url, tail] = link;
  const timeMatch = /[（(]\s*(\d{1,2}:\d{2})\s*[–\-—~至]\s*(\d{1,2}:\d{2})\s*[）)]/.exec(linkLabel);
  const timeRange = timeMatch ? `${timeMatch[1]}–${timeMatch[2]}` : undefined;
  const title = linkLabel.replace(/[（(]\s*\d{1,2}:\d{2}\s*[–\-—~至]\s*\d{1,2}:\d{2}\s*[）)]\s*$/, '').trim();
  const authorNote = tail.replace(/^[，,。；;\s]+/, '').replace(/`/g, '').trim();
  const authorMatch =
    /官方发布频道\s+([^（(，,]+)/.exec(authorNote) ?? /作者\s+([^（(，,]+)/.exec(authorNote);
  const author = authorMatch ? authorMatch[1].trim() : authorNote || undefined;
  return {
    kind: 'external',
    title: title || linkLabel,
    url,
    timeRange,
    author,
    authorNote: authorNote || undefined,
    note: authorNote,
  };
}

function parseTimeline(lines: string[]): { intro: string; rows: TimelineRow[] } {
  const tableLines: string[] = [];
  const introLines: string[] = [];
  for (const line of lines) {
    if (line.trim().startsWith('|')) tableLines.push(line.trim());
    else introLines.push(line);
  }
  const intro = introLines.join('\n').replace(/\n{3,}/g, '\n\n').trim();
  const isSeparator = (line: string) => /^\|?[\s:|-]+\|?$/.test(line) && line.includes('-');
  const cellsOf = (line: string) =>
    line
      .replace(/^\|/, '')
      .replace(/\|$/, '')
      .replace(/\\\|/g, '\u0000')
      .split('|')
      .map((cell) => cell.replace(/\u0000/g, '|').trim());
  const rows: TimelineRow[] = [];
  let headerSeen = false;
  for (const line of tableLines) {
    if (isSeparator(line)) {
      headerSeen = true;
      continue;
    }
    if (!headerSeen) continue; // 表头行
    const [time = '', source = '', action = ''] = cellsOf(line);
    if (time || source || action) rows.push({ time, source, action });
  }
  return { intro, rows };
}

function parsePrompt(lines: string[]): { intro: string; variables: PromptVariable[]; template: string } {
  const variables: PromptVariable[] = [];
  const introLines: string[] = [];
  const codeLines: string[] = [];
  let inFence = false;
  for (const line of lines) {
    const fence = /^\s*```(.*)$/.exec(line);
    if (fence) {
      inFence = !inFence;
      continue;
    }
    if (inFence) {
      codeLines.push(line);
      continue;
    }
    const variable = /^-\s+`\{\{\s*([^{}]+?)\s*\}\}`\s*=\s*(.+)$/.exec(line.trim());
    if (variable) {
      const description = variable[2].trim();
      const exampleMatch = /如\s*[“"]([^”"]+)[”"]/.exec(description);
      variables.push({
        name: variable[1].trim(),
        description,
        example: exampleMatch ? exampleMatch[1] : undefined,
      });
      continue;
    }
    if (line.trim().startsWith('- ')) continue;
    introLines.push(line);
  }
  return {
    intro: introLines.join('\n').trim(),
    variables,
    template: codeLines.join('\n').trim(),
  };
}

function parseContributors(raw: string): CaseContributor[] {
  if (!raw.trim()) return [];
  return raw
    .split(/[、,，]/)
    .map((part) => part.trim())
    .filter(Boolean)
    .map((part) => {
      const m = /^(.+?)（(.+?)）$/.exec(part);
      return m ? { name: m[1].trim(), role: m[2].trim() } : { name: part };
    });
}

function parseDemos(raw: string): CaseDemo[] {
  const demos: CaseDemo[] = [];
  const linkRe = /\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g;
  let m: RegExpExecArray | null;
  while ((m = linkRe.exec(raw))) {
    demos.push({ label: m[1].trim(), url: m[2].trim() });
  }
  return demos;
}

export function parseCaseFile(fileName: string, markdown: string, order: number): CaseRecord {
  const id = fileName.replace(/\.md$/i, '');
  const { head, sections } = splitSections(markdown);
  const titleLine = head.find((line) => /^#\s+/.test(line));
  const title = titleLine ? titleLine.replace(/^#\s+/, '').trim() : id;
  const colon = title.indexOf('：');
  const shortTitle = colon >= 0 ? title.slice(0, colon).trim() : title.replace(/[？?]\s*$/, '').trim();
  const problem = colon >= 0 ? title.slice(colon + 1).trim() : '';

  const headBullets = readBullets(head);
  const statusRaw = field(headBullets, '状态');
  const status: CaseStatus = STATUSES.includes(statusRaw as CaseStatus) ? (statusRaw as CaseStatus) : '示意';

  const beforeAfter = readBullets(sections.get('剪前与剪后') ?? []);
  const beforePair = beforeAfter.find(([label]) => label.startsWith('剪前'));
  const afterPair = beforeAfter.find(([label]) => label.startsWith('剪后'));

  const timeline = parseTimeline(sections.get('节奏与切点') ?? []);
  const prompt = parsePrompt(sections.get('可复制提示词') ?? []);
  const reviewBullets = readBullets(sections.get('回看与实测') ?? []);

  const sourceRaw = field(headBullets, '参考来源');
  const contributorRaw = field(headBullets, '贡献者');
  const demoRaw = field(headBullets, '复现演示');

  return {
    id,
    order,
    title,
    shortTitle,
    problem,
    expectedEffect: field(headBullets, '预期效果'),
    technique: field(headBullets, '怎么剪'),
    status,
    source: parseSource(sourceRaw),
    displayScope: field(headBullets, '展示范围'),
    materials: field(headBullets, '需要的素材'),
    before: { label: beforePair?.[0] ?? '剪前', text: beforePair?.[1] ?? '' },
    after: { label: afterPair?.[0] ?? '剪后', text: afterPair?.[1] ?? '' },
    timelineIntro: timeline.intro,
    timeline: timeline.rows,
    promptIntro: prompt.intro,
    promptTemplate: prompt.template,
    variables: prompt.variables,
    review: field(reviewBullets, '怎么回看'),
    testRecord: field(reviewBullets, '实测记录'),
    contributors: parseContributors(contributorRaw),
    demos: parseDemos(demoRaw),
  };
}

/**
 * 解析 README 索引与 examples/*.md。
 * 顺序以 README 索引表为准；还没写进索引的新文件按文件名排在最后，提示词变量仍以案例文件为准。
 * 模板文件 TEMPLATE.md 不参与生成。
 */
export function parseLibrary(readme: string, files: CaseFile[]): CaseRecord[] {
  const ordered: string[] = [];
  const linkRe = /\]\(examples\/([A-Za-z0-9_-]+)\.md\)/g;
  let m: RegExpExecArray | null;
  while ((m = linkRe.exec(readme))) {
    if (!ordered.includes(m[1])) ordered.push(m[1]);
  }
  const contents = new Map(
    files
      .filter((f) => f.name.endsWith('.md') && f.name !== 'TEMPLATE.md')
      .map((f) => [f.name.replace(/\.md$/i, ''), f.content]),
  );
  const records: CaseRecord[] = [];
  let order = 1;
  for (const id of ordered) {
    const content = contents.get(id);
    if (content === undefined) continue;
    records.push(parseCaseFile(`${id}.md`, content, order++));
    contents.delete(id);
  }
  for (const id of [...contents.keys()].sort()) {
    records.push(parseCaseFile(`${id}.md`, contents.get(id) as string, order++));
  }
  return records;
}

/**
 * 将构建时读取到的原创 Demo 清单按 caseId（优先）或 id 合并到案例记录中。
 * 仅挂载渲染与变体验证均通过的条目，不覆盖案例原有来源、状态、变量与文案。
 */
export function attachDemoManifest(
  records: readonly CaseRecord[],
  manifest: DemoManifest | null | undefined,
): CaseRecord[] {
  if (!manifest || !Array.isArray(manifest.items) || manifest.items.length === 0) {
    return records.map((record) => ({ ...record }));
  }
  const byCaseId = new Map<string, PlayableDemo>();
  for (const item of manifest.items) {
    if (!item || typeof item.caseId !== 'string' || !item.caseId.trim()) continue;
    if (!item.verification?.renderPassed || !item.verification?.variantPassed) continue;
    byCaseId.set(item.caseId.trim(), item);
  }
  return records.map((record) => {
    const demo = byCaseId.get(record.id);
    return demo ? { ...record, demo } : { ...record };
  });
}
