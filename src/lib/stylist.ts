// The stylist picks three distinct outfits for an occasion using only the
// garments the user already owns. It is deterministic and explains each pick,
// so the user can see why an outfit was chosen before spending try-on credits.

import type { ColorFamily, Garment } from "./wardrobe";

export type OccasionId =
  | "interview"
  | "office"
  | "dinner"
  | "wedding-guest"
  | "weekend"
  | "gym";

export type Weather = "hot" | "mild" | "cold";

export interface Occasion {
  id: OccasionId;
  label: string;
  // Ideal formality of the whole outfit (average of top and bottom).
  formality: number;
  // How far an outfit may drift from the ideal before it is excluded.
  tolerance: number;
}

export const OCCASIONS: Occasion[] = [
  { id: "interview", label: "Job interview", formality: 4.2, tolerance: 1.2 },
  { id: "office", label: "Office day", formality: 3.5, tolerance: 1.3 },
  { id: "dinner", label: "Dinner date", formality: 3.2, tolerance: 1.4 },
  { id: "wedding-guest", label: "Wedding guest", formality: 4.5, tolerance: 1.3 },
  { id: "weekend", label: "Weekend errands", formality: 2.0, tolerance: 1.5 },
  { id: "gym", label: "Gym / run", formality: 1.0, tolerance: 1.0 },
];

export interface OutfitPick {
  top: Garment;
  bottom: Garment;
  score: number;
  reasons: string[];
}

// A pick below this match is not shown: a weak third look ("slightly more
// relaxed than usual") is worse advice than two strong ones.
export const MIN_SCORE = 0.7;

const WEATHER_WARMTH: Record<Weather, number> = { hot: 1, mild: 2, cold: 3 };

// Pairs that read as one intentional look. Neutral goes with everything.
function colorHarmony(a: ColorFamily, b: ColorFamily): { score: number; note: string } {
  if (a === "neutral" || b === "neutral")
    return { score: 1, note: "a neutral anchors the colours" };
  const pair = [a, b].sort().join("+");
  const good: Record<string, string> = {
    "blue+brown": "blue and brown is a classic smart-casual pairing",
    "brown+navy": "navy and brown is a classic smart-casual pairing",
    "blue+denim": "blue on denim keeps one calm colour story",
    "denim+navy": "navy on denim keeps one calm colour story",
    "brown+green": "earth tones sit together",
  };
  if (good[pair]) return { score: 0.9, note: good[pair] };
  if (a === b) return { score: 0.4, note: "same colour top and bottom looks flat" };
  return { score: 0.6, note: "colours are compatible" };
}

export function pickOutfits(
  wardrobe: Garment[],
  occasionId: OccasionId,
  weather: Weather,
  count = 3,
): OutfitPick[] {
  const occasion = OCCASIONS.find((o) => o.id === occasionId) ?? OCCASIONS[0];
  const tops = wardrobe.filter((g) => g.slot === "top");
  const bottoms = wardrobe.filter((g) => g.slot === "bottom");
  const targetWarmth = WEATHER_WARMTH[weather];

  const candidates: OutfitPick[] = [];
  for (const top of tops) {
    for (const bottom of bottoms) {
      const formality = (top.formality + bottom.formality) / 2;
      const drift = Math.abs(formality - occasion.formality);
      if (drift > occasion.tolerance + 1e-9) continue;
      // A big formality gap between pieces (oxford with gym shorts) is a clash.
      const gap = Math.abs(top.formality - bottom.formality);
      if (gap >= 3) continue;

      const reasons: string[] = [];
      const fit = 1 - drift / (occasion.tolerance + 0.01);
      reasons.push(
        drift < 0.5
          ? `right level of dress for ${occasion.label.toLowerCase()}`
          : formality > occasion.formality
            ? "slightly dressier than needed"
            : "slightly more relaxed than usual",
      );

      const color = colorHarmony(top.color, bottom.color);
      reasons.push(color.note);

      const warmth = (top.warmth + bottom.warmth) / 2;
      const warmthFit = 1 - Math.min(1, Math.abs(warmth - targetWarmth) / 2);
      if (warmthFit < 0.6)
        reasons.push(weather === "hot" ? "may be warm for hot weather" : "may be light for cold weather");

      // Rotate: prefer pieces that have been worn less.
      const worn = (top.timesWorn ?? 0) + (bottom.timesWorn ?? 0);
      const freshness = 1 / (1 + worn * 0.25);
      if (worn === 0) reasons.push("neither piece has been worn recently");

      // A heavy long-sleeve over shorts reads as two different seasons.
      const seasonClash = Math.abs(top.warmth - bottom.warmth) >= 2;
      if (seasonClash) reasons.push("mixes a warm top with hot-weather bottoms");

      const score =
        0.45 * fit +
        0.25 * color.score +
        0.2 * warmthFit +
        0.1 * freshness -
        (gap >= 2 ? 0.1 : 0) -
        (seasonClash ? 0.2 : 0);
      const rounded = Math.round(score * 100) / 100;
      if (rounded < MIN_SCORE) continue;
      candidates.push({ top, bottom, score: rounded, reasons });
    }
  }

  candidates.sort((a, b) => b.score - a.score);

  // Keep the three picks visibly different. First try picks that share no top
  // and no bottom; then allow a piece twice; small closets finally fill with
  // the next best even if pieces repeat. Only picks at or above MIN_SCORE are
  // candidates, so an occasion the closet cannot dress well gets fewer looks.
  const picks: OutfitPick[] = [];
  const used = new Map<string, number>();
  const take = (c: OutfitPick) => {
    picks.push(c);
    used.set(c.top.id, (used.get(c.top.id) ?? 0) + 1);
    used.set(c.bottom.id, (used.get(c.bottom.id) ?? 0) + 1);
  };
  for (const maxUse of [1, 2]) {
    for (const c of candidates) {
      if (picks.length >= count) break;
      if (picks.includes(c)) continue;
      const t = used.get(c.top.id) ?? 0;
      const b = used.get(c.bottom.id) ?? 0;
      if (t >= maxUse || b >= maxUse) continue;
      if (t >= 1 && b >= 1) continue; // each new pick brings at least one new piece
      take(c);
    }
  }
  for (const c of candidates) {
    if (picks.length >= count) break;
    if (!picks.includes(c)) take(c);
  }
  picks.sort((a, b) => b.score - a.score);
  return picks;
}
