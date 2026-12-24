import type { CaseRecord } from '../data/types.ts';
import { copyText } from '../lib/clipboard.ts';
import { escapeHtml, renderInline } from '../lib/inline.ts';
import { getPosterDataUrl } from '../lib/posters.ts';
import { resolvePrompt } from '../lib/prompt.ts';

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
        <span class="source-status-note">${record.source.kind === 'external' ? '外部参考，提示词见下方实测记录' : '文字示意，尚未实测'}</span>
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

function renderDetailHtml(record: CaseRecord, total: number): string {
  const poster = getPosterDataUrl(record, total);
  const posterHtml = poster
    ? `<img class="detail-poster-img" src="${poster}" alt="${escapeHtml(record.shortTitle)} 剪法海报" width="720" height="1024" />`
    : `<div class="detail-poster-plain">${escapeHtml(record.shortTitle)}</div>`;
  const sourceRange =
    record.source.kind === 'external' && record.source.timeRange
      ? `<span class="range-pill">原片 <span class="mono">${escapeHtml(record.source.timeRange)}</span></span>`
      : `<span class="range-pill range-pill-text">文字示意 · 无原片时间</span>`;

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
        <aside class="detail-left" aria-label="海报与来源">
          <figure class="detail-poster">
            ${posterHtml}
          </figure>
          ${sourceCard(record)}
        </aside>

        <main class="detail-main">
          <p class="kicker">${escapeHtml(record.order <= 9 ? `剪法 ${String(record.order).padStart(2, '0')}` : '剪法')} · ${escapeHtml(record.status)}</p>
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
            <h3 id="sec-prompt"><span class="sec-num">05</span>可替换提示词</h3>
            ${record.promptIntro ? `<p class="section-intro">${renderInline(record.promptIntro)}</p>` : ''}
            <div class="vars" role="group" aria-label="提示词变量">
              ${variablesBlock(record)}
            </div>
            <div class="prompt-actions">
              <button type="button" class="btn btn-primary" id="copy-prompt">复制提示词</button>
              <button type="button" class="btn btn-ghost" id="reset-vars">清空变量</button>
              <span class="var-progress" id="var-progress"></span>
            </div>
            <p class="copy-feedback" id="copy-feedback" role="status" aria-live="polite"></p>
            <div class="manual-copy" id="manual-copy" hidden>
              <p>自动复制失败，文本已全选，请按 <kbd>⌘C</kbd> / <kbd>Ctrl+C</kbd> 手动复制：</p>
              <textarea id="manual-copy-area" readonly rows="6" aria-label="可手动复制的提示词"></textarea>
            </div>
            <pre class="prompt-preview" id="prompt-preview" tabindex="0" aria-label="替换变量后的提示词"></pre>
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

  const shell = () => root.querySelector<HTMLElement>('.detail-shell');
  const preview = () => root.querySelector<HTMLPreElement>('#prompt-preview');
  const feedback = () => root.querySelector<HTMLElement>('#copy-feedback');
  const progress = () => root.querySelector<HTMLElement>('#var-progress');
  const copyButton = () => root.querySelector<HTMLButtonElement>('#copy-prompt');
  const manualBox = () => root.querySelector<HTMLElement>('#manual-copy');
  const manualArea = () => root.querySelector<HTMLTextAreaElement>('#manual-copy-area');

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
    }
  }

  function onRootClick(event: MouseEvent) {
    const target = event.target as HTMLElement | null;
    if (!target) return;
    if (target.closest('[data-close]')) {
      close();
      return;
    }
    if (target.closest('#copy-prompt')) {
      void handleCopy();
      return;
    }
    if (target.closest('#reset-vars')) {
      handleReset();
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
    const closeBtn = root.querySelector<HTMLButtonElement>('#detail-close');
    closeBtn?.focus({ preventScroll: true });
    const s = shell();
    if (s) s.scrollTop = 0;
  }

  function closeTimers() {
    window.clearTimeout(feedbackTimer);
    window.clearTimeout(buttonTimer);
  }

  function close() {
    if (!openState) return;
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
