// Listing text comes from other sites, so it only ever goes in as text, never as HTML.
export type Child = Node | string | null | undefined | false;
export function el<K extends keyof HTMLElementTagNameMap>(tag: K, className = "", ...children: Child[]): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (className) node.className = className;
  node.append(...children.filter((c): c is Node | string => c !== null && c !== undefined && c !== false && c !== ""));
  return node;
}
export function button(className: string, onClick: () => void, ...children: Child[]) {
  const node = el("button", className, ...children);
  node.type = "button";
  node.addEventListener("click", onClick);
  return node;
}
export const label = <T extends Element>(node: T, text: string) => { node.setAttribute("aria-label", text); return node; };
export const hidden = (text: string) => el("span", "sr", text);

// How wide words come out in the font they are drawn in, which is another on each device and may be given by ChatGPT: `rem` is their size.
// Letters are measured in the page itself, each once, and added up. A canvas is not asked: it need not draw a font as the page does.
const ruler = el("span"), rulers = el("div", "rulers", ruler), widths = new Map<string, number>();
rulers.setAttribute("aria-hidden", "true");
export function wide(text: string, rem: number, weight = 400) {
  let sum = 0;
  for (const letter of text) {
    const key = `${rem} ${weight} ${letter}`;
    let one = widths.get(key);
    if (one === undefined) {
      if (!rulers.isConnected) document.body.append(rulers);
      ruler.style.fontSize = `${rem}rem`;
      ruler.style.fontWeight = String(weight);
      ruler.textContent = letter;
      one = ruler.getBoundingClientRect().width;
      if (one) widths.set(key, one); // a card that is off the page has no size
    }
    sum += one;
  }
  return sum;
}
// Tells when words come out wider or narrower than before: another font, one that came late, or larger letters.
export function onLetters(changed: () => void) {
  const sample = el("span", "", ...[400, 500, 600]
    .map((weight) => { const b = el("b", "", "Homes 0123456789"); b.style.fontWeight = String(weight); return b; }));
  rulers.append(sample); // in each weight that is measured, as each can come in a file of its own
  document.body.append(rulers);
  let was = sample.getBoundingClientRect().width;
  new ResizeObserver(() => {
    const now = sample.getBoundingClientRect().width;
    if (!now || now === was) return;
    was = now;
    widths.clear();
    changed();
  }).observe(sample);
}

const PATH = {
  met: "M6 12.6l4.1 4.1L18.2 7.7", missed: "M7 7l10 10M17 7L7 17", not_known: "M8.9 9.1a3.1 3.1 0 1 1 4.4 2.9c-.9.5-1.3 1.1-1.3 2M12 17.5v.01",
  heart: "M12 20C7 16.3 4 13.2 4 9.4A4.4 4.4 0 0 1 12 7a4.4 4.4 0 0 1 8 2.4c0 3.8-3 6.9-8 10.6z",
  search: "M10.5 17a6.5 6.5 0 1 0 0-13 6.5 6.5 0 0 0 0 13M20 20l-4.8-4.8",
  close: "M6 6l12 12M18 6L6 18", back: "M14 6l-6 6 6 6", next: "M10 6l6 6-6 6", down: "M6 10l6 6 6-6", home: "M4 11l8-7 8 7M6 9.5V20h12V9.5",
    plus: "M12 5v14M5 12h14", minus: "M5 12h14", warn: "M12 8v5M12 16.5v.01M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18", spin: "M12 4a8 8 0 1 1-8 8",
  train_station: "M7 5h10a2 2 0 0 1 2 2v7a3 3 0 0 1-3 3H8a3 3 0 0 1-3-3V7a2 2 0 0 1 2-2zM5 11h14M9 17l-2 3M15 17l2 3M9 14h.01M15 14h.01",
    park: "M12 21v-6M12 3l5 6h-3l4 6H6l4-6H7z",
  restaurant: "M7 3v8M5 3v5a2 2 0 0 0 4 0V3M7 11v10M16 3c-2 1-3 4-3 7h3v11",
    coffee_shop: "M5 9h11v5a5 5 0 0 1-5 5h-1a5 5 0 0 1-5-5zM16 10h2a2 2 0 0 1 0 5h-2M8 3v3M12 3v3",
    library: "M4 5h6a2 2 0 0 1 2 2v13a2 2 0 0 0-2-2H4zM20 5h-6a2 2 0 0 0-2 2v13a2 2 0 0 1 2-2h6z",
  museum: "M4 9l8-5 8 5zM6 9v9M10 9v9M14 9v9M18 9v9M4 20h16", movie_theater: "M4 6h16v12H4zM8 6v12M16 6v12M4 12h4M16 12h4",
    live_venue: "M9 18V6l10-2v12M9 18a2.5 2.5 0 1 1-2.5-2.5H9M19 16a2.5 2.5 0 1 1-2.5-2.5H19", farmers_market: "M4 10l2-6h12l2 6zM5 10v10h14V10M9 20v-6h6v6",
    pharmacy: "M9 4h6v5h5v6h-5v5H9v-5H4V9h5z",
  grocery: "M4 5h2l2 10h9l2-7H7M10 19h.01M16 19h.01", school: "M12 5l9 4-9 4-9-4zM7 11v5c3 2 7 2 10 0v-5",
    place: "M12 21c4-4.5 6-7.8 6-11a6 6 0 1 0-12 0c0 3.2 2 6.5 6 11zM12 12.2a2.2 2.2 0 1 0 0-4.4 2.2 2.2 0 0 0 0 4.4",
} as const;
export type Icon = keyof typeof PATH;
const SAME: Record<string, Icon> = { small_grocery: "grocery", college: "school", nature_reserve: "park", playground: "park", dog_park: "park",
  bus_stop: "train_station", bar: "restaurant", urgent_care: "pharmacy", emergency_room: "pharmacy", hospital: "pharmacy", daycare: "school",
  hiking_trail: "park" };
export const iconOf = (kind: string): Icon => (kind in PATH ? kind as Icon : SAME[kind] ?? "place");
// A kind of place as a filled dot, in the colour of what it is for.
const TONE: Record<string, string> = { train_station: "train", park: "park", playground: "park", grocery: "shop", farmers_market: "shop", pharmacy: "shop",
  library: "school", school: "school", museum: "school" };
export const dot = (kind: string) => el("i", `dot ${TONE[kind] ?? "food"}`, icon(iconOf(kind), 14));
export function icon(name: Icon, size = 18, className = "") {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg"), path = document.createElementNS("http://www.w3.org/2000/svg", "path");
  for (const [key, value] of Object.entries(
    { viewBox: "0 0 24 24", width: size, height: size, "aria-hidden": "true", class: `icon ${className}` })) svg.setAttribute(key, String(value));
  path.setAttribute("d", PATH[name]);
  svg.append(path);
  return svg;
}
