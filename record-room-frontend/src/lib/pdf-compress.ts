import { pdfjs } from 'react-pdf';
import type { PDFDocumentProxy } from 'pdfjs-dist';
import type { CompressionLevelKey } from '../services/contracts';
import { COMPRESSION_LEVELS, type CompressionLevelDef } from './compression-levels';

pdfjs.GlobalWorkerOptions.workerSrc = new URL(
  'pdfjs-dist/build/pdf.worker.min.mjs',
  import.meta.url,
).toString();

/**
 * Client-side PDF compression (round 5): render each page with pdf.js at a
 * level-controlled scale, re-encode it as JPEG at a level-controlled quality,
 * and compose a new PDF that embeds the JPEGs directly (DCTDecode). Scanned
 * pages carry their pixels as high-bitmap images, which is exactly what this
 * pipeline shrinks; a text-only PDF can come out larger, which the caller
 * detects through the probe and reports instead of applying.
 *
 * The API runs the same trade-off server-side with QuestPDF when
 * `VITE_API_MODE=http`; this module is what the estimate probe and the local
 * adapter share, so the percentages shown are measured, not guessed.
 */

const levelDef = (level: CompressionLevelKey): CompressionLevelDef =>
  COMPRESSION_LEVELS.find((def) => def.key === level) ?? COMPRESSION_LEVELS[1];

async function openPdf(blob: Blob) {
  const arrayBuffer = await blob.arrayBuffer();
  return pdfjs.getDocument({
    data: arrayBuffer,
    cMapUrl: '/cmaps/',
    standardFontDataUrl: '/standard_fonts/',
    wasmUrl: '/wasm/',
  });
}

interface PageGeometry {
  width: number;
  height: number;
  widthPoints: number;
  heightPoints: number;
}

async function renderPageJpeg(
  pdf: PDFDocumentProxy,
  pageNo: number,
  def: CompressionLevelDef,
): Promise<{ blob: Blob } & PageGeometry> {
  const page = await pdf.getPage(pageNo);
  const viewport = page.getViewport({ scale: def.scale });
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.floor(viewport.width));
  canvas.height = Math.max(1, Math.floor(viewport.height));
  try {
    const context = canvas.getContext('2d');
    if (!context) throw new Error(`Could not render page ${pageNo}.`);
    context.fillStyle = '#ffffff';
    context.fillRect(0, 0, canvas.width, canvas.height);
    await page.render({ canvasContext: context, viewport, canvas }).promise;
    const blob = await new Promise<Blob | null>((resolve) => {
      canvas.toBlob((result) => resolve(result), 'image/jpeg', def.quality);
    });
    if (!blob) throw new Error(`Could not encode page ${pageNo}.`);
    return {
      blob,
      width: canvas.width,
      height: canvas.height,
      widthPoints: viewport.width / def.scale,
      heightPoints: viewport.height / def.scale,
    };
  } finally {
    page.cleanup();
    canvas.width = 0;
    canvas.height = 0;
  }
}

export interface ProbeResult {
  /** Average encoded size of the probed pages, in bytes. */
  bytesPerPage: number;
  /** Total pages of the source document. */
  pageCount: number;
}

/**
 * Measures what one level would produce, without building the whole file: the
 * first pages are encoded and their average becomes the per-page estimate. The
 * probe cost is bounded (`maxPages` renders per level) so opening the dialog
 * stays fast even for thick scans.
 */
export async function probeCompression(
  source: Blob,
  level: CompressionLevelKey,
  maxPages = 3,
): Promise<ProbeResult> {
  const def = levelDef(level);
  const task = await openPdf(source);
  try {
    const pdf = await task.promise;
    const count = Math.min(maxPages, pdf.numPages);
    if (count < 1) throw new Error('This PDF has no pages to measure.');
    let total = 0;
    for (let pageNo = 1; pageNo <= count; pageNo += 1) {
      total += (await renderPageJpeg(pdf, pageNo, def)).blob.size;
    }
    return { bytesPerPage: total / count, pageCount: pdf.numPages };
  } finally {
    await task.destroy();
  }
}

export interface CompressedPdf {
  bytes: Uint8Array;
  pageCount: number;
}

/** Runs the full compression pass: every page re-encoded and re-assembled. */
export async function compressPdfBlob(
  source: Blob,
  level: CompressionLevelKey,
  onProgress?: (done: number, total: number) => void,
): Promise<CompressedPdf> {
  const def = levelDef(level);
  const task = await openPdf(source);
  try {
    const pdf = await task.promise;
    if (!pdf.numPages) throw new Error('This PDF has no pages to compress.');
    const pages: Array<{ jpeg: Uint8Array } & PageGeometry> = [];
    for (let pageNo = 1; pageNo <= pdf.numPages; pageNo += 1) {
      const rendered = await renderPageJpeg(pdf, pageNo, def);
      pages.push({
        jpeg: new Uint8Array(await rendered.blob.arrayBuffer()),
        width: rendered.width,
        height: rendered.height,
        widthPoints: rendered.widthPoints,
        heightPoints: rendered.heightPoints,
      });
      onProgress?.(pageNo, pdf.numPages);
    }
    return { bytes: composeJpegPdf(pages), pageCount: pages.length };
  } finally {
    await task.destroy();
  }
}

/**
 * A minimal but valid PDF that embeds the JPEGs as DCTDecode images, one per
 * page, with the page box matching the raster's aspect. Object layout mirrors
 * the local build in `services/impl/scans.ts` (catalog, pages, then per page:
 * image XObject + content stream). Assembly is binary-safe: offsets are
 * measured while the parts are laid out, never from string lengths alone.
 */
type PdfPart = string | Uint8Array;

interface ImageObject {
  dict: string;
  jpeg: Uint8Array;
}

function composeJpegPdf(pages: Array<{ jpeg: Uint8Array } & PageGeometry>): Uint8Array {
  // Object 1: catalog. Object 2: page tree. Object 3: unused font kept for
  // numbering parity with the local text-PDF writer. Then 3 objects per page.
  const objects: Array<string | ImageObject> = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    `<< /Type /Pages /Kids [${pages.map((_, index) => `${4 + index * 3} 0 R`).join(' ')}] /Count ${pages.length} >>`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  ];
  pages.forEach((page, index) => {
    const imageObjNo = 4 + index * 3;
    const contentObjNo = 5 + index * 3;
    const box = `${page.widthPoints.toFixed(3)} ${page.heightPoints.toFixed(3)}`;
    objects.push(
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${box}] ` +
        `/Resources << /XObject << /Im1 ${imageObjNo} 0 R >> >> /Contents ${contentObjNo} 0 R >>`,
    );
    objects.push({
      dict:
        `<< /Type /XObject /Subtype /Image /Width ${page.width} /Height ${page.height} ` +
        `/ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${page.jpeg.byteLength} >>\nstream\n`,
      jpeg: page.jpeg,
    });
    const content = `q ${page.widthPoints.toFixed(3)} 0 0 ${page.heightPoints.toFixed(3)} 0 0 cm /Im1 Do Q`;
    objects.push(`<< /Length ${content.length} >>\nstream\n${content}\nendstream`);
  });

  const parts: PdfPart[] = ['%PDF-1.4\n'];
  const offsets: number[] = [];
  let length = 0;
  objects.forEach((body, index) => {
    offsets.push(length);
    const head = `${index + 1} 0 obj\n`;
    parts.push(head);
    length += head.length;
    if (typeof body === 'string') {
      // Dictionary-only objects and content streams close their own stream.
      parts.push(body, '\nendobj\n');
      length += body.length + '\nendobj\n'.length;
    } else {
      // The dict opens `stream\n`; the JPEG bytes follow, then it closes.
      parts.push(body.dict, body.jpeg, '\nendstream\nendobj\n');
      length += body.dict.length + body.jpeg.byteLength + '\nendstream\nendobj\n'.length;
    }
  });

  const xrefStart = length;
  let xref = `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  offsets.forEach((offset) => {
    xref += `${String(offset).padStart(10, '0')} 00000 n \n`;
  });
  const trailer = `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefStart}\n%%EOF`;
  parts.push(xref, trailer);

  const total = parts.reduce(
    (sum, part) => sum + (typeof part === 'string' ? part.length : part.byteLength),
    0,
  );
  const out = new Uint8Array(total);
  let cursor = 0;
  for (const part of parts) cursor = writeTo(out, part, cursor);
  return out;
}

function writeTo(target: Uint8Array, value: string | Uint8Array, cursor: number): number {
  if (typeof value === 'string') {
    for (let i = 0; i < value.length; i += 1) target[cursor + i] = value.charCodeAt(i) & 0xff;
    return cursor + value.length;
  }
  target.set(value, cursor);
  return cursor + value.byteLength;
}
