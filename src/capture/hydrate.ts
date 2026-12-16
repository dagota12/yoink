import type { Page } from "playwright";

export interface HydrationOptions {
  stabilizationDelayMs: number;
  maxMutationWaitMs?: number;
  scrollStepPx?: number;
  /** How long to wait for a loader to give way to real content. */
  maxContentWaitMs?: number;
}

/**
 * Records, from page start, every canvas that requests a WebGL context. Must be called before
 * navigation. Lets us tell "this page draws with WebGL" apart from "plain sparse page"
 * regardless of when the 3D engine's globals appear, and keeps hold of canvases that
 * `querySelectorAll` cannot reach (e.g. inside a closed shadow root).
 */
export async function installGlProbe(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const w = window as unknown as { __yoinkCanvases?: HTMLCanvasElement[] };
    w.__yoinkCanvases = [];
    const original = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = function (
      this: HTMLCanvasElement,
      type: string,
      ...rest: unknown[]
    ) {
      if (/webgl/i.test(String(type)) && !w.__yoinkCanvases!.includes(this)) {
        w.__yoinkCanvases!.push(this);
      }
      return (original as (...a: unknown[]) => unknown).call(this, type, ...rest);
    } as typeof original;
  });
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
  const likelyLoading = await waitForRealContent(page, options.maxContentWaitMs ?? 30_000);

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
 * True when the page uses WebGL (a context was requested, or a 3D engine global exists) but shows
 * neither an attached canvas nor meaningful text, i.e. it still looks like a loader. Limited to
 * WebGL pages so ordinary sparse pages never wait.
 */
async function looksLikeLoader(page: Page): Promise<boolean> {
  const probe = page
    .evaluate(() => {
      const textLength = (document.body?.innerText ?? "").replace(/\s+/g, " ").trim().length;
      const w = window as unknown as Record<string, unknown>;
      const tracked = (w.__yoinkCanvases as HTMLCanvasElement[] | undefined) ?? [];
      const usesGl =
        tracked.length > 0 || Boolean(w.__THREE__ || w.THREE || w.BABYLON || w.PIXI || w.pc);
      // isConnected is true for canvases in closed shadow roots, which querySelectorAll misses.
      const attached =
        document.querySelectorAll("canvas").length > 0 || tracked.some((c) => c.isConnected);
      return usesGl && !attached && textLength < 40;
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

/**
 * True when an RGB(A) image is close to a single flat colour (low standard deviation on every
 * channel). A loader or blank page screenshots this way; real content rarely does.
 */
export function isNearlyUniform(channelStdevs: number[], threshold = 6): boolean {
  return channelStdevs.length > 0 && channelStdevs.every((s) => s < threshold);
}
