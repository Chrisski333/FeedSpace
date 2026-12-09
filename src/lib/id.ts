export function uid(prefix = ''): string {
  const rnd = crypto.getRandomValues(new Uint8Array(8));
  return prefix + Array.from(rnd, (b) => b.toString(16).padStart(2, '0')).join('');
}

/** Akzentfarben zur Kennzeichnung von Konten und Feeds */
export const SOURCE_COLORS = [
  '#3b82f6',
  '#8b5cf6',
  '#ec4899',
  '#f97316',
  '#10b981',
  '#06b6d4',
  '#eab308',
  '#ef4444',
  '#6366f1',
  '#14b8a6',
];

export function nextColor(used: string[]): string {
  return SOURCE_COLORS.find((c) => !used.includes(c)) ?? SOURCE_COLORS[used.length % SOURCE_COLORS.length];
}
