"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useId, useState, type FormEvent, type InputHTMLAttributes } from "react";
import { validateCredentials, type CredentialErrors } from "@myfinancespace/core/auth";
import { cx } from "@/components/ui/cx";
import { authClient, safeNext } from "./client";

export type AuthMode = "sign-in" | "sign-up";

const COPY = {
  "sign-in": {
    title: "Sign in",
    submit: "Sign in",
    busy: "Signing in…",
    other: { prompt: "New here?", link: "Create an account", href: "/sign-up" },
  },
  "sign-up": {
    title: "Create an account",
    submit: "Create account",
    busy: "Creating your account…",
    other: { prompt: "Already have an account?", link: "Sign in", href: "/sign-in" },
  },
} as const;

/** What to tell the user, by the server's error code. Unknown codes get the generic line (Article 5). */
function failureMessage(code: string | undefined, mode: AuthMode): string {
  const c = code?.toLowerCase() ?? "";
  if (c.includes("already_exists")) return "An account with this email already exists. Sign in instead.";
  if (c.includes("invalid_email_or_password") || c.includes("invalid_password")) return "That email and password don't match an account.";
  if (c.includes("invalid_email")) return "That email address doesn't look right.";
  return mode === "sign-up" ? "Couldn't create the account. Try again." : "Couldn't sign in. Try again.";
}

function Field({
  id,
  label,
  error,
  ...input
}: { id: string; label: string; error?: string } & InputHTMLAttributes<HTMLInputElement>) {
  return (
    <div>
      <label className="field-label" htmlFor={id}>
        {label}
      </label>
      <input
        id={id}
        className="input h-11 text-base sm:text-sm"
        aria-invalid={Boolean(error)}
        aria-describedby={error ? `${id}-err` : undefined}
        {...input}
      />
      {error && (
        <p id={`${id}-err`} className="mt-1 text-xs text-red">
          {error}
        </p>
      )}
    </div>
  );
}

export function AuthForm({ mode }: { mode: AuthMode }) {
  const copy = COPY[mode];
  const router = useRouter();
  const next = safeNext(useSearchParams().get("next"));
  const uid = useId();
  const [errors, setErrors] = useState<CredentialErrors>({});
  const [failure, setFailure] = useState<string>();
  const [busy, setBusy] = useState(false);
  const { data: session, isPending, isRefetching } = authClient.useSession();

  // Already signed in: carry on to the app. Only on a settled answer, never on a session being refreshed.
  useEffect(() => {
    if (session && !isPending && !isRefetching) router.replace(next);
  }, [session, isPending, isRefetching, next, router]);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const credentials = {
      email: String(form.get("email") ?? "").trim(),
      password: String(form.get("password") ?? ""),
      name: String(form.get("name") ?? "").trim(),
    };
    const found = validateCredentials(credentials);
    setErrors(found);
    setFailure(undefined);
    if (Object.keys(found).length) return;

    setBusy(true);
    const { error } =
      mode === "sign-up"
        ? await authClient.signUp.email({ email: credentials.email, password: credentials.password, name: credentials.name })
        : await authClient.signIn.email({ email: credentials.email, password: credentials.password });
    if (error) {
      setBusy(false);
      setFailure(failureMessage(error.code, mode));
      return;
    }
    router.replace(next);
  }

  return (
    <form noValidate onSubmit={submit} className="space-y-4" aria-describedby={failure ? `${uid}-failure` : undefined}>
      <h1 className="text-2xl font-[650] tracking-[-0.01em] text-ink">{copy.title}</h1>
      {mode === "sign-up" && (
        <Field id={`${uid}-name`} name="name" label="Name (optional)" autoComplete="name" error={errors.name} disabled={busy} />
      )}
      <Field
        id={`${uid}-email`}
        name="email"
        label="Email"
        type="email"
        inputMode="email"
        autoComplete="email"
        autoCapitalize="none"
        spellCheck={false}
        required
        error={errors.email}
        disabled={busy}
      />
      <Field
        id={`${uid}-password`}
        name="password"
        label="Password"
        type="password"
        autoComplete={mode === "sign-up" ? "new-password" : "current-password"}
        required
        error={errors.password}
        disabled={busy}
      />
      {failure && (
        <p id={`${uid}-failure`} role="alert" className="border-l-2 border-red py-1 pl-3 text-sm text-red">
          {failure}
        </p>
      )}
      <button type="submit" className={cx("btn btn-primary h-11 w-full text-base sm:text-sm")} disabled={busy}>
        {busy ? copy.busy : copy.submit}
      </button>
      <p className="border-t border-rule pt-4 text-sm text-ink-2">
        {copy.other.prompt}{" "}
        <Link
          href={next === "/" ? copy.other.href : `${copy.other.href}?next=${encodeURIComponent(next)}`}
          className="font-semibold text-pen underline-offset-2 hover:underline"
        >
          {copy.other.link}
        </Link>
      </p>
    </form>
  );
}
