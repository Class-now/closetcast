// Try-on provider boundary. The Clothsy AI key lives only on the server
// (CLOTHSY_API_KEY). Without a key the mock provider is used so the rest of
// the app can be developed offline.
//
// Clothsy AI API (https://clothsyai.fabricvton.com/docs/api):
//   Base https://api.clothsyai.fabricvton.com/api/v1
//   POST /images (free, id valid 24 h), POST /tryons (202, then poll),
//   GET /tryons/{id}, GET /account
//   consent: true is required; 1 try-on = 1 credit, failures are refunded.
//
// The server starts a try-on and answers at once; the browser polls
// GET /api/tryon/{id} every 2.5 s, as the API guide recommends for storefronts.
// An outfit is two passes: the result of the top pass is the person image for
// the bottom pass.

import { createHash } from "node:crypto";
import { knownTryOn, recordNewPass, rememberTryOn, spendBlock, type Tier } from "./budget";
import type { GarmentSlot } from "./wardrobe";

export type { GarmentSlot };

export interface ImageBytes {
  bytes: Uint8Array;
  mime: "image/jpeg" | "image/png";
}

// The person is a photo (bytes) or the result of an earlier pass.
export type PersonInput = { image: ImageBytes } | { url: string; fromTryOnId: string };

export interface StartRequest {
  person: PersonInput;
  garment: ImageBytes;
  garmentTitle: string;
  slot: GarmentSlot;
  consent: true;
  // Which access code the browser sent (see budget.ts).
  tier: Tier;
}

export interface TryOnJob {
  id: string;
  status: "pending" | "succeeded" | "failed";
  imageUrl?: string;
  message?: string;
  provider: "mock" | "clothsy";
  // true when Clothsy returned an earlier try-on for the same inputs
  // (same Idempotency-Key), so no new credit was used.
  reused: boolean;
}

export interface TryOnProvider {
  name: "mock" | "clothsy";
  start(req: StartRequest): Promise<TryOnJob>;
  get(id: string): Promise<TryOnJob>;
}

export const RESULT_URL_PREFIX = "https://api.clothsyai.fabricvton.com/";

const sha256 = (data: Uint8Array | string) => createHash("sha256").update(data).digest("hex");

const mockJobs = new Map<string, string>();

export const mockProvider: TryOnProvider = {
  name: "mock",
  async start(req) {
    const id = `mock_${Date.now().toString(36)}_${req.slot}`;
    // The mock returns the person photo unchanged.
    const url =
      "url" in req.person
        ? req.person.url
        : `data:${req.person.image.mime};base64,${Buffer.from(req.person.image.bytes).toString("base64")}`;
    mockJobs.set(id, url);
    return { id, status: "pending", provider: "mock", reused: false };
  },
  async get(id) {
    const url = mockJobs.get(id);
    return url
      ? { id, status: "succeeded", imageUrl: url, provider: "mock", reused: false }
      : { id, status: "failed", message: "Unknown try-on.", provider: "mock", reused: false };
  },
};

const BASE = process.env.CLOTHSY_API_BASE ?? "https://api.clothsyai.fabricvton.com/api/v1";

export class ClothsyError extends Error {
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
    if ((res.status === 429 || res.status >= 500) && attempt < 2) {
      const retryAfter = Number(res.headers.get("retry-after")) || 2 ** attempt;
      await new Promise((r) => setTimeout(r, Math.min(retryAfter, 8) * 1000));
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

// Uploaded image ids live for 24 h; reuse them instead of re-uploading the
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

type ApiTryOn = { id: string; status: string; resultUrl?: string | null; message?: string };

function toJob(t: ApiTryOn, reused: boolean): TryOnJob {
  if (t.status === "success" && t.resultUrl)
    return { id: t.id, status: "succeeded", imageUrl: t.resultUrl, provider: "clothsy", reused };
  if (t.status === "failed")
    return {
      id: t.id,
      status: "failed",
      message: t.message ?? "That try-on did not finish. Your credit has been returned.",
      provider: "clothsy",
      reused,
    };
  return { id: t.id, status: "pending", provider: "clothsy", reused };
}

function friendly(e: unknown): string {
  if (e instanceof ClothsyError) {
    if (e.status === 402 || /CREDIT/i.test(e.code)) return "The demo has used all of its try-on credits.";
    return `Try-on service error (${e.code}).`;
  }
  return "Could not reach the try-on service.";
}

export function createClothsyProvider(key: string): TryOnProvider {
  return {
    name: "clothsy",
    async start(req) {
      const personFp =
        "url" in req.person ? `tryon:${req.person.fromTryOnId}` : `img:${sha256(req.person.image.bytes)}`;
      // Same person + garment + slot -> same Idempotency-Key -> Clothsy returns
      // the earlier try-on instead of charging again.
      const idemKey = `cc_${sha256(`${personFp}|${sha256(req.garment.bytes)}|${req.slot}`).slice(0, 64)}`;
      try {
        const blocked = await spendBlock(req.tier, async () => (await getAccount())?.credits ?? null);
        if (blocked) {
          // A code that may not start new passes can still reopen a look that
          // was rendered before: reading a try-on is free.
          const known = await knownTryOn(idemKey);
          if (known) {
            const earlier = (await clothsyFetch(`/tryons/${encodeURIComponent(known)}`, key)) as ApiTryOn;
            if (earlier.status === "success") return toJob(earlier, true);
          }
          return { id: "", status: "failed", message: blocked, provider: "clothsy", reused: false };
        }

        const body: Record<string, unknown> = {
          garmentImageId: await uploadImage(key, req.garment),
          title: req.garmentTitle.slice(0, 120),
          consent: true,
        };
        if ("url" in req.person) body.personImageUrl = req.person.url;
        else body.personImageId = await uploadImage(key, req.person.image);

        const created = (await clothsyFetch("/tryons", key, {
          method: "POST",
          headers: { "Content-Type": "application/json", "Idempotency-Key": idemKey },
          body: JSON.stringify(body),
        })) as ApiTryOn;
        // POST /tryons always answers `pending`, even when the Idempotency-Key
        // returned an earlier try-on. One free read tells them apart: a try-on
        // that is already finished right after it was "created" is the earlier one.
        const now = (await clothsyFetch(`/tryons/${encodeURIComponent(created.id)}`, key)) as ApiTryOn;
        const reused = now.status !== "pending";
        await rememberTryOn(idemKey, created.id);
        if (!reused) await recordNewPass(req.tier);
        return toJob(now, reused);
      } catch (e) {
        return { id: "", status: "failed", message: friendly(e), provider: "clothsy", reused: false };
      }
    },
    async get(id) {
      try {
        return toJob((await clothsyFetch(`/tryons/${encodeURIComponent(id)}`, key)) as ApiTryOn, false);
      } catch (e) {
        return { id, status: "failed", message: friendly(e), provider: "clothsy", reused: false };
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
