import type { NextConfig } from "next";

// Content-Security-Policy. Residual 'unsafe-inline' in script-src/style-src
// is required by Next.js inline hydration bootstrap and Leaflet's inline
// styles; a nonce-based policy (via proxy middleware) is future work.
// Everything else is pinned: tiles only from the enumerated public tile
// hosts (as images), fetches same-origin only (Nominatim is reached
// server-side via /api/geocode), no plugins/objects.
const contentSecurityPolicy = [
  "default-src 'self'",
  "script-src 'self' 'unsafe-inline' 'wasm-unsafe-eval'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob: https://server.arcgisonline.com https://mt1.google.com https://basemap.nationalmap.gov https://*.tile.openstreetmap.org",
  "connect-src 'self'",
  "font-src 'self' data:",
  "object-src 'none'",
  "worker-src 'self' blob:",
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
