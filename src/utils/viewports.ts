import { DEFAULT_VIEWPORTS, type ViewportConfig, type ViewportName } from "../schemas/common";

export function parseViewports(input: string): ViewportConfig[] {
  const tokens = input
    .split(",")
    .map((t) => t.trim().toLowerCase())
    .filter(Boolean);

  if (tokens.length === 0) {
    return [DEFAULT_VIEWPORTS.desktop, DEFAULT_VIEWPORTS.tablet, DEFAULT_VIEWPORTS.mobile];
  }

  const result: ViewportConfig[] = [];
  const seen = new Set<string>();

  for (const token of tokens) {
    if (token in DEFAULT_VIEWPORTS) {
      const preset = DEFAULT_VIEWPORTS[token as ViewportName];
      if (!seen.has(preset.name)) {
        seen.add(preset.name);
        result.push(preset);
      }
      continue;
    }

    const match = /^(\d+)x(\d+)$/.exec(token);
    if (match) {
      const width = Number(match[1]);
      const height = Number(match[2]);
      if (width <= 0 || height <= 0) {
        throw new Error(`Invalid viewport dimensions: "${token}"`);
      }
      const name = `${width}x${height}`;
      if (!seen.has(name)) {
        seen.add(name);
        result.push({ name, width, height });
      }
      continue;
    }

    throw new Error(
      `Invalid viewport "${token}". Use desktop, tablet, mobile, or WIDTHxHEIGHT (e.g. 1280x720).`,
    );
  }

  return result;
}
