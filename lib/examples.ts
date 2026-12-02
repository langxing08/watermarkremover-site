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
      src: "/images/examples/desk-stamped.png",
      alt: t.exampleDeskAlt,
      mask: { x: 0.69, y: 0.85, w: 0.31, h: 0.14 },
    },
    {
      src: "/images/examples/prints-stamped.png",
      alt: t.examplePrintsAlt,
      mask: { x: 0.0, y: 0.93, w: 0.2, h: 0.07 },
    },
  ];
}
