import { NextResponse } from "next/server";
import { resolveImage } from "@/lib/images";
import { tierFor } from "@/lib/budget";
import { getProvider, RESULT_URL_PREFIX, type ImageBytes, type PersonInput } from "@/lib/tryon";

// Start one try-on pass. The browser then polls GET /api/tryon/{id}.
// Body: { consent: true, slot: "top" | "bottom", garment: ImageRef, title,
//         person: ImageRef | { fromTryOnId, url } }  (the second form chains
//         the bottom pass onto the result of the top pass)
export async function POST(req: Request) {
  const body = (await req.json().catch(() => ({}))) as {
    person?: { fromTryOnId?: unknown; url?: unknown } & Record<string, unknown>;
    garment?: unknown;
    title?: unknown;
    slot?: unknown;
    consent?: unknown;
  };
  if (body.consent !== true) {
    return NextResponse.json({ error: "consent is required" }, { status: 400 });
  }
  if (body.slot !== "top" && body.slot !== "bottom") {
    return NextResponse.json({ error: "slot must be top or bottom" }, { status: 400 });
  }
  if (!body.person || !body.garment) {
    return NextResponse.json({ error: "person and garment are required" }, { status: 400 });
  }

  let person: PersonInput;
  if (typeof body.person.fromTryOnId === "string") {
    const url = body.person.url;
    // Only chain onto a Clothsy result image, never an arbitrary URL.
    if (typeof url !== "string" || !url.startsWith(RESULT_URL_PREFIX)) {
      return NextResponse.json({ error: "invalid previous result" }, { status: 400 });
    }
    person = { url, fromTryOnId: body.person.fromTryOnId };
  } else {
    const img = await resolveImage(body.person);
    if (typeof img === "string") return NextResponse.json({ error: img }, { status: 400 });
    person = { image: img };
  }
  const garment = await resolveImage(body.garment);
  if (typeof garment === "string") return NextResponse.json({ error: garment }, { status: 400 });

  const title =
    typeof body.title === "string" && body.title.trim() ? body.title.trim().slice(0, 120) : body.slot;
  const job = await getProvider().start({
    person,
    garment: garment as ImageBytes,
    garmentTitle: title,
    slot: body.slot,
    consent: true,
    tier: tierFor(req.headers.get("x-access-code")),
  });
  return NextResponse.json(job);
}
