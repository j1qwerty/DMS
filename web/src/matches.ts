export type Word = { text: string; x: number; y: number; w: number; h: number };
export type Span = { start: number; end: number };
export function matches(text: string, phrase: string): Span[] {
  const query = phrase.trim();
  if (!query) return [];
  const pattern = new RegExp(
    query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/g, '\\s+'),
    'giu',
  );
  return Array.from(text.matchAll(pattern), (m) => ({
    start: m.index,
    end: m.index + m[0].length,
  }));
}
export function highlights(text: string, phrase: string, words: Word[]) {
  const ranges = matches(text, phrase);
  if (!ranges.length) return [];
  const tokens = [...text.matchAll(/\S+/gu)];
  const anchors = new Map<number, number>();
  let j = 0;
  for (let i = 0; i < tokens.length && j < words.length; i++) {
    const word = tokens[i][0];
    if (word === words[j].text) {
      anchors.set(i, j++);
      continue;
    }
    const candidate = words.slice(j, j + 8).findIndex((w) => w.text === word);
    if (candidate >= 0) {
      j += candidate;
      anchors.set(i, j++);
    } else if (tokens.length === words.length) anchors.set(i, j++);
  }
  return ranges.map(({ start, end }) => {
    const items: Word[] = [];
    tokens.forEach((m, index) => {
      if (m.index >= end || m.index + m[0].length <= start) return;
      const i = anchors.get(index) ?? (tokens.length === words.length ? index : undefined);
      if (i !== undefined && words[i]) items.push(words[i]);
    });
    return items;
  });
}
