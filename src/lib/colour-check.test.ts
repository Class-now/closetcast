// Unit tests for the colour check. Run with `npm test` (node:test, no extra packages).
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  boxPixels,
  CHEST,
  chooseOrder,
  deltaE,
  meanLabOfPixels,
  needsReorder,
  srgbToLab,
  VISIBLE_SHIFT,
} from "./colour-check.ts";

// RGBA pixel data filled with one colour.
const solid = (r: number, g: number, b: number, n = 16) => {
  const d = new Uint8ClampedArray(n * 4);
  for (let i = 0; i < d.length; i += 4) d.set([r, g, b, 255], i);
  return d;
};

test("sRGB to Lab matches reference values", () => {
  const white = srgbToLab(255, 255, 255);
  assert.ok(Math.abs(white[0] - 100) < 0.05 && Math.abs(white[1]) < 0.05 && Math.abs(white[2]) < 0.05);
  const black = srgbToLab(0, 0, 0);
  assert.ok(Math.abs(black[0]) < 0.01);
  // Pure red is about L 53.2, a 80.1, b 67.2 (D65).
  const red = srgbToLab(255, 0, 0);
  assert.ok(Math.abs(red[0] - 53.24) < 0.1 && Math.abs(red[1] - 80.09) < 0.2 && Math.abs(red[2] - 67.2) < 0.2);
});

test("ΔE is 0 for the same colour and symmetric", () => {
  const a = meanLabOfPixels(solid(30, 70, 160));
  const b = meanLabOfPixels(solid(90, 90, 95));
  assert.equal(deltaE(a, a), 0);
  assert.equal(deltaE(a, b), deltaE(b, a));
});

test("a royal blue top turning grey is a visible shift; a slight shading change is not", () => {
  const blue = meanLabOfPixels(solid(35, 75, 170));
  const grey = meanLabOfPixels(solid(95, 95, 100));
  const shaded = meanLabOfPixels(solid(33, 72, 165));
  assert.ok(deltaE(blue, grey) > VISIBLE_SHIFT, `blue→grey ΔE ${deltaE(blue, grey)}`);
  assert.ok(deltaE(blue, shaded) < 3, `blue→shaded ΔE ${deltaE(blue, shaded)}`);
});

test("mean colour averages the pixels of the region", () => {
  const half = new Uint8ClampedArray([0, 0, 0, 255, 255, 255, 255, 255]);
  const mid = srgbToLab(127.5, 127.5, 127.5);
  assert.ok(deltaE(meanLabOfPixels(half), mid) < 0.05);
});

test("chest box maps to pixels inside the image", () => {
  const [x, y, w, h] = boxPixels(CHEST, 96, 128);
  assert.deepEqual([x, y], [40, 28]);
  assert.ok(w > 0 && h > 0 && x + w <= 96 && y + h <= 128);
});

test("the order is only changed when the first garment shifted visibly and the re-render kept colours better", () => {
  assert.equal(needsReorder(0.7), false);
  assert.equal(needsReorder(43.8), true);
  assert.equal(needsReorder(13.6), true); // light blue oxford came back almost white
  assert.equal(chooseOrder(0.7), "top-first");
  assert.equal(chooseOrder(43.8, 0.5), "bottom-first");
  assert.equal(chooseOrder(20, 30), "top-first"); // the re-render was worse
  assert.equal(chooseOrder(43.8), "top-first"); // the re-render did not finish
});
