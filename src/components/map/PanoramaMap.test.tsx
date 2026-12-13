// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { makePanorama } from "@/lib/testFixtures";

interface MarkerStub {
  latlng: [number, number];
  opts: { icon?: unknown; title?: string };
  handlers: Record<string, (event: unknown) => void>;
  setIcon: ReturnType<typeof vi.fn>;
}

vi.mock("leaflet.markercluster", () => ({}));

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
  const controlStub = () => {
    const control: {
      onAdd?: (map: unknown) => HTMLElement;
      addTo: (map: unknown) => void;
    } = {
      addTo: (map: unknown) => {
        control.onAdd?.(map);
      },
    };
    return control;
  };
  const L = {
    map: vi.fn(() => mapStub),
    tileLayer: vi.fn(() => layerStub()),
    control: Object.assign(vi.fn(controlStub), {
      layers: vi.fn(() => ({ addTo: vi.fn() })),
      scale: vi.fn(() => ({ addTo: vi.fn() })),
    }),
    markerClusterGroup: vi.fn(() => ({
      addLayer: vi.fn(),
      clearLayers: vi.fn(),
      addTo: vi.fn(),
    })),
    marker: vi.fn((latlng: [number, number], opts: MarkerStub["opts"]) => {
      const marker: MarkerStub = {
        latlng,
        opts,
        handlers: {},
        setIcon: vi.fn(),
      };
      const withOn = Object.assign(marker, {
        on: (event: string, cb: (e: unknown) => void) => {
          marker.handlers[event] = cb;
          return marker;
        },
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
    Control: class ControlStub {
      constructor() {}
      onAdd(): HTMLElement {
        return document.createElement("div");
      }
      addTo(map: unknown) {
        void map;
        this.onAdd();
        return this;
      }
    },
    heatLayer: vi.fn(() => layerStub()),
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
  return { default: L };
});

vi.mock("leaflet.heat", () => ({}));

import L from "leaflet";
import { PanoramaMap } from "@/components/map/PanoramaMap";

const stub = L as unknown as {
  __markers: MarkerStub[];
  __polylines: unknown[];
  __map: {
    on: ReturnType<typeof vi.fn>;
    remove: ReturnType<typeof vi.fn>;
    panTo: ReturnType<typeof vi.fn>;
  };
  marker: ReturnType<typeof vi.fn>;
  polyline: ReturnType<typeof vi.fn>;
};

afterEach(() => {
  cleanup();
  document.body.innerHTML = "";
  stub.__markers.length = 0;
  stub.__polylines.length = 0;
  vi.clearAllMocks();
});

const panoA = makePanorama(1, 0, 0, [2]);
const panoB = makePanorama(2, 0, 0.001, [1]);

describe("PanoramaMap", () => {
  it("creates markers for valid panoramas and one deduped connection line", () => {
    render(
      <PanoramaMap
        panoramas={[panoA, panoB, makePanorama(3, NaN, 0)]}
        currentPanoramaId={1}
        onSelectPanorama={() => {}}
      />,
    );
    expect(screen.getByRole("region")).toBeTruthy();
    expect(stub.__markers).toHaveLength(2);
    expect(stub.__markers[0]?.latlng).toEqual([0, 0]);
    expect(stub.__polylines).toHaveLength(1);
  });

  it("emits select on marker click and shift-click separately", () => {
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
    const marker = stub.__markers[0];
    marker?.handlers.click?.({ originalEvent: { shiftKey: false } });
    expect(onSelect).toHaveBeenCalledWith(1);
    marker?.handlers.click?.({ originalEvent: { shiftKey: true } });
    expect(onShift).toHaveBeenCalledWith(1);
    expect(onSelect).toHaveBeenCalledTimes(1);
  });

  it("updates marker icons when the current panorama changes", () => {
    const { rerender } = render(
      <PanoramaMap
        panoramas={[panoA, panoB]}
        currentPanoramaId={1}
        onSelectPanorama={() => {}}
      />,
    );
    const before = stub.__markers.map((m) => m.setIcon.mock.calls.length);
    rerender(
      <PanoramaMap
        panoramas={[panoA, panoB]}
        currentPanoramaId={2}
        onSelectPanorama={() => {}}
      />,
    );
    const after = stub.__markers.map((m) => m.setIcon.mock.calls.length);
    expect(after.some((n, i) => n > (before[i] ?? 0))).toBe(true);
  });

  it("removes the map on unmount", () => {
    const { unmount } = render(
      <PanoramaMap
        panoramas={[panoA]}
        currentPanoramaId={1}
        onSelectPanorama={() => {}}
      />,
    );
    unmount();
    expect(stub.__map.remove).toHaveBeenCalled();
  });

  it("opens the right-click editor popup wired to callbacks", () => {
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
    const mapOn = stub.__map.on as ReturnType<typeof vi.fn>;
    const contextHandler = mapOn.mock.calls.find(
      (call: unknown[]) => call[0] === "contextmenu",
    )?.[1] as ((event: unknown) => void) | undefined;
    expect(contextHandler).toBeTypeOf("function");
    contextHandler?.({ latlng: { lat: 5, lng: 6 } });

    const popupButton = [...document.querySelectorAll("button")].find((b) =>
      b.textContent?.includes("Add New Panorama"),
    );
    expect(popupButton).toBeTruthy();
    popupButton?.click();
    expect(onAddPanoramaAt).toHaveBeenCalledWith({ lat: 5, lng: 6 });
  });
});
