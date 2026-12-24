export function escapeHtml(input: string): string {
  return input
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/**
 * 把案例 Markdown 里的行内写法（`代码`、{{变量}}、**加粗**）转成安全 HTML。
 * 先整体转义，再只替换受控标签，不信任原文里的任何 HTML。
 */
export function renderInline(text: string): string {
  let html = escapeHtml(text);
  html = html.replace(/`([^`]+)`/g, '<code>$1</code>');
  html = html.replace(/\{\{\s*([^{}]+?)\s*\}\}/g, '<span class="var-token">{{$1}}</span>');
  html = html.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
  return html;
}
