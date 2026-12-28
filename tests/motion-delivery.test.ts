import assert from 'node:assert/strict';
import { execFile, execFileSync } from 'node:child_process';
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { createServer, request as httpRequest } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { preview } from 'vite';
import { createLocalLibraryPlugin } from '../scripts/local-library-server.ts';
import { SERVICE_ID } from '../scripts/preview.ts';
import { mergeCaseRecords } from '../src/lib/mergeCases.ts';
import type { CaseRecord } from '../src/data/types.ts';

const execFileAsync = promisify(execFile);
const THIS_DIR = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(THIS_DIR, '..');
const COLLECT_CLI = join(REPO_ROOT, 'skills', 'motion-collect', 'scripts', 'motion-collect.mjs');
const IMPL_CLI = join(REPO_ROOT, 'skills', 'impl-motion', 'scripts', 'impl_motion.mjs');
const DIAGONAL_DEMO = join(REPO_ROOT, 'public', 'demos', 'diagonal-dual-compare', 'demo.mp4');

async function getFreePort(): Promise<number> {
  return await new Promise((res, rej) => {
    const srv = createServer();
    srv.listen(0, '127.0.0.1', () => {
      const addr = srv.address() as AddressInfo;
      const port = addr.port;
      srv.close((err) => (err ? rej(err) : res(port)));
    });
    srv.on('error', rej);
  });
}

async function rawHttp(
  port: number,
  method: string,
  path: string,
  headers: Record<string, string> = {},
): Promise<{ status: number; contentType: string; body: string }> {
  return await new Promise((res, rej) => {
    const req = httpRequest(
      { hostname: '127.0.0.1', port, path, method, headers: { Connection: 'close', ...headers } },
      (r) => {
        const chunks: Buffer[] = [];
        r.on('data', (c: Buffer) => chunks.push(c));
        r.on('end', () =>
          res({
            status: r.statusCode ?? 0,
            contentType: String(r.headers['content-type'] ?? ''),
            body: Buffer.concat(chunks).toString('utf8'),
          }),
        );
      },
    );
    req.on('error', rej);
    req.end();
  });
}

async function startIsolatedPreview(localStoreDir: string, distDir: string, sha = 'testsha01') {
  const port = await getFreePort();
  const server = await preview({
    configFile: false,
    root: REPO_ROOT,
    logLevel: 'silent',
    build: { outDir: distDir },
    preview: { host: '127.0.0.1', port, strictPort: true, open: false },
    plugins: [
      {
        name: 'test-meta',
        configurePreviewServer(s) {
          s.middlewares.use((req, res, next) => {
            if ((req.url ?? '').split('?')[0] === '/__preview_meta.json') {
              res.statusCode = 200;
              res.setHeader('Content-Type', 'application/json; charset=utf-8');
              res.end(
                JSON.stringify({
                  service: SERVICE_ID,
                  repoRoot: REPO_ROOT,
                  stateDir: distDir,
                  host: '127.0.0.1',
                  port,
                  pid: process.pid,
                  releaseId: `rel-${sha}`,
                  releaseDir: distDir,
                  sha,
                  ref: 'main',
                  caseCount: 25,
                  demoCount: 25,
                }),
              );
              return;
            }
            next();
          });
        },
      },
      createLocalLibraryPlugin({ getLocalStoreDir: () => localStoreDir, getBaseCaseCount: () => 25 }),
    ],
  });
  return {
    port,
    url: `http://127.0.0.1:${port}`,
    close: async () => {
      await server.close();
    },
  };
}

async function runCollectCli(args: string[], cwd: string, env: Record<string, string> = {}) {
  try {
    const { stdout, stderr } = await execFileAsync(process.execPath, [COLLECT_CLI, ...args], {
      cwd,
      env: { ...process.env, ...env },
      timeout: 60000,
    });
    return { code: 0, stdout, stderr, json: JSON.parse(stdout) as Record<string, unknown> };
  } catch (err: unknown) {
    const e = err as { code?: number; stdout?: string; stderr?: string };
    const stdout = String(e.stdout ?? '');
    return {
      code: typeof e.code === 'number' ? e.code : 1,
      stdout,
      stderr: String(e.stderr ?? ''),
      json: stdout.trim().startsWith('{') ? (JSON.parse(stdout) as Record<string, unknown>) : null,
    };
  }
}

test('mergeCaseRecords：保持内置案例顺序并按 id 去重追加本机持久收录案例', () => {
  const base = [
    { id: 'point-first', order: 1, title: 'a' },
    { id: 'question-contrast', order: 2, title: 'b' },
  ] as unknown as CaseRecord[];
  const local = [
    { id: 'point-first', order: 99, title: 'dup' },
    { id: 'zili-youxi-v3', order: 1, title: '字里有戏', localOnly: true },
  ] as unknown as CaseRecord[];
  const merged = mergeCaseRecords(base, local);
  assert.equal(merged.length, 3);
  assert.equal(merged[0].id, 'point-first');
  assert.equal(merged[1].id, 'question-contrast');
  assert.equal(merged[2].id, 'zili-youxi-v3');
  assert.equal(merged[2].order, 3);
});

test('默认正式流转、断点恢复、幂等去重、impl-motion 复用、预览重启持久性与清理正反例全覆盖', async () => {
  assert.ok(existsSync(DIAGONAL_DEMO), '仓库缺少测试用 demo.mp4');
  const work = mkdtempSync(join(tmpdir(), 'mc-delivery-e2e-'));
  const localStore = join(work, 'local-store');
  const fakeDist = join(work, 'fake-dist');
  mkdirSync(fakeDist, { recursive: true });
  writeFileSync(join(fakeDist, 'index.html'), '<!doctype html><html><head><title>vibe-motion</title></head><body></body></html>');

  const mockOrcaPath = join(work, 'mock-orca.json');
  writeFileSync(
    mockOrcaPath,
    JSON.stringify({
      bots: [{ name: 'Motion', paused: false }],
      repos: [{ displayName: 'vibe-motion', path: REPO_ROOT }],
      sendResponse: { ok: true, result: { messageId: 'mock-sync-001', recipient: 'bot:Motion' } },
    }),
    'utf8',
  );

  let srv: Awaited<ReturnType<typeof startIsolatedPreview>> | null = null;
  try {
    // 1. 准备独立模拟源工程（含原片、用户文件、.gitignore 与已有 .motion-collect/<id>）
    const srcProject = join(work, 'user-edit-project');
    mkdirSync(join(srcProject, 'raw'), { recursive: true });
    const rawClip = join(srcProject, 'raw', 'original-master.mp4');
    copyFileSync(DIAGONAL_DEMO, rawClip);
    writeFileSync(join(srcProject, '.gitignore'), '.motion-collect/\nraw/\n', 'utf8');
    writeFileSync(join(srcProject, 'timeline-notes.md'), '# keep me untouched\n', 'utf8');

    const collectRoot = join(srcProject, '.motion-collect');
    const packOnly = await runCollectCli(
      [
        'collect',
        '--local-only',
        '--video',
        rawClip,
        '--id',
        'existing-style-v1',
        '--title',
        '自制模拟快剪节奏',
        '--intent',
        '用双窗同步对比展示节奏切点',
        '--prompt-original',
        '原工程真实指令：请把两版画面在 4.6 秒同步定格对比。',
        '--prompt-origin',
        'recorded',
        '--prompt-template',
        '请使用 {{主体画面}} 在 4.6s 定格展示 {{差异结论}}。',
        '--variables',
        JSON.stringify({ 主体画面: '模拟双窗画面', 差异结论: '节奏清晰稳定' }),
        '--out',
        collectRoot,
        '--library',
        REPO_ROOT,
        '--no-orca',
        '--json',
      ],
      srcProject,
      { VIBE_MOTION_LOCAL_STORE: localStore },
    );
    assert.equal(packOnly.code, 0, packOnly.stderr || packOnly.stdout);
    const existingPkgDir = String(packOnly.json?.packageDir);
    assert.ok(existsSync(existingPkgDir));

    // 2. 反例 A：预览服务不可达时，deliver 持久入库成功，但严格保留源包不清理！
    const closedPort = await getFreePort();
    const resOffline = await runCollectCli(
      [
        'deliver',
        '--package',
        existingPkgDir,
        '--local-store',
        localStore,
        '--preview-url',
        `http://127.0.0.1:${closedPort}`,
        '--mock-orca',
        mockOrcaPath,
        '--library',
        REPO_ROOT,
        '--json',
      ],
      srcProject,
    );
    assert.equal(resOffline.json?.ingestedOk, true);
    assert.equal(resOffline.json?.deliveryStatus, 'ingested-pending-preview-verify');
    assert.equal((resOffline.json?.cleanup as Record<string, unknown>)?.cleaned, false);
    assert.ok(existsSync(existingPkgDir), '4181 不可达时必须保留源包');
    assert.equal((resOffline.json?.handoff as Record<string, unknown>)?.status, 'mock-sent');

    // 启动隔离本地预览服务
    srv = await startIsolatedPreview(localStore, fakeDist, 'sha-v1');

    // 验证 HTTP 安全边界（拒绝 ../ 穿越、拒绝 .local / .handoff、拒绝 DELETE/POST）
    const delRes = await rawHttp(srv.port, 'DELETE', '/__local_library/files/existing-style-v1/clip.mp4');
    assert.equal(delRes.status, 405, '只读本地预览必须拒绝 DELETE');
    const leakRes = await rawHttp(srv.port, 'GET', '/__local_library/files/existing-style-v1/.local/local-provenance.json');
    assert.equal(leakRes.status, 403, '必须拦截 .local 访问');
    const travRes = await rawHttp(srv.port, 'GET', '/__local_library/files/existing-style-v1/..%2F..%2Findex.json');
    assert.equal(travRes.status, 403, '必须拦截路径穿越');

    // 3. 反例 B：源包被 Git 暂存时拒绝清理
    execFileSync('git', ['init', '-q'], { cwd: srcProject });
    execFileSync('git', ['add', '-f', '.motion-collect/existing-style-v1/motion.json'], { cwd: srcProject });
    const resGitTracked = await runCollectCli(
      [
        'deliver',
        '--package',
        existingPkgDir,
        '--local-store',
        localStore,
        '--preview-url',
        srv.url,
        '--mock-orca',
        mockOrcaPath,
        '--library',
        REPO_ROOT,
        '--json',
      ],
      srcProject,
    );
    assert.equal(resGitTracked.json?.deliveryStatus, 'ingested-cleanup-blocked');
    assert.equal((resGitTracked.json?.cleanup as Record<string, unknown>)?.status, 'kept-git-tracked');
    assert.ok(existsSync(existingPkgDir), '被 Git 暂存的源包必须保留');
    // 取消暂存并删除临时 .git 以测试后续分支
    rmSync(join(srcProject, '.git'), { recursive: true, force: true });

    // 4. 反例 C：源包被新改动（与已入库版本内容哈希不一致且未 --force-update）-> 拦截冲突并保留源包
    const readmeRowPath = join(existingPkgDir, 'readme-row.txt');
    const origReadmeRow = readFileSync(readmeRowPath, 'utf8');
    writeFileSync(readmeRowPath, origReadmeRow + '\n# modified after ingest\n', 'utf8');
    const resModified = await runCollectCli(
      [
        'deliver',
        '--package',
        existingPkgDir,
        '--local-store',
        localStore,
        '--preview-url',
        srv.url,
        '--mock-orca',
        mockOrcaPath,
        '--library',
        REPO_ROOT,
        '--json',
      ],
      srcProject,
    );
    assert.equal(resModified.json?.ok, false);
    assert.equal(resModified.json?.conflict, true);
    assert.ok(existsSync(existingPkgDir), '源包有新改动时必须保留');
    writeFileSync(readmeRowPath, origReadmeRow, 'utf8');

    // 5. 反例 D：符号链接目录与非 .motion-collect/<id> 路径均拒绝清理
    const symLinkPkg = join(work, 'sym-pkg');
    symlinkSync(existingPkgDir, symLinkPkg);
    const resSymlink = await runCollectCli(
      [
        'cleanup-source',
        '--package',
        symLinkPkg,
        '--id',
        'existing-style-v1',
        '--local-store',
        localStore,
        '--preview-url',
        srv.url,
        '--json',
      ],
      srcProject,
    );
    assert.equal(resSymlink.json?.ok, false);
    assert.equal((resSymlink.json?.cleanup as Record<string, unknown>)?.status, 'kept-unsafe-path');
    assert.ok(existsSync(existingPkgDir));
    rmSync(symLinkPkg, { force: true });

    // 6. 正例：幂等续跑 deliver -> 同内容去重、不重复发 handoff、4181 实测通过 -> 可恢复移除源包与空外层目录
    const resDone = await runCollectCli(
      [
        'deliver',
        '--package',
        existingPkgDir,
        '--local-store',
        localStore,
        '--preview-url',
        srv.url,
        '--mock-orca',
        mockOrcaPath,
        '--library',
        REPO_ROOT,
        '--json',
      ],
      srcProject,
    );
    assert.equal(resDone.code, 0, resDone.stderr || resDone.stdout);
    assert.equal(resDone.json?.ok, true);
    assert.equal(resDone.json?.deliveryStatus, 'completed');
    assert.equal(resDone.json?.deduplicated, true, '续跑应幂等去重');
    assert.equal((resDone.json?.handoff as Record<string, unknown>)?.status, 'skipped-already-sent', '同内容已发过 handoff 不应重复发送');
    const previewVer = resDone.json?.previewVerification as Record<string, unknown>;
    assert.equal(previewVer.ok, true);
    assert.equal(previewVer.videoStatus, 206);
    assert.equal(previewVer.promptVerified, true);
    const cleanup = resDone.json?.cleanup as Record<string, unknown>;
    assert.equal(cleanup.cleaned, true);
    assert.equal(cleanup.status, 'cleaned-recoverable');
    assert.equal(cleanup.outerDirRemoved, true, '无其他文件时外层 .motion-collect 应移除');
    assert.equal(existsSync(existingPkgDir), false);
    assert.equal(existsSync(collectRoot), false);
    assert.ok(existsSync(String(cleanup.recoverableDir)), '移出的源包应可在 cleanup-trash 恢复');
    // 原片与工程文件完好无损
    assert.ok(existsSync(rawClip), '源工程原片绝不可被删');
    assert.ok(existsSync(join(srcProject, 'timeline-notes.md')));
    assert.ok(existsSync(join(srcProject, '.gitignore')));

    // 7. 验证源包已移除后，预览重启（模拟 preview:update 切换新 release 目录）仍能正常查播该本机收录包！
    await srv.close();
    const fakeDist2 = join(work, 'fake-dist-v2');
    mkdirSync(fakeDist2, { recursive: true });
    writeFileSync(join(fakeDist2, 'index.html'), '<!doctype html><html><head><title>vibe-motion v2</title></head><body></body></html>');
    srv = await startIsolatedPreview(localStore, fakeDist2, 'sha-v2');
    const verifyAfterUpdate = await runCollectCli(
      ['verify-live', '--id', 'existing-style-v1', '--preview-url', srv.url, '--json'],
      work,
    );
    assert.equal(verifyAfterUpdate.code, 0);
    assert.equal(verifyAfterUpdate.json?.ok, true);
    assert.equal(verifyAfterUpdate.json?.videoStatus, 206);
    assert.equal(existsSync(join(fakeDist2, 'existing-style-v1')), false, 'local-only 内容绝不混入构建目录');

    // 8. 验证 impl-motion 可直接从本机持久库检索、查看并复用已入库案例（即便源包已清理）
    const implSearch = JSON.parse(
      (
        await execFileAsync(
          process.execPath,
          [IMPL_CLI, 'search', '自制模拟快剪节奏', '--library', REPO_ROOT, '--local-store', localStore],
          { cwd: work },
        )
      ).stdout,
    );
    assert.equal(implSearch.ok, true);
    assert.ok(
      (implSearch.results as Array<{ id: string }>).some((r) => r.id === 'existing-style-v1'),
      'impl-motion 应能直接检索到本机持久库案例',
    );
    const implPlan = JSON.parse(
      (
        await execFileAsync(
          process.execPath,
          [IMPL_CLI, 'plan', '--case', 'existing-style-v1', '--main', rawClip, '--library', REPO_ROOT, '--local-store', localStore],
          { cwd: work },
        )
      ).stdout,
    );
    assert.equal(implPlan.ok, true);
    assert.equal(implPlan.plan.parentId, 'existing-style-v1');
    assert.equal(implPlan.plan.promptOrigin, 'recorded');
    assert.match(implPlan.plan.promptOriginal, /原工程真实指令/);

    // 9. 验证默认 collect（不带 --local-only）一步自动入库+验收+清理，且当外层 .motion-collect 还有其他包时不删外层目录
    mkdirSync(join(collectRoot, 'keep-other-pack'), { recursive: true });
    writeFileSync(join(collectRoot, 'keep-other-pack', 'note.txt'), 'other user pack', 'utf8');
    const autoCollect = await runCollectCli(
      [
        'collect',
        '--video',
        rawClip,
        '--start',
        '0',
        '--end',
        '3.5',
        '--id',
        'auto-default-v1',
        '--title',
        '默认一次流转测试',
        '--intent',
        '验证 collect 默认一次完成入库验收与清理',
        '--out',
        collectRoot,
        '--local-store',
        localStore,
        '--preview-url',
        srv.url,
        '--mock-orca',
        mockOrcaPath,
        '--library',
        REPO_ROOT,
        '--json',
      ],
      srcProject,
    );
    assert.equal(autoCollect.code, 0, autoCollect.stderr || autoCollect.stdout);
    assert.equal(autoCollect.json?.deliveryStatus, 'completed');
    assert.equal(existsSync(join(collectRoot, 'auto-default-v1')), false, '已验收的本次包应被移出');
    assert.ok(existsSync(join(collectRoot, 'keep-other-pack', 'note.txt')), '外层目录内其他包必须完好保留');
  } finally {
    if (srv) await srv.close();
    rmSync(work, { recursive: true, force: true });
  }
});
