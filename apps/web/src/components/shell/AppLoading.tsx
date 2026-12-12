import type { ReactNode } from "react";

/** The full-page state before the workspace is on screen: the wordmark and one line. */
export function AppLoading({ children }: { children?: ReactNode }) {
  return (
    <main className="flex min-h-dvh items-start justify-center bg-paper px-5 pt-[12vh]">
      <div className="w-full max-w-[22rem]">
        <div className="mb-10 flex items-center gap-2.5 text-ink">
          <span aria-hidden className="grid size-7 shrink-0 place-items-center rounded-[3px] bg-pen text-paper">
            <span className="daynum text-[15px]">22</span>
          </span>
          <span className="text-[15px] font-[650] tracking-[-0.01em]">MyFinanceSpace</span>
        </div>
        {children ?? (
          <p role="status" className="text-sm text-ink-3">
            Loading your workspace…
          </p>
        )}
      </div>
    </main>
  );
}
