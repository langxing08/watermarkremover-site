"use client";

import { useCallback, useEffect, useRef, useState } from "react";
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

// P25: the resting split must show the sample's date stamp beside the cleaned
// side without any interaction. Measured on the sample pair (desk-stamped.png
// vs its clean copy, 1880×1253): the stamp "06 12 '24" spans 73.2%–96.3% of
// the image width — "06" 73.2–79.4, "12" 81.0–86.3, "'24" 89.7–96.2 — so the
// brief's 75% still hides it (only the left arc of the "0" would peek past
// the divider). The rest sits at 88%, inside the gap between the digit
// groups: "06 12" stays readable on the original side and the strip right of
// the divider is the erased area where "'24" used to be. The first time a
// slider enters the viewport it plays a one-time reveal — the handle glides
// 50% → 88% in about 1.2 s, so the eye follows the divider uncovering the
// stamp — and visitors with prefers-reduced-motion simply find it resting at
// 88. A drag or an arrow key takes over from the animation at once.
const INTRO_FROM = 50;
const INTRO_TO = 88;
const INTRO_MS = 1200;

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
  const [pos, setPos] = useState(INTRO_FROM);
  const frameRef = useRef<HTMLDivElement>(null);
  const draggingRef = useRef(false);
  const posRef = useRef(INTRO_FROM);
  const rafRef = useRef(0);
  const playedRef = useRef(false);

  const stopIntro = useCallback(() => {
    if (rafRef.current) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = 0;
    }
  }, []);

  // The one-time reveal (P25): on first viewport entry the handle glides from
  // 50% to the 88% rest; reduced motion skips straight to the rest position.
  useEffect(() => {
    const frame = frameRef.current;
    if (!frame) return;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      posRef.current = INTRO_TO;
      setPos(INTRO_TO);
      return;
    }
    const play = () => {
      if (playedRef.current) return;
      playedRef.current = true;
      const t0 = performance.now();
      const ease = (t: number) => (t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2);
      const tick = (now: number) => {
        const t = Math.min(1, (now - t0) / INTRO_MS);
        const next = Math.round(INTRO_FROM + (INTRO_TO - INTRO_FROM) * ease(t));
        posRef.current = next;
        setPos(next);
        rafRef.current = t < 1 ? requestAnimationFrame(tick) : 0;
      };
      rafRef.current = requestAnimationFrame(tick);
    };
    if (typeof IntersectionObserver === "undefined") {
      playedRef.current = true;
      posRef.current = INTRO_TO;
      setPos(INTRO_TO);
      return;
    }
    const io = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          io.disconnect();
          play();
        }
      },
      { threshold: 0.35 },
    );
    io.observe(frame);
    return () => {
      io.disconnect();
      stopIntro();
    };
  }, [stopIntro]);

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
    playedRef.current = true;
    stopIntro();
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
      playedRef.current = true;
      stopIntro();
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
