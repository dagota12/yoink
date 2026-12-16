import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { chromium } from "playwright";
import sharp from "sharp";
import {
  CaptureMetadataSchema,
  type AssetsManifest,
  type CaptureMetadata,
  type ScreenshotRecord,
  type ScrollStop,
} from "../schemas/capture";
import { GENERATOR_VERSION, SCHEMA_VERSION, type ViewportConfig } from "../schemas/common";
import { closeBrowser } from "../utils/browser";
import { logger } from "../utils/logger";
import { validateTargetUrl } from "../utils/url";
import {
  extractDynamicAssetPatterns,
  extractUrlsFromCss,
  extractJsAssetReferences,
  mirrorAssets,
  rewriteCssUrls,
} from "./assets";
import {
  buildReferenceCandidates,
  extractAssetDirLiterals,
  isMirrorableResponse,
  sameOriginPublicPath,
} from "./asset-resolve";
import { extractDomAndCss } from "./dom-css";
import { installGlProbe, isNearlyUniform, waitForHydration } from "./hydrate";
import {
  extractWorkerUrls,
  isScriptResponse,
  saveRuntimeScripts,
  selectRuntimeScriptUrls,
} from "./runtime-scripts";
import { waitForSceneToAppear } from "./first-screen";
import { captureScrollStops } from "./scroll-stops";
import { extractAndSaveShaders } from "./shaders";
import { fingerprintLibraries, readLibraryGlobals } from "./fingerprint";
import { profileRuntime, type RuntimeProfileResult } from "../profiler";

export interface CaptureOptions {
  url: string;
  outputDir: string;
  viewports: ViewportConfig[];
  timeoutMs: number;
  stabilizationDelayMs: number;
  allowPrivateNetwork?: boolean;
}

export interface CaptureResult {
  metadata: CaptureMetadata;
  assetsManifest: AssetsManifest;
  runtimeProfile: RuntimeProfileResult;
}

export async function captureWebsite(options: CaptureOptions): Promise<CaptureResult> {
  const startedAt = Date.now();
  const validated = validateTargetUrl(options.url, {
    allowPrivateNetwork: options.allowPrivateNetwork,
  });

  const captureDir = join(options.outputDir, "yoink", "capture");
  const scriptsDir = join(captureDir, "scripts");
  const referencesDir = join(options.outputDir, "yoink", "references");
  const publicAssetsDir = join(options.outputDir, "public", "assets");

  await mkdir(captureDir, { recursive: true });
  await mkdir(referencesDir, { recursive: true });
  await mkdir(publicAssetsDir, { recursive: true });

  const consoleErrors: string[] = [];
  const failedRequests: Array<{ url: string; method: string; reason: string }> = [];
  const networkAssetUrls = new Set<string>();
  const networkScriptUrls = new Set<string>();
  const browser = await chromium.launch({ headless: true });

  try {
    const primaryViewport = options.viewports[0] ?? {
      name: "desktop",
      width: 1440,
      height: 900,
    };

    const context = await browser.newContext({
      viewport: {
        width: primaryViewport.width,
        height: primaryViewport.height,
      },
    });

    // Enforce SSRF protection on browser requests as well (NFR-004).
    await context.route("**/*", (route) => {
      const reqUrl = route.request().url();
      if (reqUrl.startsWith("http://") || reqUrl.startsWith("https://")) {
        try {
          validateTargetUrl(reqUrl, {
            allowPrivateNetwork: options.allowPrivateNetwork,
          });
        } catch {
          failedRequests.push({
            url: reqUrl,
            method: route.request().method(),
            reason: "Blocked private/local network request",
          });
          return route.abort("accessdenied");
        }
      }
      return route.continue();
    });

    const page = await context.newPage();

    page.on("console", (msg) => {
      if (msg.type() === "error") {
        consoleErrors.push(msg.text());
      }
    });
    page.on("pageerror", (err) => {
      consoleErrors.push(err.message);
    });
    page.on("requestfailed", (req) => {
      failedRequests.push({
        url: req.url(),
        method: req.method(),
        reason: req.failure()?.errorText ?? "unknown",
      });
    });
    // Context-level, so requests made by web workers are seen as well.
    context.on("response", (res) => {
      const resUrl = res.url();
      if (res.ok() && isScriptResponse(resUrl, res.request().resourceType())) {
        networkScriptUrls.add(resUrl);
      }
      if (res.ok() && isMirrorableResponse(resUrl, validated.toString())) {
        networkAssetUrls.add(resUrl);
      }
    });

    await installGlProbe(page);

    logger.info(`Navigating to ${validated.toString()}...`);
    await page.goto(validated.toString(), {
      waitUntil: "domcontentloaded",
      timeout: options.timeoutMs,
    });

    logger.info("Waiting for hydration and lazy content...");
    const hydration = await waitForHydration(page, {
      stabilizationDelayMs: options.stabilizationDelayMs,
    });

    logger.info("Extracting rendered DOM, styles, and scripts...");
    const domCss = await extractDomAndCss(
      page,
      scriptsDir,
      options.allowPrivateNetwork,
    );

    // Code-split chunks and dynamic import()s never show up as <script> tags; save them too.
    const runtimeUrls = selectRuntimeScriptUrls(
      networkScriptUrls,
      domCss.scripts.map((sc) => sc.src),
    );
    if (runtimeUrls.length > 0) {
      const nextIndex =
        Math.max(0, ...domCss.scripts.map((sc) => Number(sc.id.replace(/\D/g, "")) || 0)) + 1;
      const runtimeScripts = await saveRuntimeScripts(
        runtimeUrls,
        scriptsDir,
        nextIndex,
        options.allowPrivateNetwork,
      );
      domCss.scripts.push(...runtimeScripts);
      logger.info(`Saved ${runtimeScripts.length} script(s) the page loaded at runtime.`);
    }

    // Workers that never started during capture are only visible as strings in the code.
    const workerRefs: string[] = [];
    for (const script of domCss.scripts) {
      const code = await readFile(join(options.outputDir, script.localPath), "utf8").catch(() => "");
      workerRefs.push(...extractWorkerUrls(code, page.url()));
    }
    const workerUrls = selectRuntimeScriptUrls(
      workerRefs,
      domCss.scripts.map((sc) => sc.src),
    );
    if (workerUrls.length > 0) {
      const nextIndex =
        Math.max(0, ...domCss.scripts.map((sc) => Number(sc.id.replace(/\D/g, "")) || 0)) + 1;
      domCss.scripts.push(
        ...(await saveRuntimeScripts(workerUrls, scriptsDir, nextIndex, options.allowPrivateNetwork)),
      );
      logger.info(`Saved ${workerUrls.length} worker script(s) named in the code.`);
    }

    await writeFile(join(captureDir, "page.html"), domCss.html, "utf8");
    await writeFile(join(captureDir, "stylesheets.css"), domCss.stylesheetsCss, "utf8");
    await writeFile(
      join(captureDir, "computed-styles.json"),
      JSON.stringify(domCss.computedStyles, null, 2),
      "utf8",
    );

    // --- Deep asset URL collection ---
    // 1. URLs referenced inside captured stylesheets (font binaries, background images, etc.)
    const cssExtraUrls = extractUrlsFromCss(domCss.stylesheetsCss, page.url());

    // 2. Asset paths embedded in JS bundles (GLBs, textures, HDRs, etc.)
    //    Process scripts larger than 20 KB to skip tiny inline snippets / analytics tags.
    const jsReferences: string[] = [];
    const assetDirs: string[] = [];
    const scriptSources: string[] = [];
    const dynamicPatterns = new Set<string>();
    for (const script of domCss.scripts) {
      if (script.sizeBytes > 20_000 && script.localPath) {
        try {
          const jsContent = await readFile(join(options.outputDir, script.localPath), "utf8");
          jsReferences.push(...extractJsAssetReferences(jsContent));
          assetDirs.push(...extractAssetDirLiterals(jsContent));
          scriptSources.push(jsContent);
          for (const pattern of extractDynamicAssetPatterns(jsContent)) dynamicPatterns.add(pattern);
        } catch {
          // Script file unreadable — skip
        }
      }
    }

    // 3. Extract GLSL shaders from JS bundles into yoink/capture/shaders/
    logger.info("Extracting GLSL shaders from scripts...");
    const shadersArtifact = await extractAndSaveShaders(domCss.scripts, options.outputDir);
    if (shadersArtifact.count > 0) {
      await writeFile(
        join(captureDir, "shaders.json"),
        JSON.stringify(shadersArtifact, null, 2),
        "utf8",
      );
      logger.info(`Extracted ${shadersArtifact.count} shader(s) to yoink/capture/shaders/`);
    }

    const libraries = fingerprintLibraries(await page.evaluate(readLibraryGlobals), scriptSources);
    await writeFile(join(captureDir, "fingerprint.json"), JSON.stringify(libraries, null, 2), "utf8");

    logger.info("Mirroring visual assets and fonts...");
    const { manifest: assetsManifest, urlMap } = await mirrorAssets(page, {
      sourceUrl: page.url(),
      publicAssetsDir,
      extraUrls: [
        ...Array.from(networkAssetUrls),
        ...cssExtraUrls,
        // Same-site scripts also go to public/ under their own names, so imports between them
        // resolve. The generated app does not load them.
        ...domCss.scripts.flatMap((sc) =>
          sc.src && !sc.fetchError && sameOriginPublicPath(sc.src, page.url()) ? [sc.src] : [],
        ),
      ],
      referenceGroups: buildReferenceCandidates(
        jsReferences,
        networkAssetUrls,
        assetDirs,
        page.url(),
      ),
      allowPrivateNetwork: options.allowPrivateNetwork,
    });
    await writeFile(
      join(captureDir, "assets.json"),
      JSON.stringify(assetsManifest, null, 2),
      "utf8",
    );

    // Rewrite stylesheet URLs to local paths and re-save so captured artifacts are self-contained.
    const rewrittenCss = rewriteCssUrls(domCss.stylesheetsCss, page.url(), urlMap);
    await writeFile(join(captureDir, "stylesheets.css"), rewrittenCss, "utf8");

    // Canvas-first sites often open on a near-blank frame while an intro animates in.
    const first = options.viewports[0];
    if (domCss.fullscreenCanvas && first) {
      logger.info("Waiting for the 3D scene to draw...");
      await page.setViewportSize({ width: first.width, height: first.height });
      await waitForSceneToAppear(page, context);
    }

    logger.info("Capturing reference screenshots across viewports...");
    const screenshots: ScreenshotRecord[] = [];
    const scrollStops: ScrollStop[] = [];
    for (const [vpIndex, vp] of options.viewports.entries()) {
      await page.setViewportSize({ width: vp.width, height: vp.height });
      await page.waitForTimeout(250);

      const documentHeight = await page.evaluate(() =>
        Math.max(
          document.body?.scrollHeight ?? 0,
          document.documentElement?.scrollHeight ?? 0,
        ),
      );

      const viewportRel = `yoink/references/${vp.name}.png`;
      const fullPageRel = `yoink/references/${vp.name}-full.png`;

      const safeScreenshot = async (outPath: string, fullPage: boolean) => {
        try {
          await page.screenshot({
            path: outPath,
            fullPage,
            animations: "disabled",
            timeout: 25000,
          });
        } catch (err) {
          logger.warn(
            `Standard screenshot timed out for ${vp.name} (${fullPage ? "full" : "viewport"}); falling back to CDP capture.`,
          );
          const cdp = await context.newCDPSession(page);
          try {
            const { data } = await cdp.send("Page.captureScreenshot", {
              format: "png",
              captureBeyondViewport: fullPage,
            });
            await writeFile(outPath, Buffer.from(data, "base64"));
          } finally {
            await cdp.detach().catch(() => {});
          }
        }
      };

      await safeScreenshot(join(options.outputDir, viewportRel), false);
      await safeScreenshot(join(options.outputDir, fullPageRel), true);

      // A few shots down the page, first (desktop) viewport only, to keep capture cheap.
      if (vpIndex === 0) {
        scrollStops.push(
          ...(await captureScrollStops(
            page,
            options.outputDir,
            vp.name,
            vp.height,
            documentHeight,
          )),
        );
      }

      screenshots.push({
        viewport: vp.name,
        width: vp.width,
        height: vp.height,
        viewportPath: viewportRel,
        fullPagePath: fullPageRel,
        documentHeight,
      });
    }

    // Second net for loaders the wait could not recognise: a flat-coloured first screen with no
    // canvas and almost no text is almost certainly not the finished site. With a canvas, a flat
    // screen is only worth a softer note (an intro may still be playing).
    let likelyLoading = hydration.likelyLoading;
    let flatFirstScreen = false;
    if (screenshots[0]) {
      try {
        const textLength = await page.evaluate(
          () => (document.body?.innerText ?? "").replace(/\s+/g, " ").trim().length,
        );
        if (textLength < 40) {
          const stats = await sharp(join(options.outputDir, screenshots[0].viewportPath)).stats();
          const flat = isNearlyUniform(stats.channels.map((c) => c.stdev));
          if (flat && domCss.canvasCount === 0) likelyLoading = true;
          else flatFirstScreen = flat;
        }
      } catch {
        // Heuristic only; never fail the capture over it.
      }
    }

    logger.info("Profiling runtime interactions and animations...");
    const runtimeProfile = await profileRuntime(page, options.outputDir, page.url());

    const metadata = CaptureMetadataSchema.parse({
      schemaVersion: SCHEMA_VERSION,
      generatorVersion: GENERATOR_VERSION,
      capturedAt: new Date().toISOString(),
      sourceUrl: validated.toString(),
      finalUrl: page.url(),
      title: domCss.title,
      lang: domCss.lang,
      viewports: options.viewports,
      screenshots,
      scrollStops,
      consoleErrors,
      failedRequests,
      cssVariables: domCss.cssVariables,
      fontFamilies: domCss.fontFamilies,
      breakpoints: domCss.breakpoints,
      topColors: domCss.topColors,
      scripts: domCss.scripts,
      libraries,
      failedStylesheets: domCss.failedStylesheets,
      dynamicAssetPatterns: [...dynamicPatterns].sort(),
      stats: {
        domNodeCount: domCss.domNodeCount,
        canvasCount: domCss.canvasCount,
        stylesheetCount: domCss.stylesheetCount,
        computedStyleCount: domCss.computedStyles.length,
        assetCount: assetsManifest.stats.mirrored,
        shaderCount: shadersArtifact.count,
        fullscreenCanvas: domCss.fullscreenCanvas,
        likelyLoading,
        flatFirstScreen,
        durationMs: Date.now() - startedAt,
      },
    });

    await writeFile(
      join(captureDir, "metadata.json"),
      JSON.stringify(metadata, null, 2),
      "utf8",
    );

    return { metadata, assetsManifest, runtimeProfile };
  } finally {
    await closeBrowser(browser);
  }
}
