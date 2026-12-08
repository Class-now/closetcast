import type { ImageBytes } from "./tryon";
import { DEMO_FILES, type ImageRef } from "./wardrobe";

const MAX_BYTES = 4 * 1024 * 1024; // Clothsy AI upload limit

// Demo files ship in /public/demo. On Node they are read from disk; on
// Cloudflare Workers (no file system) they come from the static assets binding.
async function loadDemo(file: string): Promise<Uint8Array> {
  try {
    const { readFile } = await import("node:fs/promises");
    const path = await import("node:path");
    return new Uint8Array(await readFile(path.join(process.cwd(), "public", "demo", file)));
  } catch {
    const { getCloudflareContext } = await import("@opennextjs/cloudflare");
    const { env } = await getCloudflareContext({ async: true });
    const assets = (env as unknown as { ASSETS: { fetch(u: string): Promise<Response> } }).ASSETS;
    const res = await assets.fetch(`https://assets.local/demo/${file}`);
    if (!res.ok) throw new Error(`demo asset ${file}: HTTP ${res.status}`);
    return new Uint8Array(await res.arrayBuffer());
  }
}

// Resolve an image reference from the browser into bytes, or an error message.
export async function resolveImage(ref: unknown): Promise<ImageBytes | string> {
  const r = ref as ImageRef | undefined;
  if (!r || typeof r !== "object") return "image is missing";
  if (r.kind === "demo") {
    if (typeof r.file !== "string" || !DEMO_FILES.has(r.file)) return "unknown demo image";
    return { bytes: await loadDemo(r.file), mime: "image/jpeg" };
  }
  if (r.kind === "data" && typeof r.dataUrl === "string") {
    const m = /^data:(image\/jpeg|image\/png);base64,([A-Za-z0-9+/=]+)$/.exec(r.dataUrl);
    if (!m) return "photos must be JPEG or PNG";
    const bytes = new Uint8Array(Buffer.from(m[2], "base64"));
    if (bytes.length > MAX_BYTES) return "photo is larger than 4 MB";
    return { bytes, mime: m[1] as ImageBytes["mime"] };
  }
  return "unsupported image";
}
