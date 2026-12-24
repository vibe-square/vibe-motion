/**
 * 单实例懒加载视频预览控制器：
 * - 任意时刻最多只加载和播放 1 条预览视频，避免一次加载多条视频占用带宽与解码器；
 * - 停止时立刻 pause + 移除 src + load()，释放缓冲；
 * - 调用方自行根据 prefers-reduced-motion 与设备指针类型决定是否自动触发。
 */
export interface PreviewVideoCallbacks {
  onReady?(video: HTMLVideoElement): void;
  onError?(): void;
  onStop?(): void;
}

export interface PreviewVideoController {
  readonly element: HTMLVideoElement;
  start(url: string, callbacks?: PreviewVideoCallbacks): void;
  stop(): void;
  getCurrentUrl(): string | null;
  dispose(): void;
}

export function isCoarsePointer(): boolean {
  try {
    return window.matchMedia('(hover: none), (pointer: coarse)').matches;
  } catch {
    return false;
  }
}

export function createPreviewVideoController(): PreviewVideoController {
  const video = document.createElement('video');
  video.muted = true;
  video.defaultMuted = true;
  video.loop = true;
  video.playsInline = true;
  video.preload = 'none';
  video.setAttribute('muted', '');
  video.setAttribute('playsinline', '');
  video.setAttribute('aria-hidden', 'true');
  video.tabIndex = -1;

  let token = 0;
  let currentUrl: string | null = null;
  let activeCallbacks: PreviewVideoCallbacks | null = null;
  let cleanupListeners: (() => void) | null = null;

  function detachListeners() {
    cleanupListeners?.();
    cleanupListeners = null;
  }

  function stop() {
    token++;
    detachListeners();
    const hadUrl = currentUrl !== null;
    const prevCallbacks = activeCallbacks;
    currentUrl = null;
    activeCallbacks = null;
    video.pause();
    if (video.hasAttribute('src')) {
      video.removeAttribute('src');
      video.load();
    }
    if (hadUrl) {
      prevCallbacks?.onStop?.();
    }
  }

  function start(url: string, callbacks?: PreviewVideoCallbacks) {
    if (!url) return;
    if (currentUrl === url && !video.paused && video.readyState >= 2) {
      callbacks?.onReady?.(video);
      return;
    }
    stop();
    const myToken = ++token;
    currentUrl = url;
    activeCallbacks = callbacks ?? null;

    let readyFired = false;
    const fireReady = () => {
      if (myToken !== token || readyFired) return;
      if (video.readyState < 2) return;
      readyFired = true;
      activeCallbacks?.onReady?.(video);
    };
    const onError = () => {
      if (myToken !== token) return;
      const cb = activeCallbacks;
      stop();
      cb?.onError?.();
    };

    video.addEventListener('loadeddata', fireReady);
    video.addEventListener('canplay', fireReady);
    video.addEventListener('playing', fireReady);
    video.addEventListener('error', onError);
    cleanupListeners = () => {
      video.removeEventListener('loadeddata', fireReady);
      video.removeEventListener('canplay', fireReady);
      video.removeEventListener('playing', fireReady);
      video.removeEventListener('error', onError);
    };

    video.src = url;
    const playPromise = video.play();
    if (playPromise && typeof playPromise.catch === 'function') {
      playPromise.catch(() => {
        if (myToken !== token) return;
        const cb = activeCallbacks;
        stop();
        cb?.onError?.();
      });
    }
  }

  return {
    element: video,
    start,
    stop,
    getCurrentUrl: () => currentUrl,
    dispose() {
      stop();
      video.remove();
    },
  };
}
