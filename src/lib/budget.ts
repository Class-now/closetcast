// Who may spend credits from the shared prepaid key, and how much.
//
// - CLOSETCAST_ACCESS_CODE: the judges' code (sent to the organisers). No daily
//   cap; it can use the credits kept in reserve for judging.
// - CLOSETCAST_PUBLIC_CODE: the code printed in the public testing
//   instructions. At most PUBLIC_DAILY_PASSES new passes per UTC day, and it
//   stops while the balance is at or below JUDGE_RESERVE, so anyone can try the
//   app without being able to drain the key before judging.
// - Without either variable (local development) spending is open.
//
// A pass that Clothsy returns for an Idempotency-Key it has seen before costs
// nothing, so it is not counted, and a capped code can still reopen looks
// that were rendered before.

export const PUBLIC_DAILY_PASSES = 10;
export const JUDGE_RESERVE = 20;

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
  return Math.max(0, PUBLIC_DAILY_PASSES - used);
}

// null = may start a new pass; otherwise the message to show.
export async function spendBlock(tier: Tier, credits: () => Promise<number | null>): Promise<string | null> {
  if (tier === "locked") return "Enter the demo access code (top right) to render a new look.";
  if (tier !== "public") return null;
  if ((await publicPassesLeft()) <= 0)
    return `Today's ${PUBLIC_DAILY_PASSES} new passes for the public code are used up. Looks rendered before still open for free, and new passes reopen at 00:00 UTC.`;
  const c = await credits();
  if (c !== null && c <= JUDGE_RESERVE)
    return "The public code has reached the credits kept for judging. Looks rendered before still open for free.";
  return null;
}

export async function recordNewPass(tier: Tier): Promise<void> {
  if (tier !== "public") return;
  const store = await kv();
  const used = Number((await store.get(countKey())) ?? 0);
  await store.put(countKey(), String(used + 1), { expirationTtl: 3 * 24 * 3600 });
}

// Remember which try-on an Idempotency-Key produced (results live 24 h).
export async function rememberTryOn(idemKey: string, id: string): Promise<void> {
  await (await kv()).put(`idem:${idemKey}`, id, { expirationTtl: 24 * 3600 });
}

export async function knownTryOn(idemKey: string): Promise<string | null> {
  return (await kv()).get(`idem:${idemKey}`);
}
