# ClosetCast

A "wear what you already own" stylist for the HackTheFashion Global'26 **Styling & Wardrobe** track.

You photograph the clothes already in your closet once. For an upcoming occasion (an interview, an office day, a wedding, the gym), ClosetCast picks three distinct outfits only from your own wardrobe and renders each one on your photo with the Clothsy AI try-on API, top and bottom in two passes, so you can compare the three looks side by side before getting dressed.

## What it does

1. **Your photo** — a full-length photo of an adult, in the shoes you plan to wear (a try-on changes the top and the bottom and keeps the shoes), with an explicit consent checkbox. Nothing is rendered until it is ticked. Without a photo, a synthetic demo model is used: the same young man in leather shoes for dressier occasions and in casual boots for casual ones.
2. **Your closet** — add garments from your phone (photo, name, top/bottom, colour family, dress level, warmth). The closet is stored in your browser only. Photos are shrunk to about 1600 px JPEG before upload, as the API guide recommends.
3. **Occasion and weather** — the stylist scores every top × bottom combination for dress level, colour harmony, season and how recently each piece was worn, explains each pick, and keeps the three looks visibly different: it first looks for three picks that share no top and no bottom, and only repeats a piece when the closet is too small. A combination below a 70% match is never shown, so a closet that cannot dress an occasion well gets fewer looks instead of weak ones. With the 12-piece demo closet (5 tops × 7 bottoms = 35 outfits), the job-interview picks use three different trousers at 93%, 93% and 89%.
4. **Compare three looks** — "Try on all 3" renders the looks in parallel and shows the time until the last one is ready; a pass two looks need (same photo, same top) is run once and shared. Each card shows the latency of each pass, the colour check, an on-screen "AI-generated preview" label, and a link to the original image file (which keeps Clothsy AI's XMP AI label). "Choose" records the look you picked after seeing them on you, and says so when it is not the top match; "I wore this" feeds back into the rotation.

## How it uses the Clothsy AI API

All calls are server-side (`src/lib/tryon.ts`) and go through the official TypeScript SDK, [`clothsy-ai`](https://www.npmjs.com/package/clothsy-ai) 0.1.1: `images.upload`, `tryons.create` with our own Idempotency-Key, `tryons.retrieve` and `account.credits`. The key is read only from `CLOTHSY_API_KEY`.

- `POST /images` — the person photo and garment photos are uploaded once and their `img_…` ids are reused for 24 h instead of re-uploading for every pass.
- `POST /tryons` + `GET /tryons/{id}` — the server starts each pass and answers at once; the browser polls `GET /api/tryon/{id}` every 2.5 s with live progress and a 3-minute give-up, as the API guide recommends for storefronts. The SDK retries `429`/`5xx`, honouring `Retry-After`, and its typed errors (for example `InsufficientCreditsError`) become the messages on the card.
- **Two-pass outfit** — the top is rendered on the person, then the `resultUrl` of that pass is the `personImageUrl` of the bottom pass, so the whole outfit appears on one photo.
- **Idempotency** — the `Idempotency-Key` is a hash of (person photo, garment photo, slot; for the bottom pass, the id of the top pass), so a retried or repeated look returns the earlier try-on instead of charging another credit, even after a server restart. Measured on the live site: a repeated look came back in 7 s with 0 credits, a new look took 36 s + 59 s and 2 credits.
- **Order check** — after each look the browser measures the mean Lab colour of the chest before and after the bottom pass (`src/lib/colour-check.ts`). Above ΔE 8 (kept colours measure 0.2 to 0.8; a light blue shirt turning almost white measured 13.6) it also renders the look trousers first and shows the order that keeps both garments closest to their own colours.
- `title` — each garment's name is sent so the engine knows what kind of garment it is placing.
- `GET /account` — remaining credits are shown in the header.
- **AI content label** — every result is labelled on screen, the API's own XMP label is preserved by linking to the original file, and failures show the API's refund message.

## Live demo

https://closetcast.shotaro-takakura.workers.dev — the public site shares one prepaid 100-credit key, so new renders need an access code (`src/lib/budget.ts`):

- the **public code** in the submission's testing instructions allows 10 new passes per UTC day (40 during judging, December 31 22:00 UTC to January 8) and stops while 20 credits or fewer are left, which are kept for judging;
- the **judges' code**, sent to the organisers, has no daily cap.

A pass that was rendered before is returned through its Idempotency-Key for 0 credits and is never counted, so a capped code can still reopen earlier looks. The daily count and the try-on id behind each key are kept in Cloudflare KV.

## Tests

`npm test` runs the unit tests with Node's built-in test runner (no extra packages): the colour maths and the order decision (`src/lib/colour-check.test.ts`) and the stylist's minimum match, distinct interview trousers and rotation (`src/lib/stylist.test.ts`), and the public code's daily limit during judging (`src/lib/budget.test.ts`).

## Run

```
npm install
CLOTHSY_API_KEY=... npm run build && npm start
```

Without `CLOTHSY_API_KEY` a mock provider is used (it returns the person photo unchanged), so the UI can be developed offline. When `CLOSETCAST_ACCESS_CODE` (judges) or `CLOSETCAST_PUBLIC_CODE` (public, capped) is set, new paid renders need one of them.

Deploy to Cloudflare Workers (OpenNext): `npx opennextjs-cloudflare build && npx opennextjs-cloudflare deploy`, with `CLOTHSY_API_KEY`, `CLOSETCAST_ACCESS_CODE` and `CLOSETCAST_PUBLIC_CODE` set by `wrangler secret put` and a KV namespace bound as `CLOSETCAST_KV` (`wrangler.jsonc`).

## Demo images

The demo model and garments are synthetic images used unmodified: Glance VTON Synthetic Pairs (CC BY 4.0) and OpenVTO demo assets (MIT). See [public/demo/CREDITS.md](public/demo/CREDITS.md).

## License

The code is released under the [MIT License](LICENSE). The demo images keep their own licences listed in [public/demo/CREDITS.md](public/demo/CREDITS.md).
