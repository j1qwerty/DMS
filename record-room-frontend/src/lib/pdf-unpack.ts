import { pdfjs } from 'react-pdf';

// Ensure pdfjs worker is ready for rendering
pdfjs.GlobalWorkerOptions.workerSrc = new URL(
  'pdfjs-dist/build/pdf.worker.min.mjs',
  import.meta.url,
).toString();

/**
 * Extracts each page of a PDF into a PNG File, suitable for page-by-page editing,
 * drag-and-drop reordering, and OCR in the Scan Studio.
 */
export async function extractPdfPagesToImages(
  source: Blob | File,
  baseFilename: string,
  pageNumber?: number,
): Promise<File[]> {
  const task = pdfjs.getDocument({
    data: await source.arrayBuffer(),
    cMapUrl: '/cmaps/',
    standardFontDataUrl: '/standard_fonts/',
    wasmUrl: '/wasm/',
  });
  try {
    const pdf = await task.promise;
    const files: File[] = [];
    const cleanName = baseFilename.replace(/\.pdf$/i, '');
    const first = pageNumber ?? 1;
    const last = pageNumber ?? pdf.numPages;

    for (let index = first; index <= last; index += 1) {
      const page = await pdf.getPage(index);
      const viewport = page.getViewport({ scale: 2 });
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.floor(viewport.width));
      canvas.height = Math.max(1, Math.floor(viewport.height));
      try {
        const context = canvas.getContext('2d');
        if (!context) throw new Error(`Could not render page ${index}.`);

        await page.render({ canvasContext: context, viewport, canvas }).promise;
        const blob = await new Promise<Blob | null>((resolve) => {
          canvas.toBlob(resolve, 'image/png');
        });
        if (!blob) throw new Error(`Could not extract page ${index}.`);

        files.push(new File([blob], `${cleanName}-page-${index}.png`, { type: 'image/png' }));
      } finally {
        page.cleanup();
        canvas.width = 0;
        canvas.height = 0;
      }
    }
    return files;
  } finally {
    await task.destroy();
  }
}
