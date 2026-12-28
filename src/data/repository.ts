import { cases } from 'virtual:cases';
import type { CaseRecord, CaseRepository } from './types.ts';
import { mergeCaseRecords } from '../lib/mergeCases.ts';

export { mergeCaseRecords };

/**
 * 静态案例仓库：现在从构建时解析的 Markdown 读取（virtual:cases）。
 * 以后多人分别上传 demo / 提示词时，只需要换一个实现同样接口的适配器（如静态 JSON 或接口），
 * 界面仍然只调用 list() 和 get(id)，不必改页面。
 */
export function createStaticCaseRepository(records: readonly CaseRecord[]): CaseRepository {
  const list = records.map((record) => ({ ...record }));
  const byId = new Map(list.map((record) => [record.id, record]));
  return {
    list: () => list.slice(),
    get: (id: string) => byId.get(id),
  };
}

/**
 * 在本机回环预览环境下动态读取本机持久库收录记录；纯静态部署或无该端点时静默回退为空数组。
 */
export async function loadLocalLibraryCases(endpoint = '/__local_library/cases.json'): Promise<CaseRecord[]> {
  if (typeof fetch !== 'function') return [];
  const controller = typeof AbortController === 'function' ? new AbortController() : null;
  const timer = controller ? setTimeout(() => controller.abort(), 1500) : null;
  try {
    const res = await fetch(endpoint, {
      cache: 'no-store',
      signal: controller?.signal,
    });
    if (!res.ok) return [];
    const ct = res.headers.get('content-type') ?? '';
    if (!ct.includes('application/json')) return [];
    const data = (await res.json()) as { cases?: unknown };
    if (!Array.isArray(data?.cases)) return [];
    return data.cases.filter(
      (item): item is CaseRecord =>
        Boolean(item && typeof item === 'object' && typeof (item as CaseRecord).id === 'string'),
    );
  } catch {
    return [];
  } finally {
    if (timer) clearTimeout(timer);
  }
}

export const caseRepository: CaseRepository = createStaticCaseRepository(cases);
