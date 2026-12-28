import React, { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';

const HIDE_MS = 140;
const GAP = 6;
const PAD = 8;

function placePop(anchor: DOMRect, pop: DOMRect | null): { top: number; left: number } {
  const width = pop?.width || Math.min(280, Math.max(160, window.innerWidth - PAD * 2));
  const height = pop?.height || 48;
  let top = anchor.bottom + GAP;
  if (top + height > window.innerHeight - PAD) top = Math.max(PAD, anchor.top - height - GAP);
  let left = anchor.left + anchor.width / 2 - width / 2;
  left = Math.max(PAD, Math.min(left, window.innerWidth - width - PAD));
  return { top, left };
}

/** Hover, keyboard focus, and click/tap help. Portaled so overflow:hidden parents cannot clip it. */
export function HelpTip({ text, testid }: { text: string; testid?: string }) {
  const tipId = useId();
  const wrap = useRef<HTMLSpanElement>(null);
  const pop = useRef<HTMLSpanElement>(null);
  const hideTimer = useRef<number | null>(null);
  const [open, setOpen] = useState(false);
  const [pinned, setPinned] = useState(false);
  const [pos, setPos] = useState({ top: 0, left: 0 });

  const clearHide = () => {
    if (hideTimer.current == null) return;
    window.clearTimeout(hideTimer.current);
    hideTimer.current = null;
  };

  const show = () => {
    clearHide();
    setOpen(true);
  };

  const scheduleHide = () => {
    if (pinned) return;
    clearHide();
    hideTimer.current = window.setTimeout(() => setOpen(false), HIDE_MS);
  };

  const updatePlace = () => {
    const anchor = wrap.current?.getBoundingClientRect();
    if (!anchor) return;
    setPos(placePop(anchor, pop.current?.getBoundingClientRect() ?? null));
  };

  useLayoutEffect(() => {
    if (!open) return;
    updatePlace();
  }, [open, text]);

  useEffect(() => {
    if (!open) return;
    const onWin = () => updatePlace();
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      setPinned(false);
      setOpen(false);
    };
    const onDoc = (e: MouseEvent) => {
      const node = e.target as Node;
      if (wrap.current?.contains(node) || pop.current?.contains(node)) return;
      setPinned(false);
      setOpen(false);
    };
    window.addEventListener('resize', onWin);
    window.addEventListener('scroll', onWin, true);
    window.addEventListener('keydown', onKey);
    document.addEventListener('mousedown', onDoc);
    return () => {
      window.removeEventListener('resize', onWin);
      window.removeEventListener('scroll', onWin, true);
      window.removeEventListener('keydown', onKey);
      document.removeEventListener('mousedown', onDoc);
    };
  }, [open, pinned]);

  useEffect(() => () => clearHide(), []);

  const popup = open && typeof document !== 'undefined'
    ? createPortal(
      <span
        ref={pop}
        id={tipId}
        className="help-tip-pop"
        role="tooltip"
        style={{ top: pos.top, left: pos.left }}
        onMouseEnter={show}
        onMouseLeave={scheduleHide}
      >{text}</span>,
      document.body,
    )
    : null;

  return (
    <span className="help-tip-wrap" ref={wrap}>
      <button
        type="button"
        className="help-tip"
        aria-label={text}
        aria-expanded={open}
        aria-describedby={open ? tipId : undefined}
        data-testid={testid ?? 'help-tip'}
        onMouseEnter={show}
        onMouseLeave={scheduleHide}
        onFocus={show}
        onBlur={scheduleHide}
        onClick={(e) => {
          e.preventDefault();
          e.stopPropagation();
          if (pinned) {
            setPinned(false);
            setOpen(false);
            return;
          }
          setPinned(true);
          setOpen(true);
        }}
      >ⓘ</button>
      {popup}
    </span>
  );
}
