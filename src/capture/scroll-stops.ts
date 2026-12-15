import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import type { Page } from "playwright";
import type { ScrollStop } from "../schemas/capture";

export const MAX_SCROLL_STOPS = 5;

/**
 * Picks evenly spaced scroll offsets below the first screen. The first screen is
 * already covered by the regular viewport screenshot, so offset 0 is never returned.
 * Pages that are barely taller than the viewport get no stops.
 */
export function planScrollStops(
  documentHeight: number,
  viewportHeight: number,
  max = MAX_SCROLL_STOPS,
): number[] {
  const maxScroll = documentHeight - viewportHeight;
  if (viewportHeight <= 0 || maxScroll < viewportHeight * 0.25) return [];
  const count = Math.min(max, Math.max(1, Math.ceil(maxScroll / viewportHeight)));
  const stops: number[] = [];
  for (let i = 1; i <= count; i++) {
    stops.push(Math.round((maxScroll * i) / count));
  }
  return [...new Set(stops)];
}

/**
 * Takes a few viewport-sized screenshots down the page so an agent can see what
 * lies below the fold. Deliberately cheap: viewport PNGs only, no DOM or style
 * snapshots, capped at MAX_SCROLL_STOPS. Any failure just yields fewer stops.
 */
export async function captureScrollStops(
  page: Page,
  outputDir: string,
  viewportName: string,
  viewportHeight: number,
  documentHeight: number,
): Promise<ScrollStop[]> {
  const offsets = planScrollStops(documentHeight, viewportHeight);
  if (offsets.length === 0) return [];

  await mkdir(join(outputDir, "yoink", "references", "scroll"), { recursive: true });
  const stops: ScrollStop[] = [];

  for (const [index, requested] of offsets.entries()) {
    const actual = await page
      .evaluate(async (y) => {
        window.scrollTo(0, y);
        await new Promise((r) => setTimeout(r, 400));
        return Math.round(window.scrollY);
      }, requested)
      .catch(() => null);
    if (actual === null) break;

    const rel = `yoink/references/scroll/${viewportName}-${index + 1}.png`;
    try {
      await page.screenshot({
        path: join(outputDir, rel),
        animations: "disabled",
        timeout: 8000,
      });
      stops.push({ viewport: viewportName, scrollY: actual, path: rel });
    } catch {
      // Heavy canvas pages can stall screenshots; skip this stop and move on.
      break;
    }
  }

  await page.evaluate(() => window.scrollTo(0, 0)).catch(() => {});
  return stops;
}
