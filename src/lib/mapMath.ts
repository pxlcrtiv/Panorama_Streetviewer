/**
 * Pure helpers for the Leaflet map: marker states, connection lines,
 * heatmap points, and base-layer definitions.
 * Extracted from legacy map.js (`updateMapMarkers`, `updateHeatmap`,
 * `highlightCurrentPanoramaMarker`) so the rendering component stays thin
 * and the rules are unit-testable without a DOM.
 *
 * Coordinate policy matches geo.ts: finite but out-of-range coordinates
 * are excluded (legacy map.js checked `isFinite` only and would plot
 * e.g. lat 123 as-is).
 */
import { isValidLatLng } from "@/lib/geo";
import type { LatLng, Panorama } from "@/lib/types";

export type MarkerState = "current" | "unlinked" | "default";

/** Legacy marker colours: green current, red unlinked, blue default. */
export function markerState(
  pano: Pick<Panorama, "connections">,
  isCurrent: boolean,
): MarkerState {
  if (isCurrent) return "current";
  return pano.connections.length === 0 ? "unlinked" : "default";
}

export function validPanoramas(panoramas: readonly Panorama[]): Panorama[] {
  return panoramas.filter((p) => isValidLatLng(p));
}

export function firstValidPanorama(
  panoramas: readonly Panorama[],
): Panorama | undefined {
  return panoramas.find((p) => isValidLatLng(p));
}

export interface ConnectionLine {
  fromId: number;
  toId: number;
  points: [LatLng, LatLng];
}

/**
 * One line per undirected Connection pair (legacy drew each directed
 * connection, doubling bidirectional pairs). Endpoints are ordered by id
 * so output is deterministic.
 */
export function buildConnectionLines(
  panoramas: readonly Panorama[],
): ConnectionLine[] {
  const byId = new Map(panoramas.map((p) => [p.id, p]));
  const seen = new Set<string>();
  const lines: ConnectionLine[] = [];

  for (const pano of panoramas) {
    if (!isValidLatLng(pano)) continue;
    for (const connId of pano.connections) {
      if (connId === pano.id) continue;
      const target = byId.get(connId);
      if (!target || !isValidLatLng(target)) continue;
      const fromId = Math.min(pano.id, connId);
      const toId = Math.max(pano.id, connId);
      const key = `${fromId}:${toId}`;
      if (seen.has(key)) continue;
      seen.add(key);
      const [from, to] = pano.id === fromId ? [pano, target] : [target, pano];
      lines.push({
        fromId,
        toId,
        points: [
          { lat: from.lat, lng: from.lng },
          { lat: to.lat, lng: to.lng },
        ],
      });
    }
  }

  lines.sort((a, b) => a.fromId - b.fromId || a.toId - b.toId);
  return lines;
}

export type HeatPoint = [lat: number, lng: number, intensity: number];

/** Legacy heat weights: current panorama 1.0, everything else 0.2. */
export function heatmapPoints(
  panoramas: readonly Panorama[],
  currentPanoramaId: number | null,
): HeatPoint[] {
  return validPanoramas(panoramas).map((p) => [
    p.lat,
    p.lng,
    p.id === currentPanoramaId ? 1.0 : 0.2,
  ]);
}

/** Legacy default view (Dayton, OH) when no panorama is available yet. */
export const DEFAULT_MAP_CENTER: LatLng = { lat: 39.76, lng: -84.19 };
export const DEFAULT_ZOOM = 15;
export const FOCUS_ZOOM = 18;

export interface BaseLayerDefinition {
  name: string;
  url: string;
  attribution: string;
  maxZoom: number;
}

/** Base layers in legacy layer-control order (Esri Satellite added first). */
export const BASE_LAYERS: readonly BaseLayerDefinition[] = [
  {
    name: "Esri Satellite",
    url: "https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}",
    attribution:
      "Tiles &copy; Esri &mdash; Source: Esri, i-cubed, USDA, USGS, AEX, GeoEye, Getmapping, Aerogrid, IGN, IGP, UPR-EGP, and the GIS User Community",
    maxZoom: 18,
  },
  {
    name: "Google Satellite",
    url: "https://mt1.google.com/vt/lyrs=s&x={x}&y={y}&z={z}",
    attribution: "&copy; Google",
    maxZoom: 20,
  },
  {
    name: "Google Hybrid",
    url: "https://mt1.google.com/vt/lyrs=y&x={x}&y={y}&z={z}",
    attribution: "&copy; Google",
    maxZoom: 20,
  },
  {
    name: "USGS Aerial",
    url: "https://basemap.nationalmap.gov/arcgis/rest/services/USGSImageryOnly/MapServer/tile/{z}/{y}/{x}",
    attribution:
      'Tiles courtesy of the <a href="https://usgs.gov/">U.S. Geological Survey</a>',
    maxZoom: 19,
  },
  {
    name: "OpenStreetMap",
    url: "https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png",
    attribution:
      '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
    maxZoom: 19,
  },
];

export const DEFAULT_BASE_LAYER = "Esri Satellite";
