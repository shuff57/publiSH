import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  // Override default ignores of eslint-config-next.
  globalIgnores([
    // Default ignores of eslint-config-next:
    ".next/**",
    "out/**",
    "build/**",
    "next-env.d.ts",
    // Playwright output (npm run e2e).
    "e2e/.report/**",
    "e2e/.results/**",
    // Generated bundles (OpenNext / wrangler build output) are not source.
    ".open-next/**",
    ".wrangler/**",
  ]),
]);

export default eslintConfig;
