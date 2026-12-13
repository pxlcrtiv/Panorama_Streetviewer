import {
  closestByCardinal,
  signedRelativeBearing,
  type DirectionalConnection,
} from "@/lib/viewerMath";
import type { Cardinal8 } from "@/lib/geo";

const CARDINAL_CENTER_DEG: Record<Cardinal8, number> = {
  N: 0,
  NE: 45,
  E: 90,
  SE: 135,
  S: 180,
  SW: 225,
  W: 270,
  NW: 315,
};

export interface DirectionalArrowsProps {
  connections: readonly DirectionalConnection[];
  /** Current view longitude in degrees. */
  lon: number;
  tourNextStepId?: number | null;
  onNavigate: (panoramaId: number) => void;
}

/**
 * Screen-space navigation arrows. One arrow per cardinal direction (the
 * closest connection in that direction), placed on a ring around the view
 * centre at its bearing relative to where the viewer is currently looking,
 * so arrows move as the camera pans (the legacy overlay used fixed screen
 * positions per absolute direction, which misled once the camera turned).
 */
export function DirectionalArrows({
  connections,
  lon,
  tourNextStepId = null,
  onNavigate,
}: DirectionalArrowsProps) {
  const closest = closestByCardinal(connections);
  if (closest.size === 0) return null;

  return (
    <div className="pv-arrows">
      {[...closest.entries()].map(([direction, connection]) => {
        const relative = signedRelativeBearing(
          CARDINAL_CENTER_DEG[direction],
          lon,
        );
        const rad = (relative * Math.PI) / 180;
        const x = Math.min(93, Math.max(7, 50 + 40 * Math.sin(rad)));
        const y = Math.min(90, Math.max(10, 50 - 38 * Math.cos(rad)));
        const isTourStep = connection.panoramaId === tourNextStepId;
        return (
          <button
            key={direction}
            type="button"
            className={`pv-arrow${isTourStep ? " is-tour-step" : ""}`}
            style={{
              left: `${x}%`,
              top: `${y}%`,
              transform: `rotate(${relative}deg)`,
            }}
            aria-label={`Go to panorama ${connection.panoramaId} (${direction}, about ${Math.round(connection.distance)} metres away)`}
            onClick={() => onNavigate(connection.panoramaId)}
          >
            <svg viewBox="0 0 100 100" aria-hidden="true">
              <polygon points="50,12 82,88 50,72 18,88" />
            </svg>
          </button>
        );
      })}
    </div>
  );
}
