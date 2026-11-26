import { defineConfig } from "eslint/config";
import tseslint from "typescript-eslint";

// The database layer must run on any Postgres: Neon today, anything else
// tomorrow. It talks to Postgres only through drizzle-orm and the standard
// `pg` driver, so moving providers is a change of DATABASE_URL.
const PORTABLE =
  "packages/db works with any Postgres provider (CONSTITUTION.md, Decision 4). Use drizzle-orm/node-postgres with the standard pg driver, not a provider SDK or driver.";
const SERVER_ONLY = "packages/db is server-only. UI frameworks and apps import it, never the other way round.";

export default defineConfig([
  { ignores: ["migrations/**"] },
  tseslint.configs.recommended,
  {
    files: ["**/*.ts"],
    rules: {
      // `const { balance: _balance, ...account } = row` drops a field on purpose.
      "@typescript-eslint/no-unused-vars": ["error", { ignoreRestSiblings: true, varsIgnorePattern: "^_", argsIgnorePattern: "^_" }],
      "no-restricted-imports": [
        "error",
        {
          patterns: [
            {
              group: [
                "@neondatabase/*",
                "@vercel/postgres",
                "@supabase/*",
                "@aws-sdk/client-rds-data",
                "@planetscale/*",
                "@xata.io/*",
                "drizzle-orm/neon-*",
                "drizzle-orm/vercel-postgres",
                "drizzle-orm/supabase",
                "drizzle-orm/aws-data-api/*",
                "drizzle-orm/xata-http",
              ],
              message: PORTABLE,
            },
            {
              group: [
                "react",
                "react/*",
                "react-native",
                "react-native/*",
                "next",
                "next/*",
                "expo",
                "expo-*",
                "@myfinancespace/web",
                "@myfinancespace/web/*",
                "@myfinancespace/mobile",
                "@myfinancespace/mobile/*",
              ],
              message: SERVER_ONLY,
            },
          ],
        },
      ],
    },
  },
]);
