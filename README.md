# ClosetCast

A "wear what you already own" stylist for the HackTheFashion Global'26 Styling & Wardrobe track.

You photograph the clothes already in your closet once. For an upcoming event (an interview, a trip, a wedding), ClosetCast picks three outfits only from your own wardrobe and renders each one on your photo with the Clothsy AI try-on API, top and bottom in two passes, so you can compare them before getting dressed.

## Status

Foundation only (before the submission period starts on Dec 8, 2026): Next.js app, try-on provider boundary and a mock provider. The Clothsy AI provider, wardrobe, outfit agent and comparison view are built during the submission period.

## Run

```
npm install
npm run dev
```

The try-on key is read only on the server from `CLOTHSY_API_KEY`. Without it, the mock provider is used.
