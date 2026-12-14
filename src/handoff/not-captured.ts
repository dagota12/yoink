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
    "## States not captured",
    "",
    "Screenshots, DOM and styles record the page as first loaded, at each viewport. Not captured:",
    "scroll-triggered states, hover/active/focus styling, pointer-driven effects, and the intro/loading sequence.",
    "",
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
