import { validateProductionConfig } from "./production-config.js";

validateProductionConfig();
if (process.env.NODE_ENV !== "production")
  throw Error("Set NODE_ENV=production to run the deployment preflight.");
console.log("Production configuration preflight passed. External services still require validation.");
