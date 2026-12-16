import type { Word } from './matches';

/**
 * Reconstructs line and paragraph breaks from normalized word bounding boxes
 * while preserving exact word sequence so text search highlights remain 1:1.
 */
export function formatOcrLines(raw: string, boxesJson?: string | null): string {
  if (!raw) return '';
  if (raw.includes('\n')) return raw;
  if (!boxesJson) return raw;
  let words: Word[];
  try {
    words = JSON.parse(boxesJson) as Word[];
  } catch {
    return raw;
  }
  if (!Array.isArray(words) || words.length === 0) return raw;

  const valid = words.filter((w) => w && typeof w.text === 'string' && w.text.trim().length > 0);
  if (!valid.length) return raw;

  // Verify word count reasonably matches raw tokens so we don't drop/corrupt text
  const rawTokens = raw.trim().split(/\s+/);
  if (Math.abs(rawTokens.length - valid.length) > Math.max(2, Math.floor(rawTokens.length * 0.1))) {
    return raw;
  }

  const heights = valid
    .map((w) => w.h)
    .filter((h) => Number.isFinite(h) && h > 0)
    .sort((a, b) => a - b);
  const medianH = heights.length ? heights[Math.floor(heights.length / 2)] : 0.016;
  const lineTolerance = Math.max(0.006, medianH * 0.6);

  const lines: string[] = [];
  let currentWords: string[] = [];
  let lineAnchorCy = valid[0].y + valid[0].h / 2;
  let lineAvgH = Math.max(valid[0].h, 0.004);
  let lineTop = valid[0].y;
  let lineBottom = valid[0].y + valid[0].h;
  let prevLeft = valid[0].x;
  let prevLineBottom = lineBottom;
  let prevLineAvgH = lineAvgH;

  for (let i = 0; i < valid.length; i++) {
    const w = valid[i];
    const text = w.text.trim();
    const cy = w.y + w.h / 2;
    const h = Math.max(w.h, 0.004);
    if (i === 0) {
      currentWords.push(text);
      continue;
    }

    const tol = Math.max(lineTolerance, lineAvgH * 0.58, h * 0.58);
    const sameRow = Math.abs(cy - lineAnchorCy) <= tol;
    const wrappedLeft = w.x + 0.01 < prevLeft && Math.abs(cy - lineAnchorCy) > tol * 0.45;
    const columnJump = cy < lineAnchorCy - tol * 1.8;

    if (sameRow && !wrappedLeft && !columnJump) {
      currentWords.push(text);
      const count = currentWords.length;
      lineAnchorCy = (lineAnchorCy * (count - 1) + cy) / count;
      lineAvgH = (lineAvgH * (count - 1) + h) / count;
      lineTop = Math.min(lineTop, w.y);
      lineBottom = Math.max(lineBottom, w.y + h);
      prevLeft = w.x;
    } else {
      lines.push(currentWords.join(' '));
      prevLineBottom = lineBottom;
      prevLineAvgH = lineAvgH;
      const gap = w.y - prevLineBottom;
      const stepH = Math.max(medianH, prevLineAvgH, h);
      if (!columnJump && gap > stepH * 1.35) {
        lines.push('');
      }
      currentWords = [text];
      lineAnchorCy = cy;
      lineAvgH = h;
      lineTop = w.y;
      lineBottom = w.y + h;
      prevLeft = w.x;
    }
  }
  if (currentWords.length) lines.push(currentWords.join(' '));
  return lines.join('\n');
}
