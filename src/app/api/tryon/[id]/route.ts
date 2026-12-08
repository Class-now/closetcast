import { NextResponse } from "next/server";
import { getProvider } from "@/lib/tryon";

// Poll one try-on pass. Reading a try-on is free; only the account that
// created it can read it.
export async function GET(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  if (!/^[A-Za-z0-9_-]{1,80}$/.test(id)) {
    return NextResponse.json({ error: "invalid id" }, { status: 400 });
  }
  return NextResponse.json(await getProvider().get(id));
}
