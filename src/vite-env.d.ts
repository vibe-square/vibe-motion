/// <reference types="vite/client" />

declare module 'virtual:cases' {
  import type { CaseRecord } from './data/types.ts';
  export const cases: CaseRecord[];
}
