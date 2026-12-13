import type { Panorama } from "@/lib/types";

/** Test-only Panorama factory (not imported by production code). */
export function makePanorama(
  id: number,
  lat: number,
  lng: number,
  connections: number[] = [],
): Panorama {
  return {
    id,
    filename: `p${id}.jpg`,
    lat,
    lng,
    heading: 0,
    locationId: null,
    connections,
  };
}
