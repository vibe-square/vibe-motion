import { execFile } from 'node:child_process';
import { existsSync, mkdirSync, unlinkSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);
const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

const PYTHON_RENDERER = join(__dirname, '..', 'render_overlays.py');

/**
 * 调用本地叠加层渲染脚本生成 2x 超采样抗锯齿中文排版 PNG 与圆角 alpha 蒙版。
 * 临时规范文件在渲染后自动清理，避免残留本机绝对路径。
 */
export async function generateOverlays(spec) {
  mkdirSync(spec.outDir, { recursive: true });
  const specPath = join(spec.outDir, '_overlay_spec.json');
  writeFileSync(specPath, JSON.stringify(spec, null, 2), 'utf8');
  try {
    await execFileAsync('python3', [PYTHON_RENDERER, specPath], { timeout: 30000 });
  } catch (err) {
    const detail = err?.stderr ? String(err.stderr).trim() : err instanceof Error ? err.message : String(err);
    throw new Error(`叠加层渲染失败（需要 python3 + Pillow）: ${detail}`);
  } finally {
    if (existsSync(specPath)) {
      try {
        unlinkSync(specPath);
      } catch {
        // ignore cleanup error
      }
    }
  }
}
