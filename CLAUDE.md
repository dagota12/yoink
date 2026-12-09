# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Commands

```bash
# Run all tests
~/.bun/bin/bun test

# Run a single test file
~/.bun/bin/bun test tests/capture.test.ts

# Type-check
~/.bun/bin/bun run typecheck

# Run the CLI (dev mode)
~/.bun/bin/bun run src/cli/index.ts clone https://example.com --output ./output --skip-verify

# Build for distribution
~/.bun/bin/bun run build
```

`bun` is not on PATH by default — always use `~/.bun/bin/bun`.

Generated Next.js projects **must be built with Node/npx**, not Bun — Bun hits a CommonJS wrapper bug during Next.js page data collection:
```bash
export PATH="$HOME/.nvm/versions/node/v24.13.1/bin:$PATH"
npm install && npx next build
```

## Architecture

Yoink is a 5-stage pipeline CLI. Each stage is an independent module under `src/`:

```
URL → capture → profiler → reconstruct → verify → handoff → ZIP
```

**Stage 1 — `src/capture/`**
`captureWebsite()` in `index.ts` orchestrates a Playwright Chromium session. It calls:
- `hydrate.ts` — waits for DOM stability, lazy content, mutation quieting
- `dom-css.ts` — extracts rendered HTML, computed styles, CSS variables, breakpoints, fonts, scripts, canvas count
- `assets.ts` — mirrors assets to `public/assets/`; `categorizeAsset()` maps MIME/extension to `AssetCategory`
- Screenshots per viewport with CDP fallback when Playwright's standard screenshot times out (common on WebGL/canvas-heavy sites)

**Stage 2 — `src/profiler/`**
`profileRuntime()` runs in the same browser session before it closes:
- `interactions.ts` — discovers and safely triggers interactive elements, records state changes
- `motion.ts` — extracts CSS transitions, `@keyframes`, and Web Animations API data

**Stage 3 — `src/reconstruct/`**
`reconstructProject()` works entirely from saved artifacts (no browser):
- `html-to-jsx.ts` — `findBodyElement()` + `elementToJsx()`: converts HTML to JSX, rewrites asset URLs, strips `<script>`/`<style>`, handles void elements, SVG camelCase, React attribute renames
- `components.ts` — `extractComponentsFromBody()` splits top-level body children into named components; naming uses first heading text, then `id`/`class`, then DOM order (`Section1`, `Section2`…)
- `css.ts` — `buildCapturedSiteCss()` and `buildGlobalsCss()` emit the CSS files
- `index.ts` — scaffolds the Next.js App Router project (`app/`, `components/`, `public/`, `types/`, config files)

**Stage 4 — `src/verify/`**
Installs deps (`bun install`), runs `bun run build`, starts `bun run start`, captures screenshots at the same viewports, pixel-diffs against `yoink/references/` using pixelmatch/Sharp, writes `yoink/reports/verification.json`. Verification compares against **capture-time screenshots, not the live site**. Skip with `--skip-verify`.

**Stage 5 — `src/handoff/`**
- `index.ts` — reads all artifacts, generates `AGENTS.md`, `TOUR.md`, `README.md`, `scripts/check.mjs`, `yoink-manifest.json`
- `zip.ts` — packages the project into a ZIP, excluding `node_modules`, `.next`, temp files

## Schemas

All inter-stage data contracts are Zod schemas in `src/schemas/`:
- `common.ts` — `ViewportConfig`, `SCHEMA_VERSION`, `GENERATOR_VERSION`
- `capture.ts` — `AssetRecord`, `AssetsManifest`, `CaptureMetadata`, `ScreenshotRecord`
- `profiler.ts` — `InteractionsArtifact`, `MotionArtifact`, `WebAnimationsArtifact`
- `manifest.ts` — `YoinkManifest` (stage statuses), `VerificationReport`, `ViewportVerification`

When adding a new field to a capture artifact, update the schema first — all consumers parse through Zod.

## Known gaps (priority improvement areas)

1. **Asset mirroring is DOM/network-shallow.** CSS `url()` refs, `@font-face src:` URLs, and assets loaded at runtime by JS (GLTF textures, `TextureLoader`, `AudioLoader`) are not followed. Font binaries from Google Fonts CDN are not downloaded — the mirrored CSS still points at `fonts.gstatic.com`. The fix lives in `src/capture/assets.ts`.

2. **Verification compares against capture screenshots, not the live site.** `src/verify/index.ts` diffs the generated project against `yoink/references/` PNGs taken at capture time. For dynamic sites this is misleading; a live-site comparison (Playwright against both URLs in parallel) would be more useful.

3. **Component naming uses DOM order when no heading/id/class is found,** producing `Section12`/`Section32` instead of semantic names. `src/reconstruct/components.ts` → `extractComponentsFromBody()`.

4. **Motion data is recorded but not wired into output.** `yoink/motion.json` contains CSS transitions per element, but the reconstructed components don't reference or implement them. The handoff mentions them in `AGENTS.md` but generates no stubs.

5. **WebGL/canvas sites produce an empty `<canvas>` placeholder.** The site's engine version and mirrored GLBs are known at handoff time — a minimal Three.js scene scaffold (load GLBs, expose `resize`/`dispose`) would give agents a better starting point than a bare canvas element.
