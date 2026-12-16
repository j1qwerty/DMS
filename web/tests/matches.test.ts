import { describe, expect, it } from 'vitest';
import { matches, highlights, withPageLines } from '../src/matches';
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
});

describe('Page line geometry', () => {
  const words = [
    { text: 'First', x: 0.1, y: 0.1, w: 0.12, h: 0.025 },
    { text: 'line', x: 0.25, y: 0.105, w: 0.08, h: 0.02 },
    { text: 'दूसरी', x: 0.1, y: 0.18, w: 0.09, h: 0.028 },
    { text: 'पंक्ति', x: 0.24, y: 0.181, w: 0.1, h: 0.027 },
  ];
  it('reconstructs newlines and retains mixed-language phrase highlights', () => {
    const text = withPageLines('First line दूसरी पंक्ति', words);
    expect(text).toBe('First line\nदूसरी पंक्ति');
    expect(highlights(text, 'line दूसरी', words)).toEqual([[words[1], words[2]]]);
  });
  it('leaves existing or changed text and missing geometry alone', () => {
    expect(withPageLines('First line\nदूसरी पंक्ति', words)).toBe('First line\nदूसरी पंक्ति');
    expect(withPageLines('Corrected line दूसरी पंक्ति', words)).toBe('Corrected line दूसरी पंक्ति');
    expect(withPageLines('First line', [])).toBe('First line');
  });
});
