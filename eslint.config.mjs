import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  globalIgnores([
    // Legacy static app files — removed in ticket 08 (#10) once the
    // Next.js rewrite reaches parity. Not linted during migration.
    "admin.html",
    "index.html",
    "db.js",
    "map.js",
    "pathfinder.js",
    "style.css",
    "utils.js",
    "viewer.js",
    ".next/**",
    "out/**",
    "build/**",
    "coverage/**",
    "next-env.d.ts",
    "playwright-report/**",
    "test-results/**",
  ]),
]);

export default eslintConfig;
