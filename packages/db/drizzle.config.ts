import { existsSync } from "node:fs";
import { defineConfig } from "drizzle-kit";

// Local runs read packages/db/.env. Deployments and CI set the variables directly.
if (existsSync(".env")) process.loadEnvFile(".env");

export default defineConfig({
  dialect: "postgresql",
  schema: "./src/schema.ts",
  out: "./migrations",
  // Migrations and Studio use the direct (unpooled) connection when there is one.
  dbCredentials: { url: process.env.DATABASE_DIRECT_URL || process.env.DATABASE_URL || "" },
  strict: true,
  verbose: true,
});
