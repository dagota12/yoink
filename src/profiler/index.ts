import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { Page } from "playwright";
import type {
  InteractionsArtifact,
  MotionArtifact,
  WebAnimationsArtifact,
} from "../schemas/profiler";
import { discoverAndRecordInteractions } from "./interactions";
import { recordMotionAndAnimations } from "./motion";

export interface RuntimeProfileResult {
  interactions: InteractionsArtifact;
  motion: MotionArtifact;
  webAnimations: WebAnimationsArtifact;
}

export async function profileRuntime(
  page: Page,
  outputDir: string,
  sourceUrl: string,
): Promise<RuntimeProfileResult> {
  const yoinkDir = join(outputDir, "yoink");
  await mkdir(yoinkDir, { recursive: true });

  const { motion, webAnimations } = await recordMotionAndAnimations(page, sourceUrl);
  const interactions = await discoverAndRecordInteractions(page, sourceUrl);

  await Promise.all([
    writeFile(join(yoinkDir, "interactions.json"), JSON.stringify(interactions, null, 2), "utf8"),
    writeFile(join(yoinkDir, "motion.json"), JSON.stringify(motion, null, 2), "utf8"),
    writeFile(
      join(yoinkDir, "web-animations.json"),
      JSON.stringify(webAnimations, null, 2),
      "utf8",
    ),
  ]);

  return { interactions, motion, webAnimations };
}
