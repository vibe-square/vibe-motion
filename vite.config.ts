import { defineConfig, type Plugin } from 'vite';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { parseLibrary } from './scripts/cases.ts';

const VIRTUAL_ID = 'virtual:cases';
const RESOLVED_ID = '\0' + VIRTUAL_ID;

/**
 * 构建时和开发时都直接读取 README.md 与 examples/*.md，生成 `virtual:cases`。
 * 案例内容只维护在 Markdown 里一份，页面不另存副本。
 */
function casesPlugin(root: string): Plugin {
  return {
    name: 'vibe-motion-cases',
    resolveId(id) {
      if (id === VIRTUAL_ID) return RESOLVED_ID;
      return null;
    },
    load(id) {
      if (id !== RESOLVED_ID) return null;
      const readmePath = join(root, 'README.md');
      const examplesDir = join(root, 'examples');
      this.addWatchFile(readmePath);
      const files = readdirSync(examplesDir)
        .filter((name) => name.endsWith('.md'))
        .sort()
        .map((name) => {
          const filePath = join(examplesDir, name);
          this.addWatchFile(filePath);
          return { name, content: readFileSync(filePath, 'utf8') };
        });
      const records = parseLibrary(readFileSync(readmePath, 'utf8'), files);
      return `export const cases = ${JSON.stringify(records)};\n`;
    },
  };
}

export default defineConfig({
  plugins: [casesPlugin(process.cwd())],
  server: { host: '127.0.0.1', port: 5173, strictPort: false },
  preview: { host: '127.0.0.1', port: 4173, strictPort: false },
  build: { target: 'es2022' },
});
