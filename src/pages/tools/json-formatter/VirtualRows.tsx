import { useEffect, type MutableRefObject, type ReactNode, type RefObject } from 'react';
import { useVirtualizer } from '@tanstack/react-virtual';

const ROW_HEIGHT = 21;
const PAD_Y = 8;

interface VirtualRowsProps {
  count: number;
  /** Stable key for row `index` (keeps measured heights across folds). */
  getKey: (index: number) => number;
  scrollRef: RefObject<HTMLDivElement | null>;
  /** Renders row `index`; attach `measureRef` and `data-index={index}` to its element. */
  renderRow: (index: number, measureRef: (el: HTMLElement | null) => void) => ReactNode;
  /** Filled with a function that scrolls a row to the middle of the view. */
  scrollToRef: MutableRefObject<((index: number) => void) | null>;
}

/**
 * Draws only the rows on screen. Loaded on demand by JsonCodeView for large
 * outputs, so small documents never download the virtualiser. Rows are measured,
 * so wrapped lines of any height work.
 */
export default function VirtualRows({ count, getKey, scrollRef, renderRow, scrollToRef }: VirtualRowsProps) {
  const virtualizer = useVirtualizer({
    count,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => ROW_HEIGHT,
    getItemKey: getKey,
    overscan: 20,
    paddingStart: PAD_Y,
    paddingEnd: PAD_Y,
    // Start from where the view already is, so mounting doesn't jump to the top.
    initialOffset: () => scrollRef.current?.scrollTop ?? 0,
    initialRect: { width: scrollRef.current?.clientWidth ?? 0, height: scrollRef.current?.clientHeight ?? 0 },
  });

  useEffect(() => {
    scrollToRef.current = (index) => virtualizer.scrollToIndex(index, { align: 'center' });
    return () => {
      scrollToRef.current = null;
    };
  }, [virtualizer, scrollToRef]);

  const items = virtualizer.getVirtualItems();
  // With no rows yet the spacers still hold the full height, so the scroll position isn't clamped.
  const padTop = items.length ? items[0].start : 0;
  const padBottom = virtualizer.getTotalSize() - (items.length ? items[items.length - 1].end : 0);

  return (
    <>
      {padTop > 0 && <div aria-hidden="true" style={{ height: padTop }} />}
      {items.map((item) => renderRow(item.index, virtualizer.measureElement))}
      {padBottom > 0 && <div aria-hidden="true" style={{ height: padBottom }} />}
    </>
  );
}
