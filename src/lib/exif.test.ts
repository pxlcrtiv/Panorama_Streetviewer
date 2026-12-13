import { describe, expect, it } from "vitest";
import {
  dmsToDecimalDegrees,
  extractExifGps,
  normalizeExifGps,
  rationalToNumber,
} from "@/lib/exif";

describe("rationalToNumber", () => {
  it("passes finite numbers through", () => {
    expect(rationalToNumber(12.5)).toBe(12.5);
    expect(rationalToNumber(0)).toBe(0);
  });

  it("converts {numerator, denominator} rationals (exif-js shape)", () => {
    expect(rationalToNumber({ numerator: 25, denominator: 2 })).toBe(12.5);
    expect(rationalToNumber({ numerator: 0, denominator: 0 })).toBeNull();
  });

  it("parses numeric strings and rejects junk", () => {
    expect(rationalToNumber("45.5")).toBe(45.5);
    expect(rationalToNumber("north")).toBeNull();
    expect(rationalToNumber(undefined)).toBeNull();
    expect(rationalToNumber(null)).toBeNull();
    expect(rationalToNumber(NaN)).toBeNull();
  });
});

describe("dmsToDecimalDegrees", () => {
  it("converts N/E degrees-minutes-seconds", () => {
    // 39° 45' 43.2" N = 39 + 45/60 + 43.2/3600 = 39.762
    expect(dmsToDecimalDegrees([39, 45, 43.2], "N")).toBeCloseTo(39.762, 9);
    expect(dmsToDecimalDegrees([84, 11, 24], "E")).toBeCloseTo(84.19, 9);
  });

  it("negates for S/W references, including {value} ref objects", () => {
    expect(dmsToDecimalDegrees([33, 51, 0], "S")).toBeCloseTo(-33.85, 9);
    // 0° 7' 24" = 7/60 + 24/3600 = 0.12333°
    expect(dmsToDecimalDegrees([0, 7, 24], { value: "W" })).toBeCloseTo(
      -0.1233333333,
      9,
    );
  });

  it("handles rational parts and rejects malformed input", () => {
    expect(
      dmsToDecimalDegrees(
        [
          { numerator: 39, denominator: 1 },
          { numerator: 45, denominator: 1 },
          { numerator: 432, denominator: 10 },
        ],
        "N",
      ),
    ).toBeCloseTo(39.762, 9);
    expect(dmsToDecimalDegrees([39, 45], "N")).toBeNull();
    expect(dmsToDecimalDegrees("nope", "N")).toBeNull();
    expect(
      dmsToDecimalDegrees([{ numerator: 1, denominator: 0 }, 0, 0], "N"),
    ).toBeNull();
  });
});

describe("normalizeExifGps", () => {
  it("prefers exifr's computed latitude/longitude when present", () => {
    const gps = normalizeExifGps({
      latitude: 39.76,
      longitude: -84.19,
      GPSImgDirection: 123,
    });
    expect(gps).toEqual({ latitude: 39.76, longitude: -84.19, heading: 123 });
  });

  it("falls back to DMS + ref tags", () => {
    const gps = normalizeExifGps({
      GPSLatitude: [39, 45, 43.2],
      GPSLatitudeRef: "N",
      GPSLongitude: [84, 11, 24],
      GPSLongitudeRef: "W",
      GPSImgDirection: { numerator: 90, denominator: 1 },
    });
    expect(gps.latitude).toBeCloseTo(39.762, 9);
    expect(gps.longitude).toBeCloseTo(-84.19, 9);
    expect(gps.heading).toBe(90);
  });

  it("returns nulls for missing/invalid tags instead of throwing", () => {
    expect(normalizeExifGps(undefined)).toEqual({
      latitude: null,
      longitude: null,
      heading: null,
    });
    expect(normalizeExifGps({ GPSLatitude: [999] })).toEqual({
      latitude: null,
      longitude: null,
      heading: null,
    });
  });

  it("normalises heading into [0, 360) and nulls a missing heading", () => {
    expect(normalizeExifGps({ GPSImgDirection: 370 }).heading).toBe(10);
    expect(normalizeExifGps({ GPSImgDirection: -10 }).heading).toBe(350);
    expect(normalizeExifGps({}).heading).toBeNull();
  });

  it("returns null coordinates for DMS without a hemisphere ref", () => {
    expect(normalizeExifGps({ GPSLatitude: [33, 51, 0] }).latitude).toBeNull();
    expect(dmsToDecimalDegrees([33, 51, 0], undefined)).toBeNull();
  });

  it("rejects computed coordinates outside lat/lng ranges", () => {
    const gps = normalizeExifGps({ latitude: 123, longitude: -84.19 });
    expect(gps.latitude).toBeNull();
    expect(gps.longitude).toBe(-84.19);
  });
});

// Minimal 8x8 JPEG with EXIF GPS (39.762N, 84.19W, heading 123.4°),
// generated with piexif. Guards the real exifr integration, not just shapes.
const EXIF_JPEG_BASE64 =
  "/9j/4AAQSkZJRgABAQAAAQABAAD/4QCkRXhpZgAATU0AKgAAAAgAAYglAAQAAAABAAAAGgAAAAAABgABAAIAAAACTgAAAAACAAUA" +
  "AAADAAAAZAADAAIAAAACVwAAAAAEAAUAAAADAAAAfAAQAAIAAAACVAAAAAARAAUAAAABAAAAlAAAACcAAAABAAAALQAAAAEAABDg" +
  "AAAAZAAAAFQAAAABAAAACwAAAAEAAAlgAAAAZAAABNIAAAAK/9sAQwAIBgYHBgUIBwcHCQkICgwUDQwLCwwZEhMPFB0aHx4dGhwc" +
  "ICQuJyAiLCMcHCg3KSwwMTQ0NB8nOT04MjwuMzQy/9sAQwEJCQkMCwwYDQ0YMiEcITIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIy" +
  "MjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIy/8AAEQgACAAIAwEiAAIRAQMRAf/EAB8AAAEFAQEBAQEBAAAAAAAAAAABAgMEBQYHCAkK" +
  "C//EALUQAAIBAwMCBAMFBQQEAAABfQECAwAEEQUSITFBBhNRYQcicRQygZGhCCNCscEVUtHwJDNicoIJChYXGBkaJSYnKCkqNDU2" +
  "Nzg5OkNERUZHSElKU1RVVldYWVpjZGVmZ2hpanN0dXZ3eHl6g4SFhoeIiYqSk5SVlpeYmZqio6Slpqeoqaqys7S1tre4ubrCw8TF" +
  "xsfIycrS09TV1tfY2drh4uPk5ebn6Onq8fLz9PX29/j5+v/EAB8BAAMBAQEBAQEBAQEAAAAAAAABAgMEBQYHCAkKC//EALURAAIB" +
  "AgQEAwQHBQQEAAECdwABAgMRBAUhMQYSQVEHYXETIjKBCBRCkaGxwQkjM1LwFWJy0QoWJDThJfEXGBkaJicoKSo1Njc4OTpDREVG" +
  "R0hJSlNUVVZXWFlaY2RlZmdoaWpzdHV2d3h5eoKDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT" +
  "1NXW19jZ2uLj5OXm5+jp6vLz9PX29/j5+v/aAAwDAQACEQMRAD8A4qiiivJPcP/Z";

describe("extractExifGps", () => {
  it("extracts GPS from a real EXIF JPEG blob", async () => {
    const bytes = Uint8Array.from(Buffer.from(EXIF_JPEG_BASE64, "base64"));
    const gps = await extractExifGps(new Blob([bytes], { type: "image/jpeg" }));
    expect(gps.latitude).toBeCloseTo(39.762, 6);
    expect(gps.longitude).toBeCloseTo(-84.19, 6);
    expect(gps.heading).toBeCloseTo(123.4, 6);
  });

  it("returns null GPS for a non-image blob (no throw)", async () => {
    const blob = new Blob(["not an image"], { type: "text/plain" });
    await expect(extractExifGps(blob)).resolves.toEqual({
      latitude: null,
      longitude: null,
      heading: null,
    });
  });
});
