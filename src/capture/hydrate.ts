import type { Page } from "playwright";

export interface HydrationOptions {
  stabilizationDelayMs: number;
  maxMutationWaitMs?: number;
  scrollStepPx?: number;
}

/**
 * Waits for a client-rendered page to finish hydrating, triggers lazy-loaded
 * content by scrolling, waits for fonts, and lets DOM mutations settle.
 */
export async function waitForHydration(
  page: Page,
  options: HydrationOptions,
): Promise<void> {
  const maxMutationWaitMs = options.maxMutationWaitMs ?? 4000;
  const scrollStepPx = options.scrollStepPx ?? 600;

  await page.waitForLoadState("domcontentloaded");

  // Best-effort networkidle with a short cap so persistent websockets/polling don't hang.
  await page.waitForLoadState("networkidle", { timeout: 3000 }).catch(() => {});

  // Scroll down in steps to trigger intersection-observer lazy loading.
  await page.evaluate(async (step) => {
    const totalHeight = Math.max(
      document.body?.scrollHeight ?? 0,
      document.documentElement?.scrollHeight ?? 0,
    );
    for (let y = 0; y <= totalHeight; y += step) {
      window.scrollTo(0, y);
      await new Promise((r) => setTimeout(r, 80));
    }
    window.scrollTo(0, 0);
  }, scrollStepPx);

  // Wait for web fonts to finish loading.
  await page
    .evaluate(() => document.fonts?.ready)
    .catch(() => {});

  // Wait for DOM mutations to quiet down for 350ms (capped at maxMutationWaitMs).
  await page.evaluate((maxWait) => {
    return new Promise<void>((resolve) => {
      if (!document.body) {
        resolve();
        return;
      }
      let quietTimer: ReturnType<typeof setTimeout>;
      const hardTimer = setTimeout(() => {
        observer.disconnect();
        resolve();
      }, maxWait);

      const resetQuiet = () => {
        clearTimeout(quietTimer);
        quietTimer = setTimeout(() => {
          clearTimeout(hardTimer);
          observer.disconnect();
          resolve();
        }, 350);
      };

      const observer = new MutationObserver(resetQuiet);
      observer.observe(document.body, {
        childList: true,
        subtree: true,
        attributes: true,
      });
      resetQuiet();
    });
  }, maxMutationWaitMs);

  if (options.stabilizationDelayMs > 0) {
    await page.waitForTimeout(options.stabilizationDelayMs);
  }
}
