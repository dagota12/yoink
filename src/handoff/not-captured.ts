import type { AssetsManifest, CaptureMetadata } from "../schemas/capture";

/** Full list of what the capture is missing or cannot vouch for. */
export function buildNotCapturedMd(metadata: CaptureMetadata, assets: AssetsManifest): string {
  const section = (title: string, intro: string, items: string[]) =>
    items.length === 0 ? [] : [`## ${title} (${items.length})`, "", intro, "", ...items.map((i) => `- ${i}`), ""];

  const failedAssets = assets.assets.filter((a) => a.failed);
  const failedScripts = metadata.scripts.filter((s) => s.fetchError);

  return [
    "# Not Captured",
    "",
    "Read this before trusting the evidence in `yoink/`.",
    "",
    ...(metadata.stats.likelyLoading
      ? [
          "## The capture may have caught a loading screen",
          "",
          "When capture finished the page showed no `<canvas>` and almost no text (or one flat-coloured first screen), so the screenshots and DOM probably show a preloader, not the site. Waiting longer may not help: some sites only finish loading with a real GPU or user input. Work from the mirrored assets, shaders and bundles, and compare against the live site in a normal browser.",
          "",
        ]
      : []),
    ...(metadata.stats.flatFirstScreen
      ? [
          "## The first screenshot is nearly blank",
          "",
          "A canvas was drawing, but the first screen was still close to one flat colour: the intro was probably still playing (software rendering is slow). The reference screenshots may show only the start of the scene. Compare against the live site in a normal browser.",
          "",
        ]
      : []),
    "## States not captured",
    "",
    "Screenshots, DOM and styles record the page as first loaded, at each viewport. Not captured:",
    "scroll-triggered states, hover/active/focus styling, pointer-driven effects, and the intro/loading sequence.",
    "",
    ...(metadata.scrollStops.length > 0
      ? [
          `Below the fold, ${metadata.scrollStops.length} desktop viewport screenshot(s) are in \`yoink/references/scroll/\` (scroll offsets: ${metadata.scrollStops.map((s) => `${s.scrollY}px`).join(", ")}). They are pictures only; there is no DOM or style snapshot for those scroll positions.`,
          "",
        ]
      : []),
    ...section(
      "Runtime-built asset paths",
      "The JS assembles these names while running (`*` is the variable part). Only files the page happened to load during capture are mirrored; fetch the rest from the live site.",
      metadata.dynamicAssetPatterns.map((p) => `\`${p}\``),
    ),
    ...section(
      "Assets that failed to download",
      "Referenced by the site but not in `public/assets/`.",
      failedAssets.map((a) => `${a.originalUrl} — ${a.error ?? "unknown error"}`),
    ),
    ...section(
      "Scripts that failed to download",
      "The saved file is only a stub.",
      failedScripts.map((s) => `${s.src} — ${s.fetchError}`),
    ),
    ...section(
      "Stylesheets that failed to download",
      "Their rules are missing from the reconstructed CSS.",
      metadata.failedStylesheets.map((s) => `${s.url} — ${s.reason}`),
    ),
    ...section(
      "Network requests that failed or were blocked during capture",
      "Often analytics, but check for site APIs and media.",
      metadata.failedRequests.map((r) => `${r.method} ${r.url} — ${r.reason}`),
    ),
  ].join("\n");
}
