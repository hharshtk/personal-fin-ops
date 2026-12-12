import Link from "next/link";

/** A link to an account, card or loan that isn't in this workspace: deleted, or someone else's. */
export function MissingRecord({ what }: { what: string }) {
  return (
    <div className="px-6 py-20">
      <p className="daynum text-[64px] text-red">404</p>
      <h1 className="mt-3 text-xl font-[650]">This {what} isn&apos;t in your workspace</h1>
      <p className="mt-1 max-w-md text-sm text-ink-3">It may have been removed, or the link belongs to another account. Search with Ctrl K, or go back to the overview.</p>
      <Link href="/" className="btn btn-primary mt-5">
        Go to overview
      </Link>
    </div>
  );
}
