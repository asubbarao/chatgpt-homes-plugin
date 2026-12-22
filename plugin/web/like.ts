// "More like this": what is searched for when the person points at one home.
import type { Home, Wants } from "../src/homes.js";
import * as words from "../src/words.js";

export type Search = { city?: string; state?: string; zip_code?: string; zip_codes?: string[]; looking_to?: "rent" | "buy" | "any"; marker?: number };
type Must = NonNullable<Wants["must_have"]>;

// Same kind and number of bedrooms, a price within a fifth, three miles around. What the home does not say, or says doubtfully, is left out.
export function similar(h: Home): { search: Search; wants: Partial<Wants> } {
  return {
    search: { state: h.state ?? "", looking_to: h.status === "for_rent" ? "rent" : h.status === "for_sale" ? "buy" : "any", ...(h.city ? { city: h.city } : { zip_code: h.zip_code ?? undefined }) },
    wants: {
      must_have: {
        ...(h.bedrooms !== null ? { min_bedrooms: h.bedrooms, max_bedrooms: h.bedrooms_max ?? h.bedrooms } : {}),
        ...(h.price_usd !== null && !h.price_note ? { min_price_usd: Math.round(h.price_usd * 0.8), max_price_usd: Math.round((h.price_max_usd ?? h.price_usd) * 1.2) } : {}),
        // Records know kinds, such as manufactured, that a search cannot ask for.
        ...(h.property_type !== null && Object.hasOwn(words.TYPE, h.property_type) ? { property_types: [h.property_type] as Must["property_types"] } : {}),
      },
      ...(h.latitude !== null && h.longitude !== null ? { near: { label: words.name(h), latitude: h.latitude, longitude: h.longitude, max_miles: 3 } } : {}),
    },
  };
}
