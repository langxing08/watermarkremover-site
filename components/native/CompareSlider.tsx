"use client";

import { useCallback, useRef, useState } from "react";
import type { KeyboardEvent as ReactKeyboardEvent, PointerEvent as ReactPointerEvent } from "react";
import "./tool-loop.css";

// Before/after split slider, shared by the erase result (the result figure's
// default view) and the home sample block (HomeSampleCompare.tsx): the clean
// copy sits on the right, the original on the left, one draggable divider
// between them. Dragging the handle or the image itself moves the divider
// (pointer events cover mouse and touch; pan-y keeps vertical page scroll on
// mobile), and the handle is a keyboard slider (arrow keys, Home/End). The
// labels name both sides at all times. forceBefore shows the original alone
// while the tool's hold-to-compare button is pressed.
export default function CompareSlider({
  beforeSrc,
  afterSrc,
  beforeLabel,
  afterLabel,
  beforeAlt,
  afterAlt,
  sliderLabel,
  forceBefore = false,
}: {
  beforeSrc: string;
  afterSrc: string;
  beforeLabel: string;
  afterLabel: string;
  beforeAlt: string;
  afterAlt: string;
  sliderLabel: string;
  forceBefore?: boolean;
}) {
  const [pos, setPos] = useState(50);
  const frameRef = useRef<HTMLDivElement>(null);
  const draggingRef = useRef(false);
  const posRef = useRef(50);

  const moveTo = useCallback((clientX: number) => {
    const frame = frameRef.current;
    if (!frame) return;
    const rect = frame.getBoundingClientRect();
    if (rect.width <= 0) return;
    const next = Math.round(Math.min(100, Math.max(0, ((clientX - rect.left) / rect.width) * 100)));
    posRef.current = next;
    setPos(next);
  }, []);

  const onPointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    draggingRef.current = true;
    frameRef.current?.setPointerCapture(event.pointerId);
    moveTo(event.clientX);
  };
  const onPointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (draggingRef.current) moveTo(event.clientX);
  };
  const endDrag = () => {
    draggingRef.current = false;
  };
  const onKeyDown = (event: ReactKeyboardEvent<HTMLSpanElement>) => {
    const step = event.shiftKey ? 10 : 2;
    let next: number | null = null;
    if (event.key === "ArrowLeft" || event.key === "ArrowDown") next = Math.max(0, posRef.current - step);
    else if (event.key === "ArrowRight" || event.key === "ArrowUp") next = Math.min(100, posRef.current + step);
    else if (event.key === "Home") next = 0;
    else if (event.key === "End") next = 100;
    if (next != null) {
      event.preventDefault();
      posRef.current = next;
      setPos(next);
    }
  };

  const shown = forceBefore ? 0 : pos;
  return (
    <div
      className="compare-frame"
      ref={frameRef}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={endDrag}
      onPointerCancel={endDrag}
    >
      <img className="compare-img after-img" data-side="after" src={afterSrc} alt={afterAlt} draggable={false} loading="lazy" decoding="async" />
      <img
        className="compare-img before-img"
        data-side="before"
        src={beforeSrc}
        alt={beforeAlt}
        draggable={false}
        loading="lazy"
        decoding="async"
        style={{ clipPath: `inset(0 ${100 - shown}% 0 0)` }}
      />
      <span className="compare-badge badge-before">{beforeLabel}</span>{" "}
      <span className="compare-badge badge-after">{afterLabel}</span>
      <span className="compare-divider" style={{ left: `${shown}%` }}>
        <span
          className="compare-handle"
          role="slider"
          tabIndex={0}
          aria-label={sliderLabel}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={shown}
          aria-valuetext={`${shown}% ${beforeLabel}`}
          onKeyDown={onKeyDown}
        >
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <path
              d="M9 6 4 12l5 6M15 6l5 6-5 6"
              fill="none"
              stroke="currentColor"
              strokeWidth="2.4"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </svg>
        </span>
      </span>
    </div>
  );
}
