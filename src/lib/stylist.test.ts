// Unit tests for the occasion stylist. Run with `npm test`.
import { test } from "node:test";
import assert from "node:assert/strict";
import { MIN_SCORE, OCCASIONS, pickOutfits } from "./stylist.ts";
import { DEMO_WARDROBE, type Garment } from "./wardrobe.ts";

test("every pick for every occasion and weather meets the minimum match", () => {
  for (const o of OCCASIONS)
    for (const w of ["hot", "mild", "cold"] as const)
      for (const p of pickOutfits(DEMO_WARDROBE, o.id, w))
        assert.ok(p.score >= MIN_SCORE, `${o.id}/${w}: ${p.top.id}+${p.bottom.id} ${p.score}`);
});

test("the job-interview picks use three different trousers", () => {
  const picks = pickOutfits(DEMO_WARDROBE, "interview", "mild");
  assert.equal(picks.length, 3);
  assert.equal(new Set(picks.map((p) => p.bottom.id)).size, 3);
  assert.ok(picks.every((p) => p.bottom.formality >= 4), "no casual trousers for an interview");
});

test("picks are sorted by match and never repeat the same outfit", () => {
  for (const o of OCCASIONS) {
    const picks = pickOutfits(DEMO_WARDROBE, o.id, "mild");
    const keys = picks.map((p) => `${p.top.id}+${p.bottom.id}`);
    assert.equal(new Set(keys).size, keys.length);
    for (let i = 1; i < picks.length; i++) assert.ok(picks[i - 1].score >= picks[i].score);
  }
});

test("a closet that cannot dress the occasion well gets fewer looks, not weak ones", () => {
  const gymOnly: Garment[] = DEMO_WARDROBE.filter((g) => g.formality <= 1);
  assert.equal(pickOutfits(gymOnly, "interview", "mild").length, 0);
});

test("wearing a piece moves it down the rotation", () => {
  const before = pickOutfits(DEMO_WARDROBE, "office", "mild");
  const first = before[0];
  const worn = DEMO_WARDROBE.map((g) =>
    g.id === first.top.id || g.id === first.bottom.id ? { ...g, timesWorn: 4 } : g,
  );
  const after = pickOutfits(worn, "office", "mild");
  const again = after.find((p) => p.top.id === first.top.id && p.bottom.id === first.bottom.id);
  assert.ok(!again || again.score < first.score);
});
