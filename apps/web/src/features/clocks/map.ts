import { ZONE_POINTS } from "./data/points.gen";
import { canonicalZone, isKnownZone } from "./model";

/**
 * The map's projection, shared with the generated land paths (scripts/gen-clock-data.mjs):
 * equirectangular, cropped to 84°N...60°S, in a 1000 × 400 box. Longitude is time, so zones line
 * up as vertical bands.
 */
export const MAP_WIDTH = 1000;
export const MAP_HEIGHT = 400;
const NORTH = 84;
const SOUTH = -60;

/** Map units for a point: x in 0...1000, y in 0...400. */
export function project(lat: number, lon: number): { x: number; y: number } {
  return {
    x: ((lon + 180) / 360) * MAP_WIDTH,
    y: ((NORTH - lat) / (NORTH - SOUTH)) * MAP_HEIGHT,
  };
}

/** A zone that can be drawn and clicked on the map. */
export interface MapZone {
  zone: string;
  lat: number;
  lon: number;
  x: number;
  y: number;
}

let plottable: MapZone[] | undefined;

/**
 * Zones inside the crop that this browser can show the time for. The Antarctic stations, south
 * of 60°S, are left out; they stay in the dropdown.
 */
export function mapZones(): MapZone[] {
  if (plottable) return plottable;
  plottable = ZONE_POINTS.filter(
    ([zone, lat]) => lat >= SOUTH && lat <= NORTH && isKnownZone(zone),
  ).map(([zone, lat, lon]) => ({ zone, lat, lon, ...project(lat, lon) }));
  return plottable;
}

/** Where a zone is drawn, or null when it is not on the map. */
export function zonePoint(zone: string): MapZone | null {
  const canonical = canonicalZone(zone);
  return mapZones().find((entry) => entry.zone === canonical) ?? null;
}

/** Hit radius in CSS pixels: a fingertip needs more room than a mouse. */
export const HIT_RADIUS = { mouse: 14, touch: 28 } as const;

/** The most zones the chooser offers at once. */
export const NEAREST_LIMIT = 6;

/**
 * Zones within `radius` CSS pixels of a point on a map drawn `width` pixels wide, nearest first,
 * at most `NEAREST_LIMIT`. `x` and `y` are CSS pixels from the map's top left corner.
 */
export function nearestZones(
  x: number,
  y: number,
  width: number,
  radius: number,
  zones: readonly MapZone[] = mapZones(),
): MapZone[] {
  if (width <= 0) return [];
  const scale = width / MAP_WIDTH;
  return zones
    .map((zone) => ({ zone, distance: Math.hypot(zone.x * scale - x, zone.y * scale - y) }))
    .filter((entry) => entry.distance <= radius)
    .sort((a, b) => a.distance - b.distance)
    .slice(0, NEAREST_LIMIT)
    .map((entry) => entry.zone);
}

const DEG = Math.PI / 180;

/**
 * The part of the map in darkness at `at`, as one SVG path in map units. The edge is the sun's
 * terminator: for each longitude the latitude where the sun is on the horizon. The equation of
 * time (at most 4°) is ignored.
 */
export function nightPath(at: number): string {
  const date = new Date(at);
  const startOfYear = Date.UTC(date.getUTCFullYear(), 0, 0);
  const dayOfYear = Math.floor((at - startOfYear) / 86_400_000);
  let declination = -23.44 * Math.cos((2 * Math.PI * (dayOfYear + 10)) / 365);
  // At the equinox the terminator runs pole to pole; keep it off zero to avoid dividing by it.
  if (Math.abs(declination) < 0.5) declination = declination < 0 ? -0.5 : 0.5;
  const utcHours = date.getUTCHours() + date.getUTCMinutes() / 60 + date.getUTCSeconds() / 3600;
  const sunLongitude = -15 * (utcHours - 12);

  const edge: string[] = [];
  for (let lon = -180; lon <= 180; lon += 3) {
    const lat =
      Math.atan(-Math.cos((lon - sunLongitude) * DEG) / Math.tan(declination * DEG)) / DEG;
    const { x, y } = project(lat, lon);
    edge.push(`${x.toFixed(1)} ${y.toFixed(1)}`);
  }
  // With the sun north of the equator the south pole is in darkness, so close along the bottom.
  const closeY = declination > 0 ? MAP_HEIGHT + 10 : -10;
  return `M${edge.join("L")}L${MAP_WIDTH} ${closeY}L0 ${closeY}Z`;
}
