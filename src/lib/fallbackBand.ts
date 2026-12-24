import type { CaseRecord } from '../data/types.ts';
import type { BandController, StageCallbacks } from './stage.ts';
import { coverLabel, getPosterDataUrl } from './posters.ts';
import { createPreviewVideoController, isCoarsePointer } from './videoPreview.ts';

export interface FallbackOptions extends StageCallbacks {
  container: HTMLElement;
  total: number;
  reducedMotion: boolean;
}

/**
 * WebGL 不可用时的静态海报带：原生横向滚动 + 居中吸附。
 * 查找、筛选、打开详情、变量替换与复制全部与海报模式共用，不依赖 WebGL 或外部资源。
 * 有原创 Demo 的卡片支持桌面悬停/聚焦懒加载预览，移动端可通过按钮点播，移出立刻停止。
 */
export function createFallbackBand(options: FallbackOptions): BandController {
  const { container, total } = options;
  const callbacks: StageCallbacks = {
    onCenterChange: options.onCenterChange,
    onOpen: options.onOpen,
    onContextLost: options.onContextLost,
    onPreviewChange: options.onPreviewChange,
  };
  const track = document.createElement('div');
  track.className = 'fallback-track';
  track.setAttribute('role', 'list');
  track.setAttribute('aria-label', '案例海报带，左右滑动或滚动切换');
  container.replaceChildren(track);

  let records: CaseRecord[] = [];
  let cards: HTMLButtonElement[] = [];
  let centerIndex = -1;
  let reduced = options.reducedMotion;
  let scrollRaf = 0;
  let active = true;
  // 程序化滚动（按钮 / 键盘 / 点击侧卡）期间忽略中间位置的滚动事件，避免标题与高亮来回跳
  let suppressScrollUntil = 0;
  let suppressTimer = 0;
  const previewVideo = createPreviewVideoController();
  let previewCardEl: HTMLButtonElement | null = null;
  let previewCaseId: string | null = null;
  let previewPinned = false;
  let hoverTimer = 0;

  const syncReduced = () => {
    container.classList.toggle('is-reduced', reduced);
    if (reduced && !previewPinned) stopPreview();
  };

  function clearHoverTimer() {
    window.clearTimeout(hoverTimer);
    hoverTimer = 0;
  }

  function stopPreview() {
    clearHoverTimer();
    const had = previewCaseId !== null || previewCardEl !== null;
    if (previewCardEl) {
      previewCardEl.classList.remove('is-previewing');
      previewCardEl = null;
    }
    previewVideo.stop();
    previewVideo.element.remove();
    previewCaseId = null;
    previewPinned = false;
    if (had) callbacks.onPreviewChange?.(null);
  }

  function startPreviewOnCard(card: HTMLButtonElement, record: CaseRecord, pinned: boolean) {
    const demo = record.demo;
    if (!demo?.videoUrl) return;
    clearHoverTimer();
    if (previewCardEl === card && previewCaseId === record.id) {
      previewPinned = previewPinned || pinned;
      return;
    }
    stopPreview();
    previewCardEl = card;
    previewCaseId = record.id;
    previewPinned = pinned;
    callbacks.onPreviewChange?.(record.id);

    const videoEl = previewVideo.element;
    videoEl.className = 'fallback-card-video';
    card.appendChild(videoEl);
    previewVideo.start(demo.videoUrl, {
      onReady: () => {
        if (previewCardEl === card && previewCaseId === record.id) {
          card.classList.add('is-previewing');
        }
      },
      onError: () => {
        if (previewCardEl === card) stopPreview();
      },
    });
  }

  function startCenterPreview(pinned = true) {
    if (centerIndex < 0 || !cards[centerIndex] || !records[centerIndex]) return;
    startPreviewOnCard(cards[centerIndex], records[centerIndex], pinned);
  }

  function toggleCenterPreview(): boolean {
    const record = centerIndex >= 0 ? records[centerIndex] : undefined;
    if (!record?.demo) return false;
    if (previewCaseId === record.id) {
      stopPreview();
      return false;
    }
    startCenterPreview(true);
    return true;
  }

  function cardWidthPx(): number {
    const first = cards[0];
    return first ? first.offsetWidth : 220;
  }

  function markCenter(index: number) {
    cards.forEach((card, i) => {
      card.classList.toggle('is-center', i === index);
      if (i === index) card.setAttribute('aria-current', 'true');
      else card.removeAttribute('aria-current');
    });
  }

  function emitCenter(index: number, force = false) {
    if (index < 0 || index >= records.length) return;
    if (!force && index === centerIndex) return;
    if (previewPinned && index !== centerIndex) stopPreview();
    centerIndex = index;
    markCenter(index);
    callbacks.onCenterChange(index, records[index]);
  }

  function nearestIndex(): number {
    if (cards.length === 0) return -1;
    const trackRect = track.getBoundingClientRect();
    const mid = trackRect.left + trackRect.width / 2;
    let best = 0;
    let bestDist = Infinity;
    cards.forEach((card, i) => {
      const rect = card.getBoundingClientRect();
      const dist = Math.abs(rect.left + rect.width / 2 - mid);
      if (dist < bestDist) {
        bestDist = dist;
        best = i;
      }
    });
    return best;
  }

  function clearSuppress() {
    suppressScrollUntil = 0;
    window.clearTimeout(suppressTimer);
  }

  function suppressScroll(duration: number) {
    suppressScrollUntil = performance.now() + duration;
    window.clearTimeout(suppressTimer);
    suppressTimer = window.setTimeout(() => {
      suppressScrollUntil = 0;
      // 滚动结束后仍以逻辑中心为准：若动画被打断（例如中途打开详情），把位置对齐回来
      if (active && records.length > 0 && centerIndex >= 0 && nearestIndex() !== centerIndex) {
        centerOn(centerIndex, 'auto');
      }
      if (active && centerIndex >= 0) markCenter(centerIndex);
    }, duration + 30);
  }

  function onScroll() {
    if (scrollRaf) return;
    scrollRaf = requestAnimationFrame(() => {
      scrollRaf = 0;
      if (!active) return;
      if (performance.now() < suppressScrollUntil) return;
      emitCenter(nearestIndex());
    });
  }

  function centerOn(index: number, behavior: ScrollBehavior) {
    const card = cards[clampIndex(index)];
    if (!card) return;
    // 真正的滚动容器是内层 track；外层 .fallback-band 只负责定位与裁切
    const left = card.offsetLeft - (track.clientWidth - card.offsetWidth) / 2;
    track.scrollTo({ left: Math.max(0, left), behavior });
  }

  function clampIndex(index: number): number {
    return Math.min(cards.length - 1, Math.max(0, Math.round(index)));
  }

  function goTo(index: number) {
    if (cards.length === 0) return;
    const next = clampIndex(index);
    emitCenter(next, true);
    suppressScroll(reduced ? 80 : 720);
    centerOn(next, reduced ? 'auto' : 'smooth');
  }

  function onWheel(event: WheelEvent) {
    if (!active) return;
    const delta = Math.abs(event.deltaX) > Math.abs(event.deltaY) ? event.deltaX : event.deltaY;
    if (Math.abs(delta) < 0.5) return;
    event.preventDefault();
    clearSuppress();
    track.scrollLeft += delta;
  }

  function onResize() {
    if (centerIndex >= 0 && cards.length > 0) {
      centerOn(centerIndex, 'auto');
    }
  }

  function buildCard(record: CaseRecord, index: number): HTMLButtonElement {
    const card = document.createElement('button');
    card.type = 'button';
    card.className = 'fallback-card';
    card.setAttribute('role', 'listitem');
    card.dataset.index = String(index);
    card.setAttribute('aria-label', `${String(record.order).padStart(2, '0')} ${record.shortTitle}，${record.status}。${index === 0 ? '打开详情' : '切换到这一条'}`);
    const img = document.createElement('img');
    img.alt = '';
    img.draggable = false;
    const posterSrc = record.demo?.posterUrl || getPosterDataUrl(record, total);
    if (posterSrc) {
      img.src = posterSrc;
      img.width = 720;
      img.height = record.demo ? 1280 : 1024;
      img.decoding = 'async';
      if (record.demo?.posterUrl) {
        img.addEventListener(
          'error',
          () => {
            const fallbackUrl = getPosterDataUrl(record, total);
            if (fallbackUrl) img.src = fallbackUrl;
          },
          { once: true },
        );
      }
      card.appendChild(img);
    } else {
      const fallback = document.createElement('span');
      fallback.className = 'fallback-card-plain';
      fallback.textContent = record.shortTitle;
      card.appendChild(fallback);
    }
    const label = document.createElement('span');
    label.className = 'fallback-card-label';
    label.textContent = `${String(record.order).padStart(2, '0')} · ${coverLabel(record)}`;
    card.appendChild(label);
    if (record.demo) {
      const badge = document.createElement('span');
      badge.className = 'demo-pill-badge';
      badge.textContent = `DEMO · ${Math.round(record.demo.duration)}s`;
      card.appendChild(badge);
      card.addEventListener('pointerenter', (event) => {
        if (event.pointerType !== 'mouse' || reduced || isCoarsePointer() || !active || previewPinned) return;
        clearHoverTimer();
        hoverTimer = window.setTimeout(() => {
          if (active && !reduced && !previewPinned) startPreviewOnCard(card, record, false);
        }, 120);
      });
      card.addEventListener('pointerleave', () => {
        clearHoverTimer();
        if (previewCardEl === card && !previewPinned) stopPreview();
      });
      card.addEventListener('focus', () => {
        if (reduced || isCoarsePointer() || !active || previewPinned) return;
        startPreviewOnCard(card, record, false);
      });
      card.addEventListener('blur', () => {
        if (previewCardEl === card && !previewPinned) stopPreview();
      });
    }
    card.addEventListener('click', () => {
      if (index === centerIndex) callbacks.onOpen(record);
      else goTo(index);
    });
    return card;
  }

  function setCases(nextRecords: CaseRecord[], initialIndex = 0) {
    stopPreview();
    container.hidden = false;
    clearSuppress();
    records = nextRecords.slice();
    cards = [];
    track.replaceChildren();
    centerIndex = -1;
    records.forEach((record, i) => {
      const card = buildCard(record, i);
      cards.push(card);
      track.appendChild(card);
    });
    if (records.length === 0) return;
    const index = clampIndex(initialIndex);
    centerOn(index, 'auto');
    // 等一帧让布局完成后再确认居中与回调
    requestAnimationFrame(() => {
      if (records.length === 0) return;
      centerOn(index, 'auto');
      emitCenter(index, true);
    });
  }

  track.addEventListener('scroll', onScroll, { passive: true });
  track.addEventListener('pointerdown', clearSuppress, { passive: true });
  container.addEventListener('wheel', onWheel, { passive: false });
  window.addEventListener('resize', onResize);
  syncReduced();

  return {
    kind: 'fallback',
    setCases,
    next() {
      if (cards.length === 0) return;
      goTo((centerIndex < 0 ? 0 : centerIndex) + 1);
    },
    prev() {
      if (cards.length === 0) return;
      goTo((centerIndex < 0 ? 0 : centerIndex) - 1);
    },
    goTo,
    getCenterIndex: () => centerIndex,
    openCenter() {
      if (centerIndex >= 0 && records[centerIndex]) callbacks.onOpen(records[centerIndex]);
    },
    toggleCenterPreview,
    startCenterPreview,
    stopPreview,
    getPreviewCaseId: () => previewCaseId,
    setReducedMotion(value: boolean) {
      reduced = value;
      syncReduced();
    },
    setActive(value: boolean) {
      active = value;
      clearSuppress();
      // 不切换 hidden，避免浏览器把横向滚动位置重置为 0；详情和列表由父级 inert / CSS 遮挡
      if (!value) {
        stopPreview();
        // 打开详情或切到列表时，把视觉位置对齐到逻辑中心，防止未完成的滚动导致回来时错位
        if (centerIndex >= 0 && cards.length > 0) centerOn(centerIndex, 'auto');
        return;
      }
      if (records.length > 0) {
        const keep = centerIndex >= 0 ? centerIndex : nearestIndex();
        if (keep >= 0) {
          centerOn(keep, 'auto');
          emitCenter(keep, true);
        }
      }
    },
    dispose() {
      stopPreview();
      previewVideo.dispose();
      clearSuppress();
      track.removeEventListener('scroll', onScroll);
      track.removeEventListener('pointerdown', clearSuppress);
      container.removeEventListener('wheel', onWheel);
      window.removeEventListener('resize', onResize);
      if (scrollRaf) cancelAnimationFrame(scrollRaf);
      track.replaceChildren();
      cards = [];
    },
  } satisfies BandController;
}
