import { z } from "zod";
import { SCHEMA_VERSION } from "./common";

export const StageStatusSchema = z.enum(["pending", "completed", "skipped", "failed", "inconclusive"]);

export const YoinkManifestSchema = z.object({
  schemaVersion: z.string().default(SCHEMA_VERSION),
  generatorVersion: z.string(),
  createdAt: z.string().datetime(),
  sourceUrl: z.string().url(),
  outputDir: z.string().min(1),
  stages: z.object({
    capture: StageStatusSchema,
    reconstruct: StageStatusSchema,
    verify: StageStatusSchema,
    handoff: StageStatusSchema,
  }),
  summary: z.object({
    componentsGenerated: z.number().int().nonnegative(),
    assetsMirrored: z.number().int().nonnegative(),
    viewportsCaptured: z.array(z.string()),
    zipPath: z.string().nullable(),
  }),
});
export type YoinkManifest = z.infer<typeof YoinkManifestSchema>;

export const ViewportVerificationSchema = z.object({
  viewport: z.string().min(1),
  width: z.number().int().positive(),
  height: z.number().int().positive(),
  originalDocumentHeight: z.number().int().nonnegative(),
  reconstructedDocumentHeight: z.number().int().nonnegative(),
  mismatchPixels: z.number().int().nonnegative(),
  totalPixels: z.number().int().positive(),
  similarityPercent: z.number().min(0).max(100),
  originalScreenshotPath: z.string(),
  reconstructedScreenshotPath: z.string(),
  diffImagePath: z.string(),
  overlayImagePath: z.string(),
});
export type ViewportVerification = z.infer<typeof ViewportVerificationSchema>;

export const VerificationReportSchema = z.object({
  schemaVersion: z.string().default(SCHEMA_VERSION),
  verifiedAt: z.string().datetime(),
  buildSuccess: z.boolean(),
  /** True when the build hit its time budget: it says nothing about whether the project is broken. */
  timedOut: z.boolean().default(false),
  runtimeErrors: z.array(z.string()),
  consoleErrors: z.array(z.string()),
  failedRequests: z.array(z.string()),
  viewports: z.array(ViewportVerificationSchema),
  notes: z.array(z.string()),
});
export type VerificationReport = z.infer<typeof VerificationReportSchema>;
