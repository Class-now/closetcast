// Unit tests for the public code's daily limit. Run with `npm test`.
import { test } from "node:test";
import assert from "node:assert/strict";
import { PUBLIC_DAILY_PASSES_JUDGING, PUBLIC_DAILY_PASSES_NORMAL, publicDailyPasses } from "./budget.ts";

test("the public code gets the normal daily limit before and after judging", () => {
  assert.equal(publicDailyPasses(new Date("2026-12-20T12:00:00Z")), PUBLIC_DAILY_PASSES_NORMAL);
  assert.equal(publicDailyPasses(new Date("2026-12-31T21:59:59Z")), PUBLIC_DAILY_PASSES_NORMAL);
  assert.equal(publicDailyPasses(new Date("2027-01-09T00:00:00Z")), PUBLIC_DAILY_PASSES_NORMAL);
});

test("the public code gets the higher limit from the close of submissions to January 8", () => {
  assert.equal(publicDailyPasses(new Date("2026-12-31T22:00:00Z")), PUBLIC_DAILY_PASSES_JUDGING);
  assert.equal(publicDailyPasses(new Date("2027-01-04T09:00:00Z")), PUBLIC_DAILY_PASSES_JUDGING);
  assert.equal(publicDailyPasses(new Date("2027-01-08T23:59:59Z")), PUBLIC_DAILY_PASSES_JUDGING);
  assert.ok(PUBLIC_DAILY_PASSES_JUDGING > PUBLIC_DAILY_PASSES_NORMAL);
});
