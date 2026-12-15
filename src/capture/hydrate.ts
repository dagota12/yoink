import type { Page } from "playwright";

export interface HydrationOptions {
  stabilizationDelayMs: number;
  maxMutationWaitMs?: number;
  scrollStepPx?: number;
  /** How long to wait for a loader to give way to real content. */
  maxContentWaitMs?: number;
}

/**
 * Waits for a client-rendered page to finish hydrating, triggers lazy-loaded
 * content by scrolling, waits for fonts, and lets DOM mutations settle.
 */
export async function waitForHydration(
  page: Page,
  options: HydrationOptions,
): Promise<{ likelyLoading: boolean }> {
  const maxMutationWaitMs = options.maxMutationWaitMs ?? 4000;
  const scrollStepPx = options.scrollStepPx ?? 600;

  await page.waitForLoadState("domcontentloaded");

  // Best-effort networkidle with a short cap so persistent websockets/polling don't hang.
  await page.waitForLoadState("networkidle", { timeout: 3000 }).catch(() => {});

  // Loader screens (3D sites especially) can outlast networkidle. Give the real content a
  // bounded chance to appear before deciding what we captured.
  const likelyLoading = await waitForRealContent(page, options.maxContentWaitMs ?? 20_000);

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

  return { likelyLoading };
}

/**
 * True when a 3D engine is loaded but the page shows neither a canvas nor meaningful text, i.e. it
 * still looks like a loader. Limited to 3D sites so ordinary sparse pages never wait.
 */
async function looksLikeLoader(page: Page): Promise<boolean> {
  const probe = page
    .evaluate(() => {
      const textLength = (document.body?.innerText ?? "").replace(/\s+/g, " ").trim().length;
      const w = window as unknown as Record<string, unknown>;
      const has3d = Boolean(w.__THREE__ || w.THREE || w.BABYLON || w.PIXI || w.pc);
      return has3d && document.querySelectorAll("canvas").length === 0 && textLength < 40;
    })
    .catch(() => false);
  return Promise.race([probe, new Promise<boolean>((r) => setTimeout(() => r(false), 5000))]);
}

/** Polls until content shows up or the budget runs out. Returns true if it still looks like a loader. */
async function waitForRealContent(page: Page, maxWaitMs: number): Promise<boolean> {
  const deadline = Date.now() + maxWaitMs;
  while (await looksLikeLoader(page)) {
    if (Date.now() >= deadline) return true;
    await page.waitForTimeout(500).catch(() => {});
  }
  return false;
}
