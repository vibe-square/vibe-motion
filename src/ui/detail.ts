import type { CaseRecord, PlayableDemo } from '../data/types.ts';
import { copyText } from '../lib/clipboard.ts';
import { escapeHtml, renderInline } from '../lib/inline.ts';
import { getPosterDataUrl } from '../lib/posters.ts';
import { extractVariableNames, resolvePrompt } from '../lib/prompt.ts';

export interface DetailOptions {
  onOpen?(): void;
  onClose(): void;
  /** 案例库总条数，用于 CASE 02 / 07 的页码 */
  total: number;
}

export interface DetailController {
  open(record: CaseRecord): void;
  close(): void;
  isOpen(): boolean;
  destroy(): void;
}

const STATUS_CLASS: Record<string, string> = {
  示意: 'status-schematic',
  参考: 'status-reference',
  已复现: 'status-reproduced',
};

function statusChip(status: string): string {
  return `<span class="status-chip ${STATUS_CLASS[status] ?? ''}">${escapeHtml(status)}</span>`;
}

function sourceCard(record: CaseRecord): string {
  const source = record.source;
  let sourceBlock = '';
  if (source.kind === 'external' && source.url) {
    sourceBlock = `
      <div class="source-row">
        <dt>原片</dt>
        <dd>${escapeHtml(source.title ?? '外部原片')}${source.timeRange ? ` <span class="mono source-range">${escapeHtml(source.timeRange)}</span>` : ''}</dd>
      </div>
      <div class="source-row">
        <dt>原片作者</dt>
        <dd>${escapeHtml(source.authorNote || source.author || '见原片页面')}</dd>
      </div>
      <div class="source-row">
        <dt>查看原片</dt>
        <dd>
          <a class="source-link" id="source-link" href="${escapeHtml(source.url)}" target="_blank" rel="noopener noreferrer">
            打开原片${source.timeRange ? ` ${escapeHtml(source.timeRange)}` : '对应时间点'} <span aria-hidden="true">↗</span>
          </a>
          <p class="source-hint">只跳转到原作者的准确时间点，不在站内搬运、下载或自动播放外部音视频。</p>
        </dd>
      </div>`;
  } else if (record.status === '参考') {
    sourceBlock = `
      <div class="source-row">
        <dt>原片</dt>
        <dd><span class="text-badge">外部参考 · 无公开直链</span></dd>
      </div>
      <div class="source-row">
        <dt>出处说明</dt>
        <dd>${renderInline(source.note || '外部应用内参考，无公开网页直链。')}</dd>
      </div>`;
  } else {
    sourceBlock = `
      <div class="source-row">
        <dt>原片</dt>
        <dd><span class="text-badge">文字示意 · 无原片</span></dd>
      </div>
      <div class="source-row">
        <dt>说明</dt>
        <dd>${renderInline(source.note || '本案例为纯文字示意，没有原片或站内视频。')}</dd>
      </div>`;
  }

  const contributorBlock =
    record.contributors.length > 0
      ? `<div class="source-row"><dt>库内贡献者</dt><dd>${record.contributors
          .map((c) => `${escapeHtml(c.name)}${c.role ? `（${escapeHtml(c.role)}）` : ''}`)
          .join('、')}</dd></div>`
      : '';
  const demoBlock =
    record.demos.length > 0
      ? `<div class="source-row"><dt>复现演示</dt><dd>${record.demos
          .map((d) =>
            d.url
              ? `<a class="source-link" href="${escapeHtml(d.url)}" target="_blank" rel="noopener noreferrer">${escapeHtml(d.label)} <span aria-hidden="true">↗</span></a>`
              : escapeHtml(d.label),
          )
          .join('<br />')}</dd></div>`
      : '';

  return `
    <section class="source-card" aria-label="来源与状态">
      <div class="source-status">
        <span class="micro-label">状态</span>
        ${statusChip(record.status)}
        <span class="source-status-note">${record.source.kind === 'external' || record.status === '参考' ? '外部参考，提示词见下方实测记录' : '文字示意，尚未实测'}</span>
      </div>
      <dl class="source-list">
        ${sourceBlock}
        ${contributorBlock}
        ${demoBlock}
      </dl>
    </section>`;
}

function timelineTable(record: CaseRecord): string {
  const rows = record.timeline
    .map(
      (row) => `
        <tr>
          <th scope="row" data-label="成片时间">${renderInline(row.time)}</th>
          <td data-label="取自原素材">${renderInline(row.source)}</td>
          <td data-label="画面与声音">${renderInline(row.action)}</td>
        </tr>`,
    )
    .join('');
  return `
    <div class="timeline-wrap">
      <table class="timeline">
        <caption class="sr-only">节奏与切点：成片时间、取自原素材、画面与声音</caption>
        <thead>
          <tr><th scope="col">成片时间</th><th scope="col">取自原素材</th><th scope="col">画面与声音</th></tr>
        </thead>
        <tbody>${rows}</tbody>
      </table>
    </div>`;
}

function variablesBlock(record: CaseRecord): string {
  const inputs = record.variables
    .map((v) => {
      const placeholder = v.example ? `如：${v.example}` : '填入你的素材对应内容';
      return `
        <label class="var-field">
          <span class="var-name"><code>{{${escapeHtml(v.name)}}}</code></span>
          <span class="var-desc">${renderInline(v.description)}</span>
          <input type="text" data-var="${escapeHtml(v.name)}" name="var-${escapeHtml(v.name)}" placeholder="${escapeHtml(placeholder)}" autocomplete="off" spellcheck="false" />
        </label>`;
    })
    .join('');
  return inputs;
}

function formatSec(sec: number): string {
  const s = Math.max(0, sec);
  const mins = Math.floor(s / 60);
  const rem = Math.floor(s % 60);
  return `${String(mins).padStart(2, '0')}:${String(rem).padStart(2, '0')}`;
}

function demoStageHtml(record: CaseRecord, demo: PlayableDemo): string {
  const beatsHtml =
    demo.beats.length > 0
      ? `<div class="demo-beats" aria-label="关键节拍快速跳转">
          <span class="micro-label">节拍回看</span>
          <div class="demo-beat-list">
            ${demo.beats
              .map(
                (b) =>
                  `<button type="button" class="demo-beat-btn" data-seek-beat="${b.at}">
                    <span class="mono">${b.at.toFixed(1)}s</span>
                    <span>${escapeHtml(b.action)}</span>
                  </button>`,
              )
              .join('')}
          </div>
        </div>`
      : '';
  const reproducedTag = demo.verification.promptReproduced
    ? '<span class="verify-pill is-ok">提示词已实拍复现</span>'
    : '<span class="verify-pill is-muted">提示词未实拍复现</span>';
  const isLandscape = demo.width > demo.height;
  const audioLabel = demo.hasAudio ? '含原声' : '无音轨';
  const kindLabel = demo.localOnly ? '本机收录片段' : '原创视觉演示';
  const localBadge = demo.localOnly
    ? `<span class="verify-pill is-local">本机 ${escapeHtml(demo.rights ?? 'local-only')}</span>`
    : '';
  return `
    <section class="detail-demo-card" aria-label="${escapeHtml(kindLabel)}">
      <div class="detail-demo-stage${isLandscape ? ' is-landscape' : ''}">
        <video
          id="detail-demo-video"
          class="detail-demo-video"
          src="${escapeHtml(demo.videoUrl)}"
          poster="${escapeHtml(demo.posterUrl)}"
          controls
          loop
          ${demo.hasAudio ? '' : 'muted'}
          playsinline
          preload="metadata"
          aria-label="${escapeHtml(record.shortTitle)} ${escapeHtml(kindLabel)}"
        ></video>
      </div>
      <div class="detail-demo-bar">
        <div class="detail-demo-controls">
          <button type="button" class="btn btn-primary btn-sm" id="detail-demo-play" aria-pressed="false">▶ 播放</button>
          <button type="button" class="btn btn-ghost btn-sm" id="detail-demo-replay">↺ 从头回放</button>
        </div>
        <span class="mono detail-demo-time" id="detail-demo-time">00:00 / ${formatSec(demo.duration)}</span>
      </div>
      <div class="detail-demo-meta">
        <span class="micro-label">${kindLabel} · ${demo.width}×${demo.height} · ${demo.duration}s · ${audioLabel}</span>
        <div class="verify-pills">
          ${localBadge}
          ${demo.verification.renderPassed ? '<span class="verify-pill is-ok">解码已验</span>' : ''}
          ${!demo.localOnly && demo.verification.variantPassed ? '<span class="verify-pill is-ok">变体已验</span>' : ''}
          ${reproducedTag}
        </div>
      </div>
      ${beatsHtml}
    </section>`;
}

function demoCompanionPromptHtml(demo: PlayableDemo): string {
  const vars = extractVariableNames(demo.prompt);
  const inputs = vars
    .map((name) => {
      const defVal = demo.defaults[name] ?? '';
      const altVal = demo.variant[name] ?? '';
      const desc = altVal && altVal !== defVal ? `默认：${defVal} ｜ 变体：${altVal}` : defVal ? `默认：${defVal}` : '填入你的素材内容';
      return `
        <label class="var-field">
          <span class="var-name"><code>{{${escapeHtml(name)}}}</code></span>
          <span class="var-desc">${escapeHtml(desc)}</span>
          <input type="text" data-demo-var="${escapeHtml(name)}" name="demo-var-${escapeHtml(name)}" placeholder="${escapeHtml(defVal ? `如：${defVal}` : '填入内容')}" autocomplete="off" spellcheck="false" />
        </label>`;
    })
    .join('');

  return `
    <div class="demo-prompt-box" aria-label="本 Demo 对应提示词">
      <div class="demo-prompt-head">
        <h4>本 Demo 对应提示词</h4>
        <span class="range-pill">提示词来历：${escapeHtml(demo.promptOrigin)}</span>
      </div>
      <p class="section-intro">以下变量对应左侧可播放原创视觉演示；点击可一键填入默认或变体示例，也可替换为自己的素材文案后复制。</p>
      <div class="vars" role="group" aria-label="Demo 提示词变量">
        ${inputs}
      </div>
      <div class="prompt-actions">
        <button type="button" class="btn btn-primary" id="copy-demo-prompt">复制 Demo 提示词</button>
        <button type="button" class="btn btn-ghost" id="demo-fill-defaults">填入默认示例</button>
        <button type="button" class="btn btn-ghost" id="demo-fill-variant">填入变体示例</button>
        <button type="button" class="btn btn-ghost" id="demo-reset-vars">清空</button>
        <span class="var-progress" id="demo-var-progress"></span>
      </div>
      <p class="copy-feedback" id="demo-copy-feedback" role="status" aria-live="polite"></p>
      <div class="manual-copy" id="demo-manual-copy" hidden>
        <p>自动复制失败，文本已全选，请按 <kbd>⌘C</kbd> / <kbd>Ctrl+C</kbd> 手动复制：</p>
        <textarea id="demo-manual-copy-area" readonly rows="5" aria-label="可手动复制的 Demo 提示词"></textarea>
      </div>
      <pre class="prompt-preview" id="demo-prompt-preview" tabindex="0" aria-label="替换变量后的 Demo 提示词"></pre>
    </div>`;
}

function renderDetailHtml(record: CaseRecord, total: number): string {
  const poster = getPosterDataUrl(record, total);
  const posterHtml = poster
    ? `<img class="detail-poster-img" src="${poster}" alt="${escapeHtml(record.shortTitle)} 剪法海报" width="720" height="1024" />`
    : `<div class="detail-poster-plain">${escapeHtml(record.shortTitle)}</div>`;
  const sourceRange =
    record.source.kind === 'external' && record.source.timeRange
      ? `<span class="range-pill">原片 <span class="mono">${escapeHtml(record.source.timeRange)}</span></span>`
      : record.demo
        ? `<span class="range-pill">原创演示 <span class="mono">00:00–${formatSec(record.demo.duration)}</span></span>`
        : `<span class="range-pill range-pill-text">文字示意 · 无原片时间</span>`;
  const demo = record.demo;
  const hasUnifiedDemoPrompt = Boolean(demo && demo.prompt.trim() === record.promptTemplate.trim());
  const hasSeparateDemoPrompt = Boolean(demo && demo.prompt.trim() && demo.prompt.trim() !== record.promptTemplate.trim());
  const hasVariantValues = Boolean(demo && Object.keys(demo.variant ?? {}).length > 0);
  const originalPromptBlock = record.promptOriginal
    ? `<details class="prompt-original-box">
        <summary>查看原工程历史提示词实录（${escapeHtml(record.promptOrigin ?? 'recorded')}）</summary>
        <pre class="prompt-original-pre">${escapeHtml(record.promptOriginal)}</pre>
      </details>`
    : '';
  const mediaBlock = demo
    ? demoStageHtml(record, demo)
    : `<figure class="detail-poster">${posterHtml}</figure>`;

  return `
    <div class="detail-backdrop" data-close></div>
    <div class="detail-shell" role="document" tabindex="-1" data-case-id="${escapeHtml(record.id)}">
      <header class="detail-bar">
        <div class="detail-bar-left">
          <span class="micro-label">CASE ${String(record.order).padStart(2, '0')} / ${String(total).padStart(2, '0')}</span>
          ${statusChip(record.status)}
          <span class="detail-bar-title">${escapeHtml(record.shortTitle)}</span>
        </div>
        <button type="button" class="detail-close" id="detail-close" data-close aria-label="关闭详情">
          <span>关闭</span><span class="key-hint" aria-hidden="true">ESC</span><span aria-hidden="true">✕</span>
        </button>
      </header>

      <div class="detail-grid">
        <aside class="detail-left" aria-label="演示、海报与来源">
          ${mediaBlock}
          ${sourceCard(record)}
        </aside>

        <main class="detail-main">
          <p class="kicker">${escapeHtml(record.order <= 9 ? `剪法 ${String(record.order).padStart(2, '0')}` : '剪法')} · ${escapeHtml(record.status)}${demo ? ' · 含原创 Demo' : ''}</p>
          <h2 class="detail-title" id="detail-title">${escapeHtml(record.title)}</h2>

          <section class="detail-section detail-effect" aria-labelledby="sec-effect">
            <h3 id="sec-effect"><span class="sec-num">01</span>预期效果 · 看点</h3>
            <p class="lead">${renderInline(record.expectedEffect)}</p>
          </section>

          <section class="detail-section" aria-labelledby="sec-breakdown">
            <h3 id="sec-breakdown"><span class="sec-num">02</span>剪法拆解</h3>
            <p class="technique-line"><span class="micro-label">怎么剪</span> ${renderInline(record.technique)}</p>
            <div class="before-after">
              <article class="ba-card ba-before">
                <h4>${renderInline(record.before.label)}</h4>
                <p>${renderInline(record.before.text)}</p>
              </article>
              <article class="ba-card ba-after">
                <h4>${renderInline(record.after.label)}</h4>
                <p>${renderInline(record.after.text)}</p>
              </article>
            </div>
          </section>

          <section class="detail-section" aria-labelledby="sec-timeline">
            <h3 id="sec-timeline"><span class="sec-num">03</span>关键时间段 · 节奏与切点</h3>
            <p class="section-meta">${sourceRange}<span>真实时间与复用示意分开标注</span></p>
            ${record.timelineIntro ? `<p class="section-intro">${renderInline(record.timelineIntro)}</p>` : ''}
            ${timelineTable(record)}
          </section>

          <section class="detail-section" aria-labelledby="sec-reuse">
            <h3 id="sec-reuse"><span class="sec-num">04</span>复用条件</h3>
            <div class="reuse-block">
              <h4 class="micro-label">需要的素材</h4>
              <p>${renderInline(record.materials)}</p>
            </div>
            <div class="reuse-block">
              <h4 class="micro-label">展示范围与授权</h4>
              <p>${renderInline(record.displayScope)}</p>
            </div>
          </section>

          <section class="detail-section" aria-labelledby="sec-prompt">
            <h3 id="sec-prompt"><span class="sec-num">05</span>可替换提示词${hasUnifiedDemoPrompt && demo ? ` <span class="range-pill">提示词来历：${escapeHtml(demo.promptOrigin)}</span>` : ''}</h3>
            ${record.promptIntro ? `<p class="section-intro">${renderInline(record.promptIntro)}</p>` : ''}
            ${originalPromptBlock}
            <div class="vars" role="group" aria-label="提示词变量">
              ${variablesBlock(record)}
            </div>
            <div class="prompt-actions">
              <button type="button" class="btn btn-primary" id="copy-prompt">复制提示词</button>
              ${hasUnifiedDemoPrompt ? '<button type="button" class="btn btn-ghost" id="fill-demo-defaults">填入默认示例</button>' : ''}
              ${hasUnifiedDemoPrompt && hasVariantValues ? '<button type="button" class="btn btn-ghost" id="fill-demo-variant">填入变体示例</button>' : ''}
              <button type="button" class="btn btn-ghost" id="reset-vars">清空变量</button>
              <span class="var-progress" id="var-progress"></span>
            </div>
            <p class="copy-feedback" id="copy-feedback" role="status" aria-live="polite"></p>
            <div class="manual-copy" id="manual-copy" hidden>
              <p>自动复制失败，文本已全选，请按 <kbd>⌘C</kbd> / <kbd>Ctrl+C</kbd> 手动复制：</p>
              <textarea id="manual-copy-area" readonly rows="6" aria-label="可手动复制的提示词"></textarea>
            </div>
            <pre class="prompt-preview" id="prompt-preview" tabindex="0" aria-label="替换变量后的提示词"></pre>
            ${hasSeparateDemoPrompt && demo ? demoCompanionPromptHtml(demo) : ''}
          </section>

          <section class="detail-section" aria-labelledby="sec-review">
            <h3 id="sec-review"><span class="sec-num">06</span>回看与实测</h3>
            <div class="review-grid">
              <div class="reuse-block">
                <h4 class="micro-label">怎么回看</h4>
                <p>${renderInline(record.review)}</p>
              </div>
              <div class="reuse-block">
                <h4 class="micro-label">实测记录</h4>
                <p>${renderInline(record.testRecord)}</p>
              </div>
            </div>
          </section>
        </main>
      </div>
    </div>`;
}

export function createDetail(root: HTMLElement, options: DetailOptions): DetailController {
  let openState = false;
  let record: CaseRecord | null = null;
  let lastFocus: HTMLElement | null = null;
  let feedbackTimer = 0;
  let buttonTimer = 0;
  let demoFeedbackTimer = 0;
  let demoButtonTimer = 0;

  const shell = () => root.querySelector<HTMLElement>('.detail-shell');
  const preview = () => root.querySelector<HTMLPreElement>('#prompt-preview');
  const feedback = () => root.querySelector<HTMLElement>('#copy-feedback');
  const progress = () => root.querySelector<HTMLElement>('#var-progress');
  const copyButton = () => root.querySelector<HTMLButtonElement>('#copy-prompt');
  const manualBox = () => root.querySelector<HTMLElement>('#manual-copy');
  const manualArea = () => root.querySelector<HTMLTextAreaElement>('#manual-copy-area');

  const demoVideo = () => root.querySelector<HTMLVideoElement>('#detail-demo-video');
  const demoPlayBtn = () => root.querySelector<HTMLButtonElement>('#detail-demo-play');
  const demoTimeEl = () => root.querySelector<HTMLElement>('#detail-demo-time');
  const demoPreview = () => root.querySelector<HTMLPreElement>('#demo-prompt-preview');
  const demoFeedback = () => root.querySelector<HTMLElement>('#demo-copy-feedback');
  const demoProgress = () => root.querySelector<HTMLElement>('#demo-var-progress');
  const demoCopyButton = () => root.querySelector<HTMLButtonElement>('#copy-demo-prompt');
  const demoManualBox = () => root.querySelector<HTMLElement>('#demo-manual-copy');
  const demoManualArea = () => root.querySelector<HTMLTextAreaElement>('#demo-manual-copy-area');

  function syncDemoControls() {
    const v = demoVideo();
    if (!v || !record?.demo) return;
    const playing = !v.paused && !v.ended;
    const btn = demoPlayBtn();
    if (btn) {
      btn.setAttribute('aria-pressed', String(playing));
      btn.textContent = playing ? '⏸ 暂停' : '▶ 播放';
    }
    const timeEl = demoTimeEl();
    if (timeEl) {
      const dur = Number.isFinite(v.duration) && v.duration > 0 ? v.duration : record.demo.duration;
      timeEl.textContent = `${formatSec(v.currentTime)} / ${formatSec(dur)}`;
    }
  }

  function bindDemoVideoEvents() {
    const v = demoVideo();
    if (!v) return;
    v.addEventListener('play', syncDemoControls);
    v.addEventListener('pause', syncDemoControls);
    v.addEventListener('ended', syncDemoControls);
    v.addEventListener('timeupdate', syncDemoControls);
    v.addEventListener('loadedmetadata', syncDemoControls);
    syncDemoControls();
  }

  function collectDemoValues(): Record<string, string> {
    const values: Record<string, string> = {};
    root.querySelectorAll<HTMLInputElement>('input[data-demo-var]').forEach((input) => {
      values[input.dataset.demoVar ?? ''] = input.value;
    });
    return values;
  }

  function updateDemoPreview() {
    const demo = record?.demo;
    const pre = demoPreview();
    if (!demo || !pre) return;
    const vars = extractVariableNames(demo.prompt);
    const values = collectDemoValues();
    const resolved = resolvePrompt(demo.prompt, values);
    pre.textContent = resolved.text;
    const filled = vars.filter((name) => (values[name] ?? '').trim().length > 0).length;
    const progressEl = demoProgress();
    if (progressEl) {
      progressEl.textContent = vars.length ? `已填写 ${filled} / ${vars.length} 个变量` : '这条提示词没有变量';
    }
    const box = demoManualBox();
    if (box) box.hidden = true;
    const fb = demoFeedback();
    if (fb && fb.dataset.kind !== 'ok-pinned') {
      fb.textContent = '';
      fb.className = 'copy-feedback';
    }
  }

  function fillVars(selector: string, attr: 'var' | 'demoVar', map: Record<string, string>, updateFn: () => void) {
    root.querySelectorAll<HTMLInputElement>(selector).forEach((input) => {
      const key = input.dataset[attr] ?? '';
      if (key in map) input.value = map[key];
    });
    updateFn();
  }

  async function handleDemoCopy() {
    const demo = record?.demo;
    if (!demo) return;
    const resolved = resolvePrompt(demo.prompt, collectDemoValues());
    const result = await copyText(resolved.text);
    const button = demoCopyButton();
    const fb = demoFeedback();
    if (result.ok) {
      const remainingNote = resolved.remaining.length
        ? `（还有 ${resolved.remaining.length} 个变量未替换，已保留占位）`
        : '（变量已全部替换）';
      if (fb) {
        window.clearTimeout(demoFeedbackTimer);
        fb.textContent = `已复制 Demo 提示词 ${remainingNote}`;
        fb.className = 'copy-feedback is-ok';
        fb.dataset.kind = 'ok-pinned';
        demoFeedbackTimer = window.setTimeout(() => {
          fb.textContent = '';
          fb.className = 'copy-feedback';
          delete fb.dataset.kind;
        }, 4000);
      }
      if (button) {
        const original = button.dataset.label ?? '复制 Demo 提示词';
        button.dataset.label = original;
        button.textContent = '已复制 ✓';
        button.classList.add('is-copied');
        window.clearTimeout(demoButtonTimer);
        demoButtonTimer = window.setTimeout(() => {
          button.textContent = original;
          button.classList.remove('is-copied');
        }, 1800);
      }
      const box = demoManualBox();
      if (box) box.hidden = true;
    } else {
      if (fb) {
        fb.textContent = '自动复制失败，已为你全选 Demo 提示词，请按 ⌘C（Mac）或 Ctrl+C 手动复制。';
        fb.className = 'copy-feedback is-error';
      }
      const box = demoManualBox();
      const area = demoManualArea();
      if (box && area) {
        box.hidden = false;
        area.value = resolved.text;
        area.focus();
        area.select();
        area.setSelectionRange(0, area.value.length);
        box.scrollIntoView({ block: 'nearest' });
      }
    }
  }

  function collectValues(): Record<string, string> {
    const values: Record<string, string> = {};
    root.querySelectorAll<HTMLInputElement>('input[data-var]').forEach((input) => {
      values[input.dataset.var ?? ''] = input.value;
    });
    return values;
  }

  function updatePreview() {
    if (!record) return;
    const values = collectValues();
    const resolved = resolvePrompt(record.promptTemplate, values);
    const pre = preview();
    if (pre) pre.textContent = resolved.text;
    const filled = record.variables.filter((v) => (values[v.name] ?? '').trim().length > 0).length;
    const progressEl = progress();
    if (progressEl) {
      progressEl.textContent = record.variables.length
        ? `已填写 ${filled} / ${record.variables.length} 个变量`
        : '这条提示词没有变量';
    }
    // 用户重新编辑后收起手动复制区与旧反馈
    const box = manualBox();
    if (box) box.hidden = true;
    const fb = feedback();
    if (fb && fb.dataset.kind !== 'ok-pinned') {
      fb.textContent = '';
      fb.className = 'copy-feedback';
    }
    return resolved;
  }

  function showFeedback(kind: 'ok' | 'error', message: string) {
    const fb = feedback();
    if (!fb) return;
    window.clearTimeout(feedbackTimer);
    fb.textContent = message;
    fb.className = `copy-feedback is-${kind}`;
    if (kind === 'ok') {
      feedbackTimer = window.setTimeout(() => {
        fb.textContent = '';
        fb.className = 'copy-feedback';
      }, 4000);
    }
  }

  async function handleCopy() {
    if (!record) return;
    const resolved = resolvePrompt(record.promptTemplate, collectValues());
    const result = await copyText(resolved.text);
    const button = copyButton();
    const fb = feedback();
    if (result.ok) {
      const remainingNote = resolved.remaining.length
        ? `（还有 ${resolved.remaining.length} 个变量未替换，已保留占位）`
        : '（变量已全部替换）';
      showFeedback('ok', `已复制提示词 ${remainingNote}`);
      if (fb) fb.dataset.kind = 'ok-pinned';
      window.setTimeout(() => {
        if (fb) delete fb.dataset.kind;
      }, 2500);
      if (button) {
        const original = button.dataset.label ?? '复制提示词';
        button.dataset.label = original;
        button.textContent = '已复制 ✓';
        button.classList.add('is-copied');
        window.clearTimeout(buttonTimer);
        buttonTimer = window.setTimeout(() => {
          button.textContent = original;
          button.classList.remove('is-copied');
        }, 1800);
      }
      const box = manualBox();
      if (box) box.hidden = true;
    } else {
      // 两种自动复制方式都失败：展示并全选文本，交给用户手动复制
      showFeedback('error', '自动复制失败，已为你全选提示词，请按 ⌘C（Mac）或 Ctrl+C 手动复制。');
      const box = manualBox();
      const area = manualArea();
      if (box && area) {
        box.hidden = false;
        area.value = resolved.text;
        area.focus();
        area.select();
        area.setSelectionRange(0, area.value.length);
        box.scrollIntoView({ block: 'nearest' });
      }
      if (button) {
        button.textContent = '复制失败 · 可手动复制';
        window.clearTimeout(buttonTimer);
        buttonTimer = window.setTimeout(() => {
          button.textContent = '复制提示词';
        }, 2600);
      }
    }
  }

  function handleReset() {
    root.querySelectorAll<HTMLInputElement>('input[data-var]').forEach((input) => {
      input.value = '';
    });
    updatePreview();
    showFeedback('ok', '已清空变量，提示词恢复为原始占位。');
  }

  function onRootInput(event: Event) {
    const target = event.target as HTMLElement | null;
    if (target instanceof HTMLInputElement && target.dataset.var !== undefined) {
      updatePreview();
    } else if (target instanceof HTMLInputElement && target.dataset.demoVar !== undefined) {
      updateDemoPreview();
    }
  }

  function onRootClick(event: MouseEvent) {
    const target = event.target as HTMLElement | null;
    if (!target) return;
    if (target.closest('[data-close]')) {
      close();
      return;
    }
    if (target.closest('#detail-demo-play')) {
      const v = demoVideo();
      if (!v) return;
      if (v.paused || v.ended) void v.play().catch(() => {});
      else v.pause();
      return;
    }
    if (target.closest('#detail-demo-replay')) {
      const v = demoVideo();
      if (!v) return;
      v.currentTime = 0;
      void v.play().catch(() => {});
      return;
    }
    const beatBtn = target.closest<HTMLButtonElement>('[data-seek-beat]');
    if (beatBtn) {
      const v = demoVideo();
      const at = Number(beatBtn.dataset.seekBeat ?? 0);
      if (v && Number.isFinite(at)) {
        v.currentTime = at;
        void v.play().catch(() => {});
        syncDemoControls();
      }
      return;
    }
    if (target.closest('#copy-prompt')) {
      void handleCopy();
      return;
    }
    if (target.closest('#fill-demo-defaults') && record?.demo) {
      fillVars('input[data-var]', 'var', record.demo.defaults, updatePreview);
      showFeedback('ok', '已填入 Demo 默认示例变量。');
      return;
    }
    if (target.closest('#fill-demo-variant') && record?.demo) {
      fillVars('input[data-var]', 'var', record.demo.variant, updatePreview);
      showFeedback('ok', '已填入 Demo 变体示例变量。');
      return;
    }
    if (target.closest('#reset-vars')) {
      handleReset();
      return;
    }
    if (target.closest('#copy-demo-prompt')) {
      void handleDemoCopy();
      return;
    }
    if (target.closest('#demo-fill-defaults') && record?.demo) {
      fillVars('input[data-demo-var]', 'demoVar', record.demo.defaults, updateDemoPreview);
      return;
    }
    if (target.closest('#demo-fill-variant') && record?.demo) {
      fillVars('input[data-demo-var]', 'demoVar', record.demo.variant, updateDemoPreview);
      return;
    }
    if (target.closest('#demo-reset-vars')) {
      root.querySelectorAll<HTMLInputElement>('input[data-demo-var]').forEach((input) => {
        input.value = '';
      });
      updateDemoPreview();
    }
  }

  function focusableElements(): HTMLElement[] {
    const selector =
      'a[href], button:not([disabled]), input:not([disabled]), textarea:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])';
    return Array.from(root.querySelectorAll<HTMLElement>(selector)).filter(
      (el) => !el.hasAttribute('hidden') && el.getClientRects().length > 0,
    );
  }

  function onKeydown(event: KeyboardEvent) {
    if (!openState) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      close();
      return;
    }
    if (event.key === 'Tab') {
      const items = focusableElements();
      if (items.length === 0) return;
      const first = items[0];
      const last = items[items.length - 1];
      const activeEl = document.activeElement as HTMLElement | null;
      if (event.shiftKey) {
        if (activeEl === first || !root.contains(activeEl)) {
          event.preventDefault();
          last.focus();
        }
      } else if (activeEl === last) {
        event.preventDefault();
        first.focus();
      }
    }
  }

  function open(nextRecord: CaseRecord) {
    closeTimers();
    record = nextRecord;
    lastFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    root.innerHTML = renderDetailHtml(nextRecord, options.total);
    root.hidden = false;
    root.classList.remove('is-open');
    // 强制一次重排，让打开动画从起始状态开始
    void root.offsetWidth;
    root.classList.add('is-open');
    openState = true;
    document.body.classList.add('detail-open');
    options.onOpen?.();
    updatePreview();
    updateDemoPreview();
    bindDemoVideoEvents();
    const closeBtn = root.querySelector<HTMLButtonElement>('#detail-close');
    closeBtn?.focus({ preventScroll: true });
    const s = shell();
    if (s) s.scrollTop = 0;
  }

  function closeTimers() {
    window.clearTimeout(feedbackTimer);
    window.clearTimeout(buttonTimer);
    window.clearTimeout(demoFeedbackTimer);
    window.clearTimeout(demoButtonTimer);
  }

  function close() {
    if (!openState) return;
    const v = demoVideo();
    if (v) {
      v.pause();
      v.removeAttribute('src');
      v.load();
    }
    closeTimers();
    openState = false;
    root.classList.remove('is-open');
    root.hidden = true;
    root.innerHTML = '';
    record = null;
    document.body.classList.remove('detail-open');
    options.onClose();
    const target = lastFocus;
    lastFocus = null;
    if (target && document.contains(target)) target.focus({ preventScroll: true });
  }

  function onKeydownCapture(event: KeyboardEvent) {
    if (event.key === 'Escape' && openState) {
      event.preventDefault();
      event.stopPropagation();
      close();
    }
  }

  root.addEventListener('click', onRootClick);
  root.addEventListener('input', onRootInput);
  root.addEventListener('keydown', onKeydown);
  document.addEventListener('keydown', onKeydownCapture, true);

  return {
    open,
    close,
    isOpen: () => openState,
    destroy() {
      closeTimers();
      root.removeEventListener('click', onRootClick);
      root.removeEventListener('input', onRootInput);
      root.removeEventListener('keydown', onKeydown);
      document.removeEventListener('keydown', onKeydownCapture, true);
    },
  };
}
