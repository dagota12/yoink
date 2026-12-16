import { z } from "zod";
import { SCHEMA_VERSION, ViewportConfigSchema } from "./common";

export const AssetCategorySchema = z.enum([
  "image",
  "svg",
  "font",
  "video",
  "icon",
  "model",
  "shader",
  "stylesheet",
  "other",
]);
export type AssetCategory = z.infer<typeof AssetCategorySchema>;

export const AssetRecordSchema = z.object({
  id: z.string().min(1),
  originalUrl: z.string().min(1),
  localPath: z.string().nullable(),
  mimeType: z.string().nullable(),
  category: AssetCategorySchema,
  sizeBytes: z.number().int().nonnegative(),
  width: z.number().int().positive().nullable().optional(),
  height: z.number().int().positive().nullable().optional(),
  sha256: z.string().nullable(),
  failed: z.boolean().default(false),
  error: z.string().nullable().optional(),
});
export type AssetRecord = z.infer<typeof AssetRecordSchema>;

export const AssetsManifestSchema = z.object({
  schemaVersion: z.string().default(SCHEMA_VERSION),
  capturedAt: z.string().datetime(),
  sourceUrl: z.string().url(),
  assets: z.array(AssetRecordSchema),
  stats: z.object({
    total: z.number().int().nonnegative(),
    mirrored: z.number().int().nonnegative(),
    failed: z.number().int().nonnegative(),
    totalBytes: z.number().int().nonnegative(),
  }),
});
export type AssetsManifest = z.infer<typeof AssetsManifestSchema>;

export const ScreenshotRecordSchema = z.object({
  viewport: z.string().min(1),
  width: z.number().int().positive(),
  height: z.number().int().positive(),
  fullPagePath: z.string().min(1),
  viewportPath: z.string().min(1),
  documentHeight: z.number().int().nonnegative(),
});
export type ScreenshotRecord = z.infer<typeof ScreenshotRecordSchema>;

/** A viewport screenshot taken partway down the page. */
export const ScrollStopSchema = z.object({
  viewport: z.string().min(1),
  scrollY: z.number().int().nonnegative(),
  path: z.string().min(1),
});
export type ScrollStop = z.infer<typeof ScrollStopSchema>;

export const BoundingBoxSchema = z.object({
  x: z.number(),
  y: z.number(),
  width: z.number(),
  height: z.number(),
});

export const ComputedStyleEntrySchema = z.object({
  yoinkId: z.string().min(1),
  tagName: z.string().min(1),
  selector: z.string().min(1),
  boundingBox: BoundingBoxSchema,
  styles: z.record(z.string(), z.string()),
});
export type ComputedStyleEntry = z.infer<typeof ComputedStyleEntrySchema>;

export const ScriptRecordSchema = z.object({
  id: z.string().min(1),
  kind: z.enum(["inline", "external"]),
  src: z.string().nullable(),
  localPath: z.string().min(1),
  sizeBytes: z.number().int().nonnegative(),
  /** Set when the script body could not be downloaded; the saved file is only a stub. */
  fetchError: z.string().nullable().optional(),
  /** True for scripts the page loaded at runtime (dynamic import, code-split chunks), not via a <script> tag. */
  runtime: z.boolean().optional(),
});
export type ScriptRecord = z.infer<typeof ScriptRecordSchema>;

export const LibraryFingerprintSchema = z.object({
  name: z.string().min(1),
  version: z.string().nullable(),
  source: z.enum(["runtime", "bundle"]),
  note: z.string().nullable(),
});
export type LibraryFingerprint = z.infer<typeof LibraryFingerprintSchema>;

export const CaptureMetadataSchema = z.object({
  schemaVersion: z.string().default(SCHEMA_VERSION),
  generatorVersion: z.string(),
  capturedAt: z.string().datetime(),
  sourceUrl: z.string().url(),
  finalUrl: z.string().url(),
  title: z.string(),
  lang: z.string().default("en"),
  viewports: z.array(ViewportConfigSchema),
  screenshots: z.array(ScreenshotRecordSchema),
  scrollStops: z.array(ScrollStopSchema).default([]),
  consoleErrors: z.array(z.string()),
  failedRequests: z.array(
    z.object({
      url: z.string(),
      method: z.string(),
      reason: z.string(),
    }),
  ),
  cssVariables: z.record(z.string(), z.string()),
  fontFamilies: z.array(z.string()),
  breakpoints: z.array(z.number().int().positive()),
  topColors: z.array(z.string()),
  scripts: z.array(ScriptRecordSchema),
  libraries: z.array(LibraryFingerprintSchema).default([]),
  failedStylesheets: z.array(z.object({ url: z.string(), reason: z.string() })).default([]),
  /** Asset paths the JS assembles at runtime, e.g. "./textures/item_*.jpg". */
  dynamicAssetPatterns: z.array(z.string()).default([]),
  stats: z.object({
    domNodeCount: z.number().int().nonnegative(),
    canvasCount: z.number().int().nonnegative().default(0),
    stylesheetCount: z.number().int().nonnegative(),
    computedStyleCount: z.number().int().nonnegative(),
    assetCount: z.number().int().nonnegative(),
    shaderCount: z.number().int().nonnegative().default(0),
    fullscreenCanvas: z.boolean().default(false),
    /** True when the page still looked like a loader (no canvas, almost no text) at capture time. */
    likelyLoading: z.boolean().default(false),
    /** True when a canvas was drawing but the first screenshot was still close to one flat colour. */
    flatFirstScreen: z.boolean().default(false),
    durationMs: z.number().int().nonnegative(),
  }),
});
export type CaptureMetadata = z.infer<typeof CaptureMetadataSchema>;
