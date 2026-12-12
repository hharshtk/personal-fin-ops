/**
 * Sign-in for the API: Better Auth over this package's Postgres tables.
 *
 * - Email and password today, with the development password policy from the
 *   core (`MIN_PASSWORD_LENGTH`). Google and other providers are a
 *   `socialProviders` entry here later; each becomes another `auth_accounts`
 *   row for the same user.
 * - The web app uses the session cookie. Native apps send the same session
 *   token as `Authorization: Bearer <token>` (the bearer plugin), which they
 *   receive in the `set-auth-token` header on sign-in (Article 4).
 * - Every id is a UUIDv7 (Article 6). A new user gets default preferences.
 *
 * Nothing here reads the environment: the app passes in its database, secret
 * and URLs, so the same setup runs in the web app, a separate API service or a
 * test.
 */
import { betterAuth, type BetterAuthOptions } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { bearer } from "better-auth/plugins";
import { AUTH_BASE_PATH, MAX_PASSWORD_LENGTH, MIN_PASSWORD_LENGTH, displayNameFor } from "@myfinancespace/core/auth";
import { DEFAULT_ACCOUNT_PREFERENCES } from "@myfinancespace/core/preferences";
import type { Database } from "./client";
import { newId } from "./ids";
import { authAccounts, authSessions, authVerifications, userPreferences, users } from "./schema";

export interface AuthConfig {
  db: Database;
  /** At least 32 random characters. Signs cookies and tokens. */
  secret: string;
  /**
   * The app's public origin, such as `http://localhost:4000`, or the hosts it
   * may be reached on, with a fallback.
   */
  baseURL: NonNullable<BetterAuthOptions["baseURL"]>;
  /** Other origins allowed to call the sign-in endpoints, such as a native app's scheme. */
  trustedOrigins?: string[];
}

export function createAuth({ db, secret, baseURL, trustedOrigins = [] }: AuthConfig) {
  return betterAuth({
    appName: "MyFinanceSpace",
    basePath: AUTH_BASE_PATH,
    baseURL,
    secret,
    trustedOrigins,
    database: drizzleAdapter(db, {
      provider: "pg",
      schema: { user: users, session: authSessions, account: authAccounts, verification: authVerifications },
    }),
    // Better Auth's user is our `users` table: its `name` is our `displayName`.
    user: { fields: { name: "displayName" } },
    emailAndPassword: {
      enabled: true,
      autoSignIn: true,
      requireEmailVerification: false,
      minPasswordLength: MIN_PASSWORD_LENGTH,
      maxPasswordLength: MAX_PASSWORD_LENGTH,
    },
    advanced: { database: { generateId: () => newId() } },
    databaseHooks: {
      user: {
        create: {
          // A blank name becomes the part of the email before the @.
          before: async (user) => ({ data: { ...user, email: user.email.toLowerCase(), name: displayNameFor(user) } }),
          after: async (user) => {
            await db
              .insert(userPreferences)
              .values({ userId: user.id, ...DEFAULT_ACCOUNT_PREFERENCES })
              .onConflictDoNothing();
          },
        },
      },
    },
    plugins: [bearer()],
    telemetry: { enabled: false },
  });
}

export type Auth = ReturnType<typeof createAuth>;
