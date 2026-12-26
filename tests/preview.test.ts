import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import {
  assertLoopbackHost,
  assertValidPort,
  findPortListeners,
  httpGet,
  inspectPort,
  isPidAlive,
  promoteRelease,
  type ReleaseMetadata,
} from '../scripts/preview.ts';

const execFileAsync = promisify(execFile);
const REPO_ROOT = new URL('..', import.meta.url).pathname.replace(/\/$/, '');
const PREVIEW_SCRIPT = join(REPO_ROOT, 'scripts', 'preview.ts');

async function getFreeLoopbackPort(): Promise<number> {
  return new Promise((resolvePromise, reject) => {
    const srv = createServer();
    srv.unref();
    srv.on('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const addr = srv.address() as AddressInfo;
      const port = addr.port;
      srv.close((err) => (err ? reject(err) : resolvePromise(port)));
    });
  });
}

async function runPreviewCli(
  args: string[],
): Promise<{ code: number; stdout: string; stderr: string }> {
  try {
    const res = await execFileAsync(process.execPath, [PREVIEW_SCRIPT, ...args], {
      cwd: REPO_ROOT,
      encoding: 'utf8',
    });
    return { code: 0, stdout: res.stdout, stderr: res.stderr };
  } catch (err) {
    const e = err as { code?: number; stdout?: string; stderr?: string };
    return {
      code: typeof e.code === 'number' ? e.code : 1,
      stdout: e.stdout ?? '',
      stderr: e.stderr ?? '',
    };
  }
}

function createFixtureRelease(
  stateDir: string,
  releaseId: string,
  sha: string,
  caseCount: number,
): string {
  const dir = join(stateDir, 'releases', releaseId);
  mkdirSync(join(dir, 'demos', 'sample'), { recursive: true });
  writeFileSync(
    join(dir, 'index.html'),
    `<!doctype html><html><head><title>fixture-${releaseId}</title></head><body><div id="app"></div></body></html>`,
    'utf8',
  );
  const items = Array.from({ length: caseCount }, (_, i) => ({
    id: `sample-${i + 1}`,
    caseId: `sample-${i + 1}`,
    videoUrl: '/demos/sample/demo.mp4',
    posterUrl: '/demos/sample/poster.jpg',
  }));
  writeFileSync(
    join(dir, 'demos', 'manifest.json'),
    JSON.stringify({ version: 1, generatedAt: '2026-12-26T00:00:00.000Z', items }),
    'utf8',
  );
  writeFileSync(join(dir, 'demos', 'sample', 'demo.mp4'), Buffer.alloc(2048, 0x42));
  writeFileSync(join(dir, 'demos', 'sample', 'poster.jpg'), Buffer.alloc(512, 0x24));
  const meta: ReleaseMetadata = {
    id: releaseId,
    sha,
    ref: 'main',
    commitSubject: `fixture ${releaseId}`,
    builtAt: '2026-12-26T00:00:00.000Z',
    verifiedAt: '2026-12-26T00:00:00.000Z',
    caseCount,
    demoCount: caseCount,
    sourceMode: 'git-ref',
  };
  writeFileSync(join(dir, 'release.json'), JSON.stringify(meta, null, 2), 'utf8');
  return dir;
}

test('仅允许回环地址与合法端口', () => {
  assert.equal(assertLoopbackHost('127.0.0.1'), '127.0.0.1');
  assert.equal(assertLoopbackHost('localhost'), 'localhost');
  assert.equal(assertLoopbackHost('::1'), '::1');
  assert.throws(() => assertLoopbackHost('0.0.0.0'), /非回环地址/);
  assert.throws(() => assertLoopbackHost('192.168.1.10'), /非回环地址/);

  assert.equal(assertValidPort(4181), 4181);
  assert.throws(() => assertValidPort(0), /无效端口/);
  assert.throws(() => assertValidPort(70000), /无效端口/);
});

test('冲突保护：目标端口被外部服务占用时报错保留现场，绝不递增端口或误停进程', async () => {
  const stateDir = mkdtempSync(join(tmpdir(), 'vibe-preview-conflict-'));
  const dummy = createServer((_req, res) => {
    res.statusCode = 200;
    res.end('foreign-service');
  });
  await new Promise<void>((resolvePromise) => dummy.listen(0, '127.0.0.1', () => resolvePromise()));
  const occupiedPort = (dummy.address() as AddressInfo).port;

  try {
    createFixtureRelease(stateDir, 'v1-conflict', '1111111', 1);
    promoteRelease(stateDir, join(stateDir, 'releases', 'v1-conflict'));

    const inspected = await inspectPort({
      host: '127.0.0.1',
      port: occupiedPort,
      repoRoot: REPO_ROOT,
      stateDir,
    });
    assert.equal(inspected.status, 'conflict');
    assert.ok(inspected.listeners.some((l) => l.pid === process.pid));

    // start 必须失败、报明占用 PID 且不自动递增到 occupiedPort + 1
    const startRes = await runPreviewCli([
      'start',
      '--port',
      String(occupiedPort),
      '--state-dir',
      stateDir,
    ]);
    assert.notEqual(startRes.code, 0);
    assert.match(startRes.stderr, /冲突保护/);
    assert.match(startRes.stderr, new RegExp(`PID=${process.pid}`));
    assert.equal(findPortListeners(occupiedPort + 1).length, 0);

    // stop 必须拒绝停止外部占用进程
    const stopRes = await runPreviewCli([
      'stop',
      '--port',
      String(occupiedPort),
      '--state-dir',
      stateDir,
    ]);
    assert.notEqual(stopRes.code, 0);
    assert.match(stopRes.stderr, /拒绝停止/);

    // 确认外部服务仍然完好在线
    const stillUp = await httpGet('127.0.0.1', occupiedPort, '/');
    assert.equal(stillUp.statusCode, 200);
    assert.equal(stillUp.bodySnippet, 'foreign-service');
  } finally {
    await new Promise<void>((resolvePromise) => dummy.close(() => resolvePromise()));
    rmSync(stateDir, { recursive: true, force: true });
  }
});

test('完整生命周期：启动、重复启动复用、状态查看、热切换与回滚、优雅停止释放、同端口恢复', async () => {
  const stateDir = mkdtempSync(join(tmpdir(), 'vibe-preview-life-'));
  const port = await getFreeLoopbackPort();
  let startedPid = 0;

  try {
    const rel1 = createFixtureRelease(stateDir, 'v1-19cases', 'aaaa1111', 19);
    const rel2 = createFixtureRelease(stateDir, 'v2-25cases', 'bbbb2222', 25);
    promoteRelease(stateDir, rel1);

    // 1. 首次启动
    const start1 = await runPreviewCli(['start', '--port', String(port), '--state-dir', stateDir]);
    assert.equal(start1.code, 0, start1.stderr);

    const status1 = await runPreviewCli([
      'status',
      '--port',
      String(port),
      '--state-dir',
      stateDir,
      '--json',
    ]);
    assert.equal(status1.code, 0, status1.stderr);
    const parsed1 = JSON.parse(status1.stdout) as {
      status: string;
      managed: { pid: number; releaseId: string; sha: string };
      liveCaseCount: number;
    };
    assert.equal(parsed1.status, 'managed');
    assert.equal(parsed1.managed.releaseId, 'v1-19cases');
    assert.equal(parsed1.liveCaseCount, 19);
    startedPid = parsed1.managed.pid;
    assert.ok(isPidAlive(startedPid));

    // 检查 Range MP4 响应
    const mp4 = await httpGet('127.0.0.1', port, '/demos/sample/demo.mp4', {
      Range: 'bytes=0-1023',
    });
    assert.ok(mp4.statusCode === 206 || mp4.statusCode === 200);
    assert.match(mp4.contentType, /video\/mp4/);

    // 2. 重复启动必须复用同一 PID，不产生重复实例
    const start2 = await runPreviewCli(['start', '--port', String(port), '--state-dir', stateDir]);
    assert.equal(start2.code, 0, start2.stderr);
    assert.match(start2.stdout, /复用已有受管实例/);
    const afterReuse = await inspectPort({
      host: '127.0.0.1',
      port,
      repoRoot: REPO_ROOT,
      stateDir,
    });
    assert.equal(afterReuse.status, 'managed');
    assert.equal(afterReuse.managedMeta?.pid, startedPid);
    assert.equal(afterReuse.listeners.length, 1);

    // 3. 切换到 v2 并热重载，随后 rollback 恢复 v1（PID 不变）
    promoteRelease(stateDir, rel2);
    process.kill(startedPid, 'SIGHUP');
    let switched = false;
    for (let i = 0; i < 40; i++) {
      await new Promise((r) => setTimeout(r, 100));
      const p = await inspectPort({ host: '127.0.0.1', port, repoRoot: REPO_ROOT, stateDir });
      if (p.status === 'managed' && p.managedMeta?.releaseId === 'v2-25cases') {
        switched = true;
        break;
      }
    }
    assert.equal(switched, true, 'SIGHUP 应平滑切换到 v2-25cases');

    const rb = await runPreviewCli(['rollback', '--port', String(port), '--state-dir', stateDir]);
    assert.equal(rb.code, 0, rb.stderr);
    const afterRb = await inspectPort({ host: '127.0.0.1', port, repoRoot: REPO_ROOT, stateDir });
    assert.equal(afterRb.status, 'managed');
    assert.equal(afterRb.managedMeta?.releaseId, 'v1-19cases');
    assert.equal(afterRb.managedMeta?.pid, startedPid);

    // 4. 优雅停止并确认进程与端口彻底释放
    const stopRes = await runPreviewCli(['stop', '--port', String(port), '--state-dir', stateDir]);
    assert.equal(stopRes.code, 0, stopRes.stderr);
    assert.equal(isPidAlive(startedPid), false);
    assert.equal(findPortListeners(port).length, 0);

    // 5. 同端口恢复
    const recoverRes = await runPreviewCli([
      'start',
      '--port',
      String(port),
      '--state-dir',
      stateDir,
    ]);
    assert.equal(recoverRes.code, 0, recoverRes.stderr);
    const recovered = await inspectPort({ host: '127.0.0.1', port, repoRoot: REPO_ROOT, stateDir });
    assert.equal(recovered.status, 'managed');
    assert.equal(recovered.managedMeta?.releaseId, 'v1-19cases');
    startedPid = recovered.managedMeta!.pid;
  } finally {
    await runPreviewCli(['stop', '--port', String(port), '--state-dir', stateDir]);
    if (startedPid > 0 && isPidAlive(startedPid)) {
      try {
        process.kill(startedPid, 'SIGTERM');
      } catch {
        // ignore
      }
    }
    rmSync(stateDir, { recursive: true, force: true });
  }
});
