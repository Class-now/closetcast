import { RESULT_URL_PREFIX } from "@/lib/tryon";

// Same-origin copy of a Clothsy result image, so the browser can read its
// pixels for the colour check (the API's image host sends no CORS headers).
// Only Clothsy result images are passed through.
export async function GET(req: Request) {
  const u = new URL(req.url).searchParams.get("u") ?? "";
  if (!u.startsWith(`${RESULT_URL_PREFIX}i/`) || u.length > 400) {
    return new Response("invalid result image", { status: 400 });
  }
  const res = await fetch(u, { cache: "no-store" });
  if (!res.ok || !(res.headers.get("content-type") ?? "").startsWith("image/")) {
    return new Response("result image unavailable", { status: 502 });
  }
  return new Response(res.body, {
    headers: { "Content-Type": res.headers.get("content-type")!, "Cache-Control": "private, max-age=3600" },
  });
}
