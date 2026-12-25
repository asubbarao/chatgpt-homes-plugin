// "More like this": what is searched for when the person points at one home. What they asked for before still holds.
import type { Home, Wants } from "../src/homes.js";
import type { LookingTo } from "../src/plan.js";
import * as words from "../src/words.js";

export type Search = { city?: string; state?: string; zip_code?: string; zip_codes?: string[]; looking_to?: LookingTo; marker?: number };
type Must = NonNullable<Wants["must_have"]>;

// Same kind and number of bedrooms, a price within a fifth, three miles around. What the home does not say, or says doubtfully, is left out.
export function similar(h: Home, asked: Partial<Wants> = {}): { search: Search; wants: Partial<Wants> } {
  const { min_price_usd: least, max_price_usd: most, ...must } = asked.must_have ?? {}, priced = h.price_usd !== null && !h.price_note;
  const max = priced ? Math.min(most ?? Infinity, Math.round((h.price_max_usd ?? h.price_usd!) * 1.2)) : most, min = priced
    ? Math.max(least ?? 0, Math.round(h.price_usd! * 0.8)) : least;
  const least_beds = Math.max(must.min_bedrooms ?? 0, h.bedrooms ?? 0); // a building starts at its studios, also when two bedrooms were asked for
  return {
    search: { state: h.state ?? "", looking_to: h.status === "for_rent" ? "rent" : h.status === "for_sale" ? "buy" : "any",
      ...(h.city ? { city: h.city } : { zip_code: h.zip_code ?? undefined }) },
    wants: {
      ...(asked.nice_to_have ? { nice_to_have: asked.nice_to_have } : {}), ...(asked.also_near ? { also_near: asked.also_near } : {}),
        ...(asked.nearby ? { nearby: asked.nearby } : {}), ...(asked.other_wishes ? { other_wishes: asked.other_wishes } : {}),
      must_have: {
        ...must,
        ...(h.bedrooms !== null ? { min_bedrooms: least_beds, max_bedrooms: Math.max(least_beds, h.bedrooms_max ?? h.bedrooms) } : {}),
        ...(min !== undefined && min <= (max ?? Infinity) ? { min_price_usd: min } : {}), ...(max !== undefined ? { max_price_usd: max } : {}),
        // Records know kinds, such as manufactured, that a search cannot ask for.
        ...(h.property_type !== null && Object.hasOwn(words.TYPE, h.property_type) ? { property_types: [h.property_type] as Must["property_types"] } : {}),
      },
      ...(h.latitude !== null && h.longitude !== null ? { near: { label: words.name(h), latitude: h.latitude, longitude: h.longitude, max_miles: 3 } } : {}),
    },
  };
}
