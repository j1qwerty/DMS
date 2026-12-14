export type Point = [number, number];
export type Quad = [Point, Point, Point, Point];
export type Scan = {
  id: string;
  original: Blob;
  view: string;
  corners: Quad;
  mode: string;
  turns: number;
};
export const full: Quad = [
  [0, 0],
  [1, 0],
  [1, 1],
  [0, 1],
];
export function surface(w: number, h: number) {
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(w);
  canvas.height = Math.round(h);
  return canvas.getContext('2d', { willReadFrequently: true })!;
}
export function detect(image: CanvasImageSource, w: number, h: number): Quad {
  const width = 240,
    height = Math.max(50, Math.round((240 * h) / w)),
    ctx = surface(width, height);
  ctx.drawImage(image, 0, 0, width, height);
  const data = ctx.getImageData(0, 0, width, height).data,
    gray = (i: number) => (data[4 * i] + 2 * data[4 * i + 1] + data[4 * i + 2]) / 4;
  const points: Quad = structuredClone(full),
    scores = [-Infinity, -Infinity, -Infinity, -Infinity];
  let count = 0;
  for (let y = 3; y < height - 3; y++)
    for (let x = 3; x < width - 3; x++) {
      const i = y * width + x;
      if (
        gray(i) < 120 ||
        Math.abs(gray(i + 2) - gray(i - 2)) + Math.abs(gray(i + width * 2) - gray(i - width * 2)) <
          95
      )
        continue;
      const u = x / width,
        v = y / height;
      count++;
      const vals = [-u - v, u - v, u + v, -u + v];
      vals.forEach((s, k) => {
        if (s > scores[k]) {
          scores[k] = s;
          points[k] = [u, v];
        }
      });
    }
  const area =
    points.reduce(
      (sum, [x, y], i) => sum + x * points[(i + 1) % 4][1] - y * points[(i + 1) % 4][0],
      0,
    ) / 2;
  return count > 70 && area > 0.23 ? points : structuredClone(full);
}
export async function makeScan(blob: Blob): Promise<Scan> {
  const image = await createImageBitmap(blob);
  const corners = detect(image, image.width, image.height);
  image.close();
  return {
    id: crypto.randomUUID(),
    original: blob,
    view: URL.createObjectURL(blob),
    corners,
    mode: 'contrast',
    turns: 0,
  };
}
export async function transform(scan: Scan, limit = 2400) {
  const original = await createImageBitmap(scan.original);
  const scale = Math.min(1, limit / Math.max(original.width, original.height));
  const src = surface(original.width * scale, original.height * scale),
    { width: w, height: h } = src.canvas;
  src.drawImage(original, 0, 0, w, h);
  original.close();
  const points = scan.corners.map(([x, y]) => [x * (w - 1), y * (h - 1)]);
  const [[x0, y0], [x1, y1], [x2, y2], [x3, y3]] = points;
  const len = (i: number, j: number) =>
    Math.hypot(points[i][0] - points[j][0], points[i][1] - points[j][1]);
  const out = surface(
    Math.max(1, Math.max(len(0, 1), len(2, 3))),
    Math.max(1, Math.max(len(0, 3), len(1, 2))),
  );
  const { width, height } = out.canvas;
  const dx = x0 - x1 + x2 - x3,
    dy = y0 - y1 + y2 - y3,
    det = (x1 - x2) * (y3 - y2) - (x3 - x2) * (y1 - y2);
  if (Math.abs(det) < 1) throw Error('Invalid corners');
  const g = (dx * (y3 - y2) - (x3 - x2) * dy) / det,
    k = ((x1 - x2) * dy - dx * (y1 - y2)) / det;
  const input = src.getImageData(0, 0, w, h).data,
    target = out.createImageData(width, height),
    pixels = target.data;
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const u = x / width,
        v = y / height,
        den = 1 + g * u + k * v;
      const sx = Math.round(((x1 - x0 + g * x1) * u + (x3 - x0 + k * x3) * v + x0) / den);
      const sy = Math.round(((y1 - y0 + g * y1) * u + (y3 - y0 + k * y3) * v + y0) / den);
      const i = 4 * (sy * w + sx),
        j = 4 * (y * width + x),
        gray = (input[i] + 2 * input[i + 1] + input[i + 2]) / 4;
      for (let c = 0; c < 3; c++)
        pixels[j + c] =
          scan.mode === 'bw'
            ? gray > 150
              ? 255
              : 0
            : scan.mode === 'gray'
              ? gray
              : scan.mode === 'contrast'
                ? (input[i + c] - 110) * 1.3 + 110
                : input[i + c];
      pixels[j + 3] = 255;
    }
  out.putImageData(target, 0, 0);
  const final = surface(scan.turns % 2 ? height : width, scan.turns % 2 ? width : height);
  final.translate(final.canvas.width / 2, final.canvas.height / 2);
  final.rotate((scan.turns * Math.PI) / 2);
  final.drawImage(out.canvas, -width / 2, -height / 2);
  return final.canvas;
}
export const asBlob = (canvas: HTMLCanvasElement, type = 'image/jpeg', quality = 0.9) =>
  new Promise<Blob>((resolve, reject) =>
    canvas.toBlob(
      (b) => (b ? resolve(b) : reject(Error('Image conversion failed'))),
      type,
      quality,
    ),
  );
