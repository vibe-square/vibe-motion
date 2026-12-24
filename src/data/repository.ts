import { cases } from 'virtual:cases';
import type { CaseRecord, CaseRepository } from './types.ts';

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

export const caseRepository: CaseRepository = createStaticCaseRepository(cases);
