import { z } from "zod";
import { SCHEMA_VERSION } from "./common";

export const ElementTypeSchema = z.enum([
  "button",
  "nav-menu",
  "dropdown",
  "tab",
  "accordion",
  "modal",
  "form",
  "carousel",
  "other",
]);
export type ElementType = z.infer<typeof ElementTypeSchema>;

export const TriggerTypeSchema = z.enum(["click", "hover", "focus"]);
export type TriggerType = z.infer<typeof TriggerTypeSchema>;

export const ElementStateSnapshotSchema = z.object({
  ariaExpanded: z.string().nullable(),
  ariaSelected: z.string().nullable(),
  ariaHidden: z.string().nullable(),
  open: z.boolean().nullable(),
  className: z.string(),
  visible: z.boolean(),
  domNodeCount: z.number().int().nonnegative(),
});

export const InteractionRecordSchema = z.object({
  id: z.string().min(1),
  selector: z.string().min(1),
  tagName: z.string().min(1),
  elementType: ElementTypeSchema,
  trigger: TriggerTypeSchema,
  label: z.string(),
  initialState: ElementStateSnapshotSchema,
  resultingState: ElementStateSnapshotSchema,
  domChanges: z.array(z.string()),
  visualChanges: z.array(z.string()),
  timestamp: z.string().datetime(),
  error: z.string().nullable(),
});
export type InteractionRecord = z.infer<typeof InteractionRecordSchema>;

export const InteractionsArtifactSchema = z.object({
  schemaVersion: z.string().default(SCHEMA_VERSION),
  capturedAt: z.string().datetime(),
  sourceUrl: z.string().url(),
  note: z.string(),
  interactions: z.array(InteractionRecordSchema),
});
export type InteractionsArtifact = z.infer<typeof InteractionsArtifactSchema>;

export const CssTransitionRecordSchema = z.object({
  selector: z.string(),
  property: z.string(),
  duration: z.string(),
  timingFunction: z.string(),
  delay: z.string(),
});

export const CssKeyframeRecordSchema = z.object({
  name: z.string(),
  keyframeCount: z.number().int().nonnegative(),
  cssText: z.string(),
});

export const MotionArtifactSchema = z.object({
  schemaVersion: z.string().default(SCHEMA_VERSION),
  capturedAt: z.string().datetime(),
  sourceUrl: z.string().url(),
  cssTransitions: z.array(CssTransitionRecordSchema),
  cssKeyframes: z.array(CssKeyframeRecordSchema),
});
export type MotionArtifact = z.infer<typeof MotionArtifactSchema>;

export const WebAnimationRecordSchema = z.object({
  id: z.string(),
  animationName: z.string().nullable(),
  targetSelector: z.string(),
  playState: z.string(),
  duration: z.union([z.number(), z.string()]).nullable(),
  delay: z.number().nullable(),
  iterations: z.union([z.number(), z.string()]).nullable(),
  easing: z.string().nullable(),
});

export const WebAnimationsArtifactSchema = z.object({
  schemaVersion: z.string().default(SCHEMA_VERSION),
  capturedAt: z.string().datetime(),
  sourceUrl: z.string().url(),
  animations: z.array(WebAnimationRecordSchema),
});
export type WebAnimationsArtifact = z.infer<typeof WebAnimationsArtifactSchema>;
