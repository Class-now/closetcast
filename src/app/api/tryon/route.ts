import { readFile } from "node:fs/promises";
import path from "node:path";
import { NextResponse } from "next/server";
import { getProvider, tryOnOutfit, type ImageBytes } from "@/lib/tryon";
import { DEMO_FILES, type ImageRef } from "@/lib/wardrobe";

const MAX_BYTES = 4 * 1024 * 1024; // Clothsy AI upload limit

async function resolveImage(ref: unknown): Promise<ImageBytes | string> {
  const r = ref as ImageRef | undefined;
  if (!r || typeof r !== "object") return "image is missing";
  if (r.kind === "demo") {
    if (typeof r.file !== "string" || !DEMO_FILES.has(r.file)) return "unknown demo image";
    const bytes = await readFile(path.join(process.cwd(), "public", "demo", r.file));
    return { bytes: new Uint8Array(bytes), mime: "image/jpeg" };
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

export async function POST(req: Request) {
  const body = (await req.json().catch(() => ({}))) as {
    person?: unknown;
    top?: { image?: unknown; title?: unknown };
    bottom?: { image?: unknown; title?: unknown };
    consent?: unknown;
  };
  if (body.consent !== true) {
    return NextResponse.json({ error: "consent is required" }, { status: 400 });
  }
  if (!body.person || !body.top?.image || !body.bottom?.image) {
    return NextResponse.json({ error: "person, top and bottom are required" }, { status: 400 });
  }
  const [person, top, bottom] = await Promise.all([
    resolveImage(body.person),
    resolveImage(body.top.image),
    resolveImage(body.bottom.image),
  ]);
  for (const r of [person, top, bottom]) {
    if (typeof r === "string") return NextResponse.json({ error: r }, { status: 400 });
  }
  const title = (t: unknown, fallback: string) =>
    typeof t === "string" && t.trim() ? t.trim().slice(0, 120) : fallback;

  const provider = getProvider();
  const started = Date.now();
  const steps = await tryOnOutfit(
    provider,
    person as ImageBytes,
    { image: top as ImageBytes, title: title(body.top.title, "Top") },
    { image: bottom as ImageBytes, title: title(body.bottom.title, "Bottom") },
  );
  return NextResponse.json({
    provider: provider.name,
    totalMs: Date.now() - started,
    creditsUsed: steps.filter((s) => s.status === "succeeded" && !s.cached && s.provider === "clothsy").length,
    steps,
  });
}
