// Try-on provider boundary. The Clothsy AI key lives only on the server
// (CLOTHSY_API_KEY). Without a key the mock provider is used so the rest of
// the app can be developed offline.
//
// Clothsy AI API (https://clothsyai.fabricvton.com/docs/api), called through
// the official SDK (npm clothsy-ai):
//   POST /images (free, id valid 24 h), POST /tryons (202, then poll),
//   GET /tryons/{id}, GET /account
//   consent: true is required; 1 try-on = 1 credit, failures are refunded.
//
// The server starts a try-on and answers at once; the browser polls
// GET /api/tryon/{id} every 2.5 s, as the API guide recommends for storefronts.
// An outfit is two passes: the result of the top pass is the person image for
// the bottom pass.

import { createHash } from "node:crypto";
import { Clothsy, ClothsyError, InsufficientCreditsError, type TryOn as SdkTryOn } from "clothsy-ai";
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

// Every call to Clothsy AI goes through the official TypeScript SDK
// (npm clothsy-ai): uploads, starting a pass with our Idempotency-Key, reading
// a pass and the account balance. The SDK retries 429 and 5xx, honouring
// Retry-After, and maps API errors to typed classes.
function client(key: string) {
  return new Clothsy({
    apiKey: key,
    baseUrl: process.env.CLOTHSY_API_BASE,
    maxRetries: 2,
    // Keep each call well inside a Workers request.
    timeoutMs: 25_000,
  });
}

// Uploaded image ids live for 24 h; reuse them instead of re-uploading the
// same photo for every pass (uploads are free but cost a round trip).
const uploadCache = new Map<string, { id: string; expiresAt: number }>();

async function uploadImage(clothsy: Clothsy, img: ImageBytes): Promise<string> {
  const hash = sha256(img.bytes);
  const hit = uploadCache.get(hash);
  if (hit && hit.expiresAt - Date.now() > 10 * 60 * 1000) return hit.id;
  const up = await clothsy.images.upload(img.bytes, {
    contentType: img.mime,
    filename: img.mime === "image/png" ? "image.png" : "image.jpg",
  });
  uploadCache.set(hash, { id: up.id, expiresAt: Date.parse(up.expiresAt) });
  return up.id;
}

function toJob(t: SdkTryOn, reused: boolean): TryOnJob {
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
  if (e instanceof InsufficientCreditsError) return "The demo has used all of its try-on credits.";
  if (e instanceof ClothsyError) {
    if (e.status === 402 || /CREDIT/i.test(e.code)) return "The demo has used all of its try-on credits.";
    if (e.code === "CONNECTION_ERROR" || e.status === undefined) return "Could not reach the try-on service.";
    return `Try-on service error (${e.code}).`;
  }
  return "Could not reach the try-on service.";
}

async function hasValidResult(job: SdkTryOn): Promise<boolean> {
  if (job.status !== "success" || !job.resultUrl) return false;
  const response = await fetch(job.resultUrl, { method: "HEAD", cache: "no-store" });
  if (response.ok && response.headers.get("content-type")?.startsWith("image/")) return true;
  if ([400, 403, 404, 410].includes(response.status)) return false;
  throw new Error(`Could not check the try-on result (HTTP ${response.status}).`);
}

function renewedKey(baseKey: string, previousId: string): string {
  return `cc_${sha256(`${baseKey}|${previousId}`)}`;
}

export function createClothsyProvider(key: string): TryOnProvider {
  const clothsy = client(key);
  return {
    name: "clothsy",
    async start(req) {
      const personFp =
        "url" in req.person ? `tryon:${req.person.fromTryOnId}` : `img:${sha256(req.person.image.bytes)}`;
      const baseKey = `cc_${sha256(`${personFp}|${sha256(req.garment.bytes)}|${req.slot}`)}`;
      try {
        const known = req.tier === "locked" ? null : await knownTryOn(baseKey);
        if (known) {
          try {
            const earlier = await clothsy.tryons.retrieve(known);
            if (earlier.status === "pending" || await hasValidResult(earlier)) return toJob(earlier, true);
          } catch (e) {
            if (!(e instanceof ClothsyError) || e.status !== 404) throw e;
          }
        }
        const blocked = await spendBlock(req.tier, async () => (await getAccount())?.credits ?? null);
        if (blocked) {
          return { id: "", status: "failed", message: blocked, provider: "clothsy", reused: false };
        }

        const garment = { imageId: await uploadImage(clothsy, req.garment) };
        const person =
          "url" in req.person ? { url: req.person.url } : { imageId: await uploadImage(clothsy, req.person.image) };
        const startWith = async (idempotencyKey: string) => {
          const created = await clothsy.tryons.create({
            person,
            garment,
            title: req.garmentTitle.slice(0, 120),
            consent: true,
            idempotencyKey,
          });
          return clothsy.tryons.retrieve(created.id);
        };
        // Provider keys keep returning the same job. Derive the next key from
        // its predecessor so concurrent retries agree on the same paid pass.
        let now = await startWith(known ? renewedKey(baseKey, known) : baseKey);
        // Old cache records can be missing. If Clothsy replayed an expired
        // success, renew it without counting that stale replay as a new pass.
        if (now.status === "success" && !await hasValidResult(now)) {
          now = await startWith(renewedKey(baseKey, now.id));
          if (now.status === "success" && !await hasValidResult(now)) {
            throw new Error("The renewed try-on result is unavailable.");
          }
        }
        const reused = now.status !== "pending";
        await rememberTryOn(baseKey, now.id);
        if (!reused) await recordNewPass(req.tier);
        return toJob(now, reused);
      } catch (e) {
        return { id: "", status: "failed", message: friendly(e), provider: "clothsy", reused: false };
      }
    },
    async get(id) {
      try {
        return toJob(await clothsy.tryons.retrieve(id), false);
      } catch (e) {
        return { id, status: "failed", message: friendly(e), provider: "clothsy", reused: false };
      }
    },
  };
}

export async function getAccount(): Promise<{ credits: number } | null> {
  const key = process.env.CLOTHSY_API_KEY;
  if (!key) return null;
  try {
    return { credits: await client(key).account.credits() };
  } catch {
    return null;
  }
}

export function getProvider(): TryOnProvider {
  const key = process.env.CLOTHSY_API_KEY;
  return key ? createClothsyProvider(key) : mockProvider;
}
