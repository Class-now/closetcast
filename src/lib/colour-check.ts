// Colour check for a two-pass outfit, run in the browser after each look.
//
// A try-on pass should change only its own garment. On the live API we saw the
// bottom pass repaint the top: a royal blue polo came back grey after the
// charcoal trousers were placed. So after a look is rendered, ClosetCast
// measures the region of the garment that was placed first, before and after
// the second pass, and reports the colour difference (CIE76 ΔE in Lab). When
// the first garment changed visibly, the look is re-rendered in the other order
// and measured again.

// Regions as fractions of the image (x0, y0, x1, y1) for a full-length photo
// of a person facing the camera: the chest and the thighs.
export type Box = readonly [number, number, number, number];
export const CHEST: Box = [0.42, 0.22, 0.58, 0.38];
export const THIGHS: Box = [0.4, 0.55, 0.6, 0.7];

// ΔE above this is a change you can see at a glance (dark blue -> grey is ~40).
export const VISIBLE_SHIFT = 15;

type Lab = [number, number, number];

function srgbToLab(r: number, g: number, b: number): Lab {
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
  const [x0, y0, x1, y1] = [box[0] * w, box[1] * h, box[2] * w, box[3] * h].map(Math.round);
  const data = ctx.getImageData(x0, y0, x1 - x0, y1 - y0).data;
  let r = 0, g = 0, b = 0;
  const n = data.length / 4;
  for (let i = 0; i < data.length; i += 4) {
    r += data[i];
    g += data[i + 1];
    b += data[i + 2];
  }
  return srgbToLab(r / n, g / n, b / n);
}

// Colour difference of one region between two renders.
export async function regionShift(beforeUrl: string, afterUrl: string, box: Box): Promise<number> {
  const [a, b] = await Promise.all([meanLab(beforeUrl, box), meanLab(afterUrl, box)]);
  return Math.round(Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]) * 10) / 10;
}
