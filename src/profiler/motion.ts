import type { Page } from "playwright";
import { SCHEMA_VERSION } from "../schemas/common";
import {
  MotionArtifactSchema,
  WebAnimationsArtifactSchema,
  type MotionArtifact,
  type WebAnimationsArtifact,
} from "../schemas/profiler";

export async function recordMotionAndAnimations(
  page: Page,
  sourceUrl: string,
): Promise<{ motion: MotionArtifact; webAnimations: WebAnimationsArtifact }> {
  const capturedAt = new Date().toISOString();

  const raw = await page.evaluate(() => {
    const cssKeyframes: Array<{ name: string; keyframeCount: number; cssText: string }> = [];
    for (const sheet of Array.from(document.styleSheets)) {
      try {
        for (const rule of Array.from(sheet.cssRules)) {
          if (rule instanceof CSSKeyframesRule) {
            cssKeyframes.push({
              name: rule.name,
              keyframeCount: rule.cssRules.length,
              cssText: rule.cssText.slice(0, 1500),
            });
          }
        }
      } catch {
        // Cross-origin stylesheet
      }
    }

    const cssTransitions: Array<{
      selector: string;
      property: string;
      duration: string;
      timingFunction: string;
      delay: string;
    }> = [];

    const elements = Array.from(document.body?.querySelectorAll("*") ?? []);
    for (const el of elements) {
      if (cssTransitions.length >= 200) break;
      const cs = getComputedStyle(el);
      const dur = cs.transitionDuration;
      if (dur && dur !== "0s" && cs.transitionProperty !== "none") {
        const idAttr = el.id ? `#${el.id}` : "";
        const clsAttr =
          typeof el.className === "string" && el.className.trim()
            ? "." + el.className.trim().split(/\s+/).slice(0, 2).join(".")
            : "";
        cssTransitions.push({
          selector: `${el.tagName.toLowerCase()}${idAttr}${clsAttr}`,
          property: cs.transitionProperty,
          duration: dur,
          timingFunction: cs.transitionTimingFunction,
          delay: cs.transitionDelay,
        });
      }
    }

    const animations = (document.getAnimations?.() ?? []).slice(0, 150).map((anim, idx) => {
      const effect = anim.effect as KeyframeEffect | null;
      const timing = effect?.getTiming?.();
      const target = effect?.target as Element | null;
      let targetSelector = "document";
      if (target && "tagName" in target) {
        const idAttr = target.id ? `#${target.id}` : "";
        const clsAttr =
          typeof target.className === "string" && target.className.trim()
            ? "." + target.className.trim().split(/\s+/).slice(0, 2).join(".")
            : "";
        targetSelector = `${target.tagName.toLowerCase()}${idAttr}${clsAttr}`;
      }
      const animName =
        "animationName" in anim && typeof (anim as CSSAnimation).animationName === "string"
          ? (anim as CSSAnimation).animationName
          : null;

      return {
        id: anim.id || `anim-${idx + 1}`,
        animationName: animName,
        targetSelector,
        playState: anim.playState,
        duration: timing?.duration ?? null,
        delay: typeof timing?.delay === "number" ? timing.delay : null,
        iterations: timing?.iterations ?? null,
        easing: timing?.easing ?? null,
      };
    });

    return { cssKeyframes, cssTransitions, animations };
  });

  const motion = MotionArtifactSchema.parse({
    schemaVersion: SCHEMA_VERSION,
    capturedAt,
    sourceUrl,
    cssTransitions: raw.cssTransitions,
    cssKeyframes: raw.cssKeyframes,
  });

  const webAnimations = WebAnimationsArtifactSchema.parse({
    schemaVersion: SCHEMA_VERSION,
    capturedAt,
    sourceUrl,
    animations: raw.animations,
  });

  return { motion, webAnimations };
}
