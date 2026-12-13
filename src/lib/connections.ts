/**
 * Auto-connection calculation (legacy `calculateConnections` in viewer.js,
 * extracted as a pure function).
 *
 * Rules per Panorama:
 *  1. Always connect to the closest neighbour within `maxDistanceM`.
 *  2. Additionally connect to neighbours whose bearing differs by at least
 *     `angleThresholdDeg` from every connection already chosen.
 * Panoramas with invalid coordinates get no connections, and are never
 * chosen as neighbours. Self is skipped by id: ids are database primary
 * keys, hence unique. Finite out-of-range coordinates are rejected too
 * (legacy checked `isFinite` only).
 */
import {
  haversineDistanceMeters,
  initialBearingDegrees,
  isValidLatLng,
  smallestAngleDifferenceDegrees,
} from "@/lib/geo";
import type { PanoramaPoint } from "@/lib/types";

export const MAX_CONNECTION_DISTANCE_M = 50;
export const ANGLE_DIFFERENCE_THRESHOLD_DEG = 90;

export interface AutoConnectionOptions {
  maxDistanceM?: number;
  angleThresholdDeg?: number;
}

interface Neighbour {
  pano: PanoramaPoint;
  distance: number;
}

export function computeAutoConnections(
  panoramas: readonly PanoramaPoint[],
  options: AutoConnectionOptions = {},
): Map<number, number[]> {
  const maxDistanceM = options.maxDistanceM ?? MAX_CONNECTION_DISTANCE_M;
  const angleThresholdDeg =
    options.angleThresholdDeg ?? ANGLE_DIFFERENCE_THRESHOLD_DEG;

  const result = new Map<number, number[]>();
  const valid = panoramas.filter((p) => isValidLatLng(p));

  for (const pano of panoramas) {
    if (!isValidLatLng(pano)) {
      result.set(pano.id, []);
      continue;
    }

    const nearby: Neighbour[] = [];
    for (const other of valid) {
      if (other.id === pano.id) continue;
      const distance = haversineDistanceMeters(pano, other);
      if (Number.isFinite(distance) && distance <= maxDistanceM) {
        nearby.push({ pano: other, distance });
      }
    }
    // Stable sort: equal distances keep input order (legacy behaviour).
    nearby.sort((a, b) => a.distance - b.distance);

    const connections: number[] = [];
    const chosenBearings: number[] = [];

    for (const neighbour of nearby) {
      const bearing = initialBearingDegrees(pano, neighbour.pano);
      if (!Number.isFinite(bearing)) continue;
      const isClosest = connections.length === 0;
      const isAngularlyUnique = chosenBearings.every(
        (existing) =>
          smallestAngleDifferenceDegrees(bearing, existing) >=
          angleThresholdDeg,
      );
      if (isClosest || isAngularlyUnique) {
        connections.push(neighbour.pano.id);
        chosenBearings.push(bearing);
      }
    }

    result.set(pano.id, connections);
  }

  return result;
}
