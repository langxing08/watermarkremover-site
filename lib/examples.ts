// The eraser's CC0 sample photos, shared by every page that embeds the tool
// (home and the variant/synthid articles): pressing one loads the sample and
// paints its suggested mask. Alt text comes from the shared tool strings so
// every embed reads the same; the credit line stays with the tool's example
// row (same licence wording on every page).
export type EraseExample = {
  src: string;
  alt: string;
  mask: { x: number; y: number; w: number; h: number };
};

export function eraseExamples(t: { exampleDeskAlt: string; examplePrintsAlt: string }): EraseExample[] {
  return [
    {
      src: "/samples/desk-stamped.png",
      alt: t.exampleDeskAlt,
      mask: { x: 0.68, y: 0.84, w: 0.32, h: 0.16 },
    },
    {
      src: "/samples/prints-stamped.png",
      alt: t.examplePrintsAlt,
      mask: { x: 0.0, y: 0.93, w: 0.2, h: 0.07 },
    },
  ];
}
