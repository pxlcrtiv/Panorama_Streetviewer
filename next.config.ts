import type { NextConfig } from "next";

const contentSecurityPolicy = [
  "default-src 'self'",
  // Next hydration inline scripts + sql.js WebAssembly instantiation.
  "script-src 'self' 'unsafe-inline' 'wasm-unsafe-eval'",
  // Leaflet sets inline styles on map panes/controls.
  "style-src 'self' 'unsafe-inline'",
  // Map tiles from public servers; panorama images are blob:/data:.
  "img-src 'self' data: blob: https:",
  "connect-src 'self' https://nominatim.openstreetmap.org https://server.arcgisonline.com https://mt1.google.com https://basemap.nationalmap.gov https://*.tile.openstreetmap.org",
  "font-src 'self' data:",
  "frame-ancestors 'self'",
  "base-uri 'self'",
  "form-action 'self'",
].join("; ");

const securityHeaders = [
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "X-Frame-Options", value: "SAMEORIGIN" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  {
    key: "Permissions-Policy",
    value: "camera=(), microphone=(), geolocation=(self)",
  },
  { key: "Content-Security-Policy", value: contentSecurityPolicy },
];

const nextConfig: NextConfig = {
  reactStrictMode: true,
  async headers() {
    return [{ source: "/:path*", headers: securityHeaders }];
  },
};

export default nextConfig;
