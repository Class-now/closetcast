import { connection, NextResponse } from "next/server";
import { JUDGE_RESERVE, PUBLIC_DAILY_PASSES, publicPassesLeft, tierFor } from "@/lib/budget";
import { getAccount } from "@/lib/tryon";

// Remaining try-on credits and what the sent access code may do, so the UI can
// show what a render will cost. Always read at request time (the key is only
// present at runtime).
export async function GET(req: Request) {
  await connection();
  const account = await getAccount();
  const tier = tierFor(req.headers.get("x-access-code"));
  const publicLeft = tier === "public" ? await publicPassesLeft() : null;
  return NextResponse.json({
    provider: account ? "clothsy" : "mock",
    credits: account ? account.credits : null,
    unlocked: tier !== "locked",
    tier,
    publicLeft,
    publicDaily: PUBLIC_DAILY_PASSES,
    reserve: JUDGE_RESERVE,
  });
}
