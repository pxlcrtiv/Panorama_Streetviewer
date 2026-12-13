// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { makePanorama } from "@/lib/testFixtures";

interface MarkerStub {
  latlng: [number, number];
  opts: { icon?: unknown; title?: string };
  handlers: Record<string, (event: unknown) => void>;
}

vi.mock("leaflet.markercluster", () => {
  class MarkerClusterGroupStub {
    static instances: MarkerClusterGroupStub[] = [];
    addLayer = vi.fn();
    clearLayers = vi.fn();
    addTo = vi.fn(() => this);
    constructor() {
      MarkerClusterGroupStub.instances.push(this);
    }
  }
  return { MarkerClusterGroup: MarkerClusterGroupStub };
});

vi.mock("leaflet.heat", () => {
  class HeatLayerStub {
    static instances: HeatLayerStub[] = [];
    constructor(
      public points: unknown,
      public options: unknown,
    ) {
      HeatLayerStub.instances.push(this);
    }
    addTo() {
      return this;
    }
  }
  return { HeatLayer: HeatLayerStub };
});

vi.mock("leaflet", () => {
  const markers: MarkerStub[] = [];
  const polylines: unknown[] = [];
  const layerStub = () => {
    const layer: Record<string, unknown> = {
      addTo: vi.fn(() => layer),
    };
    return layer;
  };
  const mapStub: Record<string, unknown> = {
    setView: vi.fn(() => mapStub),
    addLayer: vi.fn(),
    removeLayer: vi.fn(),
    on: vi.fn(),
    panTo: vi.fn(),
    closePopup: vi.fn(),
    remove: vi.fn(),
  };
  class ControlStub {
    constructor(...args: unknown[]) {
      void args;
    }
    onAdd(...args: unknown[]): HTMLElement {
      void args;
      return document.createElement("div");
    }
    addTo(map: unknown) {
      this.onAdd(map);
      return this;
    }
  }
  return {
    map: vi.fn(() => mapStub),
    tileLayer: vi.fn(() => layerStub()),
    control: {
      layers: vi.fn(() => ({ addTo: vi.fn() })),
      scale: vi.fn(() => ({ addTo: vi.fn() })),
    },
    Control: ControlStub,
    marker: vi.fn((latlng: [number, number], opts: MarkerStub["opts"]) => {
      const marker: MarkerStub = { latlng, opts, handlers: {} };
      const withOn = Object.assign(marker, {
        on: (event: string, cb: (e: unknown) => void) => {
          marker.handlers[event] = cb;
          return marker;
        },
        setIcon: vi.fn(),
      });
      markers.push(marker);
      return withOn;
    }),
    polyline: vi.fn((coords: unknown) => {
      polylines.push(coords);
      return layerStub();
    }),
    divIcon: vi.fn((opts: unknown) => ({ opts })),
    popup: vi.fn(() => {
      const popup: Record<string, unknown> = {
        setLatLng: vi.fn(() => popup),
        setContent: vi.fn((content: unknown) => {
          if (content instanceof HTMLElement) document.body.append(content);
          return popup;
        }),
        openOn: vi.fn(() => popup),
      };
      return popup;
    }),
    DomUtil: {
      create: (tag: string, className?: string) => {
        const el = document.createElement(tag);
        if (className) el.className = className;
        return el;
      },
    },
    __markers: markers,
    __polylines: polylines,
    __map: mapStub,
  };
});

import * as leaflet from "leaflet";
import { MarkerClusterGroup } from "leaflet.markercluster";
import { HeatLayer } from "leaflet.heat";
import { PanoramaMap } from "@/components/map/PanoramaMap";

const stub = leaflet as unknown as {
  __markers: MarkerStub[];
  __polylines: unknown[];
  __map: {
    on: ReturnType<typeof vi.fn>;
    remove: ReturnType<typeof vi.fn>;
    panTo: ReturnType<typeof vi.fn>;
    setView: ReturnType<typeof vi.fn>;
  };
};
const clusterStub = MarkerClusterGroup as unknown as {
  instances: Array<{ addLayer: ReturnType<typeof vi.fn> }>;
};
const heatStub = HeatLayer as unknown as {
  instances: Array<{ points: unknown }>;
};

afterEach(() => {
  cleanup();
  document.body.innerHTML = "";
  stub.__markers.length = 0;
  stub.__polylines.length = 0;
  clusterStub.instances.length = 0;
  heatStub.instances.length = 0;
  vi.clearAllMocks();
});

const panoA = makePanorama(1, 0, 0, [2]);
const panoB = makePanorama(2, 0, 0.001, [1]);

async function waitForMarkers(count: number): Promise<void> {
  await vi.waitFor(() => {
    expect(stub.__markers.length).toBeGreaterThanOrEqual(count);
  });
}

describe("PanoramaMap", () => {
  it("creates markers for valid panoramas and one deduped connection line", async () => {
    render(
      <PanoramaMap
        panoramas={[panoA, panoB, makePanorama(3, NaN, 0)]}
        currentPanoramaId={1}
        onSelectPanorama={() => {}}
      />,
    );
    expect(screen.getByRole("region")).toBeTruthy();
    await waitForMarkers(2);
    expect(stub.__markers).toHaveLength(2);
    expect(stub.__markers[0]?.latlng).toEqual([0, 0]);
    expect(stub.__polylines).toHaveLength(1);
    expect(clusterStub.instances.length).toBeGreaterThan(0);
  });

  it("emits select on marker click and shift-click separately", async () => {
    const onSelect = vi.fn();
    const onShift = vi.fn();
    render(
      <PanoramaMap
        panoramas={[panoA, panoB]}
        currentPanoramaId={null}
        onSelectPanorama={onSelect}
        onShiftClickPanorama={onShift}
      />,
    );
    await waitForMarkers(2);
    const marker = stub.__markers[0];
    marker?.handlers.click?.({ originalEvent: { shiftKey: false } });
    expect(onSelect).toHaveBeenCalledWith(1);
    marker?.handlers.click?.({ originalEvent: { shiftKey: true } });
    expect(onShift).toHaveBeenCalledWith(1);
    expect(onSelect).toHaveBeenCalledTimes(1);
  });

  it("marks the new current panorama when selection changes", async () => {
    const { rerender } = render(
      <PanoramaMap
        panoramas={[panoA, panoB]}
        currentPanoramaId={1}
        onSelectPanorama={() => {}}
      />,
    );
    await waitForMarkers(2);
    const iconHtml = (m: MarkerStub): string =>
      ((m.opts.icon as { opts?: { html?: string } } | undefined)?.opts?.html ??
        "") as string;
    const latestB = () =>
      [...stub.__markers].reverse().find((m) => m.latlng[1] === 0.001);
    expect(iconHtml(latestB()!)).toContain("pano-marker-default");
    rerender(
      <PanoramaMap
        panoramas={[panoA, panoB]}
        currentPanoramaId={2}
        onSelectPanorama={() => {}}
      />,
    );
    await vi.waitFor(() => {
      expect(iconHtml(latestB()!)).toContain("pano-marker-current");
    });
    expect(iconHtml(latestB()!)).toContain("Current panorama");
  });

  it("builds a heat layer from panorama points", async () => {
    render(
      <PanoramaMap
        panoramas={[panoA, panoB]}
        currentPanoramaId={1}
        onSelectPanorama={() => {}}
      />,
    );
    await vi.waitFor(() => {
      expect(heatStub.instances.length).toBeGreaterThan(0);
    });
    expect(heatStub.instances[0]?.points).toEqual([
      [0, 0, 1.0],
      [0, 0.001, 0.2],
    ]);
  });

  it("removes the map on unmount", async () => {
    const { unmount } = render(
      <PanoramaMap
        panoramas={[panoA]}
        currentPanoramaId={1}
        onSelectPanorama={() => {}}
      />,
    );
    await waitForMarkers(1);
    unmount();
    expect(stub.__map.remove).toHaveBeenCalled();
  });

  it("opens the right-click editor popup wired to callbacks", async () => {
    const onAddPanoramaAt = vi.fn();
    const onStopTour = vi.fn();
    render(
      <PanoramaMap
        panoramas={[panoA, panoB]}
        currentPanoramaId={1}
        tourActive
        onSelectPanorama={() => {}}
        onAddPanoramaAt={onAddPanoramaAt}
        onStopTour={onStopTour}
      />,
    );
    await waitForMarkers(2);
    const mapOn = stub.__map.on as ReturnType<typeof vi.fn>;
    await vi.waitFor(() => {
      const registered = mapOn.mock.calls.some(
        (call: unknown[]) => call[0] === "contextmenu",
      );
      expect(registered).toBe(true);
    });
    const contextHandler = mapOn.mock.calls.find(
      (call: unknown[]) => call[0] === "contextmenu",
    )?.[1] as ((event: unknown) => void) | undefined;
    contextHandler?.({ latlng: { lat: 5, lng: 6 } });

    const popupButton = [...document.querySelectorAll("button")].find((b) =>
      b.textContent?.includes("Add New Panorama"),
    );
    expect(popupButton).toBeTruthy();
    popupButton?.click();
    expect(onAddPanoramaAt).toHaveBeenCalledWith({ lat: 5, lng: 6 });
  });
});
