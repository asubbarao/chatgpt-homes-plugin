// The street map library, three quarters of the page. It is a script of its own that runs after the list has been drawn, and
// says so when it is there (web/map.ts waits for it).
import { AttributionControl, Map as StreetMap } from "maplibre-gl";

export type Streets = { StreetMap: typeof StreetMap; AttributionControl: typeof AttributionControl };
Object.assign(globalThis, { streets: { StreetMap, AttributionControl } satisfies Streets });
dispatchEvent(new Event("streets"));
