"use client";

/**
 * Leaflet map of panorama locations.
 *
 * Replaces legacy map.js: Esri/Google/OSM/USGS base layers + layer control,
 * clustered markers (blue linked / red unlinked / green current), dashed
 * Connection lines, heat layer toggle, click-to-select, shift-click events
 * (manual connections / tour destination are shell concerns), right-click
 * editor popup built with DOM APIs (no innerHTML), and a Stop Tour control.
 * The shell owns all state changes; this component only renders and emits
 * events.
 *
 * Leaflet and its plugins are imported dynamically inside the mount effect:
 * `leaflet` touches `window` at import time (throws under SSR/Node), and
 * the installed plugin versions are ESM class-only APIs —
 * `new MarkerClusterGroup()` (leaflet.markercluster v2) and
 * `new HeatLayer(...)` (leaflet.heat v1) — with no `L.*` factories.
 * CSS imports are static (SSR-safe).
 */
import { useCallback, useEffect, useRef, useState } from "react";
import type { DivIcon, Map as LeafletMap, Marker, Polyline } from "leaflet";
// The plugins ship class-only ESM APIs whose declared types are nominally
// incompatible with @types/leaflet's Layer hierarchy (dual type copies),
// while at runtime they are plain Leaflet layers. Structural local types
// at the construction boundary keep this honest without `any`.
interface ClusterGroupLike {
  addTo(map: LeafletMap): unknown;
  addLayer(marker: Marker): void;
  clearLayers(): void;
}

interface HeatLayerLike {
  addTo(map: LeafletMap): unknown;
}

type HeatLayerCtor = new (
  latlngs: Array<[number, number, number]>,
  options: {
    radius?: number;
    blur?: number;
    maxZoom?: number;
    minOpacity?: number;
    gradient?: Record<number, string>;
  },
) => HeatLayerLike;
import "leaflet/dist/leaflet.css";
// leaflet.markercluster v2 ships a single stylesheet (base + default theme).
import "leaflet.markercluster/dist/MarkerCluster.Default.css";
import {
  BASE_LAYERS,
  buildConnectionLines,
  DEFAULT_BASE_LAYER,
  DEFAULT_MAP_CENTER,
  DEFAULT_ZOOM,
  FOCUS_ZOOM,
  firstValidPanorama,
  heatmapPoints,
  markerState,
  validPanoramas,
  type MarkerState,
} from "@/lib/mapMath";
import { isValidLatLng } from "@/lib/geo";
import type { LatLng, Panorama } from "@/lib/types";
import "@/components/map/map.css";

type LeafletModule = typeof import("leaflet");

export interface PanoramaMapProps {
  panoramas: readonly Panorama[];
  currentPanoramaId: number | null;
  tourActive?: boolean;
  onSelectPanorama: (panoramaId: number) => void;
  /**
   * Shift-click on a marker (shell decides: manual connection or tour
   * target). When unset, shift-click falls back to plain selection.
   */
  onShiftClickPanorama?: (panoramaId: number) => void;
  /** Right-click popup actions (buttons render only when provided). */
  onAddPanoramaAt?: (point: LatLng) => void;
  /** Popup action: shell starts its shift-click connection flow (no point needed). */
  onManualConnection?: () => void;
  /** Popup action: shell starts a tour from the current panorama. */
  onStartTour?: () => void;
  onStopTour?: () => void;
  onContextMenuPoint?: (point: LatLng) => void;
  /** Async Street name lookup for the right-click popup. */
  resolveStreetName?: (point: LatLng) => Promise<string | null>;
  "aria-label"?: string;
}

const HEAT_GRADIENT = {
  0.1: "blue",
  0.25: "cyan",
  0.5: "lime",
  0.75: "yellow",
  1.0: "red",
} as const;

const MARKER_SR_LABEL: Record<MarkerState, string> = {
  current: "Current panorama",
  unlinked: "Panorama with no connections",
  default: "Panorama",
};

function iconFor(L: LeafletModule, state: MarkerState): DivIcon {
  return L.divIcon({
    className: "pano-marker-wrap",
    // State is not colour-only: screen readers get a text label too.
    html: `<div class="pano-marker pano-marker-${state}"><span class="pano-marker-sr">${MARKER_SR_LABEL[state]}</span></div>`,
    iconSize: [15, 15],
    iconAnchor: [7, 7],
  });
}

export function PanoramaMap(props: PanoramaMapProps) {
  const { "aria-label": ariaLabel = "Panorama locations map" } = props;

  const containerRef = useRef<HTMLDivElement>(null);
  const leafletRef = useRef<LeafletModule | null>(null);
  const mapRef = useRef<LeafletMap | null>(null);
  const clusterRef = useRef<ClusterGroupLike | null>(null);
  const markersRef = useRef(new Map<number, Marker>());
  const linesRef = useRef<Polyline[]>([]);
  const heatCtorRef = useRef<HeatLayerCtor | null>(null);
  const heatLayerRef = useRef<HeatLayerLike | null>(null);
  const heatWrapRef = useRef<HTMLDivElement | null>(null);
  const heatVisibleRef = useRef(true);
  const lastCenteredRef = useRef<number | null>(null);
  const didInitialCenterRef = useRef(false);
  const [ready, setReady] = useState(false);

  // Latest props for Leaflet handlers registered once. Updated in an
  // effect (not during render) so discarded concurrent renders cannot
  // leave stale values behind.
  const latestRef = useRef(props);
  useEffect(() => {
    latestRef.current = props;
  });

  const { panoramas, currentPanoramaId } = props;

  const refreshHeat = useCallback(() => {
    const map = mapRef.current;
    const HeatLayerCtor = heatCtorRef.current;
    const wrap = heatWrapRef.current;
    if (!map || !HeatLayerCtor) return;
    const current = latestRef.current;
    const points = heatmapPoints(current.panoramas, current.currentPanoramaId);
    // The toggle exists only when there is data to show (ticket AC).
    if (wrap) wrap.style.display = points.length > 0 ? "" : "none";
    if (heatLayerRef.current) {
      map.removeLayer(heatLayerRef.current as never);
      heatLayerRef.current = null;
    }
    if (points.length === 0) return;
    const layer = new HeatLayerCtor(points, {
      radius: 25,
      blur: 15,
      maxZoom: 18,
      minOpacity: 0.05,
      gradient: { ...HEAT_GRADIENT },
    });
    heatLayerRef.current = layer;
    if (heatVisibleRef.current) layer.addTo(map);
  }, []);

  // --- Map init (once, async leaflet load) ------------------------------------
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    // Reset per-mount state (a StrictMode remount reuses these refs).
    markersRef.current.clear();
    linesRef.current = [];
    heatVisibleRef.current = true;
    didInitialCenterRef.current = false;
    lastCenteredRef.current = null;

    let cancelled = false;

    (async () => {
      const [leafletMod, clusterMod] = await Promise.all([
        import("leaflet"),
        import("leaflet.markercluster"),
      ]);
      if (cancelled) return;
      const L: LeafletModule = leafletMod;
      leafletRef.current = L;

      const first = firstValidPanorama(latestRef.current.panoramas);
      const map = L.map(container, { maxZoom: 23 }).setView(
        first
          ? [first.lat, first.lng]
          : [DEFAULT_MAP_CENTER.lat, DEFAULT_MAP_CENTER.lng],
        first ? FOCUS_ZOOM : DEFAULT_ZOOM,
      );
      mapRef.current = map;
      if (first) didInitialCenterRef.current = true;

      const baseMaps: Record<
        string,
        ReturnType<LeafletModule["tileLayer"]>
      > = {};
      for (const def of BASE_LAYERS) {
        baseMaps[def.name] = L.tileLayer(def.url, {
          attribution: def.attribution,
          maxZoom: def.maxZoom,
        });
      }
      baseMaps[DEFAULT_BASE_LAYER]?.addTo(map);
      L.control.layers(baseMaps).addTo(map);
      L.control.scale().addTo(map);

      const cluster =
        new clusterMod.MarkerClusterGroup() as unknown as ClusterGroupLike;
      cluster.addTo(map);
      clusterRef.current = cluster;

      map.on(
        "contextmenu",
        (event: { latlng: { lat: number; lng: number } }) => {
          const point: LatLng = {
            lat: event.latlng.lat,
            lng: event.latlng.lng,
          };
          const cb = latestRef.current;

          const root = document.createElement("div");
          root.className = "pano-map-popup";
          const title = document.createElement("strong");
          title.textContent = "Map Editor";
          root.append(title);
          const coords = document.createElement("div");
          coords.textContent = `Lat: ${point.lat.toFixed(6)} · Lng: ${point.lng.toFixed(6)}`;
          root.append(coords);
          const streetLine = document.createElement("div");
          streetLine.textContent = cb.resolveStreetName
            ? "Street: …"
            : "Street: —";
          root.append(streetLine);
          if (cb.resolveStreetName) {
            cb.resolveStreetName(point).then(
              (name) => {
                // Popup may have closed (content detached) while awaiting.
                if (root.isConnected) {
                  streetLine.textContent = `Street: ${name ?? "Unknown Location"}`;
                }
              },
              () => {
                if (root.isConnected) {
                  streetLine.textContent = "Street: Unknown Location";
                }
              },
            );
          }

          const addButton = (
            label: string,
            action: (() => void) | undefined,
          ): void => {
            if (!action) return;
            const button = document.createElement("button");
            button.type = "button";
            button.textContent = label;
            button.addEventListener("click", () => {
              map.closePopup();
              action();
            });
            root.append(document.createElement("br"));
            root.append(button);
          };

          addButton(
            "Add New Panorama Here",
            cb.onAddPanoramaAt ? () => cb.onAddPanoramaAt?.(point) : undefined,
          );
          addButton(
            "Create Manual Connection",
            cb.onManualConnection ? () => cb.onManualConnection?.() : undefined,
          );
          if (cb.currentPanoramaId !== null && cb.panoramas.length > 1) {
            addButton(
              "Start Tour From Current Panorama",
              cb.onStartTour ? () => cb.onStartTour?.() : undefined,
            );
          }
          if (cb.tourActive) {
            addButton(
              "Stop Current Tour",
              cb.onStopTour ? () => cb.onStopTour?.() : undefined,
            );
          }

          L.popup()
            .setLatLng([point.lat, point.lng])
            .setContent(root)
            .openOn(map);
          cb.onContextMenuPoint?.(point);
        },
      );

      // Stop Tour control (legacy map.js). Typed Control subclass because
      // @types/leaflet has no callable L.control() factory for plain controls.
      class StopTourControl extends L.Control {
        onAdd(): HTMLElement {
          const wrap = L.DomUtil.create("div", "leaflet-bar");
          const button = document.createElement("button");
          button.type = "button";
          button.className = "pano-map-control-btn is-danger";
          button.textContent = "Stop Tour";
          button.title = "Stop current tour";
          button.addEventListener("click", () => {
            latestRef.current.onStopTour?.();
            map.closePopup();
          });
          wrap.append(button);
          return wrap;
        }
      }
      new StopTourControl({ position: "topleft" }).addTo(map);

      setReady(true);

      // Heat layer: lazy plugin class (leaflet.heat v1), toggle control
      // shown only when heat data exists (see refreshHeat).
      try {
        const heatMod = await import("leaflet.heat");
        if (cancelled) return;
        heatCtorRef.current = heatMod.HeatLayer as unknown as HeatLayerCtor;

        class HeatControl extends L.Control {
          onAdd(): HTMLElement {
            const wrap = L.DomUtil.create("div", "leaflet-bar");
            heatWrapRef.current = wrap;
            const button = document.createElement("button");
            button.type = "button";
            button.className = "pano-map-control-btn";
            button.textContent = "Heat";
            button.title = "Toggle density heatmap";
            button.setAttribute("aria-pressed", String(heatVisibleRef.current));
            button.addEventListener("click", () => {
              heatVisibleRef.current = !heatVisibleRef.current;
              button.setAttribute(
                "aria-pressed",
                String(heatVisibleRef.current),
              );
              refreshHeat();
            });
            wrap.append(button);
            return wrap;
          }
        }
        new HeatControl({ position: "topright" }).addTo(map);
        refreshHeat();
      } catch {
        // Legacy map.js warned and disabled the heatmap when the plugin
        // was unavailable; do the same (no silent failure).
        console.warn("Leaflet.heat plugin not available. Heatmap disabled.");
      }
    })().catch((err: unknown) => {
      if (!cancelled) {
        console.warn(
          `Failed to load the map: ${err instanceof Error ? err.message : String(err)}`,
        );
      }
    });

    return () => {
      cancelled = true;
      heatLayerRef.current = null;
      heatCtorRef.current = null;
      heatWrapRef.current = null;
      clusterRef.current = null;
      leafletRef.current = null;
      const map = mapRef.current;
      mapRef.current = null;
      map?.remove();
      lastCenteredRef.current = null;
      setReady(false);
    };
  }, [refreshHeat]);

  // --- Markers + lines + heat data --------------------------------------------
  useEffect(() => {
    const L = leafletRef.current;
    const map = mapRef.current;
    const cluster = clusterRef.current;
    if (!ready || !L || !map || !cluster) return;

    cluster.clearLayers();
    markersRef.current.clear();
    for (const line of linesRef.current) map.removeLayer(line);
    linesRef.current = [];

    for (const pano of validPanoramas(panoramas)) {
      const marker = L.marker([pano.lat, pano.lng], {
        icon: iconFor(L, markerState(pano, pano.id === currentPanoramaId)),
        title: pano.filename,
      });
      marker.on("click", (event: { originalEvent?: unknown }) => {
        const cb = latestRef.current;
        const shift = Boolean(
          (event.originalEvent as { shiftKey?: boolean } | undefined)?.shiftKey,
        );
        if (shift && cb.onShiftClickPanorama) {
          cb.onShiftClickPanorama(pano.id);
        } else {
          cb.onSelectPanorama(pano.id);
        }
      });
      cluster.addLayer(marker);
      markersRef.current.set(pano.id, marker);
    }

    for (const line of buildConnectionLines(panoramas)) {
      const polyline = L.polyline(
        [
          [line.points[0].lat, line.points[0].lng],
          [line.points[1].lat, line.points[1].lng],
        ],
        { color: "blue", weight: 2, opacity: 0.5, dashArray: "5, 5" },
      );
      polyline.addTo(map);
      linesRef.current.push(polyline);
    }

    // Async-arriving panoramas: centre on the first valid one once.
    if (!didInitialCenterRef.current && currentPanoramaId === null) {
      const first = firstValidPanorama(panoramas);
      if (first) {
        didInitialCenterRef.current = true;
        map.setView([first.lat, first.lng], FOCUS_ZOOM);
      }
    }

    refreshHeat();
  }, [ready, panoramas, currentPanoramaId, refreshHeat]);

  // --- Pan to externally selected panorama -------------------------------------
  // (Legacy loadPanorama also recentred the map on the viewed panorama.)
  useEffect(() => {
    const map = mapRef.current;
    if (currentPanoramaId === null) {
      lastCenteredRef.current = null;
      return;
    }
    if (!ready || !map) return;
    if (lastCenteredRef.current === currentPanoramaId) return;
    const pano = panoramas.find((p) => p.id === currentPanoramaId);
    if (!pano || !isValidLatLng(pano)) return;
    lastCenteredRef.current = currentPanoramaId;
    map.panTo([pano.lat, pano.lng]);
  }, [ready, currentPanoramaId, panoramas]);

  return (
    <div
      className="pano-map-container"
      ref={containerRef}
      role="region"
      aria-label={ariaLabel}
    />
  );
}
