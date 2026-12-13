import { expect, test, type Page } from "@playwright/test";

/**
 * Real-browser smoke tests: actual WebGL (swiftshader), Leaflet, canvas
 * demo generation, sql.js wasm, and IndexedDB — none of which jsdom can
 * exercise. Tile/network failures from public tile servers are filtered
 * from the console-error assertion; application errors are not.
 */
const IGNORED_CONSOLE_PATTERNS = [
  /openstreetmap\.org/i,
  /arcgisonline\.com/i,
  /google\.com/i,
  /nationalmap\.gov/i,
  /nominatim/i,
];

const TILE_HOSTS = [
  "tile.openstreetmap.org",
  "arcgisonline.com",
  "google.com",
  "nationalmap.gov",
];

function collectPageErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on("pageerror", (err) => errors.push(`pageerror: ${err.message}`));
  page.on("console", (msg) => {
    if (msg.type() !== "error") return;
    const text = msg.text();
    if (IGNORED_CONSOLE_PATTERNS.some((re) => re.test(text))) return;
    // Generic resource-load failures are ignored ONLY when the failing
    // URL is a public tile server; app/CSP/wasm failures still surface.
    if (/Failed to load resource/i.test(text)) {
      const url = msg.location().url;
      if (TILE_HOSTS.some((h) => url.includes(h))) return;
    }
    errors.push(`console: ${text}`);
  });
  return errors;
}

test("health endpoint reports ok", async ({ request }) => {
  const res = await request.get("/api/health");
  expect(res.ok()).toBe(true);
  const body = await res.json();
  expect(body.status).toBe("ok");
  expect(typeof body.version).toBe("string");
});

test("home loads the demo tour with viewer canvas, map, and navigation", async ({
  page,
}) => {
  const errors = collectPageErrors(page);
  await page.goto("/");

  await expect(
    page.getByRole("button", { name: "Load Demo Tour" }).first(),
  ).toBeVisible();
  await page.getByRole("button", { name: "Load Demo Tour" }).first().click();

  // Viewer: real WebGL canvas mounts and the info panel shows demo-1.
  await expect(page.locator(".pv-root canvas")).toBeVisible({
    timeout: 20_000,
  });
  await expect(page.locator(".info-panel")).toContainText(
    "demo-1-library.jpg",
    {
      timeout: 20_000,
    },
  );

  // Map: Leaflet container exists (tiles may still be loading).
  await expect(page.locator(".leaflet-container")).toBeVisible();
  await expect(page.locator(".leaflet-marker-icon").first()).toBeVisible({
    timeout: 15_000,
  });

  // Dragging in the viewer rotates the compass dial.
  const compass = page.locator(".pv-compass-inner");
  const before = await compass.evaluate(
    (el) => (el as HTMLElement).style.transform,
  );
  const box = await page.locator(".pv-root").boundingBox();
  expect(box).not.toBeNull();
  await page.mouse.move(box!.x + box!.width / 2, box!.y + box!.height / 2);
  await page.mouse.down();
  await page.mouse.move(
    box!.x + box!.width / 2 - 120,
    box!.y + box!.height / 2,
    { steps: 5 },
  );
  await page.mouse.up();
  await expect
    .poll(async () =>
      compass.evaluate((el) => (el as HTMLElement).style.transform),
    )
    .not.toBe(before);

  // Directional arrow navigates to the connected demo panorama.
  await page
    .getByRole("button", { name: /Go to panorama/i })
    .first()
    .click();
  // demo-1 connects only to demo-2, so the arrow must land exactly there.
  await expect(page.locator(".info-panel")).toContainText("demo-2-market.jpg", {
    timeout: 10_000,
  });

  expect(errors, errors.join("\n")).toEqual([]);
});

test("demo tour persists across reload via IndexedDB", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Load Demo Tour" }).first().click();
  await expect(page.locator(".info-panel")).toContainText(
    "demo-1-library.jpg",
    {
      timeout: 20_000,
    },
  );
  await page.reload();
  await expect(page.locator(".info-panel")).toContainText(
    "demo-1-library.jpg",
    {
      timeout: 20_000,
    },
  );
});

test("admin page is reachable with import controls", async ({ page }) => {
  const errors = collectPageErrors(page);
  await page.goto("/admin");
  await expect(
    page.getByRole("button", { name: "Import Images" }).first(),
  ).toBeVisible();
  await expect(page.getByText("Admin", { exact: true })).toBeVisible();
  expect(errors, errors.join("\n")).toEqual([]);
});

test("geocode proxy validates coordinates", async ({ request }) => {
  const bad = await request.get("/api/geocode?lat=abc&lng=0");
  expect(bad.status()).toBe(400);
  const missing = await request.get("/api/geocode?lat=39");
  expect(missing.status()).toBe(400);
});
