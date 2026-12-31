// What lies on what on the map of homes, in a browser: test/map_marks.ts draws the scene and counts.
import { expect, test } from "vitest";
import { browser_is_here, changes_of_the_counts, counts_on_the_map } from "./map_marks.js";

// 2026-12-30, a bet of the slow loop (loop/ledger.jsonl, 2026-12-30-repeats-1): counts lay on the name of the place asked for, on the miles of a
// circle and under the buttons, 126 times on these 72 screens. placeRest() now has the list of what stands still that the prices have, and the
// buttons as the page draws them; a count that finds no room near by looks further, and never leaves the map. No count is hidden to pass this:
// they stand for as many homes as before.
test.skipIf(!browser_is_here)("no count of homes lies on the place asked for, the miles on a circle or a button", async () => {
  const found = await counts_on_the_map();
  expect(found.homes).toBeGreaterThanOrEqual(6276);
  expect(found.marks).toBeGreaterThan(500);
  expect(found).toMatchObject({ on_something: 0, on_a_home: 0, on_each_other: 0 });
  expect(found.off_the_map).toBeLessThanOrEqual(11);
}, 90_000);

// Found by the reader of the change above: the open panel was taken for a button, so its counts were pushed up to 160 pixels away, one of them
// onto a home, and stayed there when it closed.
test.skipIf(!browser_is_here)("with \"Near a place\" open the counts stand where they stand with it closed", async () => {
  for (const arrow of [false, true]) expect(await counts_on_the_map(true, arrow), `arrow: ${arrow}`).toEqual(await counts_on_the_map(false, arrow));
}, 240_000);

// 2026-12-31: the test above allowed two counts on each other, and that held only in the letters of one machine. In DejaVu Sans, which GitHub's has,
// 16 lay on each other. A count that finds no free spot now joins its nearest neighbour, so there are none in any letters, and as many homes.
// review: allow with the button as the page draws it, no more counts of homes lie on each other than before: the same numbers and none on each other, in four fonts.
test.skipIf(!browser_is_here)("no count of homes lies on another with the button as the page draws it, whatever the letters", async () => {
  for (const font of [undefined, "DejaVu Sans", "Liberation Sans", "Carlito"]) {
    const found = await counts_on_the_map(false, true, font);
    expect(found, font).toMatchObject({ on_something: 0, on_a_home: 0, on_each_other: 0 });
    expect(found.homes, font).toBeGreaterThanOrEqual(6276);
    expect(found.off_the_map, font).toBeLessThanOrEqual(11);
  }
}, 240_000);

// Found by the reader of the change above, whose first version joined counts for good, and under the finger too: 75 times in 192 drags.
test.skipIf(!browser_is_here)("no count changes while the map is dragged, and those that joined come apart again where there is room", async () => {
  const { at_rest_far_off, ...found } = await changes_of_the_counts();
  expect(at_rest_far_off, "nothing joined, so this says nothing").toBeGreaterThan(5);
  expect(found).toEqual({ drags: 72, under_the_finger: 0, back_at_the_start: 0, out_of_order: 0 });
}, 60_000);
