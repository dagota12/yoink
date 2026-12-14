import type { Browser } from "playwright";
import { logger } from "./logger";

/**
 * Close a browser without letting a stuck Chromium shutdown hang the pipeline.
 * Playwright kills any remaining browser process when this process exits.
 */
export async function closeBrowser(browser: Pick<Browser, "close">, timeoutMs = 10_000): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timedOut = new Promise<true>((resolve) => {
    timer = setTimeout(() => resolve(true), timeoutMs);
  });
  const result = await Promise.race([browser.close().then(() => false, () => false), timedOut]);
  clearTimeout(timer);
  if (result) logger.warn(`Browser did not close within ${timeoutMs / 1000}s; continuing.`);
}
