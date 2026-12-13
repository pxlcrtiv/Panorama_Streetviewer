"use client";

/**
 * Three.js 360° panorama viewer.
 *
 * Replaces legacy viewer.js: equirectangular sphere mesh with a bounded
 * texture cache (+ disposal), cross-fade transitions, pointer drag
 * (mouse/touch via Pointer Events), wheel zoom, keyboard panning/zoom,
 * ground direction markers with raycast click, double-click spatial
 * navigation, compass + directional-arrow overlays.
 *
 * Simplified vs legacy: 3D "road arrows" are represented by the ground
 * markers plus the HTML directional arrows (the legacy arrow meshes had
 * broken lookAt/colour-restore behaviour); GSAP tweens are replaced by a
 * small rAF tween for camera bearing moves.
 */
import {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
} from "react";
import * as THREE from "three";
import { normalizeDegrees } from "@/lib/geo";
import type { PanoramaPoint } from "@/lib/types";
import {
  applyDrag,
  clampFov,
  clampLat,
  findNextPanoramaInView,
  signedRelativeBearing,
  type DirectionalConnection,
  type ViewAngles,
} from "@/lib/viewerMath";
import { Compass } from "@/components/viewer/Compass";
import { DirectionalArrows } from "@/components/viewer/DirectionalArrows";
import "@/components/viewer/viewer.css";

export type ViewerConnection = DirectionalConnection;

export interface PanoramaViewerProps {
  /** Panorama image: a Blob (from the Project DB) or a URL. */
  textureSource: Blob | string | null;
  /**
   * Panorama heading in degrees. On a non-preserved load the view resets
   * to heading + 180° (deliberate deviation: legacy reset lon=180 only for
   * the first mesh, leaving later panoramas at whatever angle the camera
   * had reached). Tours/arrow navigation pass preserveView instead.
   */
  heading?: number;
  currentPanoramaId?: number | null;
  /** All panoramas, for double-click spatial navigation. */
  navigationCandidates?: readonly PanoramaPoint[];
  connections?: readonly ViewerConnection[];
  tourNextStepId?: number | null;
  /** Keep the current lon/lat when the texture changes (tour/arrow moves). */
  preserveView?: boolean;
  onNavigate?: (panoramaId: number) => void;
  onViewChange?: (angles: ViewAngles) => void;
  onLog?: (message: string) => void;
  "aria-label"?: string;
}

export interface PanoramaViewerHandle {
  /** Animate the camera to face `bearing` (degrees), e.g. a tour step. */
  navigateToBearing: (bearing: number) => void;
  getAngles: () => ViewAngles;
}

const TEXTURE_CACHE_LIMIT = 6;
const TRANSITION_MS = 350;
const CLICK_MAX_MOVE_PX = 6;
const CLICK_MAX_MS = 400;

function prefersReducedMotion(): boolean {
  return (
    typeof window !== "undefined" &&
    typeof window.matchMedia === "function" &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches
  );
}

interface TweenState {
  fromLon: number;
  toLon: number;
  startedAt: number;
  durationMs: number;
}

interface TransitionState {
  startedAt: number;
  oldMesh: THREE.Mesh;
  newMesh: THREE.Mesh;
}

export const PanoramaViewer = forwardRef<
  PanoramaViewerHandle,
  PanoramaViewerProps
>(function PanoramaViewer(props, ref) {
  const {
    textureSource,
    heading = 0,
    currentPanoramaId = null,
    navigationCandidates,
    connections = [],
    tourNextStepId = null,
    preserveView = false,
    onNavigate,
    onViewChange,
    onLog,
    "aria-label":
      ariaLabel = "360 panorama viewer. Drag to look around, scroll to zoom, arrow keys to pan, plus and minus keys zoom.",
  } = props;

  const mountRef = useRef<HTMLDivElement>(null);
  const canvasWrapRef = useRef<HTMLDivElement>(null);
  const sceneRef = useRef<THREE.Scene | null>(null);
  const cameraRef = useRef<THREE.PerspectiveCamera | null>(null);
  const rendererRef = useRef<THREE.WebGLRenderer | null>(null);
  const meshRef = useRef<THREE.Mesh | null>(null);
  const markersRef = useRef<THREE.Group | null>(null);
  const anglesRef = useRef<ViewAngles>({
    lon: normalizeDegrees(heading + 180),
    lat: 0,
  });
  const fovRef = useRef(75);
  const textureCacheRef = useRef(new Map<string, THREE.Texture>());
  const blobKeyRef = useRef(new WeakMap<Blob, string>());
  const blobSeqRef = useRef(0);
  const tweenRef = useRef<TweenState | null>(null);
  const transitionRef = useRef<TransitionState | null>(null);
  const dragRef = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    startLon: number;
    startLat: number;
    startedAt: number;
    moved: boolean;
  } | null>(null);

  const [angles, setAngles] = useState<ViewAngles>(anglesRef.current);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [webglReady, setWebglReady] = useState(false);

  // Latest props for use inside stable callbacks/effects.
  const latestRef = useRef({
    preserveView,
    heading,
    onViewChange,
    onLog,
    onNavigate,
    currentPanoramaId,
    navigationCandidates,
  });
  latestRef.current = {
    preserveView,
    heading,
    onViewChange,
    onLog,
    onNavigate,
    currentPanoramaId,
    navigationCandidates,
  };

  const setAnglesBoth = useCallback((next: ViewAngles) => {
    anglesRef.current = next;
    setAngles(next);
    latestRef.current.onViewChange?.(next);
  }, []);

  const applyFov = useCallback((next: number) => {
    fovRef.current = clampFov(next);
    const camera = cameraRef.current;
    if (camera) {
      camera.fov = fovRef.current;
      camera.updateProjectionMatrix();
    }
  }, []);

  useImperativeHandle(ref, () => ({
    navigateToBearing(bearing: number) {
      tweenRef.current = {
        fromLon: anglesRef.current.lon,
        toLon: normalizeDegrees(bearing),
        startedAt: performance.now(),
        durationMs: prefersReducedMotion() ? 1 : 600,
      };
    },
    getAngles: () => anglesRef.current,
  }));

  // --- Scene setup (once) -------------------------------------------------
  useEffect(() => {
    const mount = mountRef.current;
    const textureCache = textureCacheRef.current;
    if (!mount) return;

    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
    } catch {
      setError(
        "WebGL is not available in this browser, so the panorama cannot be displayed.",
      );
      return;
    }
    renderer.setPixelRatio(window.devicePixelRatio);
    renderer.setSize(mount.clientWidth, mount.clientHeight);
    const canvasHost = canvasWrapRef.current ?? mount;
    canvasHost.appendChild(renderer.domElement);
    rendererRef.current = renderer;

    const scene = new THREE.Scene();
    sceneRef.current = scene;
    const camera = new THREE.PerspectiveCamera(
      fovRef.current,
      mount.clientWidth / Math.max(1, mount.clientHeight),
      1,
      1100,
    );
    const cameraTarget = new THREE.Vector3(0, 0, 0);
    cameraRef.current = camera;

    const markers = new THREE.Group();
    scene.add(markers);
    markersRef.current = markers;

    const resize = () => {
      const width = mount.clientWidth;
      const height = mount.clientHeight;
      if (width === 0 || height === 0) return;
      camera.aspect = width / height;
      camera.updateProjectionMatrix();
      renderer.setSize(width, height);
    };
    const observer =
      typeof ResizeObserver !== "undefined" ? new ResizeObserver(resize) : null;
    observer?.observe(mount);
    setWebglReady(true);

    const easeInOut = (t: number): number =>
      t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2;

    let raf = 0;
    const animate = () => {
      raf = requestAnimationFrame(animate);
      const now = performance.now();

      const tween = tweenRef.current;
      if (tween) {
        const t = Math.min(1, (now - tween.startedAt) / tween.durationMs);
        const delta = signedRelativeBearing(tween.toLon, tween.fromLon);
        const lon = normalizeDegrees(tween.fromLon + delta * easeInOut(t));
        anglesRef.current = { ...anglesRef.current, lon };
        setAngles(anglesRef.current);
        if (t >= 1) {
          tweenRef.current = null;
          latestRef.current.onViewChange?.(anglesRef.current);
        }
      }

      const transition = transitionRef.current;
      if (transition) {
        const t = Math.min(1, (now - transition.startedAt) / TRANSITION_MS);
        const oldMat = transition.oldMesh.material as THREE.MeshBasicMaterial;
        const newMat = transition.newMesh.material as THREE.MeshBasicMaterial;
        oldMat.opacity = 1 - t;
        newMat.opacity = t;
        if (t >= 1) {
          scene.remove(transition.oldMesh);
          transition.oldMesh.geometry.dispose();
          oldMat.dispose();
          transitionRef.current = null;
          setIsLoading(false);
        }
      }

      const { lon, lat } = anglesRef.current;
      const phi = THREE.MathUtils.degToRad(90 - lat);
      const theta = THREE.MathUtils.degToRad(lon);
      cameraTarget.x = Math.sin(phi) * Math.cos(theta);
      cameraTarget.y = Math.cos(phi);
      cameraTarget.z = Math.sin(phi) * Math.sin(theta);
      camera.lookAt(cameraTarget);
      renderer.render(scene, camera);
    };
    animate();

    return () => {
      cancelAnimationFrame(raf);
      observer?.disconnect();
      tweenRef.current = null;
      // Finalize any in-flight cross-fade so its old mesh is not leaked.
      const transition = transitionRef.current;
      if (transition) {
        scene.remove(transition.oldMesh);
        transition.oldMesh.geometry.dispose();
        (transition.oldMesh.material as THREE.Material).dispose();
        transitionRef.current = null;
      }
      if (meshRef.current) {
        scene.remove(meshRef.current);
        meshRef.current.geometry.dispose();
        (meshRef.current.material as THREE.Material).dispose();
        meshRef.current = null;
      }
      for (const child of [...markers.children]) {
        markers.remove(child);
        const markerMesh = child as THREE.Mesh;
        markerMesh.geometry.dispose();
        (markerMesh.material as THREE.Material).dispose();
      }
      for (const texture of textureCache.values()) texture.dispose();
      textureCache.clear();
      renderer.dispose();
      if (renderer.domElement.parentNode) {
        renderer.domElement.parentNode.removeChild(renderer.domElement);
      }
      rendererRef.current = null;
      sceneRef.current = null;
      cameraRef.current = null;
      markersRef.current = null;
    };
    // Scene is created once per mount.
  }, []);

  // --- Wheel zoom (non-passive so page zoom/scroll is prevented) ----------
  useEffect(() => {
    const mount = mountRef.current;
    if (!mount) return;
    const onWheel = (event: WheelEvent) => {
      event.preventDefault();
      applyFov(fovRef.current + event.deltaY * 0.05);
    };
    mount.addEventListener("wheel", onWheel, { passive: false });
    return () => mount.removeEventListener("wheel", onWheel);
  }, [applyFov]);

  // Finalize an in-flight cross-fade immediately (remove + dispose the old
  // mesh, snap the new one opaque). Used when the texture changes mid-fade
  // and on unmount, so an interrupted transition never leaks meshes.
  const finalizeTransition = useCallback(() => {
    const scene = sceneRef.current;
    const transition = transitionRef.current;
    if (!scene || !transition) return;
    scene.remove(transition.oldMesh);
    transition.oldMesh.geometry.dispose();
    (transition.oldMesh.material as THREE.Material).dispose();
    (transition.newMesh.material as THREE.MeshBasicMaterial).opacity = 1;
    transitionRef.current = null;
  }, []);

  // --- Texture loading -----------------------------------------------------
  useEffect(() => {
    if (!webglReady) return;
    const scene = sceneRef.current;
    if (!scene) return;

    if (textureSource === null) {
      setIsLoading(false);
      return;
    }

    const isBlob = textureSource instanceof Blob;
    let cacheKey: string;
    if (isBlob) {
      // Stable per-Blob key (WeakMap): object URLs are fresh per effect run
      // and would never hit the cache.
      let key = blobKeyRef.current.get(textureSource);
      if (!key) {
        blobSeqRef.current += 1;
        key = `blob#${blobSeqRef.current}`;
        blobKeyRef.current.set(textureSource, key);
      }
      cacheKey = key;
    } else {
      cacheKey = `url:${textureSource}`;
    }
    const url = isBlob ? URL.createObjectURL(textureSource) : textureSource;

    setIsLoading(true);
    setError(null);

    const cache = textureCacheRef.current;
    const cached = cache.get(cacheKey);
    if (cached) {
      // LRU refresh on hit.
      cache.delete(cacheKey);
      cache.set(cacheKey, cached);
    }

    const applyTexture = (texture: THREE.Texture) => {
      if (!cached) {
        cache.set(cacheKey, texture);
        if (cache.size > TEXTURE_CACHE_LIMIT) {
          const protectedTextures = new Set<THREE.Texture>();
          const currentMesh = meshRef.current;
          if (currentMesh) {
            const map = (currentMesh.material as THREE.MeshBasicMaterial).map;
            if (map) protectedTextures.add(map);
          }
          const inflight = transitionRef.current?.newMesh;
          if (inflight) {
            const map = (inflight.material as THREE.MeshBasicMaterial).map;
            if (map) protectedTextures.add(map);
          }
          for (const [key, entry] of cache) {
            if (cache.size <= TEXTURE_CACHE_LIMIT) break;
            // Never evict the texture on screen (or fading in) — evicting
            // it would blank the current panorama.
            if (key === cacheKey || protectedTextures.has(entry)) continue;
            entry.dispose();
            cache.delete(key);
          }
        }
      }
      texture.colorSpace = THREE.SRGBColorSpace;

      const geometry = new THREE.SphereGeometry(500, 60, 40);
      geometry.scale(-1, 1, 1);
      const material = new THREE.MeshBasicMaterial({ map: texture });
      const mesh = new THREE.Mesh(geometry, material);

      if (!latestRef.current.preserveView) {
        setAnglesBoth({
          lon: normalizeDegrees(latestRef.current.heading + 180),
          lat: 0,
        });
      }

      // A new panorama mid-fade finalizes the previous one first;
      // otherwise its old mesh would leak (never removed/disposed).
      finalizeTransition();

      const oldMesh = meshRef.current;
      if (oldMesh) {
        material.transparent = true;
        material.opacity = 0;
        scene.add(mesh);
        meshRef.current = mesh;
        transitionRef.current = {
          startedAt: performance.now(),
          oldMesh,
          newMesh: mesh,
        };
      } else {
        scene.add(mesh);
        meshRef.current = mesh;
        setIsLoading(false);
      }
    };

    if (cached) {
      applyTexture(cached);
      return () => {
        if (isBlob) URL.revokeObjectURL(url);
      };
    }

    let cancelled = false;
    new THREE.TextureLoader().load(
      url,
      (texture) => {
        if (cancelled) {
          texture.dispose();
          return;
        }
        applyTexture(texture);
      },
      undefined,
      () => {
        if (cancelled) return;
        setIsLoading(false);
        setError("The panorama could not be loaded.");
        latestRef.current.onLog?.("Failed to load panorama texture.");
      },
    );
    return () => {
      cancelled = true;
      if (isBlob) URL.revokeObjectURL(url);
    };
  }, [textureSource, webglReady, setAnglesBoth, finalizeTransition]);

  // --- Ground markers -------------------------------------------------------
  // Visual direction cues in 3D; the HTML directional arrows are their
  // keyboard/screen-reader equivalent (same connections, real buttons).
  useEffect(() => {
    const group = markersRef.current;
    if (!group || !webglReady) return;

    for (const child of [...group.children]) {
      group.remove(child);
      const mesh = child as THREE.Mesh;
      mesh.geometry.dispose();
      (mesh.material as THREE.Material).dispose();
    }

    for (const connection of connections) {
      const rad = THREE.MathUtils.degToRad(connection.bearing);
      const geometry = new THREE.CircleGeometry(14, 24);
      const material = new THREE.MeshBasicMaterial({
        color: connection.panoramaId === tourNextStepId ? 0x00e676 : 0xff5252,
        transparent: true,
        opacity: 0.85,
        side: THREE.DoubleSide,
        depthTest: false,
      });
      const marker = new THREE.Mesh(geometry, material);
      marker.rotation.x = -Math.PI / 2;
      marker.position.set(80 * Math.sin(rad), -470, 80 * Math.cos(rad));
      marker.userData = { panoramaId: connection.panoramaId };
      group.add(marker);
    }
  }, [connections, tourNextStepId, webglReady]);

  // --- Pointer interaction ---------------------------------------------------
  const pickMarkerAt = useCallback(
    (clientX: number, clientY: number): number | null => {
      const mount = mountRef.current;
      const camera = cameraRef.current;
      const group = markersRef.current;
      if (!mount || !camera || !group) return null;
      const rect = mount.getBoundingClientRect();
      if (rect.width === 0 || rect.height === 0) return null;
      const pointer = new THREE.Vector2(
        ((clientX - rect.left) / rect.width) * 2 - 1,
        -((clientY - rect.top) / rect.height) * 2 + 1,
      );
      const raycaster = new THREE.Raycaster();
      raycaster.setFromCamera(pointer, camera);
      const hits = raycaster.intersectObjects(group.children, false);
      const first = hits[0];
      if (!first) return null;
      const id = first.object.userData.panoramaId;
      return typeof id === "number" ? id : null;
    },
    [],
  );

  const onPointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    // Interactive overlays (directional-arrow buttons) must receive their
    // own clicks: starting a drag (and setPointerCapture on the root)
    // would retarget the pointerup/click away from the button.
    if (
      (event.target as HTMLElement).closest(
        "button, a, input, select, textarea",
      )
    ) {
      return;
    }
    if (dragRef.current) return;
    tweenRef.current = null;
    dragRef.current = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      startLon: anglesRef.current.lon,
      startLat: anglesRef.current.lat,
      startedAt: performance.now(),
      moved: false,
    };
    event.currentTarget.setPointerCapture?.(event.pointerId);
  };

  const onPointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    const dx = event.clientX - drag.startX;
    const dy = event.clientY - drag.startY;
    if (Math.hypot(dx, dy) > CLICK_MAX_MOVE_PX) drag.moved = true;
    setAnglesBoth(
      applyDrag({ lon: drag.startLon, lat: drag.startLat }, { dx, dy }),
    );
  };

  const onPointerUp = (event: ReactPointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    dragRef.current = null;
    if (!drag || drag.pointerId !== event.pointerId || drag.moved) return;
    if (performance.now() - drag.startedAt > CLICK_MAX_MS) return;
    const targetId = pickMarkerAt(event.clientX, event.clientY);
    if (targetId !== null) latestRef.current.onNavigate?.(targetId);
  };

  const onDoubleClick = (event: React.MouseEvent<HTMLDivElement>) => {
    const {
      onNavigate: navigate,
      currentPanoramaId: currentId,
      navigationCandidates: candidates,
    } = latestRef.current;
    if (
      !navigate ||
      currentId === null ||
      !candidates ||
      candidates.length === 0
    )
      return;
    const mount = mountRef.current;
    if (!mount) return;
    const rect = mount.getBoundingClientRect();
    if (rect.height === 0) return;

    const markerId = pickMarkerAt(event.clientX, event.clientY);
    if (markerId !== null) {
      navigate(markerId);
      return;
    }
    const current = candidates.find((p) => p.id === currentId);
    if (!current) return;
    const hit = findNextPanoramaInView({
      panoramas: candidates,
      currentPanorama: current,
      lon: anglesRef.current.lon,
      clickYRatio: (event.clientY - rect.top) / rect.height,
    });
    if (hit) navigate(hit.panorama.id);
  };

  const onKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    const { lon, lat } = anglesRef.current;
    switch (event.key) {
      case "ArrowLeft":
        setAnglesBoth({ lon: normalizeDegrees(lon + 5), lat });
        event.preventDefault();
        break;
      case "ArrowRight":
        setAnglesBoth({ lon: normalizeDegrees(lon - 5), lat });
        event.preventDefault();
        break;
      case "ArrowUp":
        setAnglesBoth({ lon, lat: clampLat(lat + 5) });
        event.preventDefault();
        break;
      case "ArrowDown":
        setAnglesBoth({ lon, lat: clampLat(lat - 5) });
        event.preventDefault();
        break;
      case "+":
      case "=":
        applyFov(fovRef.current - 5);
        event.preventDefault();
        break;
      case "-":
      case "_":
        applyFov(fovRef.current + 5);
        event.preventDefault();
        break;
      default:
        break;
    }
  };

  return (
    <div
      className="pv-root"
      ref={mountRef}
      tabIndex={0}
      role="region"
      aria-label={ariaLabel}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={() => {
        dragRef.current = null;
      }}
      onDoubleClick={onDoubleClick}
      onKeyDown={onKeyDown}
    >
      <div className="pv-canvas-wrap" ref={canvasWrapRef} aria-hidden="true" />
      <Compass lon={angles.lon} />
      <DirectionalArrows
        connections={connections}
        lon={angles.lon}
        tourNextStepId={tourNextStepId}
        onNavigate={(id) => onNavigate?.(id)}
      />
      {isLoading && (
        <div className="pv-loading" role="status">
          Loading panorama…
        </div>
      )}
      {error && (
        <div className="pv-error" role="alert">
          {error}
        </div>
      )}
    </div>
  );
});
