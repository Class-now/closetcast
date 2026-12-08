import { connection, NextResponse } from "next/server";
import { canSpend, getAccount } from "@/lib/tryon";

// Remaining try-on credits, so the UI can show what a render will cost.
// Always read at request time (the key is only present at runtime).
export async function GET(req: Request) {
  await connection();
  const account = await getAccount();
  const unlocked = canSpend(req.headers.get("x-access-code"));
  return NextResponse.json(
    account
      ? { provider: "clothsy", credits: account.credits, unlocked }
      : { provider: "mock", credits: null, unlocked },
  );
}
