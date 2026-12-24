const VARIABLE_RE = /\{\{\s*([^{}]+?)\s*\}\}/g;

export interface ResolvedPrompt {
  text: string;
  /** 仍未填写的变量名（去重、保持出现顺序） */
  remaining: string[];
}

/** 用函数式替换，避免用户输入的 $&、$1 等被当成替换模式。 */
export function resolvePrompt(template: string, values: Record<string, string>): ResolvedPrompt {
  const remaining = new Set<string>();
  const text = template.replace(VARIABLE_RE, (match, rawName: string) => {
    const name = rawName.trim();
    const value = typeof values[name] === 'string' ? values[name].trim() : '';
    if (!value) {
      remaining.add(name);
      return match;
    }
    return value;
  });
  return { text, remaining: [...remaining] };
}

export function extractVariableNames(template: string): string[] {
  const names: string[] = [];
  for (const match of template.matchAll(VARIABLE_RE)) {
    const name = match[1].trim();
    if (!names.includes(name)) names.push(name);
  }
  return names;
}
