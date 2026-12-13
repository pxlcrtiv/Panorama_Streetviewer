/**
 * Pure geographic math. No DOM, no turf.js — the legacy CDN dependency.
 *
 * Bearings are always normalised to [0, 360). (Legacy turf.bearing returned
 * [-180, 180); callers compensated inconsistently, so we standardise here.)
 * Functions return NaN / null on non-finite input instead of throwing, so
 * callers can filter with `isValidLatLng` / `Number.isFinite`.
 * The math functions accept any finite coordinates (the formulas stay
 * meaningful); `isValidLatLng` is the range policy (lat/lng bounds) that
 * connections/graph building apply.
 */
import type { LatLng } from "@/lib/types";

export const EARTH_RADIUS_M = 6371e3;

export type Cardinal8 = "N" | "NE" | "E" | "SE" | "S" | "SW" | "W" | "NW";
export type Cardinal16 =
  Cardinal8 | "NNE" | "ENE" | "ESE" | "SSE" | "SSW" | "WSW" | "WNW" | "NNW";

const CARDINAL_8: readonly Cardinal8[] = [
  "N",
  "NE",
  "E",
  "SE",
  "S",
  "SW",
  "W",
  "NW",
];
const CARDINAL_16: readonly Cardinal16[] = [
  "N",
  "NNE",
  "NE",
  "ENE",
  "E",
  "ESE",
  "SE",
  "SSE",
  "S",
  "SSW",
  "SW",
  "WSW",
  "W",
  "WNW",
  "NW",
  "NNW",
];

export function isValidLatLng(point: LatLng): boolean {
  return (
    Number.isFinite(point.lat) &&
    Number.isFinite(point.lng) &&
    point.lat >= -90 &&
    point.lat <= 90 &&
    point.lng >= -180 &&
    point.lng <= 180
  );
}

export function normalizeDegrees(degrees: number): number {
  if (!Number.isFinite(degrees)) return NaN;
  return ((degrees % 360) + 360) % 360;
}

function toRadians(degrees: number): number {
  return (degrees * Math.PI) / 180;
}

/** Great-circle distance in metres (haversine). NaN on non-finite input. */
export function haversineDistanceMeters(a: LatLng, b: LatLng): number {
  if (
    !Number.isFinite(a.lat) ||
    !Number.isFinite(a.lng) ||
    !Number.isFinite(b.lat) ||
    !Number.isFinite(b.lng)
  ) {
    return NaN;
  }
  const phi1 = toRadians(a.lat);
  const phi2 = toRadians(b.lat);
  const deltaPhi = toRadians(b.lat - a.lat);
  const deltaLambda = toRadians(b.lng - a.lng);
  const sinHalfPhi = Math.sin(deltaPhi / 2);
  const sinHalfLambda = Math.sin(deltaLambda / 2);
  const h =
    sinHalfPhi * sinHalfPhi +
    Math.cos(phi1) * Math.cos(phi2) * sinHalfLambda * sinHalfLambda;
  // Clamp against floating-point overshoot for (near-)antipodal points.
  const clamped = Math.min(1, Math.max(0, h));
  return (
    2 * EARTH_RADIUS_M * Math.atan2(Math.sqrt(clamped), Math.sqrt(1 - clamped))
  );
}

/** Initial bearing from `a` to `b` in degrees, normalised to [0, 360). */
export function initialBearingDegrees(a: LatLng, b: LatLng): number {
  if (
    !Number.isFinite(a.lat) ||
    !Number.isFinite(a.lng) ||
    !Number.isFinite(b.lat) ||
    !Number.isFinite(b.lng)
  ) {
    return NaN;
  }
  const phi1 = toRadians(a.lat);
  const phi2 = toRadians(b.lat);
  const deltaLambda = toRadians(b.lng - a.lng);
  const y = Math.sin(deltaLambda) * Math.cos(phi2);
  const x =
    Math.cos(phi1) * Math.sin(phi2) -
    Math.sin(phi1) * Math.cos(phi2) * Math.cos(deltaLambda);
  return normalizeDegrees((Math.atan2(y, x) * 180) / Math.PI);
}

/** Smallest absolute difference between two bearings, in [0, 180]. */
export function smallestAngleDifferenceDegrees(a: number, b: number): number {
  if (!Number.isFinite(a) || !Number.isFinite(b)) return NaN;
  const diff = Math.abs(normalizeDegrees(a) - normalizeDegrees(b));
  return Math.min(diff, 360 - diff);
}

/**
 * Cardinal direction for a bearing. 8-point by default, 16-point on request.
 * Returns null for non-finite bearings (legacy returned the string "N/A",
 * which silently polluted direction-grouped arrow maps).
 *
 * Deviations from legacy `getCardinalDirection` (viewer.js), all deliberate:
 * sectors are centred on their direction (±half-sector width) — legacy
 * collapsed 16-point labels to 8-point via string surgery, yielding "EE"/"WW"
 * for ENE/ESE/WSW/WNW; the legacy `precision=4` full-name mode ("East") is
 * dropped (no caller used it).
 */
export function cardinalDirection(bearing: number): Cardinal8 | null;
export function cardinalDirection(bearing: number, points: 8): Cardinal8 | null;
export function cardinalDirection(
  bearing: number,
  points: 16,
): Cardinal16 | null;
export function cardinalDirection(
  bearing: number,
  points: 8 | 16 = 8,
): Cardinal8 | Cardinal16 | null {
  if (!Number.isFinite(bearing)) return null;
  const labels = points === 16 ? CARDINAL_16 : CARDINAL_8;
  const sector = 360 / labels.length;
  const index =
    Math.floor((normalizeDegrees(bearing) + sector / 2) / sector) %
    labels.length;
  return labels[index] ?? null;
}
