// Try-on provider boundary. The Clothsy AI key lives only on the server
// (CLOTHSY_API_KEY). Without a key the mock provider is used so the rest of
// the app can be developed offline.
//
// Clothsy AI API (https://clothsyai.fabricvton.com/docs/api):
//   Base https://api.clothsyai.fabricvton.com/api/v1
//   POST /images (free, id valid 24 h), POST /tryons (202 + poll),
//   GET /tryons/{id}, GET /account
//   consent: true is required; 1 try-on = 1 credit, failures are refunded.

import { createHash } from "node:crypto";
import type { GarmentSlot } from "./wardrobe";

export type { GarmentSlot };

export interface ImageBytes {
  bytes: Uint8Array;
  mime: "image/jpeg" | "image/png";
}

// The person can be a photo (bytes) or the result URL of an earlier pass.
export type PersonInput = { image: ImageBytes } | { url: string; fromTryOnId: string };

export interface TryOnRequest {
  person: PersonInput;
  garment: ImageBytes;
  garmentTitle: string;
  slot: GarmentSlot;
  consent: true;
}

export interface TryOnResult {
  id: string;
  slot: GarmentSlot;
  status: "succeeded" | "failed";
  imageUrl?: string;
  message?: string;
  latencyMs: number;
  provider: "mock" | "clothsy";
  cached: boolean;
  aiContentLabel: string;
}

export interface TryOnProvider {
  name: "mock" | "clothsy";
  tryOn(req: TryOnRequest): Promise<TryOnResult>;
}

export const AI_LABEL =
  "AI-generated virtual try-on preview. Fit, colour and drape may differ from the real garment.";

const sha256 = (data: Uint8Array | string) => createHash("sha256").update(data).digest("hex");

function toDataUrl(img: ImageBytes) {
  return `data:${img.mime};base64,${Buffer.from(img.bytes).toString("base64")}`;
}

export const mockProvider: TryOnProvider = {
  name: "mock",
  async tryOn(req) {
    const started = Date.now();
    await new Promise((r) => setTimeout(r, 300));
    return {
      id: `mock_${started.toString(36)}_${req.slot}`,
      slot: req.slot,
      status: "succeeded",
      // The mock returns the person photo unchanged.
      imageUrl: "url" in req.person ? req.person.url : toDataUrl(req.person.image),
      latencyMs: Date.now() - started,
      provider: "mock",
      cached: false,
      aiContentLabel: AI_LABEL,
    };
  },
};

const BASE = process.env.CLOTHSY_API_BASE ?? "https://api.clothsyai.fabricvton.com/api/v1";

class ClothsyError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
  ) {
    super(message);
  }
}

async function clothsyFetch(path: string, key: string, init: RequestInit = {}) {
  for (let attempt = 0; ; attempt++) {
    const res = await fetch(`${BASE}${path}`, {
      ...init,
      headers: { Authorization: `Bearer ${key}`, ...(init.headers ?? {}) },
      cache: "no-store",
    });
    // 429 / 5xx are retryable per the Errors & limits guide.
    if ((res.status === 429 || res.status >= 500) && attempt < 3) {
      const retryAfter = Number(res.headers.get("retry-after")) || 2 ** attempt;
      await new Promise((r) => setTimeout(r, Math.min(retryAfter, 10) * 1000));
      continue;
    }
    const json = (await res.json().catch(() => ({}))) as Record<string, unknown>;
    if (!res.ok) {
      const err = (json.error ?? {}) as { code?: string; message?: string };
      throw new ClothsyError(res.status, err.code ?? `HTTP_${res.status}`, err.message ?? res.statusText);
    }
    return json;
  }
}

// Uploaded image ids live for 24 h; re-use them instead of re-uploading the
// same photo for every pass (uploads are free but cost a round trip).
const uploadCache = new Map<string, { id: string; expiresAt: number }>();

async function uploadImage(key: string, img: ImageBytes): Promise<string> {
  const hash = sha256(img.bytes);
  const hit = uploadCache.get(hash);
  if (hit && hit.expiresAt - Date.now() > 10 * 60 * 1000) return hit.id;
  const form = new FormData();
  form.append(
    "file",
    new Blob([Buffer.from(img.bytes)], { type: img.mime }),
    img.mime === "image/png" ? "image.png" : "image.jpg",
  );
  const json = (await clothsyFetch("/images", key, { method: "POST", body: form })) as {
    id: string;
    expiresAt: string;
  };
  uploadCache.set(hash, { id: json.id, expiresAt: Date.parse(json.expiresAt) });
  return json.id;
}

// Finished results keyed by the same fingerprint as the idempotency key, so a
// repeated request (same person, same garment) costs no credit and no wait.
const resultCache = new Map<string, { id: string; url: string; at: number }>();
const RESULT_TTL = 23 * 60 * 60 * 1000; // result URLs work for 24 h

export function createClothsyProvider(key: string): TryOnProvider {
  return {
    name: "clothsy",
    async tryOn(req) {
      const started = Date.now();
      const personFp =
        "url" in req.person ? `tryon:${req.person.fromTryOnId}` : `img:${sha256(req.person.image.bytes)}`;
      const fingerprint = sha256(`${personFp}|${sha256(req.garment.bytes)}|${req.slot}`);
      const cached = resultCache.get(fingerprint);
      if (cached && Date.now() - cached.at < RESULT_TTL) {
        return {
          id: cached.id,
          slot: req.slot,
          status: "succeeded",
          imageUrl: cached.url,
          latencyMs: Date.now() - started,
          provider: "clothsy",
          cached: true,
          aiContentLabel: AI_LABEL,
        };
      }

      const fail = (message: string, id = ""): TryOnResult => ({
        id,
        slot: req.slot,
        status: "failed",
        message,
        latencyMs: Date.now() - started,
        provider: "clothsy",
        cached: false,
        aiContentLabel: AI_LABEL,
      });

      try {
        const body: Record<string, unknown> = {
          garmentImageId: await uploadImage(key, req.garment),
          title: req.garmentTitle.slice(0, 120),
          consent: true,
        };
        if ("url" in req.person) body.personImageUrl = req.person.url;
        else body.personImageId = await uploadImage(key, req.person.image);

        // Same inputs -> same Idempotency-Key -> Clothsy returns the earlier
        // try-on instead of charging again (e.g. after a dropped connection).
        const created = (await clothsyFetch("/tryons", key, {
          method: "POST",
          headers: { "Content-Type": "application/json", "Idempotency-Key": `cc_${fingerprint.slice(0, 64)}` },
          body: JSON.stringify(body),
        })) as { id: string; status: string; resultUrl?: string | null };

        let job = created;
        const deadline = started + 3 * 60 * 1000;
        while (job.status !== "success" && job.status !== "failed") {
          if (Date.now() > deadline) return fail("The try-on took too long. Please try again.", job.id);
          await new Promise((r) => setTimeout(r, 2500));
          job = (await clothsyFetch(`/tryons/${encodeURIComponent(created.id)}`, key)) as typeof job;
        }
        if (job.status === "failed" || !job.resultUrl) {
          const msg = (job as { message?: string }).message ?? "That try-on did not finish. Your credit has been returned.";
          return fail(msg, job.id);
        }
        resultCache.set(fingerprint, { id: job.id, url: job.resultUrl, at: Date.now() });
        return {
          id: job.id,
          slot: req.slot,
          status: "succeeded",
          imageUrl: job.resultUrl,
          latencyMs: Date.now() - started,
          provider: "clothsy",
          cached: false,
          aiContentLabel: AI_LABEL,
        };
      } catch (e) {
        if (e instanceof ClothsyError) {
          if (e.code === "INSUFFICIENT_CREDITS" || e.status === 402)
            return fail("The demo has used all of its try-on credits.");
          return fail(`Try-on service error (${e.code}).`);
        }
        return fail("Could not reach the try-on service.");
      }
    },
  };
}

export async function getAccount(): Promise<{ credits: number; scope: string } | null> {
  const key = process.env.CLOTHSY_API_KEY;
  if (!key) return null;
  try {
    return (await clothsyFetch("/account", key)) as { credits: number; scope: string };
  } catch {
    return null;
  }
}

export function getProvider(): TryOnProvider {
  const key = process.env.CLOTHSY_API_KEY;
  return key ? createClothsyProvider(key) : mockProvider;
}

// Top and bottom are rendered in two passes: the result of the first pass is
// the person image for the second, so the new top is kept while the bottom
// changes.
export async function tryOnOutfit(
  provider: TryOnProvider,
  person: ImageBytes,
  top: { image: ImageBytes; title: string },
  bottom: { image: ImageBytes; title: string },
): Promise<TryOnResult[]> {
  const first = await provider.tryOn({
    person: { image: person },
    garment: top.image,
    garmentTitle: top.title,
    slot: "top",
    consent: true,
  });
  if (first.status !== "succeeded" || !first.imageUrl) return [first];
  const second = await provider.tryOn({
    person:
      provider.name === "mock" ? { image: person } : { url: first.imageUrl, fromTryOnId: first.id },
    garment: bottom.image,
    garmentTitle: bottom.title,
    slot: "bottom",
    consent: true,
  });
  return [first, second];
}
