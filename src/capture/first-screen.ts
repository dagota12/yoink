import type { BrowserContext, Page } from "playwright";
import sharp from "sharp";
import { isNearlyUniform } from "./hydrate";

/**
 * Polls the screen until it stops being close to one flat colour, or the time budget runs out.
 * Uses CDP capture because standard screenshots often time out on heavy WebGL pages.
 * Returns true if the screen was still flat when it gave up. Never throws.
 */
export async function waitForSceneToAppear(
  page: Page,
  context: BrowserContext,
  maxWaitMs = 40_000,
  pollMs = 4_000,
): Promise<boolean> {
  const deadline = Date.now() + maxWaitMs;
  for (;;) {
    const flat = await isScreenFlat(page, context);
    if (!flat) return false;
    if (Date.now() + pollMs >= deadline) return true;
    await page.waitForTimeout(pollMs).catch(() => {});
  }
}

async function isScreenFlat(page: Page, context: BrowserContext): Promise<boolean> {
  const check = (async () => {
    const cdp = await context.newCDPSession(page);
    try {
      const { data } = await cdp.send("Page.captureScreenshot", { format: "png" });
      const stats = await sharp(Buffer.from(data, "base64")).stats();
      return isNearlyUniform(stats.channels.map((c) => c.stdev));
    } finally {
      await cdp.detach().catch(() => {});
    }
  })().catch(() => true);
  return Promise.race([check, new Promise<boolean>((r) => setTimeout(() => r(true), 10_000))]);
}
