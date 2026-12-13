"use client";

/**
 * Leaflet map of panorama locations.
 *
 * Replaces legacy map.js: Esri/Google/OSM/USGS base layers + layer control,
 * clustered markers (blue linked / red unlinked / green current), dashed
 * Connection lines, heat layer toggle, click-to-select, shift-click
 * events (manual connections / tour destination are shell concerns),
 * right-click editor popup built with DOM APIs (no innerHTML), and a
 * Stop Tour control. The shell owns all state changes; this component
 * only renders and emits events.
 */
import { useEffect, useRef } from "react";
import L from "leaflet";
import "leaflet.markercluster";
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

export interface PanoramaMapProps {
  panoramas: readonly Panorama[];
  currentPanoramaId: number | null;
  tourActive?: boolean;
  onSelectPanorama: (panoramaId: number) => void;
  /** Shift-click on a marker (shell decides: manual connection or tour target). */
  onShiftClickPanorama?: (panoramaId: number) => void;
  /** Right-click popup actions (buttons render only when provided). */
  onAddPanoramaAt?: (point: LatLng) => void;
  onManualConnection?: () => void;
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

function iconFor(state: MarkerState): L.DivIcon {
  return L.divIcon({
    className: "pano-marker-wrap",
    html: `<div class="pano-marker pano-marker-${state}"></div>`,
    iconSize: [15, 15],
    iconAnchor: [7, 7],
  });
}

export function PanoramaMap(props: PanoramaMapProps) {
  const {
    onSelectPanorama,
    onShiftClickPanorama,
    onAddPanoramaAt,
    onManualConnection,
    onStartTour,
    onStopTour,
    onContextMenuPoint,
    resolveStreetName,
    "aria-label": ariaLabel = "Panorama locations map",
  } = props;

  const containerRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<L.Map | null>(null);
  const clusterRef = useRef<L.MarkerClusterGroup | null>(null);
  const markersRef = useRef(new Map<number, L.Marker>());
  const linesRef = useRef<L.Polyline[]>([]);
  const heatLayerRef = useRef<L.HeatLayer | null>(null);
  const heatVisibleRef = useRef(true);
  const heatAvailableRef = useRef(false);
  const lastCenteredRef = useRef<number | null>(null);

  // Latest props for Leaflet handlers registered once.
  const latestRef = useRef(props);
  latestRef.current = props;
  const callbacksRef = useRef({
    onSelectPanorama,
    onShiftClickPanorama,
    onAddPanoramaAt,
    onManualConnection,
    onStartTour,
    onStopTour,
    onContextMenuPoint,
    resolveStreetName,
  });
  callbacksRef.current = {
    onSelectPanorama,
    onShiftClickPanorama,
    onAddPanoramaAt,
    onManualConnection,
    onStartTour,
    onStopTour,
    onContextMenuPoint,
    resolveStreetName,
  };

  const refreshHeat = useRef(() => {});
  refreshHeat.current = () => {
    const map = mapRef.current;
    if (!map || !heatAvailableRef.current) return;
    if (heatLayerRef.current) {
      map.removeLayer(heatLayerRef.current);
      heatLayerRef.current = null;
    }
    const current = latestRef.current;
    const layer = L.heatLayer(
      heatmapPoints(current.panoramas, current.currentPanoramaId),
      {
        radius: 25,
        blur: 15,
        maxZoom: 18,
        minOpacity: 0.05,
        gradient: { ...HEAT_GRADIENT },
      },
    );
    heatLayerRef.current = layer;
    if (heatVisibleRef.current) layer.addTo(map);
  };

  // --- Map init (once) ------------------------------------------------------
  useEffect(() => {
    const container = containerRef.current;
    if (!container || mapRef.current) return;

    const first = firstValidPanorama(latestRef.current.panoramas);
    const map = L.map(container, { maxZoom: 23 }).setView(
      first
        ? [first.lat, first.lng]
        : [DEFAULT_MAP_CENTER.lat, DEFAULT_MAP_CENTER.lng],
      first ? FOCUS_ZOOM : DEFAULT_ZOOM,
    );
    mapRef.current = map;

    const baseMaps: Record<string, L.TileLayer> = {};
    for (const def of BASE_LAYERS) {
      baseMaps[def.name] = L.tileLayer(def.url, {
        attribution: def.attribution,
        maxZoom: def.maxZoom,
      });
    }
    baseMaps[DEFAULT_BASE_LAYER]?.addTo(map);
    L.control.layers(baseMaps).addTo(map);
    L.control.scale().addTo(map);

    const cluster = L.markerClusterGroup();
    cluster.addTo(map);
    clusterRef.current = cluster;

    map.on("contextmenu", (event: L.LeafletMouseEvent) => {
      const point: LatLng = { lat: event.latlng.lat, lng: event.latlng.lng };
      const cb = callbacksRef.current;

      const root = document.createElement("div");
      root.className = "pano-map-popup";
      const title = document.createElement("strong");
      title.textContent = "Map Editor";
      root.append(title);
      const coords = document.createElement("div");
      coords.textContent = `Lat: ${point.lat.toFixed(6)} · Lng: ${point.lng.toFixed(6)}`;
      root.append(coords);
      const address = document.createElement("div");
      address.textContent = "Location: …";
      root.append(address);
      if (cb.resolveStreetName) {
        cb.resolveStreetName(point).then(
          (name) => {
            address.textContent = `Location: ${name ?? "Unknown Location"}`;
          },
          () => {
            address.textContent = "Location: Unknown Location";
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
      const current = latestRef.current;
      if (current.currentPanoramaId !== null && current.panoramas.length > 1) {
        addButton(
          "Start Tour From Current Panorama",
          cb.onStartTour ? () => cb.onStartTour?.() : undefined,
        );
      }
      if (current.tourActive) {
        addButton(
          "Stop Current Tour",
          cb.onStopTour ? () => cb.onStopTour?.() : undefined,
        );
      }

      L.popup().setLatLng([point.lat, point.lng]).setContent(root).openOn(map);
      cb.onContextMenuPoint?.(point);
    });

    // Stop Tour control (legacy map.js). Typed Control subclass because
    // @types/leaflet has no L.control() factory.
    class StopTourControl extends L.Control {
      onAdd(): HTMLElement {
        const wrap = L.DomUtil.create("div", "leaflet-bar");
        const button = document.createElement("button");
        button.type = "button";
        button.className = "pano-map-control-btn is-danger";
        button.textContent = "Stop Tour";
        button.title = "Stop current tour";
        button.addEventListener("click", () => {
          callbacksRef.current.onStopTour?.();
          map.closePopup();
        });
        wrap.append(button);
        return wrap;
      }
    }
    new StopTourControl({ position: "topleft" }).addTo(map);

    // Heat layer: lazy plugin (registers L.heatLayer), toggle control.
    let cancelled = false;
    import("leaflet.heat")
      .then(() => {
        if (cancelled || typeof L.heatLayer !== "function") return;
        heatAvailableRef.current = true;
        class HeatControl extends L.Control {
          onAdd(): HTMLElement {
            const wrap = L.DomUtil.create("div", "leaflet-bar");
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
              refreshHeat.current();
            });
            wrap.append(button);
            return wrap;
          }
        }
        new HeatControl({ position: "topright" }).addTo(map);
        refreshHeat.current();
      })
      .catch(() => {
        // Heat layer is optional (legacy warned + disabled it the same way).
      });

    return () => {
      cancelled = true;
      heatLayerRef.current = null;
      clusterRef.current = null;
      map.remove();
      mapRef.current = null;
      lastCenteredRef.current = null;
    };
    // Map is created once per mount; data effects below keep it in sync.
  }, []);

  // --- Markers + lines + heat data -------------------------------------------
  const { panoramas, currentPanoramaId } = props;
  useEffect(() => {
    const map = mapRef.current;
    const cluster = clusterRef.current;
    if (!map || !cluster) return;

    cluster.clearLayers();
    markersRef.current.clear();
    for (const line of linesRef.current) map.removeLayer(line);
    linesRef.current = [];

    for (const pano of validPanoramas(panoramas)) {
      const marker = L.marker([pano.lat, pano.lng], {
        icon: iconFor(markerState(pano, pano.id === currentPanoramaId)),
        title: pano.filename,
      });
      marker.on("click", (event: L.LeafletMouseEvent) => {
        const cb = callbacksRef.current;
        const shift = Boolean(
          (event.originalEvent as MouseEvent | undefined)?.shiftKey,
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

    refreshHeat.current();
  }, [panoramas, currentPanoramaId]);

  // --- Highlight current marker ----------------------------------------------
  useEffect(() => {
    const byId = new Map(panoramas.map((p) => [p.id, p]));
    for (const [id, marker] of markersRef.current) {
      const pano = byId.get(id);
      if (!pano) continue;
      marker.setIcon(iconFor(markerState(pano, id === currentPanoramaId)));
    }
    refreshHeat.current();
  }, [panoramas, currentPanoramaId]);

  // --- Pan to externally selected panorama ------------------------------------
  useEffect(() => {
    const map = mapRef.current;
    if (!map || currentPanoramaId === null) return;
    if (lastCenteredRef.current === currentPanoramaId) return;
    const pano = panoramas.find((p) => p.id === currentPanoramaId);
    if (!pano || !isValidLatLng(pano)) return;
    lastCenteredRef.current = currentPanoramaId;
    map.panTo([pano.lat, pano.lng]);
  }, [currentPanoramaId, panoramas]);

  return (
    <div
      className="pano-map-container"
      ref={containerRef}
      role="region"
      aria-label={ariaLabel}
    />
  );
}
