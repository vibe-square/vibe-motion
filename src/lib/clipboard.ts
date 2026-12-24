export type CopyMethod = 'clipboard' | 'execCommand' | 'failed';

export interface CopyResult {
  ok: boolean;
  method: CopyMethod;
}

/**
 * 复制文本：优先 Clipboard API；不可用或被拒绝时退回隐藏 textarea + execCommand。
 * 两者都失败时返回 ok:false，由界面展示可手动复制的文本区域。
 */
export async function copyText(text: string): Promise<CopyResult> {
  const canUseClipboard =
    typeof navigator !== 'undefined' &&
    typeof navigator.clipboard?.writeText === 'function' &&
    (typeof window === 'undefined' || window.isSecureContext !== false);
  if (canUseClipboard) {
    try {
      await navigator.clipboard.writeText(text);
      return { ok: true, method: 'clipboard' };
    } catch {
      // 权限被拒或非安全上下文，继续尝试旧方法
    }
  }
  try {
    const area = document.createElement('textarea');
    area.value = text;
    area.setAttribute('readonly', '');
    area.setAttribute('aria-hidden', 'true');
    area.style.position = 'fixed';
    area.style.top = '0';
    area.style.left = '-9999px';
    area.style.opacity = '0';
    document.body.appendChild(area);
    area.focus();
    area.select();
    area.setSelectionRange(0, text.length);
    const ok = document.execCommand('copy');
    area.remove();
    if (ok) return { ok: true, method: 'execCommand' };
  } catch {
    // 忽略，交给手动复制回退
  }
  return { ok: false, method: 'failed' };
}
