"use client";

/**
 * App shell: owns the store wiring between map, viewer, and overlays.
 * Viewer mode (`/`) is read/explore; Admin mode (`/admin`) additionally
 * allows image import, adding panoramas, manual connections, tours from
 * the map popup, and setting the heading from the current view.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import {
  PanoramaViewer,
  type PanoramaViewerHandle,
  type ViewerConnection,
} from "@/components/viewer/PanoramaViewer";
import { PanoramaMap } from "@/components/map/PanoramaMap";
import { InfoPanel } from "@/components/InfoPanel";
import { DebugPanel, resolveDebugVisibility } from "@/components/DebugPanel";
import { formatStreetName } from "@/lib/geocode";
import {
  initialBearingDegrees,
  haversineDistanceMeters,
  isValidLatLng,
} from "@/lib/geo";
import { nextTourStepId } from "@/lib/tour";
import { streetGeocoder, useStreetviewerStore } from "@/lib/store";
import type { Panorama } from "@/lib/types";
import "@/components/shell.css";

export type ShellMode = "viewer" | "admin";

function downloadBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  document.body.append(anchor);
  anchor.click();
  anchor.remove();
  URL.revokeObjectURL(url);
}

function viewerConnections(
  current: Panorama | null,
  panoramas: readonly Panorama[],
): ViewerConnection[] {
  if (!current || !isValidLatLng(current)) return [];
  const byId = new Map(panoramas.map((p) => [p.id, p]));
  const result: ViewerConnection[] = [];
  for (const connId of current.connections) {
    const target = byId.get(connId);
    if (!target || !isValidLatLng(target) || target.id === current.id) continue;
    result.push({
      panoramaId: target.id,
      bearing: initialBearingDegrees(current, target),
      distance: haversineDistanceMeters(current, target),
    });
  }
  return result;
}

export function StreetviewerShell({ mode }: { mode: ShellMode }) {
  const isAdmin = mode === "admin";
  const status = useStreetviewerStore((s) => s.status);
  const panoramas = useStreetviewerStore((s) => s.panoramas);
  const currentPanoramaId = useStreetviewerStore((s) => s.currentPanoramaId);
  const textureBlob = useStreetviewerStore((s) => s.textureBlob);
  const projectFilename = useStreetviewerStore((s) => s.projectFilename);
  const tour = useStreetviewerStore((s) => s.tour);
  const streetNames = useStreetviewerStore((s) => s.streetNames);
  const debugMessages = useStreetviewerStore((s) => s.debugMessages);
  const importProgress = useStreetviewerStore((s) => s.importProgress);
  const error = useStreetviewerStore((s) => s.error);

  const init = useStreetviewerStore((s) => s.init);
  const selectPanorama = useStreetviewerStore((s) => s.selectPanorama);
  const loadProjectFile = useStreetviewerStore((s) => s.loadProjectFile);
  const importImages = useStreetviewerStore((s) => s.importImages);
  const loadDemoTour = useStreetviewerStore((s) => s.loadDemoTour);
  const addPanoramaAt = useStreetviewerStore((s) => s.addPanoramaAt);
  const handleShiftClick = useStreetviewerStore((s) => s.handleShiftClick);
  const armManualConnection = useStreetviewerStore(
    (s) => s.armManualConnection,
  );
  const armTourDestination = useStreetviewerStore((s) => s.armTourDestination);
  const stopTour = useStreetviewerStore((s) => s.stopTour);
  const setViewAngles = useStreetviewerStore((s) => s.setViewAngles);
  const setHeadingFromView = useStreetviewerStore((s) => s.setHeadingFromView);
  const exportProjectZip = useStreetviewerStore((s) => s.exportProjectZip);
  const exportDatabase = useStreetviewerStore((s) => s.exportDatabase);
  const setError = useStreetviewerStore((s) => s.setError);
  const log = useStreetviewerStore((s) => s.log);

  const viewerRef = useRef<PanoramaViewerHandle>(null);
  const projectInputRef = useRef<HTMLInputElement>(null);
  const imagesInputRef = useRef<HTMLInputElement>(null);
  // Preserve the camera view only for the panorama we navigated to via
  // viewer arrows/markers/tours (derived, no effect-reset needed).
  const [preserveForId, setPreserveForId] = useState<number | null>(null);
  const prevCurrentRef = useRef<Panorama | null>(null);

  const debugVisible = useMemo(
    () =>
      resolveDebugVisibility(
        process.env.NODE_ENV === "development",
        typeof window !== "undefined" ? window.location.search : "",
      ),
    [],
  );

  useEffect(() => {
    void init();
  }, [init]);

  const currentPanorama =
    panoramas.find((p) => p.id === currentPanoramaId) ?? null;

  useEffect(() => {
    prevCurrentRef.current = currentPanorama;
  }, [currentPanorama]);

  // Orient the camera to the next tour step whenever the tour advances.
  const tourNextId = nextTourStepId(tour);
  useEffect(() => {
    if (!tour.active || tourNextId === null || !currentPanorama) return;
    const next = panoramas.find((p) => p.id === tourNextId);
    if (!next || !isValidLatLng(currentPanorama) || !isValidLatLng(next))
      return;
    viewerRef.current?.navigateToBearing(
      initialBearingDegrees(currentPanorama, next),
    );
  }, [tour.active, tour.index, tourNextId, currentPanorama, panoramas]);

  const handleViewerNavigate = (targetId: number) => {
    const from = prevCurrentRef.current ?? currentPanorama;
    const target = panoramas.find((p) => p.id === targetId);
    setPreserveForId(targetId);
    void selectPanorama(targetId);
    if (from && target && isValidLatLng(from) && isValidLatLng(target)) {
      viewerRef.current?.navigateToBearing(initialBearingDegrees(from, target));
    }
  };

  const handleMapSelect = (id: number) => {
    setPreserveForId(null);
    void selectPanorama(id);
  };

  const handleSetHeading = () => {
    if (!currentPanorama) return;
    const view = viewerRef.current?.getAngles();
    if (view) setViewAngles(view);
    const confirmed = window.confirm(
      `Set the current view (${view?.lon.toFixed(1) ?? "?"}°) as the heading for ${currentPanorama.filename}?`,
    );
    if (confirmed) void setHeadingFromView();
  };

  const busy = status === "loading" || importProgress !== null;
  const connections = viewerConnections(currentPanorama, panoramas);
  const tourNextName =
    tourNextId !== null
      ? (panoramas.find((p) => p.id === tourNextId)?.filename ??
        `Panorama ${tourNextId}`)
      : null;

  return (
    <div className="sv-shell">
      <header className="sv-toolbar">
        <h1>360° Panorama Viewer</h1>
        <span className="sv-mode-badge">{isAdmin ? "Admin" : "Viewer"}</span>
        <button
          type="button"
          disabled={busy}
          onClick={() => projectInputRef.current?.click()}
        >
          Load Project File
        </button>
        {isAdmin && (
          <button
            type="button"
            disabled={busy}
            onClick={() => imagesInputRef.current?.click()}
          >
            Import Images
          </button>
        )}
        {panoramas.length === 0 && (
          <button
            type="button"
            disabled={busy}
            onClick={() => void loadDemoTour()}
          >
            Load Demo Tour
          </button>
        )}
        <button
          type="button"
          className="secondary"
          disabled={busy || panoramas.length === 0}
          onClick={() => {
            void exportDatabase().then((blob) => {
              if (blob) downloadBlob(blob, projectFilename);
            });
          }}
        >
          Export Database
        </button>
        <button
          type="button"
          className="secondary"
          disabled={busy || panoramas.length === 0}
          onClick={() => {
            void exportProjectZip().then((blob) => {
              if (blob) {
                const name =
                  projectFilename.replace(/\.sqlite3?$/i, "") ||
                  "panorama-project";
                downloadBlob(blob, `${name}.zip`);
              }
            });
          }}
        >
          Export Project ZIP
        </button>
        {isAdmin ? (
          <Link href="/">Viewer mode</Link>
        ) : (
          <Link href="/admin">Admin mode</Link>
        )}
      </header>

      {error && (
        <div className="sv-error-banner" role="alert">
          <span>{error}</span>
          <button type="button" onClick={() => setError(null)}>
            Dismiss
          </button>
        </div>
      )}

      {importProgress && (
        <div className="sv-progress" role="status">
          Importing {importProgress.currentFile}… ({importProgress.done}/
          {importProgress.total} done)
        </div>
      )}

      <div className="sv-main">
        <section className="sv-map-pane" aria-label="Map">
          <PanoramaMap
            panoramas={panoramas}
            currentPanoramaId={currentPanoramaId}
            tourActive={tour.active}
            onSelectPanorama={handleMapSelect}
            onShiftClickPanorama={(id) => void handleShiftClick(id)}
            onAddPanoramaAt={
              isAdmin
                ? (point) =>
                    void addPanoramaAt(
                      point,
                      `panorama-${point.lat.toFixed(4)}-${point.lng.toFixed(4)}.jpg`,
                    )
                : undefined
            }
            onManualConnection={isAdmin ? armManualConnection : undefined}
            onStartTour={armTourDestination}
            onStopTour={stopTour}
            resolveStreetName={async (point) => {
              try {
                return formatStreetName(
                  await streetGeocoder.reverseGeocode(point),
                );
              } catch {
                return null;
              }
            }}
          />
        </section>

        <section className="sv-viewer-pane" aria-label="Panorama viewer">
          <PanoramaViewer
            ref={viewerRef}
            textureSource={textureBlob}
            heading={currentPanorama?.heading ?? 0}
            currentPanoramaId={currentPanoramaId}
            navigationCandidates={panoramas}
            connections={connections}
            tourNextStepId={tourNextId}
            preserveView={
              preserveForId !== null && preserveForId === currentPanoramaId
            }
            onNavigate={handleViewerNavigate}
            onViewChange={setViewAngles}
            onLog={log}
          />
          <InfoPanel
            panorama={currentPanorama}
            streetName={
              currentPanoramaId !== null
                ? (streetNames[currentPanoramaId] ?? null)
                : null
            }
            onSetHeading={isAdmin ? handleSetHeading : undefined}
          />
          <DebugPanel messages={debugMessages} visible={debugVisible} />
          {tour.active && (
            <div className="sv-tour-guidance" role="status">
              <span>
                Tour step {tour.index + 1}/{tour.path.length}
                {tourNextName
                  ? ` — next: ${tourNextName}`
                  : " — final panorama"}
              </span>
              <button type="button" onClick={stopTour}>
                Stop tour
              </button>
            </div>
          )}
        </section>
      </div>

      {status === "loading" && (
        <div className="sv-loading-overlay" role="status">
          Loading project…
        </div>
      )}

      {status === "empty" && (
        <div className="sv-overlay-card">
          <h2>360° Panorama Viewer</h2>
          <p>
            {isAdmin
              ? "Import 360° images (EXIF GPS is read automatically), load an existing project file, or start with the demo tour."
              : "Load a saved tour data file (e.g. panoramas.sqlite) or explore the demo tour."}
          </p>
          <div className="sv-overlay-actions">
            <button
              type="button"
              onClick={() => projectInputRef.current?.click()}
            >
              Load Tour Data File
            </button>
            <button type="button" onClick={() => void loadDemoTour()}>
              Load Demo Tour
            </button>
            {isAdmin && (
              <button
                type="button"
                onClick={() => imagesInputRef.current?.click()}
              >
                Import Images
              </button>
            )}
          </div>
        </div>
      )}

      <input
        ref={projectInputRef}
        type="file"
        accept=".sqlite,.db,.sqlite3"
        hidden
        aria-label="Load project database file"
        onChange={(event) => {
          const file = event.target.files?.[0];
          if (file) void loadProjectFile(file, file.name);
          event.target.value = "";
        }}
      />
      {isAdmin && (
        <input
          ref={imagesInputRef}
          type="file"
          accept="image/*"
          multiple
          hidden
          aria-label="Import panorama images"
          onChange={(event) => {
            const files = event.target.files;
            if (files && files.length > 0) void importImages([...files]);
            event.target.value = "";
          }}
        />
      )}
    </div>
  );
}
