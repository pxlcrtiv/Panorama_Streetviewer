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
  // Revoking synchronously after click() can cancel the download in
  // some browsers; defer briefly.
  setTimeout(() => URL.revokeObjectURL(url), 1000);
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
  const operationBusy = useStreetviewerStore((s) => s.operationBusy);
  const pendingShiftId = useStreetviewerStore((s) => s.pendingShiftId);
  const tourDestinationPending = useStreetviewerStore(
    (s) => s.tourDestinationPending,
  );
  const importFailures = useStreetviewerStore((s) => s.importFailures);
  const notice = useStreetviewerStore((s) => s.notice);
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
  const clearImportFailures = useStreetviewerStore(
    (s) => s.clearImportFailures,
  );
  const clearNotice = useStreetviewerStore((s) => s.clearNotice);
  const showNotice = useStreetviewerStore((s) => s.showNotice);
  const log = useStreetviewerStore((s) => s.log);

  const viewerRef = useRef<PanoramaViewerHandle>(null);
  const projectInputRef = useRef<HTMLInputElement>(null);
  const imagesInputRef = useRef<HTMLInputElement>(null);
  // Preserve the camera view only for the panorama we navigated to via
  // viewer arrows/markers/tours (derived, no effect-reset needed).
  // Keyed by project filename too: ids restart at 1 in a fresh project,
  // so an id-only match could wrongly preserve after loading another file.
  const [preserveTarget, setPreserveTarget] = useState<{
    id: number;
    filename: string;
  } | null>(null);
  const prevCurrentRef = useRef<Panorama | null>(null);
  // Two-step confirm for set-heading (replaces legacy window.confirm()):
  // first click arms for the current panorama, second click saves.
  const [headingArmedForId, setHeadingArmedForId] = useState<number | null>(
    null,
  );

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
  // Deps are only the tour fields: a panoramas refresh must not re-tween.
  const tourNextId = nextTourStepId(tour);
  const tourIndex = tour.index;
  const tourActive = tour.active;
  useEffect(() => {
    if (!tourActive || tourNextId === null) return;
    const state = useStreetviewerStore.getState();
    const current = state.panoramas.find(
      (p) => p.id === state.currentPanoramaId,
    );
    const next = state.panoramas.find((p) => p.id === tourNextId);
    if (!current || !next || !isValidLatLng(current) || !isValidLatLng(next))
      return;
    viewerRef.current?.navigateToBearing(initialBearingDegrees(current, next));
  }, [tourActive, tourIndex, tourNextId]);

  const handleViewerNavigate = (targetId: number) => {
    const from = prevCurrentRef.current ?? currentPanorama;
    const target = panoramas.find((p) => p.id === targetId);
    setPreserveTarget({ id: targetId, filename: projectFilename });
    void selectPanorama(targetId);
    if (from && target && isValidLatLng(from) && isValidLatLng(target)) {
      viewerRef.current?.navigateToBearing(initialBearingDegrees(from, target));
    }
  };

  const handleMapSelect = (id: number) => {
    setPreserveTarget(null);
    void selectPanorama(id);
  };

  const handleSetHeading = () => {
    if (!currentPanorama) return;
    const view = viewerRef.current?.getAngles();
    if (!view || !Number.isFinite(view.lon)) {
      log("Viewer view is unavailable; heading not saved.");
      return;
    }
    if (headingArmedForId !== currentPanorama.id) {
      setHeadingArmedForId(currentPanorama.id);
      setViewAngles(view);
      showNotice(
        `Click "Set current heading" again to save ${view.lon.toFixed(1)}° as the heading for ${currentPanorama.filename}.`,
      );
      return;
    }
    setHeadingArmedForId(null);
    setViewAngles(view);
    void setHeadingFromView();
  };

  const busy = status === "loading" || importProgress !== null || operationBusy;
  const connections = viewerConnections(currentPanorama, panoramas);
  const tourNextName =
    tourNextId !== null
      ? (panoramas.find((p) => p.id === tourNextId)?.filename ??
        `Panorama ${tourNextId}`)
      : null;

  return (
    <div className="sv-shell">
      <a className="sv-skip-link" href="#sv-viewer-pane">
        Skip to panorama viewer
      </a>
      <header className="sv-toolbar">
        <h1>360° Panorama Viewer</h1>
        <span className="sv-mode-badge">{isAdmin ? "Admin" : "Viewer"}</span>
        {(isAdmin || panoramas.length === 0) && (
          <button
            type="button"
            disabled={busy}
            onClick={() => projectInputRef.current?.click()}
          >
            Load Project File
          </button>
        )}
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
        {isAdmin && (
          <>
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
              Export Project File
            </button>
            <button
              type="button"
              className="secondary"
              disabled={busy || panoramas.length === 0}
              onClick={() => {
                void exportProjectZip().then((blob) => {
                  if (blob) {
                    const name =
                      projectFilename.replace(/\.(sqlite3?|db)$/i, "") ||
                      "panorama-project";
                    downloadBlob(blob, `${name}.zip`);
                  }
                });
              }}
            >
              Export Project ZIP
            </button>
          </>
        )}
        {isAdmin ? (
          <Link href="/">Viewer mode</Link>
        ) : (
          <Link href="/admin">Admin mode</Link>
        )}
      </header>

      {error && (
        <div className="sv-error-banner" role="alert">
          <span>{error}</span>
          {status === "error" && (
            <button type="button" onClick={() => void init()}>
              Retry
            </button>
          )}
          <button type="button" onClick={() => setError(null)}>
            Dismiss
          </button>
        </div>
      )}

      {notice && (
        <div className="sv-progress" role="status">
          <span>{notice}</span>{" "}
          <button type="button" onClick={clearNotice}>
            Dismiss
          </button>
        </div>
      )}

      {importFailures.length > 0 && (
        <div className="sv-error-banner" role="alert">
          <span>
            {importFailures.length} file(s) could not be imported:{" "}
            {importFailures.join("; ")}
          </span>
          <button type="button" onClick={clearImportFailures}>
            Dismiss
          </button>
        </div>
      )}

      {(pendingShiftId !== null || tourDestinationPending) && (
        <div className="sv-progress" role="status">
          {tourDestinationPending
            ? "Tour: shift-click the destination panorama on the map."
            : `Panorama ${pendingShiftId} selected — shift-click a second panorama to connect them.`}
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
            onShiftClickPanorama={(id) => {
              if (!isAdmin && !tourDestinationPending) {
                log("Switch to Admin mode to create connections.");
                return;
              }
              void handleShiftClick(id);
            }}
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

        <section
          className="sv-viewer-pane"
          id="sv-viewer-pane"
          tabIndex={-1}
          aria-label="Panorama viewer"
        >
          <PanoramaViewer
            ref={viewerRef}
            textureSource={textureBlob}
            heading={currentPanorama?.heading ?? 0}
            currentPanoramaId={currentPanoramaId}
            navigationCandidates={panoramas}
            connections={connections}
            tourNextStepId={tourNextId}
            preserveView={
              preserveTarget !== null &&
              preserveTarget.id === currentPanoramaId &&
              preserveTarget.filename === projectFilename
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
        <div
          className="sv-overlay-card"
          role="dialog"
          aria-labelledby="sv-empty-title"
        >
          <h2 id="sv-empty-title">360° Panorama Viewer</h2>
          <p>
            {isAdmin
              ? "Import 360° images (EXIF GPS is read automatically), load an existing project file, or start with the demo tour."
              : "Load a saved tour data file (e.g. panoramas.sqlite) or explore the demo tour."}
          </p>
          <div className="sv-overlay-actions">
            <button
              type="button"
              disabled={busy}
              onClick={() => projectInputRef.current?.click()}
            >
              Load Project File
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => void loadDemoTour()}
            >
              Load Demo Tour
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
          </div>
        </div>
      )}

      <input
        ref={projectInputRef}
        type="file"
        accept=".sqlite,.db,.sqlite3"
        hidden
        aria-label="Load project file"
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
