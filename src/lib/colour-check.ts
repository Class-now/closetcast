// Colour check for a two-pass outfit, run in the browser after each look.
//
// A try-on pass should change only its own garment, and the order of the two
// passes can matter: with some pairs, placing the trousers second also shifts
// the colour of the top. So after a look is rendered, ClosetCast measures the
// region of the garment that was placed first, before and after the second
// pass, and reports the colour difference (CIE76 ΔE in Lab). When the first
// garment shifted visibly, the look is rendered in the other order, measured
// again, and the order with the smaller measured shift is shown. The two
// measurements sample different regions: chest (top first), thighs (bottom first).
//
// The maths below is pure (no DOM) so it is unit-tested in colour-check.test.ts;
// only meanLab() touches the browser.

// Regions as fractions of the image (x0, y0, x1, y1) for a full-length photo
// of a person facing the camera: the chest and the thighs.
export type Box = readonly [number, number, number, number];
export const CHEST: Box = [0.42, 0.22, 0.58, 0.38];
export const THIGHS: Box = [0.4, 0.55, 0.6, 0.7];

// ΔE above this is a change you can see. Garments that kept their colour
// measured 0.2 to 0.8 on the live API; a light blue shirt that came back almost
// white measured 13.6, and dark blue to grey is about 40.
export const VISIBLE_SHIFT = 8;

export type Lab = [number, number, number];

export function srgbToLab(r: number, g: number, b: number): Lab {
  const lin = (c: number) => {
    c /= 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  const [R, G, B] = [lin(r), lin(g), lin(b)];
  const x = (R * 0.4124 + G * 0.3576 + B * 0.1805) / 0.95047;
  const y = R * 0.2126 + G * 0.7152 + B * 0.0722;
  const z = (R * 0.0193 + G * 0.1192 + B * 0.9505) / 1.08883;
  const f = (t: number) => (t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116);
  return [116 * f(y) - 16, 500 * (f(x) - f(y)), 200 * (f(y) - f(z))];
}

// Mean colour of RGBA pixel data (as returned by getImageData), in Lab.
export function meanLabOfPixels(data: ArrayLike<number>): Lab {
  let r = 0,
    g = 0,
    b = 0;
  const n = data.length / 4;
  if (n === 0) return srgbToLab(0, 0, 0);
  for (let i = 0; i < data.length; i += 4) {
    r += data[i];
    g += data[i + 1];
    b += data[i + 2];
  }
  return srgbToLab(r / n, g / n, b / n);
}

// CIE76 colour difference, rounded to one decimal.
export function deltaE(a: Lab, b: Lab): number {
  return Math.round(Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]) * 10) / 10;
}

// Pixel rectangle of a box in an image of w × h pixels.
export function boxPixels(box: Box, w: number, h: number): [number, number, number, number] {
  const [x0, y0, x1, y1] = [box[0] * w, box[1] * h, box[2] * w, box[3] * h].map(Math.round);
  return [x0, y0, Math.max(1, x1 - x0), Math.max(1, y1 - y0)];
}

export type Order = "top-first" | "bottom-first";

// Which render to show. topFirst = shift of the top during the bottom pass;
// bottomFirst = shift of the trousers during the top pass of the re-render
// (undefined when no re-render was needed or it did not finish).
export function needsReorder(topFirst: number): boolean {
  return topFirst > VISIBLE_SHIFT;
}

export function chooseOrder(topFirst: number, bottomFirst?: number): Order {
  if (!needsReorder(topFirst) || bottomFirst === undefined) return "top-first";
  return bottomFirst < topFirst ? "bottom-first" : "top-first";
}

// Result images live on the API host without CORS, so they are read through
// the app's own /api/result-image route.
function readable(url: string): string {
  return url.startsWith("http") ? `/api/result-image?u=${encodeURIComponent(url)}` : url;
}

async function meanLab(url: string, box: Box): Promise<Lab> {
  const img = new Image();
  img.decoding = "async";
  img.src = readable(url);
  await img.decode();
  const w = 96;
  const h = Math.round((img.naturalHeight / img.naturalWidth) * w);
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d", { willReadFrequently: true })!;
  ctx.drawImage(img, 0, 0, w, h);
  const [x, y, bw, bh] = boxPixels(box, w, h);
  return meanLabOfPixels(ctx.getImageData(x, y, bw, bh).data);
}

// Colour difference of one region between two renders.
export async function regionShift(beforeUrl: string, afterUrl: string, box: Box): Promise<number> {
  const [a, b] = await Promise.all([meanLab(beforeUrl, box), meanLab(afterUrl, box)]);
  return deltaE(a, b);
}
