/**
 * Built-in demo tour: four synthetic equirectangular panoramas along a
 * short street near the legacy default centre (Dayton, OH), spaced ~18 m
 * apart so auto-connections form a chain 1-2-3-4.
 *
 * Images are drawn on a canvas at runtime (browser only) so the app works
 * with zero user files. `DEMO_PANORAMAS` metadata is environment-independent
 * and unit-tested; pixel generation needs a real canvas (Playwright).
 */
import { computeAutoConnections } from "@/lib/connections";
import type { PanoramaRepository } from "@/lib/db/repository";
import type { LatLng } from "@/lib/types";

export interface DemoPanoramaSpec extends LatLng {
  id: number;
  filename: string;
  heading: number;
  label: string;
  /** Sky/ground hues for the synthetic scene. */
  skyHue: number;
  groundHue: number;
}

const BASE: LatLng = { lat: 39.76, lng: -84.19 };
// ~18 m east per step at this latitude (0.00021° lng ≈ 18 m).
const STEP_LNG = 0.00021;

export const DEMO_PANORAMAS: readonly DemoPanoramaSpec[] = [
  {
    id: 1,
    filename: "demo-1-library.jpg",
    lat: BASE.lat,
    lng: BASE.lng,
    heading: 90,
    label: "1 · Library Corner",
    skyHue: 205,
    groundHue: 95,
  },
  {
    id: 2,
    filename: "demo-2-market.jpg",
    lat: BASE.lat,
    lng: BASE.lng + STEP_LNG,
    heading: 90,
    label: "2 · Market Square",
    skyHue: 160,
    groundHue: 45,
  },
  {
    id: 3,
    filename: "demo-3-station.jpg",
    lat: BASE.lat,
    lng: BASE.lng + 2 * STEP_LNG,
    heading: 90,
    label: "3 · Station Forecourt",
    skyHue: 260,
    groundHue: 120,
  },
  {
    id: 4,
    filename: "demo-4-riverwalk.jpg",
    lat: BASE.lat,
    lng: BASE.lng + 3 * STEP_LNG,
    heading: 90,
    label: "4 · Riverwalk Gate",
    skyHue: 20,
    groundHue: 180,
  },
];

/** Expected auto-connection chain for the demo coordinates (tested). */
export function demoAutoConnections(): Map<number, number[]> {
  return computeAutoConnections(
    DEMO_PANORAMAS.map((d) => ({
      id: d.id,
      lat: d.lat,
      lng: d.lng,
    })),
  );
}

function drawDemoPanorama(spec: DemoPanoramaSpec): HTMLCanvasElement {
  const width = 1024;
  const height = 512;
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx)
    throw new Error("Canvas 2D context is unavailable in this browser.");

  // Sky gradient (top half) and ground (bottom half).
  const sky = ctx.createLinearGradient(0, 0, 0, height / 2);
  sky.addColorStop(0, `hsl(${spec.skyHue} 70% 82%)`);
  sky.addColorStop(1, `hsl(${spec.skyHue} 60% 62%)`);
  ctx.fillStyle = sky;
  ctx.fillRect(0, 0, width, height / 2);

  const ground = ctx.createLinearGradient(0, height / 2, 0, height);
  ground.addColorStop(0, `hsl(${spec.groundHue} 35% 45%)`);
  ground.addColorStop(1, `hsl(${spec.groundHue} 40% 28%)`);
  ctx.fillStyle = ground;
  ctx.fillRect(0, height / 2, width, height / 2);

  // Sun disc.
  ctx.fillStyle = "rgba(255, 244, 190, 0.95)";
  ctx.beginPath();
  ctx.arc(width * 0.72, height * 0.22, 26, 0, Math.PI * 2);
  ctx.fill();

  // Simple building silhouettes along the horizon.
  ctx.fillStyle = "rgba(38, 42, 54, 0.75)";
  let x = 0;
  let i = 0;
  while (x < width) {
    const w = 60 + ((i * 37) % 70);
    const h = 50 + ((i * 53) % 90);
    ctx.fillRect(x, height / 2 - h, w, h);
    x += w + 14;
    i += 1;
  }

  // Road strip leading to the horizon centre (view heading = east).
  ctx.fillStyle = "rgba(30, 30, 34, 0.9)";
  ctx.beginPath();
  ctx.moveTo(width * 0.44, height);
  ctx.lineTo(width * 0.5, height / 2);
  ctx.lineTo(width * 0.56, height);
  ctx.closePath();
  ctx.fill();

  // Landmark label facing the initial view direction.
  ctx.fillStyle = "rgba(0, 0, 0, 0.55)";
  ctx.fillRect(width * 0.36, height * 0.3, width * 0.28, 52);
  ctx.fillStyle = "#ffffff";
  ctx.font = "bold 30px system-ui, sans-serif";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(spec.label, width / 2, height * 0.3 + 27);

  return canvas;
}

function canvasToBlob(canvas: HTMLCanvasElement): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => {
        if (blob) resolve(blob);
        else reject(new Error("Failed to encode demo panorama."));
      },
      "image/jpeg",
      0.85,
    );
  });
}

/**
 * Insert the demo panoramas (with auto-connections) into a repository
 * that has none. Returns the number inserted (0 when already populated).
 */
export async function seedDemoTour(repo: PanoramaRepository): Promise<number> {
  if (repo.listPanoramas().length > 0) return 0;

  // Generate every image first: a canvas failure then leaves the project
  // untouched instead of a partial demo the retry guard cannot repair.
  const prepared: Array<{ spec: DemoPanoramaSpec; imageData: Uint8Array }> = [];
  for (const spec of DEMO_PANORAMAS) {
    const blob = await canvasToBlob(drawDemoPanorama(spec));
    prepared.push({
      spec,
      imageData: new Uint8Array(await blob.arrayBuffer()),
    });
  }

  const insertedIds: number[] = [];
  for (const { spec, imageData } of prepared) {
    const id = repo.insertPanorama({
      filename: spec.filename,
      imageData,
      lat: spec.lat,
      lng: spec.lng,
      heading: spec.heading,
    });
    insertedIds.push(id);
  }

  const connections = demoAutoConnections();
  const remapped = new Map<number, number[]>();
  DEMO_PANORAMAS.forEach((spec, i) => {
    const fromId = insertedIds[i];
    if (fromId === undefined) return;
    const targets = (connections.get(spec.id) ?? [])
      .map((demoId) => {
        const index = DEMO_PANORAMAS.findIndex((d) => d.id === demoId);
        return insertedIds[index];
      })
      .filter((id): id is number => id !== undefined);
    remapped.set(fromId, targets);
  });
  repo.replaceConnections(remapped);
  return insertedIds.length;
}
