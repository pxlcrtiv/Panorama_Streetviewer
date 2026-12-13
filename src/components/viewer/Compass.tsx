interface CompassProps {
  /** Current view longitude in degrees, [0, 360). */
  lon: number;
}

/** Compass overlay: the dial rotates with the view longitude (legacy behaviour). */
export function Compass({ lon }: CompassProps) {
  return (
    <div className="pv-compass" aria-hidden="true">
      <div
        className="pv-compass-inner"
        style={{ transform: `rotate(${lon}deg)` }}
      >
        <div className="pv-compass-needle" />
        <div className="pv-compass-text">N</div>
      </div>
    </div>
  );
}
