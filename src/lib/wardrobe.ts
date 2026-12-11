// Wardrobe model shared by the client (closet UI, stylist) and the server
// (try-on route). Garment images are either bundled demo files under
// /public/demo or photos the user added (stored in the browser as data URLs).

export type GarmentSlot = "top" | "bottom";

export type Formality = 1 | 2 | 3 | 4 | 5; // 1 = lounge, 5 = formal
export type Warmth = 1 | 2 | 3; // 1 = hot-weather, 3 = cold-weather

export type ColorFamily =
  | "neutral" // black, white, grey, beige
  | "navy"
  | "blue"
  | "brown"
  | "denim"
  | "green"
  | "red"
  | "other";

export interface Garment {
  id: string;
  name: string; // also sent to Clothsy AI as the garment title
  slot: GarmentSlot;
  color: ColorFamily;
  formality: Formality;
  warmth: Warmth;
  image: ImageRef;
  // How many times the user has said they wore it (used to rotate outfits).
  timesWorn?: number;
}

export type ImageRef =
  | { kind: "demo"; file: string } // a file in /public/demo
  | { kind: "data"; dataUrl: string }; // a photo the user added

export function imageSrc(ref: ImageRef): string {
  return ref.kind === "demo" ? `/demo/${ref.file}` : ref.dataUrl;
}

// Two photos of the same synthetic demo model: one in casual boots for casual
// occasions and one in leather shoes for dressier ones, because a try-on changes the top and
// the bottom but keeps the shoes in the photo.
export const DEMO_PERSON: ImageRef = { kind: "demo", file: "person.jpg" };
export const DEMO_PERSON_DRESSY: ImageRef = { kind: "demo", file: "person-dressy.jpg" };

export const DEMO_WARDROBE: Garment[] = [
  {
    id: "demo-oxford",
    name: "Light blue oxford shirt",
    slot: "top",
    color: "blue",
    formality: 4,
    warmth: 2,
    image: { kind: "demo", file: "top-oxford-shirt.jpg" },
  },
  {
    id: "demo-white-shirt",
    name: "White dress shirt",
    slot: "top",
    color: "neutral",
    formality: 4,
    warmth: 2,
    image: { kind: "demo", file: "top-white-shirt.jpg" },
  },
  {
    id: "demo-polo",
    name: "Royal blue long-sleeve polo",
    slot: "top",
    color: "blue",
    formality: 3,
    warmth: 2,
    image: { kind: "demo", file: "top-blue-polo.jpg" },
  },
  {
    id: "demo-black-ls",
    name: "Black long-sleeve crew neck",
    slot: "top",
    color: "neutral",
    formality: 3,
    warmth: 3,
    image: { kind: "demo", file: "top-black-longsleeve.jpg" },
  },
  {
    id: "demo-grey-tee",
    name: "Grey athletic t-shirt",
    slot: "top",
    color: "neutral",
    formality: 1,
    warmth: 1,
    image: { kind: "demo", file: "top-grey-tee.jpg" },
  },
  {
    id: "demo-chinos",
    name: "Brown chino trousers",
    slot: "bottom",
    color: "brown",
    formality: 4,
    warmth: 2,
    image: { kind: "demo", file: "bottom-brown-chinos.jpg" },
  },
  {
    id: "demo-charcoal",
    name: "Charcoal dress trousers",
    slot: "bottom",
    color: "neutral",
    formality: 5,
    warmth: 2,
    image: { kind: "demo", file: "bottom-charcoal-trousers.jpg" },
  },
  {
    id: "demo-navy-trousers",
    name: "Navy dress trousers",
    slot: "bottom",
    color: "navy",
    formality: 4,
    warmth: 2,
    image: { kind: "demo", file: "bottom-navy-trousers.jpg" },
  },
  {
    id: "demo-stone",
    name: "Stone cotton chinos",
    slot: "bottom",
    color: "neutral",
    formality: 3,
    warmth: 2,
    image: { kind: "demo", file: "bottom-stone-chinos.jpg" },
  },
  {
    id: "demo-jeans",
    name: "Dark wash straight jeans",
    slot: "bottom",
    color: "denim",
    formality: 2,
    warmth: 2,
    image: { kind: "demo", file: "bottom-jeans.jpg" },
  },
  {
    id: "demo-joggers",
    name: "Grey jogger sweatpants",
    slot: "bottom",
    color: "neutral",
    formality: 1,
    warmth: 2,
    image: { kind: "demo", file: "bottom-grey-joggers.jpg" },
  },
  {
    id: "demo-shorts",
    name: "Black basketball shorts",
    slot: "bottom",
    color: "neutral",
    formality: 1,
    warmth: 1,
    image: { kind: "demo", file: "bottom-shorts.jpg" },
  },
];

// Only files that really ship in /public/demo may be referenced by name.
export const DEMO_FILES = new Set<string>([
  "person.jpg",
  "person-dressy.jpg",
  ...DEMO_WARDROBE.map((g) => (g.image.kind === "demo" ? g.image.file : "")),
]);
