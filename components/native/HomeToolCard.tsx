"use client";

// The home page's one tool card. The owner's call (2026-12-05): the eraser
// and the metadata check are one card with one upload box — two dropzones
// read as two different tools and diluted the page. The in-card switch
// selects which pane is live; both panes stay mounted, so a loaded photo,
// its mask and a finished report survive a switch, and the same photo
// serves both jobs. This card carries the page's #tool anchor (the header,
// the closing block and other pages link to it).
import { useCallback, useEffect, useId, useRef, useState } from "react";
import WatermarkEraser from "./WatermarkEraser";
import MetadataReport, { ACCEPT } from "./MetadataReport";
import type { UiStrings } from "../../lib/ui-strings";
import type { ToolExample } from "./WatermarkEraser";
import "./home-tool.css";

type HomeToolMode = "erase" | "metadata";

export default function HomeToolCard({
  strings: t,
  examples,
}: {
  strings: UiStrings;
  examples: ToolExample[];
}) {
  const [mode, setMode] = useState<HomeToolMode>("erase");
  const [shared, setShared] = useState<{ file: File; key: number } | null>(null);
  const [dragOver, setDragOver] = useState(false);
  const keyRef = useRef(0);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const pickerId = useId();

  // One photo for both jobs: every entry (the dropzone, either pane's sample
  // row) lands here, and the panes reload only when the key changes.
  const takeFile = useCallback((file: File) => {
    keyRef.current += 1;
    setShared({ file, key: keyRef.current });
  }, []);

  // The compare section's "Try this sample" hands the photo to the eraser:
  // make sure the eraser is the pane showing when the photo lands.
  useEffect(() => {
    const onEraseSample = () => setMode("erase");
    window.addEventListener("shipsite:erase-sample", onEraseSample);
    return () => window.removeEventListener("shipsite:erase-sample", onEraseSample);
  }, []);

  const openPicker = useCallback(() => inputRef.current?.click(), []);
  // The in-card switch is a real tab group (the panes are its tab panels), so
  // assistive tech — and QA's probe, which opens a tool sitting in a closed
  // tab panel by clicking its tab, the way a visitor would — can reach the
  // metadata pane from the default erase view.
  const eraseTabRef = useRef<HTMLButtonElement | null>(null);
  const metaTabRef = useRef<HTMLButtonElement | null>(null);
  const onTablistKeyDown = useCallback(
    (e: React.KeyboardEvent) => {
      if (e.key !== "ArrowRight" && e.key !== "ArrowLeft") return;
      e.preventDefault();
      const next: HomeToolMode = mode === "erase" ? "metadata" : "erase";
      setMode(next);
      (next === "erase" ? eraseTabRef : metaTabRef).current?.focus();
    },
    [mode],
  );

  return (
    <div className="toolcard home-tool" id="tool">
      <div className="tool-modes" role="tablist" aria-label={t.homeModeGroup} onKeyDown={onTablistKeyDown}>
        <button
          type="button"
          ref={eraseTabRef}
          role="tab"
          id="home-tab-erase"
          aria-selected={mode === "erase"}
          aria-controls="home-panel-erase"
          tabIndex={mode === "erase" ? 0 : -1}
          className={"seg" + (mode === "erase" ? " on" : "")}
          onClick={() => setMode("erase")}
        >
          {t.homeModeErase}
        </button>
        <button
          type="button"
          ref={metaTabRef}
          role="tab"
          id="home-tab-metadata"
          aria-selected={mode === "metadata"}
          aria-controls="home-panel-metadata"
          tabIndex={mode === "metadata" ? 0 : -1}
          className={"seg" + (mode === "metadata" ? " on" : "")}
          onClick={() => setMode("metadata")}
        >
          {t.homeModeMetadata}
        </button>
      </div>

      {!shared && (
        <div className="empty-wrap">
          <label
            htmlFor={pickerId}
            className={"dropzone" + (dragOver ? " dragover" : "")}
            onDragOver={(e) => {
              e.preventDefault();
              setDragOver(true);
            }}
            onDragLeave={() => setDragOver(false)}
            onDrop={(e) => {
              e.preventDefault();
              setDragOver(false);
              const file = e.dataTransfer.files?.[0];
              if (file) takeFile(file);
            }}
          >
            {/* the primary button leads the box, the heading and the format
                note below it — the same bounded shape the eraser's own empty
                state uses. The box is the input's label, so a click anywhere
                else in it opens the same picker; a click on this interactive
                descendant stays the button's own. */}
            <svg className="dz-icon" viewBox="0 0 48 48" aria-hidden="true">
              <g fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round">
                <rect x="7" y="10" width="34" height="28" rx="4" />
                <circle cx="18" cy="20" r="4" />
                <path d="M9 34 L20 24 L29 32 L34 27 L39 32" />
              </g>
            </svg>
            <button type="button" className="btn-primary primary" data-tool-primary onClick={openPicker}>
              {t.choosePhoto}
            </button>
            <h2>{t.dropHere}</h2>
            <p>{t.dropNote}</p>
            <p className="privacy-note">{t.privacyLine}</p>
            <svg className="mask" viewBox="0 0 56 26" aria-hidden="true">
              <path d="M4 21 C14 8 24 6 30 10 C36 14 44 12 52 6" fill="none" stroke="#f0b429" strokeWidth="5" strokeLinecap="round" />
            </svg>
          </label>
        </div>
      )}

      <WatermarkEraser
        strings={t}
        examples={examples}
        metadataHref="#tool"
        hosted
        active={mode === "erase"}
        hostFile={shared}
        onHostFile={takeFile}
        onHostClear={() => setShared(null)}
        onPickShared={openPicker}
        onRequestMetadata={() => setMode("metadata")}
        panelId="home-panel-erase"
        tabId="home-tab-erase"
      />
      <MetadataReport
        strings={t}
        hosted
        active={mode === "metadata"}
        hostFile={shared}
        onHostFile={takeFile}
        onHostClear={() => setShared(null)}
        onPickShared={openPicker}
        panelId="home-panel-metadata"
        tabId="home-tab-metadata"
      />

      <input
        ref={inputRef}
        id={pickerId}
        className="sr-file"
        aria-label={t.choosePhoto}
        type="file"
        accept={ACCEPT}
        onChange={(e) => {
          const file = e.target.files?.[0];
          e.target.value = "";
          if (file) takeFile(file);
        }}
      />
    </div>
  );
}
