import { createHash } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import { basename, extname, join } from "node:path";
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
  allowPrivateNetwork?: boolean;
  concurrency?: number;
  maxAssetBytes?: number;
  timeoutMs?: number;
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
};

function categorizeAsset(urlStr: string, mimeType: string | null): AssetCategory {
  const lowerMime = (mimeType ?? "").toLowerCase();
  const lowerExt = extname(urlStr.split("?")[0] ?? "").toLowerCase();

  if (lowerMime.includes("svg") || lowerExt === ".svg") return "svg";
  if (lowerMime.startsWith("font/") || [".woff", ".woff2", ".ttf", ".otf", ".eot"].includes(lowerExt)) {
    return "font";
  }
  if ([".glb", ".gltf", ".bin", ".obj", ".fbx", ".hdr", ".exr", ".ktx2", ".basis"].includes(lowerExt) || lowerMime.includes("gltf")) {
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
): Promise<AssetsManifest> {
  const concurrency = options.concurrency ?? 6;
  const maxAssetBytes = options.maxAssetBytes ?? 20 * 1024 * 1024;
  const timeoutMs = options.timeoutMs ?? 15000;

  await mkdir(options.publicAssetsDir, { recursive: true });

  const discoveredSet = new Set<string>(await discoverAssetUrls(page));
  for (const extra of options.extraUrls ?? []) {
    discoveredSet.add(extra);
  }
  const discovered = Array.from(discoveredSet);
  const usedFilenames = new Set<string>();
  const records: AssetRecord[] = [];
  let index = 0;

  const worker = async () => {
    while (index < discovered.length) {
      const currentIdx = index++;
      const assetUrl = discovered[currentIdx]!;
      const id = `asset-${String(currentIdx + 1).padStart(4, "0")}`;

      try {
        validateTargetUrl(assetUrl, {
          allowPrivateNetwork: options.allowPrivateNetwork,
        });

        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), timeoutMs);
        const res = await fetch(assetUrl, { signal: controller.signal }).finally(() =>
          clearTimeout(timer),
        );

        if (!res.ok) {
          records.push({
            id,
            originalUrl: assetUrl,
            localPath: null,
            mimeType: res.headers.get("content-type"),
            category: categorizeAsset(assetUrl, res.headers.get("content-type")),
            sizeBytes: 0,
            sha256: null,
            failed: true,
            error: `HTTP ${res.status}`,
          });
          continue;
        }

        const buffer = Buffer.from(await res.arrayBuffer());
        if (buffer.byteLength > maxAssetBytes) {
          records.push({
            id,
            originalUrl: assetUrl,
            localPath: null,
            mimeType: res.headers.get("content-type"),
            category: categorizeAsset(assetUrl, res.headers.get("content-type")),
            sizeBytes: buffer.byteLength,
            sha256: null,
            failed: true,
            error: `Exceeds max asset size (${buffer.byteLength} bytes)`,
          });
          continue;
        }

        const mimeType = res.headers.get("content-type")?.split(";")[0]?.trim() ?? null;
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
        await mkdir(targetSubDir, { recursive: true });
        await writeFile(join(targetSubDir, finalName), buffer);

        const publicRelativePath = `/assets/${subDir}/${finalName}`;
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
      } catch (err) {
        records.push({
          id,
          originalUrl: assetUrl,
          localPath: null,
          mimeType: null,
          category: categorizeAsset(assetUrl, null),
          sizeBytes: 0,
          sha256: null,
          failed: true,
          error: err instanceof Error ? err.message : String(err),
        });
      }
    }
  };

  await Promise.all(Array.from({ length: Math.min(concurrency, Math.max(1, discovered.length)) }, worker));

  records.sort((a, b) => a.id.localeCompare(b.id));

  const mirrored = records.filter((r) => !r.failed).length;
  const failed = records.filter((r) => r.failed).length;
  const totalBytes = records.reduce((sum, r) => sum + r.sizeBytes, 0);

  return AssetsManifestSchema.parse({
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
}
