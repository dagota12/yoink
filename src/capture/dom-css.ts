import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { Page } from "playwright";
import jsBeautify from "js-beautify";

const { js: beautifyJs } = jsBeautify;
import type { ComputedStyleEntry, ScriptRecord } from "../schemas/capture";
import { validateTargetUrl } from "../utils/url";

export interface DomCssExtractionResult {
  html: string;
  title: string;
  lang: string;
  domNodeCount: number;
  canvasCount: number;
  stylesheetsCss: string;
  stylesheetCount: number;
  computedStyles: ComputedStyleEntry[];
  cssVariables: Record<string, string>;
  fontFamilies: string[];
  breakpoints: number[];
  topColors: string[];
  scripts: ScriptRecord[];
  failedStylesheets: Array<{ url: string; reason: string }>;
  fullscreenCanvas: boolean;
}

const TRACKED_CSS_PROPS = [
  "display",
  "position",
  "top",
  "right",
  "bottom",
  "left",
  "z-index",
  "box-sizing",
  "width",
  "height",
  "min-width",
  "max-width",
  "min-height",
  "max-height",
  "margin-top",
  "margin-right",
  "margin-bottom",
  "margin-left",
  "padding-top",
  "padding-right",
  "padding-bottom",
  "padding-left",
  "flex-direction",
  "flex-wrap",
  "justify-content",
  "align-items",
  "gap",
  "grid-template-columns",
  "grid-template-rows",
  "font-family",
  "font-size",
  "font-weight",
  "line-height",
  "letter-spacing",
  "text-align",
  "color",
  "background-color",
  "background-image",
  "border-radius",
  "border-top-width",
  "border-top-style",
  "border-top-color",
  "box-shadow",
  "opacity",
  "overflow",
];

/**
 * Downloads a script body (beautifying anything >= 5 KB so the agent gets readable source).
 * On failure returns a stub comment and the error, so callers can still record the reference.
 */
export async function downloadScript(
  src: string,
  allowPrivateNetwork = false,
): Promise<{ content: string; fetchError: string | null }> {
  let content = `// External script reference: ${src}\n`;
  let fetchError: string | null = null;
  try {
    validateTargetUrl(src, { allowPrivateNetwork });
    const res = await fetch(src, { signal: AbortSignal.timeout(8000) });
    if (res.ok && res.headers.get("content-type")?.includes("text/html")) {
      fetchError = "Server returned an HTML page instead of the script";
    } else if (res.ok) {
      const rawJs = await res.text();
      content =
        rawJs.length >= 5_000
          ? beautifyJs(rawJs, {
              indent_size: 2,
              max_preserve_newlines: 2,
              wrap_line_length: 0,
              end_with_newline: true,
              jslint_happy: false,
            })
          : rawJs;
    } else {
      fetchError = `HTTP ${res.status}`;
    }
  } catch (err) {
    fetchError = err instanceof Error ? err.message : String(err);
  }
  return { content, fetchError };
}

export async function extractDomAndCss(
  page: Page,
  scriptsDir: string,
  allowPrivateNetwork = false,
): Promise<DomCssExtractionResult> {
  await mkdir(scriptsDir, { recursive: true });

  const extracted = await page.evaluate((trackedProps) => {
    const html = "<!DOCTYPE html>\n" + document.documentElement.outerHTML;
    const title = document.title || "";
    const lang = document.documentElement.getAttribute("lang") || "en";
    const domNodeCount = document.querySelectorAll("*").length;
    // Include WebGL canvases recorded at page start: ones in a closed shadow root are invisible
    // to querySelectorAll.
    const tracked =
      (window as unknown as { __yoinkCanvases?: HTMLCanvasElement[] }).__yoinkCanvases ?? [];
    const canvases = new Set<HTMLCanvasElement>([
      ...Array.from(document.querySelectorAll("canvas")),
      ...tracked.filter((c) => c.isConnected),
    ]);
    const canvasCount = canvases.size;
    const fullscreenCanvas = Array.from(canvases).some((c) => {
      const r = c.getBoundingClientRect();
      return r.width >= window.innerWidth * 0.8 && r.height >= window.innerHeight * 0.8;
    });

    // Collect stylesheets (inline + accessible cssRules + cross-origin hrefs)
    const cssChunks: string[] = [];
    const crossOriginSheetUrls: string[] = [];
    const breakpoints = new Set<number>();
    let stylesheetCount = 0;

    for (const sheet of Array.from(document.styleSheets)) {
      stylesheetCount++;
      try {
        const rules = Array.from(sheet.cssRules);
        const text = rules.map((r) => r.cssText).join("\n");
        cssChunks.push(`/* ${sheet.href ?? "inline"} */\n${text}`);

        for (const rule of rules) {
          if (rule instanceof CSSMediaRule) {
            const matches = rule.conditionText.matchAll(/(?:min|max)-width:\s*(\d+)px/g);
            for (const m of matches) {
              const px = Number(m[1]);
              if (px > 0) breakpoints.add(px);
            }
          }
        }
      } catch {
        if (sheet.href) crossOriginSheetUrls.push(sheet.href);
      }
    }

    // Collect CSS custom properties on :root
    const cssVariables: Record<string, string> = {};
    const rootStyle = getComputedStyle(document.documentElement);
    for (let i = 0; i < rootStyle.length; i++) {
      const prop = rootStyle[i];
      if (prop && prop.startsWith("--")) {
        cssVariables[prop] = rootStyle.getPropertyValue(prop).trim();
      }
    }

    // Collect computed styles & bounding boxes for elements (capped at 1500 for performance)
    const computedStyles: ComputedStyleEntry[] = [];
    const fontSet = new Set<string>();
    const colorCounts = new Map<string, number>();

    const elements = Array.from(document.body?.querySelectorAll("*") ?? []);
    let idCounter = 0;
    for (const el of elements) {
      if (computedStyles.length >= 1500) break;
      const tag = el.tagName.toLowerCase();
      if (["script", "style", "noscript", "meta", "link"].includes(tag)) continue;

      const rect = el.getBoundingClientRect();
      if (rect.width === 0 && rect.height === 0) continue;

      const cs = getComputedStyle(el);
      const styles: Record<string, string> = {};
      for (const prop of trackedProps) {
        const val = cs.getPropertyValue(prop);
        if (val) styles[prop] = val;
      }

      if (cs.fontFamily) {
        for (const f of cs.fontFamily.split(",")) {
          const clean = f.trim().replace(/^['"]|['"]$/g, "");
          if (clean) fontSet.add(clean);
        }
      }
      if (cs.color) {
        colorCounts.set(cs.color, (colorCounts.get(cs.color) ?? 0) + 1);
      }
      if (cs.backgroundColor && cs.backgroundColor !== "rgba(0, 0, 0, 0)") {
        colorCounts.set(cs.backgroundColor, (colorCounts.get(cs.backgroundColor) ?? 0) + 1);
      }

      const idAttr = el.id ? `#${el.id}` : "";
      const clsAttr =
        typeof el.className === "string" && el.className.trim()
          ? "." + el.className.trim().split(/\s+/).slice(0, 2).join(".")
          : "";

      computedStyles.push({
        yoinkId: `y-${++idCounter}`,
        tagName: tag,
        selector: `${tag}${idAttr}${clsAttr}`,
        boundingBox: {
          x: Math.round(rect.x),
          y: Math.round(rect.y),
          width: Math.round(rect.width),
          height: Math.round(rect.height),
        },
        styles,
      });
    }

    const topColors = Array.from(colorCounts.entries())
      .sort((a, b) => b[1] - a[1])
      .slice(0, 8)
      .map(([color]) => color);

    const rawScripts = Array.from(document.querySelectorAll("script")).map((s, idx) => ({
      index: idx + 1,
      src: s.getAttribute("src") ? new URL(s.getAttribute("src")!, document.baseURI).toString() : null,
      text: s.getAttribute("src") ? "" : s.textContent ?? "",
    }));

    return {
      html,
      title,
      lang,
      domNodeCount,
      canvasCount,
      fullscreenCanvas,
      cssChunks,
      crossOriginSheetUrls,
      stylesheetCount,
      computedStyles,
      cssVariables,
      fontFamilies: Array.from(fontSet),
      breakpoints: Array.from(breakpoints).sort((a, b) => a - b),
      topColors,
      rawScripts,
    };
  }, TRACKED_CSS_PROPS);

  // Best-effort fetch for cross-origin stylesheets
  const failedStylesheets: Array<{ url: string; reason: string }> = [];
  for (const href of extracted.crossOriginSheetUrls) {
    try {
      validateTargetUrl(href, { allowPrivateNetwork });
      const res = await fetch(href, { signal: AbortSignal.timeout(8000) });
      if (res.ok) {
        const text = await res.text();
        extracted.cssChunks.push(`/* ${href} (fetched) */\n${text}`);
      } else {
        failedStylesheets.push({ url: href, reason: `HTTP ${res.status}` });
      }
    } catch (err) {
      failedStylesheets.push({ url: href, reason: err instanceof Error ? err.message : String(err) });
    }
  }

  // Save reference copies of page scripts (never executed in generated Next.js).
  // Scripts >= 5 KB are beautified so the agent can read them.
  const scripts: ScriptRecord[] = [];
  for (const raw of extracted.rawScripts) {
    const id = `script-${String(raw.index).padStart(3, "0")}`;
    if (raw.src) {
      const filename = `${id}-external.js`;
      const targetPath = join(scriptsDir, filename);
      const { content, fetchError } = await downloadScript(raw.src, allowPrivateNetwork);
      await writeFile(targetPath, content, "utf8");
      scripts.push({
        id,
        kind: "external",
        src: raw.src,
        localPath: `yoink/capture/scripts/${filename}`,
        sizeBytes: Buffer.byteLength(content, "utf8"),
        fetchError,
      });
    } else if (raw.text.trim().length > 0) {
      const filename = `${id}-inline.js`;
      const targetPath = join(scriptsDir, filename);
      await writeFile(targetPath, raw.text, "utf8");
      scripts.push({
        id,
        kind: "inline",
        src: null,
        localPath: `yoink/capture/scripts/${filename}`,
        sizeBytes: Buffer.byteLength(raw.text, "utf8"),
      });
    }
  }

  return {
    html: extracted.html,
    title: extracted.title,
    lang: extracted.lang,
    domNodeCount: extracted.domNodeCount,
    canvasCount: extracted.canvasCount,
    fullscreenCanvas: extracted.fullscreenCanvas,
    failedStylesheets,
    stylesheetsCss: extracted.cssChunks.join("\n\n"),
    stylesheetCount: extracted.stylesheetCount,
    computedStyles: extracted.computedStyles,
    cssVariables: extracted.cssVariables,
    fontFamilies: extracted.fontFamilies,
    breakpoints: extracted.breakpoints,
    topColors: extracted.topColors,
    scripts,
  };
}
