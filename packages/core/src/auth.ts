/**
 * Sign-in rules shared by the server and every client (CONSTITUTION.md,
 * Articles 3 and 4). Clients check credentials early with
 * `validateCredentials`, and the server applies the same rules.
 */

/** Where the sign-in endpoints live, for the web app and the native apps alike. */
export const AUTH_BASE_PATH = "/api/v1/auth";

/**
 * Development policy: any non-empty password is accepted, so testing needs no
 * strong passwords. Raise this, and add the checks you want, before launch (G14).
 */
export const MIN_PASSWORD_LENGTH = 1;
export const MAX_PASSWORD_LENGTH = 128;

/** Enough to catch typos. The server decides whether the address is usable. */
const EMAIL_SHAPE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export interface Credentials {
  email: string;
  password: string;
  /** Sign-up only, and optional: `displayNameFor` fills it in. */
  name?: string;
}

export type CredentialErrors = Partial<Record<keyof Credentials, string>>;

export function validateCredentials(c: Credentials): CredentialErrors {
  const errors: CredentialErrors = {};
  if (!EMAIL_SHAPE.test(c.email.trim())) errors.email = "Enter an email address, like you@example.com.";
  if (c.password.length < MIN_PASSWORD_LENGTH) errors.password = "Enter a password.";
  else if (c.password.length > MAX_PASSWORD_LENGTH) errors.password = `Use ${MAX_PASSWORD_LENGTH} characters or fewer.`;
  if ((c.name?.length ?? 0) > 100) errors.name = "Use 100 characters or fewer.";
  return errors;
}

/** The name to show for an account: its own name, or the part of the email before the @. */
export function displayNameFor(c: Pick<Credentials, "email" | "name">): string {
  return c.name?.trim() || c.email.trim().split("@")[0];
}

/** Up to two initials for an avatar. */
export function initialsOf(name: string): string {
  const words = name.trim().split(/\s+/).filter(Boolean);
  const letters = words.length > 1 ? words[0][0] + words[words.length - 1][0] : (words[0] ?? "?").slice(0, 2);
  return letters.toUpperCase();
}
