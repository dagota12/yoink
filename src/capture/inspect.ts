import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { AssetsManifestSchema, CaptureMetadataSchema } from "../schemas/capture";

export async function inspectCapture(targetDir: string): Promise<void> {
  const captureDir = join(targetDir, "yoink", "capture");
  const metadataRaw = await readFile(join(captureDir, "metadata.json"), "utf8");
  const assetsRaw = await readFile(join(captureDir, "assets.json"), "utf8");

  const metadata = CaptureMetadataSchema.parse(JSON.parse(metadataRaw));
  const assets = AssetsManifestSchema.parse(JSON.parse(assetsRaw));

  console.log("=== Yoink Capture Inspection ===");
  console.log(`Source URL   : ${metadata.sourceUrl}`);
  console.log(`Final URL    : ${metadata.finalUrl}`);
  console.log(`Title        : ${metadata.title || "(untitled)"}`);
  console.log(`Captured At  : ${metadata.capturedAt}`);
  console.log(`Duration     : ${metadata.stats.durationMs} ms`);
  console.log(`DOM Nodes    : ${metadata.stats.domNodeCount}`);
  console.log(`Stylesheets  : ${metadata.stats.stylesheetCount}`);
  console.log(`Assets       : ${assets.stats.mirrored}/${assets.stats.total} mirrored (${assets.stats.failed} failed)`);
  console.log(`Fonts        : ${metadata.fontFamilies.join(", ") || "none"}`);
  console.log(`Breakpoints  : ${metadata.breakpoints.map((b) => `${b}px`).join(", ") || "none"}`);
  console.log(`Top Colors   : ${metadata.topColors.join(", ") || "none"}`);
  console.log(`Scripts      : ${metadata.scripts.length}`);
  console.log("Screenshots  :");
  for (const s of metadata.screenshots) {
    console.log(`  - ${s.viewport} (${s.width}x${s.height}, docHeight=${s.documentHeight}px) -> ${s.fullPagePath}`);
  }
  if (metadata.consoleErrors.length > 0) {
    console.log(`Console Errs : ${metadata.consoleErrors.length}`);
  }
}
