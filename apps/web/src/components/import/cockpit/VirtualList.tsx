"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { cx } from "@/components/ui/cx";

/**
 * A list that renders only the rows in view, so a statement of thousands of
 * rows scrolls as lightly as one of ten. Rows have one fixed height
 * (`rowHeight`), which keeps the maths exact and nothing measured per row.
 */
export function VirtualList<T>({
  items,
  rowHeight,
  render,
  itemKey,
  className,
  overscan = 6,
  label,
  empty,
  initialHeight = 400,
}: {
  items: readonly T[];
  rowHeight: number;
  render: (item: T, index: number) => ReactNode;
  itemKey: (item: T) => string | number;
  className?: string;
  overscan?: number;
  label?: string;
  empty?: ReactNode;
  initialHeight?: number;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [top, setTop] = useState(0);
  const [height, setHeight] = useState(initialHeight);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const observer = new ResizeObserver(([entry]) => setHeight(entry.contentRect.height || initialHeight));
    observer.observe(el);
    return () => observer.disconnect();
  }, [initialHeight]);

  const total = items.length * rowHeight;
  // A shrinking list can leave the scroll position past its end.
  const scrollTop = Math.min(top, Math.max(0, total - height));
  const first = Math.max(0, Math.floor(scrollTop / rowHeight) - overscan);
  const last = Math.min(items.length, Math.ceil((scrollTop + height) / rowHeight) + overscan);

  return (
    <div ref={ref} className={cx("relative overflow-y-auto overscroll-contain", className)} onScroll={(e) => setTop(e.currentTarget.scrollTop)} role="list" aria-label={label}>
      {items.length === 0 && empty}
      <div style={{ height: total }} className="relative">
        {items.slice(first, last).map((item, i) => (
          <div key={itemKey(item)} role="listitem" className="absolute inset-x-0" style={{ top: (first + i) * rowHeight, height: rowHeight }}>
            {render(item, first + i)}
          </div>
        ))}
      </div>
    </div>
  );
}
