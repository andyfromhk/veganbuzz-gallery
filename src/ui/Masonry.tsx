// A "Pinterest" grid: each photo keeps its shape and goes into the shortest
// column, so rows of different heights fit together without gaps. The
// photos' sizes are known before they load, so nothing jumps around.

import type { JSX } from "preact";
import { useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";

interface Sized {
  id: string;
  width: number;
  height: number;
}

interface Props<T extends Sized> {
  items: T[];
  render: (item: T, index: number, size: { w: number; h: number }) => JSX.Element;
  /** Columns for a given width in pixels. */
  columns?: (width: number) => number;
  /** Gap in pixels for a given width. */
  gap?: (width: number) => number;
}

const defaultColumns = (w: number) => (w < 520 ? 2 : w < 960 ? 3 : w < 1600 ? 4 : 5);
const defaultGap = (w: number) => (w < 520 ? 6 : w < 960 ? 10 : 14);

export function Masonry<T extends Sized>({ items, render, columns = defaultColumns, gap = defaultGap }: Props<T>) {
  const ref = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);

  useLayoutEffect(() => {
    const el = ref.current!;
    setWidth(el.clientWidth);
    const observer = new ResizeObserver(() => setWidth(el.clientWidth));
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const layout = useMemo(() => {
    if (!width) return { tiles: [] as { x: number; y: number; w: number; h: number }[], height: 0 };
    const n = Math.max(1, columns(width));
    const g = gap(width);
    const colWidth = (width - g * (n - 1)) / n;
    const heights = new Array<number>(n).fill(0);
    const tiles = items.map((item) => {
      const ratio = item.height && item.width ? item.height / item.width : 2 / 3;
      const h = Math.max(40, Math.min(colWidth * ratio, colWidth * 3));
      let col = 0;
      for (let i = 1; i < n; i++) if (heights[i] < heights[col] - 1) col = i;
      const tile = { x: col * (colWidth + g), y: heights[col], w: colWidth, h };
      heights[col] += h + g;
      return tile;
    });
    return { tiles, height: Math.max(0, Math.max(...heights) - g) };
  }, [items, width]);

  return (
    <div ref={ref} class="masonry" style={{ height: `${layout.height}px` }}>
      {width > 0 &&
        items.map((item, i) => {
          const t = layout.tiles[i];
          return (
            <div key={item.id} class="masonry_tile" style={{ transform: `translate(${t.x}px, ${t.y}px)`, width: `${t.w}px`, height: `${t.h}px` }}>
              {render(item, i, { w: t.w, h: t.h })}
            </div>
          );
        })}
    </div>
  );
}
