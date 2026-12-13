import type { Panorama } from "@/lib/types";

export interface InfoPanelProps {
  panorama: Panorama | null;
  /** Formatted Street name; "Fetching location…" while geocoding. */
  streetName?: string | null;
  /** Admin mode: offer to save the current view direction as Heading. */
  onSetHeading?: () => void;
}

/**
 * Location details overlay for the current panorama.
 * Values render as text (never innerHTML — legacy injected filenames via
 * innerHTML, an XSS hole with crafted filenames).
 */
export function InfoPanel({
  panorama,
  streetName = null,
  onSetHeading,
}: InfoPanelProps) {
  if (!panorama) return null;

  const formatCoord = (value: number): string =>
    Number.isFinite(value) ? value.toFixed(6) : "—";
  const formatHeading = (value: number): string =>
    Number.isFinite(value) ? `${value.toFixed(1)}°` : "—";

  return (
    <div className="info-panel">
      <div>Panorama: {panorama.filename}</div>
      <div>
        Position: {formatCoord(panorama.lat)}, {formatCoord(panorama.lng)}
      </div>
      <div>Heading: {formatHeading(panorama.heading)}</div>
      <div aria-live="polite">Street: {streetName ?? "Fetching location…"}</div>
      <div>
        Connections:{" "}
        {panorama.connections.length > 0
          ? panorama.connections.join(", ")
          : "none"}
      </div>
      {onSetHeading && (
        <button type="button" onClick={onSetHeading}>
          Set current heading
        </button>
      )}
    </div>
  );
}
