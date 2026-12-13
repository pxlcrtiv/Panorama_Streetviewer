/**
 * Core domain types (see CONTEXT.md glossary).
 *
 * `Panorama` mirrors a row of the `panoramas` table plus its Connection ids.
 * `streetName` is runtime-only (from reverse geocoding); it is not stored.
 */
export interface Panorama {
  id: number;
  filename: string;
  lat: number;
  lng: number;
  heading: number;
  locationId: number | null;
  connections: number[];
  streetName?: string | null;
}

/** A geographic coordinate (degrees). */
export interface LatLng {
  lat: number;
  lng: number;
}

/** The slice of a Panorama the geo/pathfinder modules need. */
export type PanoramaPoint = LatLng & Pick<Panorama, "id">;

/** A Panorama with its Connection target ids (for graph algorithms). */
export type PanoramaWithConnections = PanoramaPoint &
  Pick<Panorama, "connections">;
