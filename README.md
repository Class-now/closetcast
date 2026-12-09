# ClosetCast

A "wear what you already own" stylist for the HackTheFashion Global'26 **Styling & Wardrobe** track.

You photograph the clothes already in your closet once. For an upcoming occasion (an interview, an office day, a wedding, the gym), ClosetCast picks three distinct outfits only from your own wardrobe and renders each one on your photo with the Clothsy AI try-on API, top and bottom in two passes, so you can compare the three looks side by side before getting dressed.

## What it does

1. **Your photo** — a full-length photo of an adult (or the bundled synthetic demo model), with an explicit consent checkbox. Nothing is rendered until it is ticked.
2. **Your closet** — add garments from your phone (photo, name, top/bottom, colour family, dress level, warmth). The closet is stored in your browser only. Photos are shrunk to about 1600 px JPEG before upload, as the API guide recommends.
3. **Occasion and weather** — the stylist scores every top × bottom combination for dress level, colour harmony, season and how recently each piece was worn, explains each pick, and keeps the three looks visibly different.
4. **Compare three looks** — each look is rendered on your photo; you see the latency of each pass, an on-screen "AI-generated preview" label, and a link to the original image file (which keeps Clothsy AI's XMP AI label). "I wore this" feeds back into the rotation.

## How it uses the Clothsy AI API

All calls are server-side (`src/lib/tryon.ts`); the key is read only from `CLOTHSY_API_KEY`.

- `POST /images` — the person photo and garment photos are uploaded once and their `img_…` ids are reused for 24 h instead of re-uploading for every pass.
- `POST /tryons` + `GET /tryons/{id}` — the server starts each pass and answers at once; the browser polls `GET /api/tryon/{id}` every 2.5 s with live progress and a 3-minute give-up, as the API guide recommends for storefronts. Server calls retry on `429`/`5xx`, honouring `Retry-After`.
- **Two-pass outfit** — the top is rendered on the person, then the `resultUrl` of that pass is the `personImageUrl` of the bottom pass, so the whole outfit appears on one photo.
- **Idempotency** — the `Idempotency-Key` is a hash of (person photo, garment photo, slot; for the bottom pass, the id of the top pass), so a retried or repeated look returns the earlier try-on instead of charging another credit, even after a server restart. Measured on the live site: a repeated look came back in 7 s with 0 credits, a new look took 36 s + 59 s and 2 credits.
- `title` — each garment's name is sent so the engine knows what kind of garment it is placing.
- `GET /account` — remaining credits are shown in the header.
- **AI content label** — every result is labelled on screen, the API's own XMP label is preserved by linking to the original file, and failures show the API's refund message.

## Live demo

https://closetcast.shotaro-takakura.workers.dev — new renders need the demo access code given in the submission's testing instructions (the public site shares one 100-credit key).

## Run

```
npm install
CLOTHSY_API_KEY=... npm run build && npm start
```

Without `CLOTHSY_API_KEY` a mock provider is used (it returns the person photo unchanged), so the UI can be developed offline. `CLOSETCAST_ACCESS_CODE`, if set, is required for new paid renders.

Deploy to Cloudflare Workers (OpenNext): `npx opennextjs-cloudflare build && npx opennextjs-cloudflare deploy`, with `CLOTHSY_API_KEY` and `CLOSETCAST_ACCESS_CODE` set by `wrangler secret put`.

## Demo images

The demo model and garments are synthetic images used unmodified: Glance VTON Synthetic Pairs (CC BY 4.0) and OpenVTO demo assets (MIT). See [public/demo/CREDITS.md](public/demo/CREDITS.md).

## License

The code is released under the [MIT License](LICENSE). The demo images keep their own licences listed in [public/demo/CREDITS.md](public/demo/CREDITS.md).
