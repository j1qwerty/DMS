import { describe, expect, it } from 'vitest';
import { matches, highlights } from '../src/matches';
import { formatOcrLines } from '../src/ocrText';

describe('SE-04/05 · literal phrase geometry', () => {
  const words = ['File', '42', 'फ़ाइल', '42'].map((text, i) => ({
    text,
    x: i * 0.2,
    y: 0.1,
    w: 0.15,
    h: 0.05,
  }));
  it('keeps both occurrences and punctuation literal', () => {
    expect(matches('a+b A+B aaab', 'a+b')).toEqual([
      { start: 0, end: 3 },
      { start: 4, end: 7 },
    ]);
    expect(matches('a.b aab', 'a.b')).toHaveLength(1);
    expect(matches('alpha', ' ')).toEqual([]);
  });
  it('highlights every word box in a mixed Hindi phrase', () => {
    expect(highlights('File 42 फ़ाइल 42', '42 फ़ाइल', words)).toEqual([[words[1], words[2]]]);
    expect(highlights('File 42 फ़ाइल 42', '42', words)).toEqual([[words[1]], [words[3]]]);
  });
  it('uses original positions across whitespace and correction', () => {
    expect(matches('new\n   file', 'NEW FILE')).toEqual([{ start: 0, end: 11 }]);
    expect(highlights('Ref 42 फ़ाइल 42', 'Ref', words)).toEqual([[words[0]]]);
    expect(highlights('Ref 42 फ़ाइल 42', '42', [])).toEqual([[], []]);
  });
  it('reconstructs visual lines and paragraph breaks from word boxes while preserving highlights', () => {
    const pageWords = [
      { text: 'OFFICE', x: 0.1, y: 0.1, w: 0.1, h: 0.02 },
      { text: 'ORDER', x: 0.22, y: 0.102, w: 0.1, h: 0.02 },
      { text: 'Date:', x: 0.1, y: 0.135, w: 0.08, h: 0.02 },
      { text: '12-05-2025', x: 0.2, y: 0.135, w: 0.14, h: 0.02 },
      { text: 'Subject:', x: 0.1, y: 0.21, w: 0.12, h: 0.02 },
      { text: 'Notice', x: 0.24, y: 0.21, w: 0.1, h: 0.02 },
    ];
    const flat = pageWords.map((w) => w.text).join(' ');
    const formatted = formatOcrLines(flat, JSON.stringify(pageWords));
    expect(formatted).toBe('OFFICE ORDER\nDate: 12-05-2025\n\nSubject: Notice');
    expect(highlights(formatted, 'ORDER Date:', pageWords)).toEqual([
      [pageWords[1], pageWords[2]],
    ]);
  });
});

