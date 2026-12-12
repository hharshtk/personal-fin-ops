import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  {
    rules: {
      // Screens show the signed-in user's own records (useWorkspace), never the demonstration fixtures.
      "no-restricted-imports": [
        "error",
        {
          patterns: [
            {
              group: ["@myfinancespace/core/data", "@myfinancespace/core/data/*"],
              message: "The web app reads each user's records from /api/v1/workspace through useWorkspace(). The fixtures are for the demo seed and the mobile app.",
            },
          ],
        },
      ],
    },
  },
  // Override default ignores of eslint-config-next.
  globalIgnores([
    // Default ignores of eslint-config-next:
    ".next/**",
    "out/**",
    "build/**",
    "next-env.d.ts",
  ]),
]);

export default eslintConfig;
