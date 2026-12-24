import { mkdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { launchHeadlessBrowser } from './browser.ts';

export interface DashboardVerifyOptions {
  baseUrl: string;
  demoCaseId?: string;
  noDemoCaseId?: string;
  screenshotDir?: string;
}

export interface DashboardVerifyReport {
  ok: boolean;
  checks: Array<{ name: string; ok: boolean; detail: string }>;
  screenshots: string[];
  errors: string[];
}

export async function verifyDashboardInBrowser(
  options: DashboardVerifyOptions,
): Promise<DashboardVerifyReport> {
  const { baseUrl, demoCaseId, noDemoCaseId, screenshotDir } = options;
  if (screenshotDir) mkdirSync(resolve(screenshotDir), { recursive: true });
  const browser = await launchHeadlessBrowser();
  const checks: Array<{ name: string; ok: boolean; detail: string }> = [];
  const screenshots: string[] = [];
  const errors: string[] = [];

  const record = (name: string, ok: boolean, detail: string) => {
    checks.push({ name, ok, detail });
    if (!ok) errors.push(`${name}: ${detail}`);
  };

  try {
    // 1. 桌面 WebGL 模式 + 预览 + 列表 + 详情播放与复制
    {
      const context = await browser.newContext({
        viewport: { width: 1440, height: 900 },
        permissions: ['clipboard-read', 'clipboard-write'],
      });
      const page = await context.newPage();
      const pageErrors: string[] = [];
      page.on('pageerror', (e) => pageErrors.push(e.message));
      page.on('console', (m) => {
        if (m.type() === 'error') pageErrors.push(m.text());
      });

      await page.goto(baseUrl, { waitUntil: 'networkidle' });
      await page.waitForTimeout(500);

      const bandMode = await page.locator('#app').getAttribute('data-band');
      const upfrontVideos = await page.locator('video[src]').count();
      record(
        'desktop.initial_lazy',
        upfrontVideos === 0,
        `band=${String(bandMode)}, upfront video[src]=${upfrontVideos}`,
      );

      if (screenshotDir) {
        const p = join(screenshotDir, 'desktop-band.png');
        await page.screenshot({ path: p });
        screenshots.push(p);
      }

      // 键盘右移切换与返回
      const firstTitle = (await page.locator('#title-main').textContent()) ?? '';
      await page.keyboard.press('ArrowRight');
      await page.waitForTimeout(450);
      const secondTitle = (await page.locator('#title-main').textContent()) ?? '';
      record('desktop.keyboard_nav', secondTitle !== firstTitle, `${firstTitle} -> ${secondTitle}`);
      await page.keyboard.press('ArrowLeft');
      await page.waitForTimeout(450);

      if (demoCaseId) {
        // 打开含 Demo 的案例详情：测试播放器、节拍跳转、原有变量保留与 Demo 提示词复制
        await page.goto(`${baseUrl}/#/case/${demoCaseId}`, { waitUntil: 'networkidle' });
        await page.waitForTimeout(600);
        const videoVisible = await page.locator('#detail-demo-video').isVisible();
        const playBtn = page.locator('#detail-demo-play');
        await playBtn.click();
        await page.waitForTimeout(550);
        const playState = await page.evaluate(() => {
          const v = document.getElementById('detail-demo-video') as HTMLVideoElement | null;
          return v
            ? {
                readyState: v.readyState,
                videoWidth: v.videoWidth,
                videoHeight: v.videoHeight,
                currentTime: v.currentTime,
                paused: v.paused,
              }
            : null;
        });
        record(
          'desktop.detail_demo_play',
          Boolean(videoVisible && playState && playState.videoWidth === 720 && playState.videoHeight === 1280 && playState.currentTime > 0.05),
          JSON.stringify(playState),
        );

        // 节拍跳转按钮
        const beatBtns = page.locator('[data-seek-beat]');
        if ((await beatBtns.count()) > 1) {
          await beatBtns.nth(1).click();
          await page.waitForTimeout(250);
          const seekedTime = await page.evaluate(() => {
            const v = document.getElementById('detail-demo-video') as HTMLVideoElement | null;
            return v ? v.currentTime : -1;
          });
          record('desktop.detail_beat_seek', seekedTime > 0.2, `seekedTime=${seekedTime.toFixed(2)}s`);
        }

        // 测试原有案例变量替换与复制
        const firstVar = page.locator('input[data-var]').first();
        await firstVar.fill('自定义测试素材');
        const previewText = (await page.locator('#prompt-preview').textContent()) ?? '';
        await page.locator('#copy-prompt').click();
        await page.waitForTimeout(200);
        const copyFb = (await page.locator('#copy-feedback').textContent()) ?? '';
        record(
          'desktop.detail_prompt_replace_copy',
          previewText.includes('自定义测试素材') && copyFb.includes('已复制'),
          `previewHasVar=${previewText.includes('自定义测试素材')}, fb="${copyFb}"`,
        );

        // 若存在独立 Demo 对应提示词区块，测试默认/变体填入与复制
        if ((await page.locator('#demo-fill-variant').count()) > 0) {
          await page.locator('#demo-fill-variant').click();
          await page.locator('#copy-demo-prompt').click();
          await page.waitForTimeout(200);
          const demoFb = (await page.locator('#demo-copy-feedback').textContent()) ?? '';
          record('desktop.detail_companion_demo_prompt', demoFb.includes('已复制'), `demoFb="${demoFb}"`);
        }

        if (screenshotDir) {
          const p = join(screenshotDir, 'desktop-detail-demo.png');
          await page.screenshot({ path: p });
          screenshots.push(p);
        }

        await page.locator('#detail-close').click();
        await page.waitForTimeout(300);
      }

      if (noDemoCaseId) {
        await page.goto(`${baseUrl}/#/case/${noDemoCaseId}`, { waitUntil: 'networkidle' });
        await page.waitForTimeout(350);
        const hasVideo = (await page.locator('#detail-demo-video').count()) > 0;
        const hasPoster = await page.locator('.detail-poster').isVisible();
        record(
          'desktop.no_demo_fallback',
          !hasVideo && hasPoster,
          `case=${noDemoCaseId}, hasVideo=${hasVideo}, hasPoster=${hasPoster}`,
        );
        await page.locator('#detail-close').click();
        await page.waitForTimeout(250);
      }

      // 列表视图检查
      await page.locator('#view-toggle').click();
      await page.waitForTimeout(350);
      const gridVisible = await page.locator('#grid-view').isVisible();
      if (demoCaseId) {
        const demoCard = page.locator(`.grid-card[data-case-id="${demoCaseId}"]`);
        await demoCard.hover();
        await page.waitForTimeout(500);
        const hoveredPlaying = await demoCard.evaluate((el) => el.classList.contains('is-previewing'));
        await page.mouse.move(10, 10);
        await page.waitForTimeout(250);
        const stoppedAfterLeave = await demoCard.evaluate(
          (el) => !el.classList.contains('is-previewing') && el.querySelector('video') === null,
        );
        record(
          'desktop.grid_hover_preview',
          gridVisible && hoveredPlaying && stoppedAfterLeave,
          `grid=${gridVisible}, hoveredPlaying=${hoveredPlaying}, stoppedAfterLeave=${stoppedAfterLeave}`,
        );
      }
      if (screenshotDir) {
        const p = join(screenshotDir, 'desktop-grid.png');
        await page.screenshot({ path: p });
        screenshots.push(p);
      }

      record('desktop.no_console_errors', pageErrors.length === 0, pageErrors.join(' | ') || '0 errors');
      await context.close();
    }

    // 2. 无 WebGL 回退模式 (?nogl=1) + 减少动态偏好 (prefers-reduced-motion: reduce)
    {
      const context = await browser.newContext({
        viewport: { width: 1280, height: 800 },
        reducedMotion: 'reduce',
      });
      const page = await context.newPage();
      await page.goto(`${baseUrl}/?nogl=1`, { waitUntil: 'networkidle' });
      await page.waitForTimeout(450);
      const bandMode = await page.locator('#app').getAttribute('data-band');
      const reducedAttr = await page.locator('html').getAttribute('data-reduced');
      let noAutoPlayOnHover = true;
      if (demoCaseId) {
        const firstCard = page.locator('.fallback-card').first();
        await firstCard.hover();
        await page.waitForTimeout(350);
        noAutoPlayOnHover = (await page.locator('.fallback-card.is-previewing').count()) === 0;
      }
      record(
        'desktop.nogl_and_reduced_motion',
        bandMode === 'fallback' && reducedAttr === 'true' && noAutoPlayOnHover,
        `band=${String(bandMode)}, reduced=${String(reducedAttr)}, noAutoPlayOnHover=${noAutoPlayOnHover}`,
      );
      await context.close();
    }

    // 3. 移动端视口 (390×844) 点播预览与详情
    {
      const context = await browser.newContext({
        viewport: { width: 390, height: 844 },
        hasTouch: true,
        isMobile: true,
      });
      const page = await context.newPage();
      const mobileErrors: string[] = [];
      page.on('pageerror', (e) => mobileErrors.push(e.message));
      await page.goto(`${baseUrl}/?nogl=1`, { waitUntil: 'networkidle' });
      await page.waitForTimeout(500);

      if (demoCaseId) {
        // 确保当前中心卡片为 demoCaseId（如果在首位直接点播）
        const previewBtn = page.locator('#preview-center');
        const visible = await previewBtn.isVisible();
        if (visible) {
          await previewBtn.click();
          await page.waitForTimeout(500);
          const pressed = await previewBtn.getAttribute('aria-pressed');
          const playingCard = (await page.locator('.fallback-card.is-previewing').count()) > 0;
          if (screenshotDir) {
            const p = join(screenshotDir, 'mobile-band-preview.png');
            await page.screenshot({ path: p });
            screenshots.push(p);
          }
          await previewBtn.click();
          await page.waitForTimeout(250);
          const stoppedPressed = await previewBtn.getAttribute('aria-pressed');
          record(
            'mobile.tap_preview_toggle',
            pressed === 'true' && playingCard && stoppedPressed === 'false',
            `pressed=${String(pressed)}, playingCard=${playingCard}, stopped=${String(stoppedPressed)}`,
          );
        } else {
          record('mobile.tap_preview_toggle', false, 'preview button hidden on mobile');
        }
      }
      record('mobile.no_errors', mobileErrors.length === 0, mobileErrors.join(' | ') || '0 errors');
      await context.close();
    }
  } finally {
    await browser.close();
  }

  return {
    ok: checks.every((c) => c.ok),
    checks,
    screenshots,
    errors,
  };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const args = process.argv.slice(2);
  const getFlag = (name: string) => {
    const i = args.indexOf(`--${name}`);
    return i >= 0 ? args[i + 1] : undefined;
  };
  const baseUrl = getFlag('url') ?? 'http://127.0.0.1:4179';
  const demoCaseId = getFlag('demo-case');
  const noDemoCaseId = getFlag('no-demo-case');
  const screenshotDir = getFlag('screenshots');
  void verifyDashboardInBrowser({ baseUrl, demoCaseId, noDemoCaseId, screenshotDir }).then((res) => {
    console.log(JSON.stringify(res, null, 2));
    if (!res.ok) process.exitCode = 1;
  });
}
