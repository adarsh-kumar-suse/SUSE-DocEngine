export type VariableRow = {
  key: string; value: string; category: string; duplicates: number[]; line: number;
};
export type VariableSource = {
  path: string; provider: string; solution: string; type: string; archived: boolean;
  sha256: string; rows: VariableRow[];
};
export type Selection = { source: string; keys: string[] };
export type Approval = Selection & { token: string; approved: true; replace: string[]; reviewed: string[] };
export type Comparison = {
  key: string; incoming: string; existing: string | null; dependency: boolean;
  refs: string[]; review: boolean; line: number; locked: boolean;
};

export function suggestSource(files: VariableSource[], type: string, partner: string, solution: string) {
  const provider = partner === 'openchoreo' ? 'wso2' : partner;
  const tokens = solution.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
  const score = (f: VariableSource) => tokens.filter(t => f.solution.split(/[-_]/).includes(t)).length;
  return files.filter(f => !f.archived && f.type === type.toUpperCase() && f.provider === provider)
    .sort((a,b) => score(b) - score(a))[0];
}

export function exclusion(row: VariableRow) {
  if (!['Reusable','Review'].includes(row.category) ||
      /^(?:author|editor|contrib|other\d|rev\d|revision|title|subtitle|summary|executive-summary|description|disclaimer|meta|article-id|doc(?:date|year|title|subtitle|slug|id)|usecase|trdtype|abstract|copyright|date|task\d)/i.test(row.key)) return 'Document only';
  if (row.duplicates.length) return 'Duplicate';
  if (!row.value.trim()) return 'Blank';
  if (!/^[a-z0-9][a-z0-9_.-]*$/.test(row.key) ||
      /^(?:include|backend|doctype|docinfo|allow-uri-read|safe-mode|outdir|docdir|imagesdir|attribute-missing|sectids|icons|source-highlighter|stylesheet|stylesdir)$/i.test(row.key) ||
      /[\x00-\x1f<>]|\\$|(?:include|ifdef|ifndef|endif|eval|pass|image|script|javascript|data|file):|\+\+\+/i.test(row.value) ||
      /[{}]/.test(row.value.replace(/\{[\w.-]+\}/g,''))) return 'Unsafe';
  return '';
}
