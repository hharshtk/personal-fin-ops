// https://docs.expo.dev/guides/using-eslint/
const { defineConfig } = require('eslint/config');
const expoConfig = require('eslint-config-expo/flat');

module.exports = defineConfig([
  expoConfig,
  {
    ignores: ['dist/*'],
  },
  {
    rules: {
      // The app reaches the database through /api/v1 only (CONSTITUTION.md, Article 4).
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              group: ['@myfinancespace/db', '@myfinancespace/db/*', 'pg', 'drizzle-orm', 'drizzle-orm/*'],
              message: 'The mobile app never talks to the database. Call the HTTP API under /api/v1 (CONSTITUTION.md, Article 4).',
            },
          ],
        },
      ],
    },
  },
]);
