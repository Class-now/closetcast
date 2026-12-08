import { connection, NextResponse } from "next/server";
import { getAccount } from "@/lib/tryon";

// Remaining try-on credits, so the UI can show what a render will cost.
// Always read at request time (the key is only present at runtime).
export async function GET() {
  await connection();
  const account = await getAccount();
  return NextResponse.json(
    account ? { provider: "clothsy", credits: account.credits } : { provider: "mock", credits: null },
  );
}
