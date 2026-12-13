/**
 * EXIF GPS/heading extraction (replaces the legacy exif-js CDN + the
 * hand-rolled `loadImageWithExif` in db.js).
 *
 * Two layers:
 *  - pure normalisers (`rationalToNumber`, `dmsToDecimalDegrees`,
 *    `normalizeExifGps`) — unit-tested against exif-js/exifr raw shapes;
 *  - `extractExifGps`, the thin async wrapper over exifr. It never throws:
 *    unreadable/non-image input yields all-null GPS (legacy import flow
 *    treated missing GPS as a warning and substituted defaults).
 */
import exifr from "exifr";

export interface ExifGps {
  latitude: number | null;
  longitude: number | null;
  heading: number | null;
}

export const NO_GPS: ExifGps = {
  latitude: null,
  longitude: null,
  heading: null,
};

type RationalLike =
  | number
  | string
  | { numerator: number; denominator: number }
  | undefined
  | null;

/** Coerce an EXIF value (number, numeric string, or rational) to a finite number. */
export function rationalToNumber(value: unknown): number | null {
  if (typeof value === "number") {
    return Number.isFinite(value) ? value : null;
  }
  if (typeof value === "string") {
    const parsed = Number(value);
    return value.trim() !== "" && Number.isFinite(parsed) ? parsed : null;
  }
  if (value !== null && typeof value === "object") {
    const { numerator, denominator } = value as {
      numerator: RationalLike;
      denominator: RationalLike;
    };
    const num = rationalToNumber(numerator);
    const den = rationalToNumber(denominator);
    if (num === null || den === null || den === 0) return null;
    const result = num / den;
    return Number.isFinite(result) ? result : null;
  }
  return null;
}

function refSign(ref: unknown): 1 | -1 {
  let text: unknown = ref;
  if (text !== null && typeof text === "object" && "value" in text) {
    text = (text as { value: unknown }).value;
  }
  if (typeof text === "string" && (text === "S" || text === "W")) return -1;
  return 1;
}

/** Degrees-minutes-seconds array + hemisphere ref -> decimal degrees. */
export function dmsToDecimalDegrees(dms: unknown, ref: unknown): number | null {
  if (!Array.isArray(dms) || dms.length < 3) return null;
  const degrees = rationalToNumber(dms[0]);
  const minutes = rationalToNumber(dms[1]);
  const seconds = rationalToNumber(dms[2]);
  if (degrees === null || minutes === null || seconds === null) return null;
  const result = (degrees + minutes / 60 + seconds / 3600) * refSign(ref);
  return Number.isFinite(result) ? result : null;
}

function inRange(
  value: number | null,
  min: number,
  max: number,
): number | null {
  return value !== null && value >= min && value <= max ? value : null;
}

/** Normalise a raw tag dictionary (exifr/exif-js shaped) to typed GPS. */
export function normalizeExifGps(
  tags: Record<string, unknown> | undefined | null,
): ExifGps {
  if (!tags) return { ...NO_GPS };

  const latitude =
    inRange(rationalToNumber(tags.latitude), -90, 90) ??
    inRange(
      dmsToDecimalDegrees(tags.GPSLatitude, tags.GPSLatitudeRef),
      -90,
      90,
    );
  const longitude =
    inRange(rationalToNumber(tags.longitude), -180, 180) ??
    inRange(
      dmsToDecimalDegrees(tags.GPSLongitude, tags.GPSLongitudeRef),
      -180,
      180,
    );
  const heading = rationalToNumber(tags.GPSImgDirection);

  return { latitude, longitude, heading };
}

/**
 * Extract GPS + heading from an image File/Blob/ArrayBuffer via exifr.
 * Never throws; returns all-null GPS when nothing readable is found.
 */
export async function extractExifGps(
  source: Blob | ArrayBuffer | Uint8Array,
): Promise<ExifGps> {
  try {
    // exifr accepts Blob in browsers; normalising to ArrayBuffer keeps the
    // behaviour identical in every runtime (verified against a real EXIF JPEG).
    const buffer =
      source instanceof ArrayBuffer
        ? source
        : source instanceof Uint8Array
          ? source.buffer.slice(
              source.byteOffset,
              source.byteOffset + source.byteLength,
            )
          : await source.arrayBuffer();
    const tags = (await exifr.parse(buffer, { gps: true })) as
      Record<string, unknown> | undefined;
    return normalizeExifGps(tags);
  } catch {
    return { ...NO_GPS };
  }
}
