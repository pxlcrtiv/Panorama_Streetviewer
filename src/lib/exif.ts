/**
 * EXIF GPS/heading extraction (replaces the legacy exif-js CDN + the
 * hand-rolled `loadImageWithExif` in db.js).
 *
 * Deviations from legacy `loadImageWithExif` (db.js), all deliberate:
 *  - heading is normalised to [0, 360) (CONTEXT.md) and `null` when absent
 *    (legacy stored 0, indistinguishable from a real north heading);
 *  - DMS without a hemisphere ref yields null coordinates (legacy also
 *    required the ref; silently assuming N/E would flip S/W points);
 *  - exifr's computed latitude/longitude are preferred over raw DMS;
 *  - each axis is range-checked independently (lat ±90, lng ±180).
 *
 * Two layers:
 *  - pure normalisers (`rationalToNumber`, `dmsToDecimalDegrees`,
 *    `normalizeExifGps`) — unit-tested against exif-js/exifr raw shapes;
 *  - `extractExifGps`, the thin async wrapper over exifr. It never throws:
 *    unreadable/non-image input yields all-null GPS (legacy import flow
 *    treated missing GPS as a warning and substituted defaults).
 */
import exifr from "exifr";
import { normalizeDegrees } from "@/lib/geo";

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

function refSign(ref: unknown): 1 | -1 | null {
  let text: unknown = ref;
  if (text !== null && typeof text === "object" && "value" in text) {
    text = (text as { value: unknown }).value;
  }
  if (text === "S" || text === "W") return -1;
  if (text === "N" || text === "E") return 1;
  return null;
}

/** Degrees-minutes-seconds array + hemisphere ref -> decimal degrees. */
export function dmsToDecimalDegrees(dms: unknown, ref: unknown): number | null {
  if (!Array.isArray(dms) || dms.length < 3) return null;
  const degrees = rationalToNumber(dms[0]);
  const minutes = rationalToNumber(dms[1]);
  const seconds = rationalToNumber(dms[2]);
  if (degrees === null || minutes === null || seconds === null) return null;
  const sign = refSign(ref);
  if (sign === null) return null;
  const result = (degrees + minutes / 60 + seconds / 3600) * sign;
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

  const coordinate = (
    valueKey: string,
    dmsKey: string,
    refKey: string,
    min: number,
    max: number,
  ): number | null =>
    inRange(rationalToNumber(tags[valueKey]), min, max) ??
    inRange(dmsToDecimalDegrees(tags[dmsKey], tags[refKey]), min, max);

  const latitude = coordinate(
    "latitude",
    "GPSLatitude",
    "GPSLatitudeRef",
    -90,
    90,
  );
  const longitude = coordinate(
    "longitude",
    "GPSLongitude",
    "GPSLongitudeRef",
    -180,
    180,
  );
  const rawHeading = rationalToNumber(tags.GPSImgDirection);
  const heading = rawHeading === null ? null : normalizeDegrees(rawHeading);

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
