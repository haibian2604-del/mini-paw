const variablePattern = /{{\s*([^{}\r\n]+?)\s*}}/g;

export function extractVariables(content: string): string[] {
  return [...new Set([...content.matchAll(variablePattern)].map((match) => match[1].trim()).filter(Boolean))];
}

export function renderPrompt(content: string, values: Record<string, string>): string {
  return content.replace(variablePattern, (placeholder, name: string) => values[name.trim()] || placeholder);
}
