"use client";

// The home page's one tool card: the watermark eraser alone. The owner's
// call (2026-12): the metadata check lives on its own page,
// /remove-metadata-from-photo/, reached from the quiet entry line under this
// card and from the eraser's "Photo cleared — … Check it →" hand-off, which
// passes the clean copy along in the browser (lib/handoff.ts). One card, one
// upload box. This card carries the page's #tool anchor (the header, the
// closing block and other pages link to it).
import { useCallback, useId, useRef, useState } from "react";
import WatermarkEraser from "./WatermarkEraser";
import { ACCEPT } from "../../lib/accept";
import type { UiStrings } from "../../lib/ui-strings";
import type { ToolExample } from "./WatermarkEraser";
import "./home-tool.css";

export default function HomeToolCard({
  strings: t,
  examples,
}: {
  strings: UiStrings;
  examples: ToolExample[];
}) {
  const [shared, setShared] = useState<{ file: File; key: number } | null>(null);
  const keyRef = useRef(0);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const pickerId = useId();

  // One upload box feeds the eraser; entries reload only when the key changes.
  const takeFile = useCallback((file: File) => {
    keyRef.current += 1;
    setShared({ file, key: keyRef.current });
  }, []);

  const openPicker = useCallback(() => inputRef.current?.click(), []);

  return (
    // The card carries only the #tool anchor; the eraser surface carries its
    // own data-capability, so the eraser pane is the tool surface QA and
    // assistive tech reach. translate="no" (2026-12 anti-auto-translate):
    // browser auto-translate must not rewrite the tool's buttons and copy;
    // the attribute inherits to every node inside and moves no style,
    // geometry or handler.
    <div className="toolcard home-tool" id="tool" translate="no">
      <WatermarkEraser
        strings={t}
        examples={examples}
        metadataHref="/remove-metadata-from-photo/"
        hosted
        hostFile={shared}
        onHostFile={takeFile}
        onHostClear={() => setShared(null)}
        onPickShared={openPicker}
      />

      <input
        ref={inputRef}
        id={pickerId}
        translate="no"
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
