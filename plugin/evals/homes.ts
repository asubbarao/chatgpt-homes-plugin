// The plugin with made-up homes in whatever place is asked for, so that a prompt can be tried anywhere in the country
// without asking a listing site, and gets the same homes every time. The map of the country is the real one.
import { createHash } from "node:crypto";
import { Homes } from "../src/homes.js";
import { database } from "../test/database.js";

const TYPES = ["apartment", "single-family", "townhouse", "condo"], STREETS = ["Alder", "Birch", "Cedar", "Dogwood", "Elm", "Fir"];
// The words a listing site might use for each feature the plugin knows.
const WORDS: Record<string, string> = { pets_allowed: "Pets allowed", in_unit_laundry: "In-unit laundry", air_conditioning: "Air conditioning", balcony_or_patio: "Balcony", hardwood_floors: "Hardwood floors", walk_in_closet: "Walk-in closet", ev_charging: "Electric car charging", furnished: "Furnished" };

const COLUMNS = { home_id: "VARCHAR", page: "VARCHAR", source: "VARCHAR", source_url: "VARCHAR", fetched_at: "TIMESTAMPTZ", status: "VARCHAR", listing_level: "VARCHAR", price_kind: "VARCHAR",
  address: "VARCHAR", city: "VARCHAR", state: "VARCHAR", zip_code: "VARCHAR", latitude: "DOUBLE", longitude: "DOUBLE", bedrooms: "DOUBLE", bedrooms_max: "DOUBLE", price_usd: "INTEGER",
  bathrooms: "DOUBLE", property_type: "VARCHAR", sqft: "INTEGER", year_built: "INTEGER", features: ["VARCHAR"] };

export class MadeUpHomes extends Homes {
  private readonly made = new Map<string, Promise<unknown>>();

  static async create() { return new MadeUpHomes(await database(true)); }

  override search: Homes["search"] = async (where, asked, limit, how) => {
    const key = JSON.stringify([where, asked]);
    if (!this.made.has(key)) this.made.set(key, this.make(where, asked, createHash("md5").update(key).digest("hex").slice(0, 6)));
    await this.made.get(key);
    return Homes.prototype.search.call(this, where, asked, limit, how);
  };

  // Three homes to a ZIP code: one made to fit what was asked, as far as a home like that could cost so little; one that is
  // ordinary; and one that says next to nothing about itself.
  private async make(where: Parameters<Homes["search"]>[0], { must_have = {}, near, nearby = [] }: Parameters<Homes["search"]>[1], id: string) {
    const zips = where.zip_codes ?? (where.zip_code ? [where.zip_code] : null), first = nearby[0];
    const areas = await this.query<{ zip_code: string; city: string; state: string; latitude: number; longitude: number }>(`
      SELECT z.zip_code, coalesce(z.post_city, z.place) AS city, z.state, coalesce(p.latitude + 0.001, z.latitude)::DOUBLE AS latitude, coalesce(p.longitude, z.longitude)::DOUBLE AS longitude
      FROM static_zips z LEFT JOIN (SELECT zip_code, min_by(latitude, name) AS latitude, min_by(longitude, name) AS longitude FROM static_points
        WHERE kind = ?::VARCHAR AND NOT outline AND contains(lower(coalesce(detail, '')), lower(?::VARCHAR)) AND contains(lower(coalesce(name, '')), lower(?::VARCHAR)) GROUP BY zip_code) p USING (zip_code)
      WHERE CASE WHEN ?::VARCHAR IS NOT NULL THEN list_contains(?::JSON::VARCHAR[], z.zip_code) ELSE z.zip_code IN (SELECT zip_code FROM zips_of(?::VARCHAR, ?::VARCHAR)) END
      ORDER BY z.homes.total DESC NULLS LAST, z.zip_code LIMIT 6`,
      [first?.kind ?? null, first?.detail ?? "", first?.name ?? "", zips && "zips", JSON.stringify(zips ?? []), where.city ?? "", where.state]);
    const sale = where.looking_to === "buy", floor = (beds: number) => (sale ? 90_000 + 55_000 * beds : 550 + 300 * beds);
    const homes = areas.flatMap((area, a) => [0, 1, 2].map((n) => {
      const fits = n === 0, beds = fits ? must_have.min_bedrooms ?? must_have.max_bedrooms ?? 2 : 1 + ((a + n) % 4), ordinary = floor(beds) * (1.5 + 0.1 * a);
      const spot = fits && near?.latitude !== undefined && near.longitude !== undefined ? { latitude: near.latitude, longitude: near.longitude } : area;
      return {
        home_id: `made-up:${id}-${a}-${n}`, page: id, source: "rentable", source_url: `https://homes.example/${id}-${a}-${n}`, fetched_at: new Date().toISOString(),
        status: sale ? "for_sale" : "for_rent", listing_level: "unit", price_kind: sale ? "list" : "rent_monthly",
        address: `${100 + 10 * a + n} ${(fits && must_have.street) || `${STREETS[(a + n) % 6]} Street`}`, city: where.zip_codes ? area.city : where.city ?? area.city, state: area.state, zip_code: area.zip_code,
        latitude: spot.latitude + 0.001 * a, longitude: spot.longitude, bedrooms: beds, bedrooms_max: beds,
        price_usd: Math.round(fits && must_have.max_price_usd ? Math.max(floor(beds), must_have.max_price_usd * (0.95 - 0.04 * a)) : ordinary),
        ...(n === 2 ? {} : {
          bathrooms: fits ? must_have.min_bathrooms ?? 1.5 : 1, property_type: (fits && must_have.property_types?.[0]) || TYPES[(a + n) % 4],
          sqft: fits ? must_have.min_sqft ?? must_have.max_sqft ?? 1100 : 700 + 50 * a, year_built: fits ? must_have.min_year_built ?? must_have.max_year_built ?? 1995 : 1960 + 5 * a,
          features: fits ? (must_have.features ?? []).map((f) => WORDS[f] ?? f.replaceAll("_", " ")) : ["Dishwasher"],
        }),
      };
    }));
    if (homes.length) await this.query(`INSERT INTO listings BY NAME SELECT h.* FROM (SELECT unnest(from_json(?::JSON, '[${JSON.stringify(COLUMNS)}]')) AS h)`, [JSON.stringify(homes)]);
  }
}
