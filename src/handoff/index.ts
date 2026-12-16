import { mkdir, readFile, writeFile } from "node:fs/promises";
import { basename, join } from "node:path";
import type { GeneratedComponent } from "../reconstruct/components";
import { AssetsManifestSchema, CaptureMetadataSchema } from "../schemas/capture";
import { GENERATOR_VERSION, SCHEMA_VERSION } from "../schemas/common";
import {
  YoinkManifestSchema,
  type VerificationReport,
  type YoinkManifest,
} from "../schemas/manifest";
import {
  InteractionsArtifactSchema,
  MotionArtifactSchema,
  WebAnimationsArtifactSchema,
} from "../schemas/profiler";
import { buildCheckScript } from "./check-script";
import { buildNotCapturedMd } from "./not-captured";
import { packageProjectZip } from "./zip";

export interface HandoffOptions {
  projectDir: string;
  components: GeneratedComponent[];
  verificationReport: VerificationReport | null;
  skipZip?: boolean;
}

export interface HandoffResult {
  manifest: YoinkManifest;
  zipPath: string | null;
}

export async function generateHandoffAndPackage(
  options: HandoffOptions,
): Promise<HandoffResult> {
  const captureDir = join(options.projectDir, "yoink", "capture");
  const [metadataRaw, assetsRaw] = await Promise.all([
    readFile(join(captureDir, "metadata.json"), "utf8"),
    readFile(join(captureDir, "assets.json"), "utf8"),
  ]);

  const metadata = CaptureMetadataSchema.parse(JSON.parse(metadataRaw));
  const assets = AssetsManifestSchema.parse(JSON.parse(assetsRaw));

  const tryReadJson = async (relPath: string) => {
    try {
      return JSON.parse(await readFile(join(options.projectDir, relPath), "utf8"));
    } catch {
      return null;
    }
  };

  const [rawInteractions, rawMotion, rawWebAnims] = await Promise.all([
    tryReadJson("yoink/interactions.json"),
    tryReadJson("yoink/motion.json"),
    tryReadJson("yoink/web-animations.json"),
  ]);

  const interactions = rawInteractions ? InteractionsArtifactSchema.parse(rawInteractions) : null;
  const motion = rawMotion ? MotionArtifactSchema.parse(rawMotion) : null;
  const webAnims = rawWebAnims ? WebAnimationsArtifactSchema.parse(rawWebAnims) : null;

  const modelAssets = assets.assets.filter((a) => !a.failed && a.category === "model");
  const shaderAssets = assets.assets.filter((a) => !a.failed && a.category === "shader");
  const extractedShaderCount = (metadata.stats as { shaderCount?: number }).shaderCount ?? 0;
  const webglSummaryMd =
    metadata.stats.canvasCount > 0 || modelAssets.length > 0 || shaderAssets.length > 0 || extractedShaderCount > 0
      ? `\n- **3D / Canvas:** ${metadata.stats.canvasCount} \`<canvas>\` element(s), ${modelAssets.length} 3D model/texture/envmap asset(s), ${extractedShaderCount} GLSL shader(s) extracted from JS bundle (\`yoink/capture/shaders/\`)`
      : "";

  const runtimeSummaryMd = [
    `- **Recorded Interactions:** ${interactions ? interactions.interactions.length : 0} (\`yoink/interactions.json\`)`,
    `- **CSS Transitions / Keyframes:** ${motion ? `${motion.cssTransitions.length} transitions, ${motion.cssKeyframes.length} @keyframes` : "0"} (\`yoink/motion.json\`)`,
    `- **Web Animations API:** ${webAnims ? webAnims.animations.length : 0} (\`yoink/web-animations.json\`)`,
  ].join("\n") + webglSummaryMd;

  const componentListMd = options.components
    .map((c) => `- \`components/${c.fileName}\` (\`${c.name}\`)`)
    .join("\n");

  const report = options.verificationReport;
  const verificationSummaryMd = !report
    ? "- Verification was skipped (`--skip-verify`), so the reconstruction has not been built or compared."
    : report.timedOut
      ? "- **Build Status:** INCONCLUSIVE. The build timed out on the capture machine; this does not mean the project is broken. Run `npm run build` to check."
      : [
          `- **Build Status:** ${report.buildSuccess ? "PASS" : "FAIL (see `yoink/reports/verification.json`)"}`,
          ...report.viewports.map(
            (v) =>
              `- **${v.viewport} (${v.width}×${v.height}):** ${v.similarityPercent}% visual similarity ` +
              `(orig height: ${v.originalDocumentHeight}px, rebuilt: ${v.reconstructedDocumentHeight}px, diff: \`${v.diffImagePath}\`)`,
          ),
        ].join("\n");

  const loadingWarningMd = metadata.stats.likelyLoading
    ? `
## ⚠ The capture may show a loading screen, not the site
No \`<canvas>\` and almost no visible text were present when capture ended (or the first screen was one flat colour). The screenshots in \`yoink/references/\` and the generated components probably depict a preloader. Do not rebuild from them: compare against the live site in a normal browser and work from the bundles and assets.
`
    : "";

  const flatScreenWarningMd = metadata.stats.flatFirstScreen
    ? `
## ⚠ The reference screenshots are nearly blank
A canvas was drawing, but the first screen was still close to one flat colour: the intro was probably still playing. Do not treat the screenshots in \`yoink/references/\` as the finished look; compare against the live site in a normal browser.
`
    : "";

  const canvasFirst = metadata.stats.fullscreenCanvas;
  const canvasFirstMd = canvasFirst
    ? `
## This is a canvas-first site
A full-screen \`<canvas>\` draws most of what the visitor sees. The generated \`components/\` only reproduce the DOM around it, so **do not treat them or the similarity score as a picture of the site**. Start from the runtime evidence instead: the bundles in \`yoink/capture/scripts/\`, the shaders in \`yoink/capture/shaders/\`, the models and textures in \`public/assets/\`, and the library versions below. Replace the generated markup as needed.
`
    : "";

  const librariesMd =
    metadata.libraries.length > 0
      ? metadata.libraries
          .map(
            (l) =>
              `- **${l.name}** ${l.version ?? "(version unknown)"} (found in ${l.source})${l.note ? ` — ${l.note}` : ""}`,
          )
          .join("\n")
      : "- None identified.";

  const failedAssetCount = assets.assets.filter((a) => a.failed).length;
  const failedScriptCount = metadata.scripts.filter((s) => s.fetchError).length;
  const notCapturedSummaryMd = [
    "- Only the first-load state was captured: no scroll, hover, pointer or intro-sequence states.",
    `- ${failedAssetCount} asset(s), ${failedScriptCount} script(s), ${metadata.failedStylesheets.length} stylesheet(s) failed to download; ${metadata.failedRequests.length} network request(s) failed or were blocked.`,
    metadata.dynamicAssetPatterns.length > 0
      ? `- ${metadata.dynamicAssetPatterns.length} asset path pattern(s) are built at runtime, so some files are likely missing: ${metadata.dynamicAssetPatterns.slice(0, 5).map((p) => `\`${p}\``).join(", ")}`
      : null,
    "- Full list: `yoink/not-captured.md`.",
  ]
    .filter(Boolean)
    .join("\n");

  const agentsMd = `# AGENTS.md — Yoink Reconstruction Handoff

## Reconstruction Context
- **Source URL:** ${metadata.sourceUrl}
- **Final URL:** ${metadata.finalUrl}
- **Captured At:** ${metadata.capturedAt}
- **Generator:** Yoink v${GENERATOR_VERSION}

This Next.js App Router (TypeScript + Tailwind CSS v4) project was deterministically reconstructed from the rendered DOM, stylesheets, and mirrored assets of the target website.
${loadingWarningMd}${flatScreenWarningMd}${canvasFirstMd}
## What Was Not Captured
${notCapturedSummaryMd}

## Libraries Detected
${librariesMd}

## Project Structure
- \`app/layout.tsx\` — Root layout and page metadata
- \`app/page.tsx\` — Home page assembling reconstructed sections
- \`app/globals.css\` — Tailwind v4 import + reconstructed stylesheets with local asset URLs
- \`components/\` — Extracted structural components:
${componentListMd || "- (none)"}
- \`public/\` — Mirrored assets (${assets.stats.mirrored}/${assets.stats.total} mirrored). Same-site files (scripts included) keep the site's own paths; others are in \`public/assets/\`. \`yoink/capture/assets.json\` maps each URL to its file.
- The generated components do **not** load or run the captured scripts; any script-driven rendering has to be rebuilt or wired up by you.
- \`yoink/\` — **Read-only capture evidence** (HTML, computed styles, reference screenshots, scripts, and visual diffs)

## Styling & Assets
- **Fonts detected:** ${metadata.fontFamilies.join(", ") || "none"}
- **CSS Breakpoints:** ${metadata.breakpoints.map((b) => `${b}px`).join(", ") || "none"}
- **Top Colors:** ${metadata.topColors.join(", ") || "none"}
- Captured \`<script>\` tags were **stripped** from JSX for safety and saved as reference files in \`yoink/capture/scripts/\` (see \`yoink/capture/scripts/inventory.md\`).

## Runtime Profiling Evidence
${runtimeSummaryMd}

## Verification Results
${verificationSummaryMd}

## Recommended Next Steps
1. Inspect \`yoink/references/\` and \`yoink/reports/visual-diff/\` to spot any layout, hidden-reveal (\`opacity: 0\`), or \`<canvas>\` discrepancies.${metadata.scrollStops.length > 0 ? `
   Screenshots further down the page (desktop) are in \`yoink/references/scroll/\`.` : ""}
2. Check \`yoink/capture/scripts/inventory.md\` and rebuild interactive behaviors (dropdowns, modals, tabs, animations) as \`"use client"\` components using \`yoink/interactions.json\` and \`yoink/motion.json\`.
3. ${canvasFirst ? "Rebuild the canvas scene from the captured bundles and shaders before polishing any DOM." : "Extract repeated UI patterns into reusable components and move hardcoded copy into structured data files."}
4. Run \`npm run build && npm run check\` after your edits to re-verify visual similarity and console errors.
`;

  const tourMd = `# Site Tour: ${metadata.title || metadata.sourceUrl}

- **Source:** ${metadata.sourceUrl}
- **Viewports Captured:** ${metadata.viewports.map((v) => `${v.name} (${v.width}×${v.height})`).join(", ")}
- **DOM Nodes:** ${metadata.stats.domNodeCount}
- **Stylesheets:** ${metadata.stats.stylesheetCount}
- **Breakpoints:** ${metadata.breakpoints.map((b) => `${b}px`).join(", ") || "none detected"}
- **Fonts:** ${metadata.fontFamilies.slice(0, 8).join(", ") || "system"}
- **Top Colors:** ${metadata.topColors.join(", ") || "none"}
- **Reference Scripts:** ${metadata.scripts.length} saved in \`yoink/capture/scripts/\`

## Sections
${options.components.map((c, i) => `${i + 1}. **${c.name}** (\`components/${c.fileName}\`)`).join("\n")}
`;

  const readmeMd = `# ${metadata.title || basename(options.projectDir)}

Reconstructed from ${metadata.sourceUrl} using **Yoink** v${GENERATOR_VERSION}.

## Getting Started

\`\`\`bash
npm install
npm run dev
\`\`\`

Open [http://localhost:3739](http://localhost:3739) in your browser.

See [AGENTS.md](./AGENTS.md) and [TOUR.md](./TOUR.md) for reconstruction details and verification reports.
`;

  const scriptsDir = join(options.projectDir, "yoink", "capture", "scripts");
  const projectScriptsDir = join(options.projectDir, "scripts");
  await mkdir(scriptsDir, { recursive: true });
  await mkdir(projectScriptsDir, { recursive: true });

  const classifyScript = (src: string | null): string => {
    if (!src) return "site-inline";
    if (/analytics|gtag|googletagmanager|segment|mixpanel|amplitude|cookiebot|recaptcha|hotjar|sentry/i.test(src)) {
      return "third-party/analytics (usually skip)";
    }
    return "site-bundle / UI";
  };

  const scriptInventoryMd = [
    `# Captured Scripts Inventory`,
    ``,
    `Total scripts captured: ${metadata.scripts.length}`,
    ``,
    `| ID | Kind | Category | Size | Source / Local Path |`,
    `|---|---|---|---|---|`,
    ...metadata.scripts.map(
      (s) =>
        `| ${s.id} | ${s.kind} | ${classifyScript(s.src)} | ${s.sizeBytes} B | ${s.src ?? s.localPath} |`,
    ),
    "",
  ].join("\n");

  await Promise.all([
    writeFile(join(options.projectDir, "AGENTS.md"), agentsMd, "utf8"),
    writeFile(join(options.projectDir, "yoink", "not-captured.md"), buildNotCapturedMd(metadata, assets), "utf8"),
    writeFile(join(options.projectDir, "TOUR.md"), tourMd, "utf8"),
    writeFile(join(options.projectDir, "README.md"), readmeMd, "utf8"),
    writeFile(join(scriptsDir, "inventory.md"), scriptInventoryMd, "utf8"),
    writeFile(join(projectScriptsDir, "check.mjs"), buildCheckScript(), "utf8"),
  ]);

  const targetZip = options.skipZip ? null : `${options.projectDir}.zip`;

  const manifest = YoinkManifestSchema.parse({
    schemaVersion: SCHEMA_VERSION,
    generatorVersion: GENERATOR_VERSION,
    createdAt: new Date().toISOString(),
    sourceUrl: metadata.sourceUrl,
    outputDir: options.projectDir,
    stages: {
      capture: "completed",
      reconstruct: "completed",
      verify: !report ? "skipped" : report.timedOut ? "inconclusive" : report.buildSuccess ? "completed" : "failed",
      handoff: "completed",
    },
    summary: {
      componentsGenerated: options.components.length,
      assetsMirrored: assets.stats.mirrored,
      viewportsCaptured: metadata.viewports.map((v) => v.name),
      zipPath: targetZip,
    },
  });

  await writeFile(
    join(options.projectDir, "yoink-manifest.json"),
    JSON.stringify(manifest, null, 2),
    "utf8",
  );

  let zipPath: string | null = null;
  if (targetZip) {
    const zipResult = await packageProjectZip(options.projectDir, targetZip);
    zipPath = zipResult.zipPath;
  }

  return { manifest, zipPath };
}
