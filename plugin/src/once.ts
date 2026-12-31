// What was asked once is kept while the server runs, up to a number of answers; the oldest go first. A failure is not kept.
export function once<T>(kept: Map<string, Promise<T>>, key: string, most: number, ask: () => Promise<T>): Promise<T> {
  const held = kept.get(key);
  if (held) return held;
  const asked = ask();
  kept.set(key, asked);
  asked.catch(() => { if (kept.get(key) === asked) kept.delete(key); });
  for (const old of [...kept.keys()].slice(0, -most)) kept.delete(old);
  return asked;
}
