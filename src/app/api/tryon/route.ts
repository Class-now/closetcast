import { NextResponse } from "next/server";
import { getProvider, tryOnOutfit } from "@/lib/tryon";

export async function POST(req: Request) {
  const body = (await req.json()) as {
    personImageUrl?: string;
    top?: string;
    bottom?: string;
    consent?: boolean;
  };
  if (body.consent !== true) {
    return NextResponse.json({ error: "consent is required" }, { status: 400 });
  }
  if (!body.personImageUrl || !body.top || !body.bottom) {
    return NextResponse.json(
      { error: "personImageUrl, top and bottom are required" },
      { status: 400 },
    );
  }
  const steps = await tryOnOutfit(
    getProvider(),
    body.personImageUrl,
    body.top,
    body.bottom,
  );
  return NextResponse.json({ steps });
}
