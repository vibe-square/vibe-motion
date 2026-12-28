import { defineConfig, type Plugin } from 'vite';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { attachDemoManifest, parseLibrary } from './scripts/cases.ts';
import { createLocalLibraryPlugin } from './scripts/local-library-server.ts';
import type { DemoManifest } from './src/data/types.ts';

const VIRTUAL_ID = 'virtual:cases';
const RESOLVED_ID = '\0' + VIRTUAL_ID;

/**
 * 构建时和开发时都直接读取 README.md、examples/*.md 与 public/demos/manifest.json，生成 `virtual:cases`。
 * 案例内容只维护在 Markdown 里一份，Demo 清单由批量入库工具自动生成，页面不另存副本。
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
      const manifestPath = join(root, 'public', 'demos', 'manifest.json');
      this.addWatchFile(readmePath);
      this.addWatchFile(manifestPath);
      const files = readdirSync(examplesDir)
        .filter((name) => name.endsWith('.md'))
        .sort()
        .map((name) => {
          const filePath = join(examplesDir, name);
          this.addWatchFile(filePath);
          return { name, content: readFileSync(filePath, 'utf8') };
        });
      const baseRecords = parseLibrary(readFileSync(readmePath, 'utf8'), files);
      let manifest: DemoManifest | null = null;
      if (existsSync(manifestPath)) {
        try {
          manifest = JSON.parse(readFileSync(manifestPath, 'utf8')) as DemoManifest;
        } catch (error) {
          throw new Error(`无法解析 ${manifestPath}: ${error instanceof Error ? error.message : String(error)}`);
        }
      }
      const records = attachDemoManifest(baseRecords, manifest);
      return `export const cases = ${JSON.stringify(records)};\n`;
    },
  };
}

export default defineConfig({
  plugins: [casesPlugin(process.cwd()), createLocalLibraryPlugin()],
  server: { host: '127.0.0.1', port: 5173, strictPort: false },
  preview: { host: '127.0.0.1', port: 4181, strictPort: true },
  build: { target: 'es2022' },
});
