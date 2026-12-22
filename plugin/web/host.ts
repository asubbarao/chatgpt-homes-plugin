// What a chat app may tell the view beyond the shared standard, read with care: none of it is certain to be there.

// How much of the bottom of the view the chat app's own message box covers. ChatGPT gives its rectangles in full screen, in the
// view's own pixels; without them, room is left for a box of the usual height.
const USUAL = 140, EDGE = 20;
export function covered(rects: unknown, height: number): number {
  if (!Array.isArray(rects)) return USUAL;
  const low = rects.filter((r): r is { y: number; height: number } => Number.isFinite(r?.y) && Number.isFinite(r?.height) && r.height > 0 && r.y > height / 2 && r.y < height);
  return Math.max(EDGE, ...low.map((r) => Math.ceil(height - r.y) + EDGE));
}

// What the person did, so that a view drawn again shows it again: the numbers on the homes, ticks, map layers, the open home,
// and the search as it stands after giving something up. The homes themselves are not kept; the search brings them.
export type Kept = { v: 1; numbers: string[]; picked: string[]; layers: string[]; all: boolean; open: string | null; gaveUp: string[]; asked: Record<string, unknown> | null };
const texts = (list: unknown) => (Array.isArray(list) ? list.filter((s) => typeof s === "string") : []);
export function kept(state: unknown): Kept | null {
  const s = state as Partial<Kept> | null | undefined;
  if (s?.v !== 1) return null;
  const gaveUp = texts(s.gaveUp), asked = s.asked && typeof s.asked === "object" ? s.asked : null;
  return { v: 1, numbers: texts(s.numbers), picked: texts(s.picked), layers: texts(s.layers), all: s.all === true, open: typeof s.open === "string" ? s.open : null, gaveUp: asked ? gaveUp : [], asked: gaveUp.length ? asked : null };
}
