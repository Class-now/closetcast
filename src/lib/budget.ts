// Who may spend credits from the shared prepaid key, and how much.
//
// - CLOSETCAST_ACCESS_CODE: the judges' code (sent to the organisers). No daily
//   cap; it can use the credits kept in reserve for judging.
// - CLOSETCAST_PUBLIC_CODE: the code printed in the public testing
//   instructions. At most publicDailyPasses() new passes per UTC day (more
//   during judging), and it
//   stops while the balance is at or below JUDGE_RESERVE, so anyone can try the
//   app without being able to drain the key before judging.
// - Without either variable (local development) spending is open.
//
// A pass that Clothsy returns for an Idempotency-Key it has seen before costs
// nothing, so it is not counted, and a capped code can still reopen looks
// while their results are still valid.

// Judging runs January 1 to 8, 2027 (Devpost dates). During those days the
// public code may start more passes, so judges who use it are not stopped.
export const PUBLIC_DAILY_PASSES_NORMAL = 10;
export const PUBLIC_DAILY_PASSES_JUDGING = 40;
export const JUDGING_START = "2026-12-31T22:00:00Z"; // Dec 31, 17:00 EST, when submissions close
export const JUDGING_END = "2027-01-09T00:00:00Z";
export const JUDGE_RESERVE = 20;

export function publicDailyPasses(now: Date = new Date()): number {
  const t = now.getTime();
  return t >= Date.parse(JUDGING_START) && t < Date.parse(JUDGING_END)
    ? PUBLIC_DAILY_PASSES_JUDGING
    : PUBLIC_DAILY_PASSES_NORMAL;
}

export type Tier = "judge" | "public" | "locked" | "open";

export function tierFor(code: string | null): Tier {
  const judge = process.env.CLOSETCAST_ACCESS_CODE?.trim();
  const pub = process.env.CLOSETCAST_PUBLIC_CODE?.trim();
  if (!judge && !pub) return "open";
  if (code && judge && code.trim() === judge) return "judge";
  if (code && pub && code.trim().toLowerCase() === pub.toLowerCase()) return "public";
  return "locked";
}

interface Kv {
  get(key: string): Promise<string | null>;
  put(key: string, value: string, opts?: { expirationTtl?: number }): Promise<void>;
}

// Cloudflare KV in production; an in-memory map when running under plain Node.
const memory = new Map<string, string>();
const memoryKv: Kv = {
  async get(k) {
    return memory.get(k) ?? null;
  },
  async put(k, v) {
    memory.set(k, v);
  },
};

async function kv(): Promise<Kv> {
  try {
    const { getCloudflareContext } = await import("@opennextjs/cloudflare");
    const { env } = await getCloudflareContext({ async: true });
    const ns = (env as unknown as { CLOSETCAST_KV?: Kv }).CLOSETCAST_KV;
    return ns ?? memoryKv;
  } catch {
    return memoryKv;
  }
}

const today = () => new Date().toISOString().slice(0, 10);
const countKey = () => `passes:public:${today()}`;

export async function publicPassesLeft(): Promise<number> {
  const used = Number((await (await kv()).get(countKey())) ?? 0);
  return Math.max(0, publicDailyPasses() - used);
}

// null = may start a new pass; otherwise the message to show.
export async function spendBlock(tier: Tier, credits: () => Promise<number | null>): Promise<string | null> {
  if (tier === "locked") return "Enter the demo access code (top right) to render a new look.";
  if (tier !== "public") return null;
  if ((await publicPassesLeft()) <= 0)
    return `Today's ${publicDailyPasses()} new passes for the public code are used up. Valid earlier results still open for free. New passes reopen at 00:00 UTC.`;
  const c = await credits();
  if (c !== null && c <= JUDGE_RESERVE)
    return "The public code has reached the credits kept for judging. Valid earlier results still open for free.";
  return null;
}

export async function recordNewPass(tier: Tier): Promise<void> {
  if (tier !== "public") return;
  const store = await kv();
  const used = Number((await store.get(countKey())) ?? 0);
  await store.put(countKey(), String(used + 1), { expirationTtl: 3 * 24 * 3600 });
}

// Keep the latest job ID as the seed for a new key after expiry or failure.
// This stores the ID only. Clothsy still expires the actual result URL.
export async function rememberTryOn(idemKey: string, id: string): Promise<void> {
  await (await kv()).put(`idem:${idemKey}`, id);
}

export async function knownTryOn(idemKey: string): Promise<string | null> {
  return (await kv()).get(`idem:${idemKey}`);
}
