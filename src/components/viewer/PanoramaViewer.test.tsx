// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { PanoramaPoint } from "@/lib/types";
import { makePanorama } from "@/lib/testFixtures";

vi.mock("three", () => {
  class TextureStub {
    colorSpace = "";
    dispose() {}
  }
  class SceneStub {
    children: unknown[] = [];
    add(obj: unknown) {
      this.children.push(obj);
    }
    remove(obj: unknown) {
      this.children = this.children.filter((c) => c !== obj);
    }
  }
  class PerspectiveCameraStub {
    fov: number;
    aspect: number;
    constructor(fov: number, aspect: number) {
      this.fov = fov;
      this.aspect = aspect;
    }
    updateProjectionMatrix() {}
    lookAt() {}
  }
  class WebGLRendererStub {
    domElement = document.createElement("canvas");
    setPixelRatio() {}
    setSize() {}
    render() {}
    dispose() {}
  }
  class SphereGeometryStub {
    scale() {}
    dispose() {}
  }
  class CircleGeometryStub {
    dispose() {}
  }
  class MaterialStub {
    opacity = 1;
    constructor(opts?: Record<string, unknown>) {
      if (opts) Object.assign(this, opts);
    }
    dispose() {}
  }
  class MeshStub {
    geometry: unknown;
    material: unknown;
    position = { set() {} };
    rotation = { x: 0, y: 0 };
    userData: Record<string, unknown> = {};
    constructor(geometry: unknown, material: unknown) {
      this.geometry = geometry;
      this.material = material;
    }
  }
  class GroupStub extends SceneStub {}
  class TextureLoaderStub {
    load(_url: string, onLoad: (texture: TextureStub) => void) {
      onLoad(new TextureStub());
      return new TextureStub();
    }
  }
  class RaycasterStub {
    setFromCamera() {}
    intersectObjects() {
      return [];
    }
  }
  class Vector2Stub {
    constructor(
      public x: number,
      public y: number,
    ) {}
  }
  class Vector3Stub {
    constructor(
      public x = 0,
      public y = 0,
      public z = 0,
    ) {}
  }
  return {
    Scene: SceneStub,
    PerspectiveCamera: PerspectiveCameraStub,
    WebGLRenderer: WebGLRendererStub,
    SphereGeometry: SphereGeometryStub,
    CircleGeometry: CircleGeometryStub,
    MeshBasicMaterial: MaterialStub,
    Mesh: MeshStub,
    Group: GroupStub,
    TextureLoader: TextureLoaderStub,
    Raycaster: RaycasterStub,
    Vector2: Vector2Stub,
    Vector3: Vector3Stub,
    SRGBColorSpace: "srgb",
    DoubleSide: 2,
    MathUtils: { degToRad: (d: number) => (d * Math.PI) / 180 },
  };
});

import { PanoramaViewer } from "@/components/viewer/PanoramaViewer";

afterEach(() => cleanup());

const current = makePanorama(1, 0, 0);
const east = makePanorama(2, 0, 0.0002);

function candidates(): PanoramaPoint[] {
  return [current, east];
}

describe("PanoramaViewer", () => {
  it("renders the viewer region, compass, and directional arrows", () => {
    render(
      <PanoramaViewer
        textureSource="https://example.test/pano.jpg"
        heading={0}
        connections={[{ panoramaId: 2, bearing: 90, distance: 22 }]}
        onNavigate={() => {}}
      />,
    );
    expect(screen.getByRole("application")).toBeTruthy();
    const arrow = screen.getByRole("button", { name: /panorama 2/i });
    expect(arrow).toBeTruthy();
  });

  it("navigates when a directional arrow is clicked", () => {
    const onNavigate = vi.fn();
    render(
      <PanoramaViewer
        textureSource="https://example.test/pano.jpg"
        connections={[{ panoramaId: 2, bearing: 90, distance: 22 }]}
        onNavigate={onNavigate}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: /panorama 2/i }));
    expect(onNavigate).toHaveBeenCalledWith(2);
  });

  it("drags to change the view and reports it via onViewChange", () => {
    const onViewChange = vi.fn();
    render(
      <PanoramaViewer
        textureSource="https://example.test/pano.jpg"
        heading={0} // initial lon = 180
        onViewChange={onViewChange}
      />,
    );
    const viewer = screen.getByRole("application");
    fireEvent.pointerDown(viewer, { clientX: 100, clientY: 100, pointerId: 1 });
    fireEvent.pointerMove(viewer, { clientX: 50, clientY: 100, pointerId: 1 });
    fireEvent.pointerUp(viewer, { clientX: 50, clientY: 100, pointerId: 1 });
    // Dragging left by 50px: lon = 180 + (100-50)*0.1 = 185 (legacy formula).
    expect(onViewChange).toHaveBeenCalledWith({ lon: 185, lat: 0 });
  });

  it("pans with arrow keys", () => {
    const onViewChange = vi.fn();
    render(
      <PanoramaViewer
        textureSource="https://example.test/pano.jpg"
        heading={0}
        onViewChange={onViewChange}
      />,
    );
    const viewer = screen.getByRole("application");
    fireEvent.keyDown(viewer, { key: "ArrowRight" });
    expect(onViewChange).toHaveBeenCalledWith({ lon: 175, lat: 0 });
    fireEvent.keyDown(viewer, { key: "ArrowUp" });
    expect(onViewChange).toHaveBeenCalledWith({ lon: 175, lat: 5 });
  });

  it("double-click navigates spatially toward the view direction", () => {
    const onNavigate = vi.fn();
    render(
      <PanoramaViewer
        textureSource="https://example.test/pano.jpg"
        heading={-90} // initial lon = 90 (facing east)
        currentPanoramaId={1}
        navigationCandidates={candidates()}
        onNavigate={onNavigate}
      />,
    );
    const viewer = screen.getByRole("application");
    // jsdom getBoundingClientRect returns zeros; stub a rect.
    viewer.getBoundingClientRect = () =>
      ({
        x: 0,
        y: 0,
        top: 0,
        left: 0,
        width: 1000,
        height: 1000,
        right: 1000,
        bottom: 1000,
        toJSON: () => {},
      }) as DOMRect;
    fireEvent.doubleClick(viewer, { clientX: 500, clientY: 900 });
    expect(onNavigate).toHaveBeenCalledWith(2);
  });
});
