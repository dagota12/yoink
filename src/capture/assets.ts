import { createHash } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import { basename, extname, join, dirname } from "node:path";
import {
  ASSET_EXTENSIONS,
  hasUnfilledTemplate,
  isHtmlResponse,
  sameOriginPublicPath,
} from "./asset-resolve";
import type { Page } from "playwright";
import {
  AssetsManifestSchema,
  type AssetCategory,
  type AssetRecord,
  type AssetsManifest,
} from "../schemas/capture";
import { SCHEMA_VERSION } from "../schemas/common";
import { validateTargetUrl } from "../utils/url";

export interface AssetMirrorOptions {
  sourceUrl: string;
  publicAssetsDir: string;
  extraUrls?: string[];
  /** Files referenced by JS, each with the URLs to try in order. */
  referenceGroups?: string[][];
  allowPrivateNetwork?: boolean;
  concurrency?: number;
  maxAssetBytes?: number;
  timeoutMs?: number;
}

export interface AssetMirrorResult {
  manifest: AssetsManifest;
  /** original URL → public-relative local path, e.g. "/assets/fonts/bebas.woff2" */
  urlMap: Map<string, string>;
}

const MIME_TO_EXT: Record<string, string> = {
  "image/png": ".png",
  "image/jpeg": ".jpg",
  "image/jpg": ".jpg",
  "image/webp": ".webp",
  "image/avif": ".avif",
  "image/gif": ".gif",
  "image/svg+xml": ".svg",
  "image/x-icon": ".ico",
  "image/vnd.microsoft.icon": ".ico",
  "font/woff2": ".woff2",
  "font/woff": ".woff",
  "font/ttf": ".ttf",
  "font/otf": ".otf",
  "application/font-woff2": ".woff2",
  "application/font-woff": ".woff",
  "video/mp4": ".mp4",
  "video/webm": ".webm",
  "model/gltf-binary": ".glb",
  "model/gltf+json": ".gltf",
  "application/octet-stream": ".bin",
};

function categorizeAsset(urlStr: string, mimeType: string | null): AssetCategory {
  const lowerMime = (mimeType ?? "").toLowerCase();
  const lowerExt = extname(urlStr.split("?")[0] ?? "").toLowerCase();

  if (lowerMime.includes("svg") || lowerExt === ".svg") return "svg";
  if (lowerMime.startsWith("font/") || [".woff", ".woff2", ".ttf", ".otf", ".eot"].includes(lowerExt)) {
    return "font";
  }
  if ([".glb", ".gltf", ".drc", ".bin", ".obj", ".fbx", ".hdr", ".exr", ".ktx2", ".basis"].includes(lowerExt) || lowerMime.includes("gltf")) {
    return "model";
  }
  if ([".glsl", ".vert", ".frag", ".wgsl"].includes(lowerExt)) {
    return "shader";
  }
  if (lowerMime.startsWith("video/") || [".mp4", ".webm", ".mov"].includes(lowerExt)) {
    return "video";
  }
  if (lowerExt === ".ico" || lowerMime.includes("icon")) return "icon";
  if (lowerMime.startsWith("image/") || [".png", ".jpg", ".jpeg", ".webp", ".avif", ".gif"].includes(lowerExt)) {
    return "image";
  }
  if (lowerMime.includes("css") || lowerExt === ".css") return "stylesheet";
  return "other";
}

function sanitizeFilename(rawName: string): string {
  const cleaned = rawName.replace(/[^a-zA-Z0-9._-]/g, "-").replace(/-+/g, "-");
  return cleaned.length > 0 ? cleaned.slice(0, 80) : "asset";
}

/** Extract all url() references from a CSS string, resolved against baseUrl. */
export function extractUrlsFromCss(css: string, baseUrl: string): string[] {
  const urls: string[] = [];
  const urlRegex = /url\(\s*(['"]?)([^'")]+)\1\s*\)/g;
  let match: RegExpExecArray | null;
  while ((match = urlRegex.exec(css)) !== null) {
    const raw = (match[2] ?? "").trim();
    if (!raw || raw.startsWith("data:") || raw.startsWith("blob:") || raw.startsWith("#")) continue;
    try {
      urls.push(new URL(raw, baseUrl).toString());
    } catch {
      // Ignore malformed
    }
  }
  return urls;
}

/**
 * Extract referenced texture and buffer URIs from a GLB binary or GLTF JSON buffer.
 * GLB format: 12-byte header + JSON chunk + optional BIN chunk.
 * GLTF JSON: plain JSON with .images[].uri and .buffers[].uri.
 */
export function extractUrlsFromGltf(buffer: Buffer, baseUrl: string): string[] {
  const urls: string[] = [];
  let jsonText = "";

  // GLB: magic 0x46546C67, version, length, then JSON chunk header (length u32 + type u32 "JSON")
  if (buffer.length >= 20 && buffer.readUInt32LE(0) === 0x46546C67) {
    const jsonChunkLength = buffer.readUInt32LE(12);
    const jsonChunkType = buffer.readUInt32LE(16);
    if (jsonChunkType === 0x4E4F534A && buffer.length >= 20 + jsonChunkLength) {
      jsonText = buffer.subarray(20, 20 + jsonChunkLength).toString("utf8");
    }
  } else {
    // Try plain GLTF JSON
    jsonText = buffer.toString("utf8");
  }

  if (!jsonText) return urls;

  try {
    const gltf = JSON.parse(jsonText) as {
      images?: Array<{ uri?: string }>;
      buffers?: Array<{ uri?: string }>;
    };
    for (const img of gltf.images ?? []) {
      if (img.uri && !img.uri.startsWith("data:")) {
        try { urls.push(new URL(img.uri, baseUrl).toString()); } catch { /* skip */ }
      }
    }
    for (const buf of gltf.buffers ?? []) {
      if (buf.uri && !buf.uri.startsWith("data:")) {
        try { urls.push(new URL(buf.uri, baseUrl).toString()); } catch { /* skip */ }
      }
    }
  } catch {
    // Not valid JSON — skip
  }

  return urls;
}

/**
 * Grep a JS bundle for string literals that look like relative asset paths.
 * Only picks up paths with known asset extensions to minimise false positives.
 */
const DYNAMIC_EXT =
  `(?:${ASSET_EXTENSIONS}|json)`;

/**
 * Finds asset paths that JS builds at runtime (`"dir/name_" + id + ".jpg"` or a template
 * literal). These cannot be resolved statically, so they are reported with `*` for the variable.
 */
export function extractDynamicAssetPatterns(js: string): string[] {
  const found = new Set<string>();
  const concat = new RegExp(
    `["']([^"'\\s]*\\/[^"'\\s]*)["']\\s*\\+\\s*[\\w$.\\[\\]]+\\s*\\+\\s*["']([^"'\\s]*\\.${DYNAMIC_EXT})["']`,
    "gi",
  );
  for (const m of js.matchAll(concat)) found.add(`${m[1]}*${m[2]}`);
  const template = new RegExp(`\`([^\`\\s]*\\/[^\`\\s]*\\$\\{[^}\`]+\\}[^\`\\s]*\\.${DYNAMIC_EXT})\``, "gi");
  for (const m of js.matchAll(template)) found.add(m[1]!.replace(/\$\{[^}]+\}/g, "*"));
  return [...found].sort();
}

/** The asset path strings written in a JS bundle, unresolved. */
export function extractJsAssetReferences(js: string): string[] {
  const re = new RegExp(`["'\`]([^"'\`\\s]*\\.(?:${ASSET_EXTENSIONS}))["'\`]`, "gi");
  const references = new Set<string>();
  for (const m of js.matchAll(re)) {
    const path = m[1]!;
    // A bare ".png" / "dir/.glb" is the tail of a concatenated path, not a file; "${...}" is a template.
    if (/(^|\/)\.[a-z0-9]+$/i.test(path) || hasUnfilledTemplate(path)) continue;
    references.add(path);
  }
  return [...references];
}

export function extractUrlsFromJs(js: string, baseUrl: string): string[] {
  const urls: string[] = [];
  for (const path of extractJsAssetReferences(js)) {
    try {
      urls.push(new URL(path, baseUrl).toString());
    } catch {
      // Ignore malformed
    }
  }
  return urls;
}

/**
 * Rewrite url() references inside a CSS string using a completed urlMap.
 * Falls back to the original URL when no mapping exists.
 */
export function rewriteCssUrls(
  css: string,
  baseUrl: string,
  urlMap: Map<string, string>,
): string {
  return css.replace(
    /url\(\s*(['"]?)([^'")]+)\1\s*\)/g,
    (_full, quote: string, rawUrl: string) => {
      const q = quote || '"';
      const trimmed = rawUrl.trim();
      if (!trimmed || trimmed.startsWith("data:") || trimmed.startsWith("blob:") || trimmed.startsWith("#")) {
        return _full;
      }
      // Try exact match, then resolved match
      if (urlMap.has(trimmed)) return `url(${q}${urlMap.get(trimmed)}${q})`;
      try {
        const resolved = new URL(trimmed, baseUrl).toString();
        if (urlMap.has(resolved)) return `url(${q}${urlMap.get(resolved)}${q})`;
      } catch { /* skip */ }
      return _full;
    },
  );
}

async function discoverAssetUrls(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const urls = new Set<string>();

    const addUrl = (raw: string | null | undefined) => {
      if (!raw) return;
      const trimmed = raw.trim();
      if (!trimmed || trimmed.startsWith("data:") || trimmed.startsWith("blob:")) return;
      try {
        urls.add(new URL(trimmed, document.baseURI).toString());
      } catch {
        // Ignore malformed URLs
      }
    };

    const parseSrcset = (srcset: string | null) => {
      if (!srcset) return;
      // Pick the highest-resolution (last) candidate instead of mirroring every 1x/2x/3x variant.
      const candidates = srcset
        .split(",")
        .map((p) => p.trim().split(/\s+/)[0])
        .filter((u): u is string => Boolean(u));
      if (candidates.length > 0) {
        addUrl(candidates[candidates.length - 1]);
      }
    };

    for (const img of document.querySelectorAll("img")) {
      addUrl(img.getAttribute("src"));
      parseSrcset(img.getAttribute("srcset"));
    }
    for (const source of document.querySelectorAll("source")) {
      addUrl(source.getAttribute("src"));
      parseSrcset(source.getAttribute("srcset"));
    }
    for (const video of document.querySelectorAll("video")) {
      addUrl(video.getAttribute("src"));
      addUrl(video.getAttribute("poster"));
    }
    for (const link of document.querySelectorAll('link[rel*="icon"], link[rel="apple-touch-icon"]')) {
      addUrl(link.getAttribute("href"));
    }

    // Extract url(...) from accessible stylesheets and inline styles.
    const urlRegex = /url\(\s*(['"]?)([^'")]+)\1\s*\)/g;
    const extractCssUrls = (cssText: string) => {
      let match: RegExpExecArray | null;
      while ((match = urlRegex.exec(cssText)) !== null) {
        addUrl(match[2]);
      }
    };

    for (const el of document.querySelectorAll("[style]")) {
      extractCssUrls(el.getAttribute("style") ?? "");
    }
    for (const sheet of Array.from(document.styleSheets)) {
      try {
        for (const rule of Array.from(sheet.cssRules)) {
          extractCssUrls(rule.cssText);
        }
      } catch {
        // Cross-origin stylesheet; skip cssRules access
      }
    }

    return Array.from(urls);
  });
}

export async function mirrorAssets(
  page: Page,
  options: AssetMirrorOptions,
): Promise<AssetMirrorResult> {
  const concurrency = options.concurrency ?? 6;
  const maxAssetBytes = options.maxAssetBytes ?? 20 * 1024 * 1024;
  const timeoutMs = options.timeoutMs ?? 15000;

  await mkdir(options.publicAssetsDir, { recursive: true });

  const discoveredSet = new Set<string>(await discoverAssetUrls(page));
  for (const extra of options.extraUrls ?? []) {
    discoveredSet.add(extra);
  }

  // Queue is dynamic — GLTF/GLB/CSS downloads can enqueue more URLs. Each entry lists the URLs
  // to try for one file, best guess first.
  const queue: string[][] = [...discoveredSet]
    .filter((url) => !hasUnfilledTemplate(url))
    .map((url) => [url]);
  const queued = new Set<string>(queue.map((entry) => entry[0]!));
  for (const group of options.referenceGroups ?? []) {
    if (!group.some((url) => queued.has(url))) queue.push(group);
  }
  const usedFilenames = new Set<string>();
  const records: AssetRecord[] = [];
  const urlMap = new Map<string, string>(); // originalUrl → /assets/subdir/filename

  let globalIdx = 0;

  type Download =
    | { ok: true; url: string; buffer: Buffer; mimeType: string | null }
    | { ok: false; url: string; mimeType: string | null; sizeBytes: number; error: string };

  const download = async (url: string): Promise<Download> => {
    const fail = (error: string, mimeType: string | null = null, sizeBytes = 0): Download => ({
      ok: false,
      url,
      mimeType,
      sizeBytes,
      error,
    });
    try {
      validateTargetUrl(url, { allowPrivateNetwork: options.allowPrivateNetwork });
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), timeoutMs);
      const res = await fetch(url, { signal: controller.signal }).finally(() => clearTimeout(timer));
      const mimeType = res.headers.get("content-type")?.split(";")[0]?.trim() ?? null;
      if (!res.ok) return fail(`HTTP ${res.status}`, mimeType);
      const buffer = Buffer.from(await res.arrayBuffer());
      if (buffer.byteLength > maxAssetBytes) {
        return fail(`Exceeds max asset size (${buffer.byteLength} bytes)`, mimeType, buffer.byteLength);
      }
      if (isHtmlResponse(url, mimeType, buffer)) {
        return fail("Server returned an HTML page instead of the file (not found)", mimeType);
      }
      return { ok: true, url, buffer, mimeType };
    } catch (err) {
      return fail(err instanceof Error ? err.message : String(err));
    }
  };

  const processOne = async (candidates: string[]) => {
    let result = await download(candidates[0]!);
    for (const next of candidates.slice(1)) {
      if (result.ok) break;
      const attempt = await download(next);
      // Keep reporting the first guess if every location fails.
      if (attempt.ok) result = attempt;
    }
    if (result.ok && urlMap.has(result.url)) return;

    const idx = ++globalIdx;
    const id = `asset-${String(idx).padStart(4, "0")}`;
    const assetUrl = result.url;

    if (!result.ok) {
      records.push({
        id,
        originalUrl: assetUrl,
        localPath: null,
        mimeType: result.mimeType,
        category: categorizeAsset(assetUrl, result.mimeType),
        sizeBytes: result.sizeBytes,
        sha256: null,
        failed: true,
        error: result.error,
      });
      return;
    }

    try {
      const { buffer, mimeType } = result;
      // Claim the URL before the first await so a second route to the same file is skipped.
      urlMap.set(assetUrl, "");
      const category = categorizeAsset(assetUrl, mimeType);
      const sha256 = createHash("sha256").update(buffer).digest("hex");

      const parsedUrl = new URL(assetUrl);
      let base = sanitizeFilename(basename(parsedUrl.pathname) || category);
      let ext = extname(base);
      if (!ext && mimeType && MIME_TO_EXT[mimeType]) {
        ext = MIME_TO_EXT[mimeType]!;
        base = `${base}${ext}`;
      }

      let finalName = base;
      if (usedFilenames.has(finalName)) {
        const stem = ext ? base.slice(0, -ext.length) : base;
        finalName = `${stem}-${sha256.slice(0, 8)}${ext}`;
      }
      usedFilenames.add(finalName);

      const subDir =
        category === "font"
          ? "fonts"
          : category === "svg"
            ? "icons"
            : category === "model"
              ? "models"
              : category === "shader"
                ? "shaders"
                : "media";
      const targetSubDir = join(options.publicAssetsDir, subDir);
      let publicRelativePath = `/assets/${subDir}/${finalName}`;
      const originalPath = sameOriginPublicPath(assetUrl, options.sourceUrl);
      let keptOriginalPath = false;
      if (originalPath) {
        // Same-site files keep the site's folder layout so the original code can find them.
        const target = join(dirname(options.publicAssetsDir), originalPath);
        try {
          await mkdir(dirname(target), { recursive: true });
          await writeFile(target, buffer);
          publicRelativePath = originalPath;
          keptOriginalPath = true;
        } catch {
          // A file and a folder share a name; fall back to the sorted layout.
        }
      }
      if (!keptOriginalPath) {
        await mkdir(targetSubDir, { recursive: true });
        await writeFile(join(targetSubDir, finalName), buffer);
      }
      urlMap.set(assetUrl, publicRelativePath);

      records.push({
        id,
        originalUrl: assetUrl,
        localPath: publicRelativePath,
        mimeType,
        category,
        sizeBytes: buffer.byteLength,
        sha256,
        failed: false,
        error: null,
      });

      // --- Secondary URL discovery from downloaded files ---

      // CSS: extract url() refs (fonts, background images, etc.)
      if (category === "stylesheet" || mimeType?.includes("css")) {
        for (const childUrl of extractUrlsFromCss(buffer.toString("utf8"), assetUrl)) {
          if (!queued.has(childUrl)) {
            queued.add(childUrl);
            queue.push([childUrl]);
          }
        }
      }

      // GLB/GLTF: extract texture and buffer URIs
      if (category === "model" && (ext === ".glb" || ext === ".gltf" || mimeType?.includes("gltf"))) {
        for (const childUrl of extractUrlsFromGltf(buffer, assetUrl)) {
          if (!queued.has(childUrl)) {
            queued.add(childUrl);
            queue.push([childUrl]);
          }
        }
      }

    } catch (err) {
      urlMap.delete(assetUrl);
      records.push({
        id,
        originalUrl: assetUrl,
        localPath: null,
        mimeType: result.mimeType,
        category: categorizeAsset(assetUrl, result.mimeType),
        sizeBytes: 0,
        sha256: null,
        failed: true,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  };

  // Process queue with bounded concurrency. Queue can grow during processing.
  let head = 0;
  const inFlight = new Set<Promise<void>>();

  const drain = async () => {
    while (head < queue.length || inFlight.size > 0) {
      while (inFlight.size < concurrency && head < queue.length) {
        const entry = queue[head++]!;
        const p = processOne(entry).finally(() => inFlight.delete(p));
        inFlight.add(p);
      }
      if (inFlight.size > 0) await Promise.race(inFlight);
    }
  };

  await drain();

  records.sort((a, b) => a.id.localeCompare(b.id));

  const mirrored = records.filter((r) => !r.failed).length;
  const failed = records.filter((r) => r.failed).length;
  const totalBytes = records.reduce((sum, r) => sum + r.sizeBytes, 0);

  const manifest = AssetsManifestSchema.parse({
    schemaVersion: SCHEMA_VERSION,
    capturedAt: new Date().toISOString(),
    sourceUrl: options.sourceUrl,
    assets: records,
    stats: {
      total: records.length,
      mirrored,
      failed,
      totalBytes,
    },
  });

  return { manifest, urlMap };
}
