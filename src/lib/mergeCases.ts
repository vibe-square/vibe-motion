import type { CaseRecord } from '../data/types.ts';

/**
 * 合并仓库内置案例与本机持久收录案例（保持内置案例原有顺序，按 id 去重追加本机收录条目）。
 */
export function mergeCaseRecords(
  baseRecords: readonly CaseRecord[],
  localRecords: readonly CaseRecord[],
): CaseRecord[] {
  const base = baseRecords
    .map((r) => ({ ...r }))
    .sort((a, b) => a.order - b.order);
  const seen = new Set(base.map((r) => r.id));
  let nextOrder = base.length + 1;
  const merged = [...base];
  for (const item of localRecords) {
    if (!item || typeof item.id !== 'string' || !item.id.trim() || seen.has(item.id)) continue;
    seen.add(item.id);
    merged.push({ ...item, order: nextOrder++ });
  }
  return merged;
}
