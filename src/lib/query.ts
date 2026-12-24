import type { CaseRecord, CaseStatus } from '../data/types.ts';

export type SearchScope = 'all' | 'problem' | 'technique' | 'effect';
export type StatusFilter = 'all' | CaseStatus;

export interface CaseFilter {
  query: string;
  scope: SearchScope;
  status: StatusFilter;
}

export const DEFAULT_FILTER: CaseFilter = { query: '', scope: 'all', status: 'all' };

export const SCOPE_LABELS: Record<SearchScope, string> = {
  all: '全部',
  problem: '问题',
  technique: '手法',
  effect: '效果',
};

export const STATUS_FILTERS: readonly StatusFilter[] = ['all', '参考', '示意', '已复现'];

export function normalizeText(input: string): string {
  return input.normalize('NFKC').toLowerCase().replace(/\s+/g, ' ').trim();
}

function problemText(c: CaseRecord): string {
  return [c.title, c.problem, c.before.label, c.before.text].join(' ');
}

function techniqueText(c: CaseRecord): string {
  return [
    c.technique,
    c.before.label,
    c.before.text,
    c.after.label,
    c.after.text,
    ...c.timeline.flatMap((row) => [row.time, row.source, row.action]),
  ].join(' ');
}

function effectText(c: CaseRecord): string {
  return [c.expectedEffect, c.after.label, c.after.text].join(' ');
}

function allText(c: CaseRecord): string {
  return [
    problemText(c),
    techniqueText(c),
    effectText(c),
    c.status,
    c.displayScope,
    c.materials,
    c.promptIntro,
    c.promptTemplate,
    ...c.variables.flatMap((v) => [v.name, v.description]),
    c.review,
    c.testRecord,
    c.source.title ?? '',
    c.source.author ?? '',
    c.source.authorNote ?? '',
    c.source.note,
    ...c.contributors.map((x) => x.name),
    ...c.demos.map((d) => d.label),
    c.demo?.source ?? '',
    c.demo?.prompt ?? '',
  ].join(' ');
}

function haystack(c: CaseRecord, scope: SearchScope): string {
  switch (scope) {
    case 'problem':
      return problemText(c);
    case 'technique':
      return techniqueText(c);
    case 'effect':
      return effectText(c);
    default:
      return allText(c);
  }
}

/** 文本按空白拆词，全部命中才算匹配；状态筛选独立叠加。 */
export function filterCases(cases: readonly CaseRecord[], filter: CaseFilter): CaseRecord[] {
  const tokens = normalizeText(filter.query).split(' ').filter(Boolean);
  return cases.filter((c) => {
    if (filter.status !== 'all' && c.status !== filter.status) return false;
    if (tokens.length === 0) return true;
    const hay = normalizeText(haystack(c, filter.scope));
    return tokens.every((token) => hay.includes(token));
  });
}

export function hasActiveFilter(filter: CaseFilter): boolean {
  return normalizeText(filter.query).length > 0 || filter.scope !== 'all' || filter.status !== 'all';
}
