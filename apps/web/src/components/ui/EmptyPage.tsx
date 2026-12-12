import type { LucideIcon } from "lucide-react";
import type { ReactNode } from "react";
import { EmptyState, PageHeader } from "./primitives";

/**
 * A workspace page with nothing to show yet: the page title, then what will
 * appear here. A new account starts empty; nothing is filled in for it.
 */
export function EmptyPage({ title, icon, heading, body, action }: { title: string; icon: LucideIcon; heading: string; body: ReactNode; action?: ReactNode }) {
  return (
    <div>
      <PageHeader title={title} />
      <div className="mt-4 border-t border-rule">
        <EmptyState icon={icon} title={heading} body={body} action={action && <div className="flex flex-wrap justify-center gap-2">{action}</div>} />
      </div>
    </div>
  );
}
