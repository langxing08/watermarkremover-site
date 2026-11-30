// Local fmt/bytesShort for the client tools. The platform scaffold's
// lib/ui-strings module surface is not guaranteed to carry these two
// formatters, and a client tool must not import names the module does not
// export — so the tiny pair lives here, beside the tools that use it. The
// copy templates themselves still come from lib/ui-strings, passed in as
// props from the server-rendered pages.
export function fmt(template: string, ...args: Array<string | number>): string {
  return template.replace(/\{(\d+)\}/g, (m, i) => {
    const v = args[Number(i)];
    return v === undefined ? m : String(v);
  });
}

export function bytesShort(b: number): string {
  if (b >= 1024 * 1024) return `${(b / (1024 * 1024)).toFixed(1)} MB`;
  if (b >= 1024) return `${Math.round(b / 1024)} KB`;
  return `${b} B`;
}
