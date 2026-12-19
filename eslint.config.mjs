import { defineConfig, globalIgnores } from "eslint/config";
import next from "eslint-config-next/core-web-vitals";
export default defineConfig([
  ...next,
  { settings: { next: { rootDir: "apps/patient_web" } } },
  globalIgnores(["**/.next/**", "**/node_modules/**"]),
]);
