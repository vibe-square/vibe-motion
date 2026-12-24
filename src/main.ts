import './styles.css';
import { caseRepository } from './data/repository.ts';
import type { CaseRecord } from './data/types.ts';
import {
  DEFAULT_FILTER,
  filterCases,
  hasActiveFilter,
  type CaseFilter,
  type SearchScope,
  type StatusFilter,
} from './lib/query.ts';
import { escapeHtml, renderInline } from './lib/inline.ts';
import { getWidePosterDataUrl } from './lib/posters.ts';
import { createFallbackBand } from './lib/fallbackBand.ts';
import { createWebGLStage, isWebGLAvailable, type BandController } from './lib/stage.ts';
import { createDetail } from './ui/detail.ts';

const allCases = caseRepository
  .list()
  .slice()
  .sort((a, b) => a.order - b.order);
const total = allCases.length;

const STATUS_CLASS: Record<string, string> = {
  示意: 'status-schematic',
  参考: 'status-reference',
  已复现: 'status-reproduced',
};

function statusChipHtml(status: string): string {
  return `<span class="status-chip ${STATUS_CLASS[status] ?? ''}">${escapeHtml(status)}</span>`;
}

function must<T extends HTMLElement>(selector: string): T {
  const el = document.querySelector<T>(selector);
  if (!el) throw new Error(`missing element: ${selector}`);
  return el;
}

const app = must<HTMLDivElement>('#app');
const canvas = must<HTMLCanvasElement>('#stage-canvas');
const labelsEl = must<HTMLDivElement>('#stage-labels');
const fallbackContainer = must<HTMLDivElement>('#fallback-band');
const gridView = must<HTMLElement>('#grid-view');
const emptyState = must<HTMLElement>('#empty-state');
const emptyDesc = must<HTMLParagraphElement>('#empty-desc');
const searchInput = must<HTMLInputElement>('#search-input');
const searchClear = must<HTMLButtonElement>('#search-clear');
const scopeButtons = Array.from(document.querySelectorAll<HTMLButtonElement>('[data-scope]'));
const statusButtons = Array.from(document.querySelectorAll<HTMLButtonElement>('[data-status]'));
const clearFiltersBtn = must<HTMLButtonElement>('#clear-filters');
const resultCount = must<HTMLSpanElement>('#result-count');
const viewToggle = must<HTMLButtonElement>('#view-toggle');
const topbar = must<HTMLElement>('.topbar');
const filterbar = must<HTMLElement>('#filterbar');
const filterActions = must<HTMLElement>('.filter-actions');
const filterToggle = must<HTMLButtonElement>('#filter-toggle');
const filterBadge = must<HTMLSpanElement>('#filter-badge');
const filterDone = must<HTMLButtonElement>('#filter-done');
const filterBackdrop = must<HTMLElement>('#filter-backdrop');
const footerStats = must<HTMLSpanElement>('#footer-stats');
const toast = must<HTMLDivElement>('#toast');
const srLive = must<HTMLDivElement>('#sr-live');
const titleIndex = must<HTMLSpanElement>('#title-index');
const titleStatus = must<HTMLSpanElement>('#title-status');
const titleFilter = must<HTMLSpanElement>('#title-filter');
const titleMain = must<HTMLHeadingElement>('#title-main');
const titleSub = must<HTMLParagraphElement>('#title-sub');
const titleSourceLink = must<HTMLAnchorElement>('#title-source-link');
const titleSourceText = must<HTMLSpanElement>('#title-source-text');
const ruleTick = must<HTMLElement>('#rule-tick');

const state = {
  filter: { ...DEFAULT_FILTER } as CaseFilter,
  results: [] as CaseRecord[],
  centerIndex: 0,
  grid: false,
  filterSheetOpen: false,
  reducedMotion: false,
};

let controller: BandController | null = null;
let bandMode: 'webgl' | 'fallback' = 'fallback';
let webglDisabled = false;
let detailOpen = false;
let toastTimer = 0;
let announceTimer = 0;
let detail: ReturnType<typeof createDetail>;

/* ------------------------------ 标题与中心案例 ------------------------------ */

function renderTitleFor(index: number, animate = false) {
  const record = state.results[index];
  if (!record) return;
  titleIndex.textContent = `${String(record.order).padStart(2, '0')} / ${String(total).padStart(2, '0')}`;
  titleStatus.textContent = record.status;
  titleStatus.className = `status-chip ${STATUS_CLASS[record.status] ?? ''}`;
  titleMain.textContent = record.shortTitle;
  titleSub.innerHTML = renderInline(record.problem || record.expectedEffect);
  if (record.source.kind === 'external' && record.source.url) {
    titleSourceLink.hidden = false;
    titleSourceLink.href = record.source.url;
    titleSourceLink.textContent = `原片${record.source.timeRange ? ' ' + record.source.timeRange : ''} ↗`;
    titleSourceText.hidden = true;
  } else {
    titleSourceLink.hidden = true;
    titleSourceText.hidden = false;
    titleSourceText.textContent = '文字示意 · 无原片';
  }
  ruleTick.style.left = state.results.length > 1 ? `${(index / (state.results.length - 1)) * 100}%` : '50%';
  if (animate && !state.reducedMotion) {
    for (const el of [titleMain, titleSub]) {
      el.classList.remove('is-switch');
      void el.offsetWidth;
      el.classList.add('is-switch');
    }
  }
  window.clearTimeout(announceTimer);
  announceTimer = window.setTimeout(() => {
    srLive.textContent = `已选中：${record.title}，状态${record.status}。`;
  }, 220);
}

function handleCenterChange(index: number) {
  if (index < 0 || index >= state.results.length) return;
  state.centerIndex = index;
  renderTitleFor(index, true);
}

/* ------------------------------ 海报带挂载 ------------------------------ */

function syncBandActive() {
  const active = state.results.length > 0 && !state.grid && !detailOpen;
  controller?.setActive(active);
}

function showToast(message: string, duration = 4200) {
  toast.textContent = message;
  toast.classList.add('is-on');
  window.clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => {
    toast.classList.remove('is-on');
  }, duration);
}

function mountBand(records: CaseRecord[], initialIndex = 0) {
  controller?.dispose();
  controller = null;
  const callbacks = {
    onCenterChange: (index: number) => handleCenterChange(index),
    onOpen: (record: CaseRecord) => openDetail(record),
    onContextLost: () => handleContextLost(),
  };
  const forceFallback = webglDisabled || new URLSearchParams(location.search).has('nogl');
  if (!forceFallback && isWebGLAvailable()) {
    try {
      controller = createWebGLStage({
        canvas,
        labelsEl,
        total,
        reducedMotion: state.reducedMotion,
        ...callbacks,
      });
      bandMode = 'webgl';
    } catch (error) {
      webglDisabled = true;
      console.warn('[vibe-motion] WebGL 初始化失败，已切换到静态海报模式：', error);
    }
  }
  if (!controller) {
    bandMode = 'fallback';
    controller = createFallbackBand({
      container: fallbackContainer,
      total,
      reducedMotion: state.reducedMotion,
      ...callbacks,
    });
  }
  app.dataset.band = bandMode;
  controller.setCases(records, initialIndex);
  syncBandActive();
  if (bandMode === 'fallback' && !forceFallback) {
    showToast('当前环境无法使用 WebGL，已切换为静态海报模式，查找与查看功能不受影响。', 5200);
  } else if (bandMode === 'fallback' && webglDisabled) {
    showToast('WebGL 已不可用或上下文丢失，已切换为静态海报模式，查找与查看功能不受影响。', 5200);
  }
}

function handleContextLost() {
  webglDisabled = true;
  const keepIndex = controller?.getCenterIndex() ?? 0;
  mountBand(state.results, keepIndex);
  showToast('WebGL 上下文丢失，已切换为静态海报模式，查找与查看功能不受影响。', 5200);
}

/* ------------------------------ 搜索与筛选 ------------------------------ */

function updateFilterUI() {
  const f = state.filter;
  if (searchInput.value !== f.query) searchInput.value = f.query;
  searchClear.hidden = f.query.length === 0;
  for (const btn of scopeButtons) {
    const on = btn.dataset.scope === f.scope;
    btn.classList.toggle('is-on', on);
    btn.setAttribute('aria-checked', String(on));
  }
  for (const btn of statusButtons) {
    const on = btn.dataset.status === f.status;
    btn.classList.toggle('is-on', on);
    btn.setAttribute('aria-pressed', String(on));
  }
  clearFiltersBtn.hidden = !hasActiveFilter(f);
  const active = hasActiveFilter(f);
  resultCount.textContent = active
    ? `找到 ${state.results.length} / ${total} 条`
    : `共 ${total} 条`;
  titleFilter.hidden = !active;
  titleFilter.textContent = active ? `筛选命中 ${state.results.length} / ${total}` : '';
  // 手机端“筛选”入口：角标提示已启用的条件数，面板按钮实时显示命中条数
  const facetCount = (f.query.trim() ? 1 : 0) + (f.scope !== 'all' ? 1 : 0) + (f.status !== 'all' ? 1 : 0);
  filterBadge.hidden = facetCount === 0;
  filterBadge.textContent = String(facetCount);
  filterToggle.setAttribute('aria-label', facetCount ? `筛选面板，已启用 ${facetCount} 项条件` : '筛选面板');
  filterDone.textContent = `查看 ${state.results.length} 条结果`;
  if (state.results.length === 0) {
    const q = f.query.trim();
    emptyDesc.textContent = q
      ? `没有找到与“${q}”匹配的案例。换个说法，或清除筛选后继续浏览全部 ${total} 条。`
      : `当前筛选条件下没有案例。清除筛选后可以继续浏览全部 ${total} 条。`;
  }
}

function syncUrl() {
  const params = new URLSearchParams(location.search);
  const { query, scope, status } = state.filter;
  if (query.trim()) params.set('q', query.trim());
  else params.delete('q');
  if (scope !== 'all') params.set('scope', scope);
  else params.delete('scope');
  if (status !== 'all') params.set('status', status);
  else params.delete('status');
  const qs = params.toString();
  const url = `${location.pathname}${qs ? `?${qs}` : ''}${location.hash}`;
  history.replaceState(history.state, '', url);
}

function renderGrid() {
  if (!state.grid) return;
  const html = state.results
    .map((record) => {
      // 列表视图使用 8:5 横向完整构图，避免裁切竖版海报上的大字与标签
      const poster = getWidePosterDataUrl(record, total);
      const media = poster
        ? `<img src="${poster}" alt="" width="960" height="600" loading="lazy" />`
        : `<span class="grid-poster-plain">${escapeHtml(record.shortTitle)}</span>`;
      const source =
        record.source.kind === 'external'
          ? `原片 ${escapeHtml(record.source.timeRange ?? '')}${record.source.author ? ` · ${escapeHtml(record.source.author)}` : ''}`
          : '文字示意 · 无原片';
      return `
        <button type="button" class="grid-card" data-case-id="${escapeHtml(record.id)}">
          <span class="grid-poster">${media}</span>
          <span class="grid-body">
            <span class="grid-kicker"><span class="mono">${String(record.order).padStart(2, '0')}</span>${statusChipHtml(record.status)}</span>
            <strong class="grid-title">${escapeHtml(record.title)}</strong>
            <span class="grid-effect">${renderInline(record.expectedEffect)}</span>
            <span class="grid-meta">${source}</span>
          </span>
        </button>`;
    })
    .join('');
  gridView.innerHTML = html;
}

function applyFilters() {
  const results = filterCases(allCases, state.filter);
  state.results = results;
  state.centerIndex = 0;
  updateFilterUI();
  const isEmpty = results.length === 0;
  emptyState.hidden = !isEmpty;
  app.dataset.empty = String(isEmpty);
  controller?.setCases(results, 0);
  if (!isEmpty) renderTitleFor(0);
  renderGrid();
  syncBandActive();
  gridView.scrollTop = 0;
}

function setFilter(patch: Partial<CaseFilter>) {
  state.filter = { ...state.filter, ...patch };
  applyFilters();
  syncUrl();
}

function resetFilters() {
  state.filter = { ...DEFAULT_FILTER };
  applyFilters();
  syncUrl();
}

function clearQuery() {
  state.filter = { ...state.filter, query: '' };
  applyFilters();
  syncUrl();
  searchInput.focus();
}

function isMobileLayout(): boolean {
  return window.matchMedia('(max-width: 760px)').matches;
}

/** 手机端把“列表视图”按钮移到顶栏与“筛选”并排；桌面端放回筛选栏右侧。 */
function syncLayout() {
  if (isMobileLayout()) {
    if (viewToggle.parentElement !== topbar) topbar.appendChild(viewToggle);
  } else {
    if (viewToggle.parentElement !== filterActions) filterActions.appendChild(viewToggle);
    if (state.filterSheetOpen) closeFilterSheet(false);
  }
}

function openFilterSheet() {
  if (state.filterSheetOpen || !isMobileLayout()) return;
  state.filterSheetOpen = true;
  updateFilterUI();
  filterbar.classList.add('is-open');
  filterBackdrop.hidden = false;
  filterToggle.setAttribute('aria-expanded', 'true');
  app.dataset.filter = 'open';
  filterDone.focus({ preventScroll: true });
}

function closeFilterSheet(restoreFocus = true) {
  if (!state.filterSheetOpen) return;
  state.filterSheetOpen = false;
  filterbar.classList.remove('is-open');
  filterBackdrop.hidden = true;
  filterToggle.setAttribute('aria-expanded', 'false');
  app.dataset.filter = 'closed';
  if (restoreFocus && isMobileLayout()) filterToggle.focus({ preventScroll: true });
}

function setGrid(open: boolean) {
  if (state.grid === open) return;
  closeFilterSheet(false);
  state.grid = open;
  app.dataset.view = open ? 'grid' : 'band';
  viewToggle.setAttribute('aria-pressed', String(open));
  viewToggle.textContent = open ? '返回海报' : '列表视图';
  gridView.hidden = !open;
  if (open) renderGrid();
  syncBandActive();
}

/* ------------------------------ 详情 ------------------------------ */

function hashCaseId(): string | null {
  const match = /^#\/case\/([A-Za-z0-9_-]+)$/.exec(location.hash);
  return match ? match[1] : null;
}

function openDetail(record: CaseRecord, opts: { push?: boolean } = {}) {
  closeFilterSheet(false);
  const push = opts.push !== false;
  detail.open(record);
  if (push) history.pushState({ caseId: record.id }, '', `#/case/${record.id}`);
}

detail = createDetail(must<HTMLElement>('#detail'), {
  total,
  onOpen: () => {
    detailOpen = true;
    app.inert = true;
    syncBandActive();
  },
  onClose: () => {
    detailOpen = false;
    app.inert = false;
    syncBandActive();
    if (location.hash.startsWith('#/case/')) {
      history.replaceState(history.state, '', `${location.pathname}${location.search}`);
    }
  },
});

window.addEventListener('popstate', () => {
  const id = hashCaseId();
  if (id) {
    if (!detail.isOpen()) {
      const record = caseRepository.get(id);
      if (record) openDetail(record, { push: false });
    }
  } else if (detail.isOpen()) {
    detail.close();
  }
});

/* ------------------------------ 事件绑定 ------------------------------ */

function bindEvents() {
  searchInput.addEventListener('input', () => {
    state.filter = { ...state.filter, query: searchInput.value };
    applyFilters();
    syncUrl();
  });
  searchClear.addEventListener('click', () => {
    clearQuery();
  });
  for (const btn of scopeButtons) {
    btn.addEventListener('click', () => {
      const scope = btn.dataset.scope as SearchScope;
      if (scope && scope !== state.filter.scope) setFilter({ scope });
    });
  }
  for (const btn of statusButtons) {
    btn.addEventListener('click', () => {
      const status = btn.dataset.status as StatusFilter;
      if (status && status !== state.filter.status) setFilter({ status });
    });
  }
  clearFiltersBtn.addEventListener('click', () => {
    resetFilters();
    searchInput.focus({ preventScroll: true });
  });
  must<HTMLButtonElement>('#empty-clear').addEventListener('click', () => {
    resetFilters();
    searchInput.focus({ preventScroll: true });
  });
  for (const btn of Array.from(document.querySelectorAll<HTMLButtonElement>('[data-suggest]'))) {
    btn.addEventListener('click', () => {
      const q = btn.dataset.suggest ?? '';
      state.filter = { ...DEFAULT_FILTER, query: q };
      applyFilters();
      syncUrl();
      searchInput.value = q;
    });
  }
  viewToggle.addEventListener('click', () => setGrid(!state.grid));
  filterToggle.addEventListener('click', () => {
    if (state.filterSheetOpen) closeFilterSheet();
    else openFilterSheet();
  });
  filterDone.addEventListener('click', () => closeFilterSheet());
  filterBackdrop.addEventListener('click', () => closeFilterSheet());
  must<HTMLButtonElement>('#prev-btn').addEventListener('click', () => controller?.prev());
  must<HTMLButtonElement>('#next-btn').addEventListener('click', () => controller?.next());
  must<HTMLButtonElement>('#open-center').addEventListener('click', () => controller?.openCenter());
  gridView.addEventListener('click', (event) => {
    const target = event.target as HTMLElement | null;
    const card = target?.closest<HTMLElement>('[data-case-id]');
    if (!card) return;
    const record = caseRepository.get(card.dataset.caseId ?? '');
    if (record) openDetail(record);
  });

  window.addEventListener('keydown', (event) => {
    if (detail.isOpen()) return;
    if (state.filterSheetOpen) {
      if (event.key === 'Escape') {
        event.preventDefault();
        closeFilterSheet();
        return;
      }
      if (event.key === 'Tab') {
        // 面板打开时把焦点留在“筛选”按钮与面板控件之间
        const items = [filterToggle, ...Array.from(filterbar.querySelectorAll<HTMLElement>('button:not([disabled])'))].filter(
          (el) => !el.hidden && el.getClientRects().length > 0,
        );
        if (items.length > 0) {
          const first = items[0];
          const last = items[items.length - 1];
          const activeEl = document.activeElement as HTMLElement | null;
          if (event.shiftKey) {
            if (activeEl === first || !items.includes(activeEl as HTMLElement)) {
              event.preventDefault();
              last.focus();
            }
          } else if (activeEl === last || !items.includes(activeEl as HTMLElement)) {
            event.preventDefault();
            first.focus();
          } else if (activeEl === first && items.length > 1) {
            // 从顶栏“筛选”按钮进入面板，而不是跳到后面的“列表视图”
            event.preventDefault();
            items[1].focus();
          }
        }
      }
      return;
    }
    const target = event.target as HTMLElement | null;
    const typing =
      target instanceof HTMLInputElement ||
      target instanceof HTMLTextAreaElement ||
      target instanceof HTMLSelectElement ||
      Boolean(target?.isContentEditable);
    if (typing) {
      if (event.key === 'Escape' && target instanceof HTMLInputElement && target.id === 'search-input') {
        if (state.filter.query) clearQuery();
        else target.blur();
      }
      return;
    }
    if (event.metaKey || event.ctrlKey || event.altKey) return;
    if (state.grid) {
      if (event.key === 'Escape') setGrid(false);
      return;
    }
    if (state.results.length === 0) return;
    if (event.key === 'ArrowRight') {
      event.preventDefault();
      controller?.next();
    } else if (event.key === 'ArrowLeft') {
      event.preventDefault();
      controller?.prev();
    } else if (event.key === 'Enter') {
      const activeEl = document.activeElement;
      const interactive = activeEl instanceof HTMLButtonElement || activeEl instanceof HTMLAnchorElement;
      if (!interactive) {
        event.preventDefault();
        controller?.openCenter();
      }
    } else if (event.key === '/') {
      event.preventDefault();
      searchInput.focus();
    }
  });

  const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
  state.reducedMotion = mq.matches;
  document.documentElement.dataset.reduced = String(mq.matches);
  mq.addEventListener('change', (event) => {
    state.reducedMotion = event.matches;
    document.documentElement.dataset.reduced = String(event.matches);
    controller?.setReducedMotion(event.matches);
  });

  window.matchMedia('(max-width: 760px)').addEventListener('change', syncLayout);
}

function renderFooterStats() {
  const count = (status: string) => allCases.filter((c) => c.status === status).length;
  footerStats.textContent = `共 ${total} 条 · 参考 ${count('参考')} · 示意 ${count('示意')} · 已复现 ${count('已复现')}`;
}

function init() {
  renderFooterStats();
  const params = new URLSearchParams(location.search);
  const q = params.get('q') ?? '';
  const scope = params.get('scope');
  const status = params.get('status');
  state.filter.query = q;
  if (scope === 'all' || scope === 'problem' || scope === 'technique' || scope === 'effect') {
    state.filter.scope = scope;
  }
  if (status === 'all' || status === '参考' || status === '示意' || status === '已复现') {
    state.filter.status = status;
  }
  searchInput.value = q;
  app.dataset.view = 'band';
  app.dataset.band = 'pending';
  const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
  state.reducedMotion = mq.matches;
  document.documentElement.dataset.reduced = String(mq.matches);
  bindEvents();
  syncLayout();
  const results = filterCases(allCases, state.filter);
  state.results = results;
  state.centerIndex = 0;
  mountBand(results, 0);
  updateFilterUI();
  emptyState.hidden = results.length > 0;
  app.dataset.empty = String(results.length === 0);
  if (results.length > 0) renderTitleFor(0);
  const hashId = hashCaseId();
  if (hashId) {
    const record = caseRepository.get(hashId);
    if (record) openDetail(record, { push: false });
  }
}

init();
