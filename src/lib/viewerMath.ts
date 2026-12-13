/**
 * Pure viewer math: pointer dragging, FOV clamp, double-click spatial
 * navigation, and directional-arrow grouping.
 *
 * Extracted from legacy viewer.js (`onDocumentMouseMove`,
 * `findPanoramaInViewDirectionByClick`, `updateOnScreenDirectionalArrows`)
 * with its bugs fixed: the legacy skip-clamp referenced an undefined
 * variable (`eligiblePanibable`) and crashed when the requested skip
 * exceeded the eligible list.
 */
import {
  cardinalDirection,
  haversineDistanceMeters,
  initialBearingDegrees,
  isValidLatLng,
  smallestAngleDifferenceDegrees,
  normalizeDegrees,
  type Cardinal8,
} from "@/lib/geo";
import type { PanoramaPoint } from "@/lib/types";

export const LAT_LIMIT_DEG = 85;
export const FOV_MIN_DEG = 30;
export const FOV_MAX_DEG = 90;
export const DRAG_SENSITIVITY = 0.1;

export interface ViewAngles {
  lon: number;
  lat: number;
}

export function clampLat(lat: number): number {
  return Math.max(-LAT_LIMIT_DEG, Math.min(LAT_LIMIT_DEG, lat));
}

export function clampFov(fov: number): number {
  return Math.max(FOV_MIN_DEG, Math.min(FOV_MAX_DEG, fov));
}

/**
 * Apply a pointer drag delta to view angles (legacy formula):
 * `lon` decreases as the pointer moves right, `lat` increases downwards.
 */
export function applyDrag(
  start: ViewAngles,
  delta: { dx: number; dy: number },
  sensitivity: number = DRAG_SENSITIVITY,
): ViewAngles {
  return {
    lon: normalizeDegrees(start.lon - delta.dx * sensitivity),
    lat: clampLat(start.lat + delta.dy * sensitivity),
  };
}

/** Signed smallest turn from `currentLon` to `targetBearing`, in [-180, 180). */
export function signedRelativeBearing(
  targetBearing: number,
  currentLon: number,
): number {
  return ((targetBearing - currentLon + 540) % 360) - 180;
}

/**
 * Legacy double-click zones: clicking near the top of the screen targets
 * the 5th panorama in view, the middle the 3rd, the bottom the 1st.
 */
export function skipLevelForClickY(clickYRatio: number): number {
  const y = Math.min(1, Math.max(0, clickYRatio));
  if (y < 0.3) return 5;
  if (y < 0.6) return 3;
  return 1;
}

export interface DirectionalConnection {
  panoramaId: number;
  bearing: number;
  distance: number;
}

/** Keep only the closest connection per 8-point cardinal direction. */
export function closestByCardinal(
  connections: readonly DirectionalConnection[],
): Map<Cardinal8, DirectionalConnection> {
  const byDirection = new Map<Cardinal8, DirectionalConnection>();
  for (const connection of connections) {
    const direction = cardinalDirection(connection.bearing);
    if (!direction) continue;
    const existing = byDirection.get(direction);
    if (!existing || connection.distance < existing.distance) {
      byDirection.set(direction, connection);
    }
  }
  return byDirection;
}

export interface ViewTargetSearch {
  panoramas: readonly PanoramaPoint[];
  currentPanorama: PanoramaPoint;
  lon: number;
  clickYRatio: number;
  /** Legacy search window: ±90° of view direction, up to 150 m away. */
  maxBearingDiffDeg?: number;
  maxDistanceM?: number;
}

export interface ViewTargetHit {
  panorama: PanoramaPoint;
  /** 1-based position in the eligible list actually selected. */
  skipLevel: number;
  distance: number;
  bearingDiffDeg: number;
}

/**
 * Find the panorama a double-click in the current view direction should
 * navigate to: eligible panoramas within the bearing/distance window,
 * sorted by distance then bearing difference, indexed by the click zone.
 */
export function findNextPanoramaInView(
  search: ViewTargetSearch,
): ViewTargetHit | null {
  const maxBearingDiffDeg = search.maxBearingDiffDeg ?? 90;
  const maxDistanceM = search.maxDistanceM ?? 150;
  const { currentPanorama } = search;
  if (!isValidLatLng(currentPanorama)) return null;

  const eligible: ViewTargetHit[] = [];
  for (const pano of search.panoramas) {
    if (pano.id === currentPanorama.id) continue;
    if (!isValidLatLng(pano)) continue;
    const bearing = initialBearingDegrees(currentPanorama, pano);
    const bearingDiffDeg = smallestAngleDifferenceDegrees(bearing, search.lon);
    if (!Number.isFinite(bearingDiffDeg) || bearingDiffDeg > maxBearingDiffDeg)
      continue;
    const distance = haversineDistanceMeters(currentPanorama, pano);
    if (!Number.isFinite(distance) || distance <= 0 || distance > maxDistanceM)
      continue;
    eligible.push({ panorama: pano, distance, bearingDiffDeg, skipLevel: 0 });
  }

  eligible.sort(
    (a, b) => a.distance - b.distance || a.bearingDiffDeg - b.bearingDiffDeg,
  );
  if (eligible.length === 0) return null;

  const desired = skipLevelForClickY(search.clickYRatio);
  const index = Math.min(desired - 1, eligible.length - 1);
  const hit = eligible[index];
  if (!hit) return null;
  return { ...hit, skipLevel: index + 1 };
}
