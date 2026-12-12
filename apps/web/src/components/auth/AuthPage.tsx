import { Suspense } from "react";
import { AuthForm, type AuthMode } from "./AuthForm";

/** The sign-in and create-account screens: the wordmark and one form on the page, nothing else. */
export function AuthPage({ mode }: { mode: AuthMode }) {
  return (
    <main className="flex min-h-dvh items-start justify-center bg-paper px-5 pt-[12vh] pb-10">
      <div className="w-full max-w-[22rem]">
        <div className="mb-10 flex items-center gap-2.5 text-ink">
          <span aria-hidden className="grid size-7 shrink-0 place-items-center rounded-[3px] bg-pen text-paper">
            <span className="daynum text-[15px]">22</span>
          </span>
          <span className="text-[15px] font-[650] tracking-[-0.01em]">MyFinanceSpace</span>
        </div>
        {/* The form reads ?next= from the URL, so it renders behind a boundary (Cache Components). */}
        <Suspense fallback={<div className="h-[22rem]" aria-hidden />}>
          <AuthForm mode={mode} />
        </Suspense>
        <p className="mt-8 text-xs text-ink-3">Development build: any password works, even a short one.</p>
      </div>
    </main>
  );
}
