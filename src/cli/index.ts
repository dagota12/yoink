#!/usr/bin/env bun
import { Command } from "commander";
import { spawnSync } from "node:child_process";
import { createRequire } from "node:module";
import { dirname, join, resolve } from "node:path";
import { GENERATOR_VERSION } from "../schemas/common";
import { validateTargetUrl } from "../utils/url";
import { parseViewports } from "../utils/viewports";
import { logger } from "../utils/logger";
import { captureWebsite } from "../capture";
import { inspectCapture } from "../capture/inspect";
import { generateHandoffAndPackage } from "../handoff";
import { reconstructProject } from "../reconstruct";
import type { VerificationReport } from "../schemas/manifest";
import { verifyProject } from "../verify";

const program = new Command();

program
  .name("yoink")
  .description("Local-first website reconstruction CLI for Next.js")
  .version(GENERATOR_VERSION);

program
  .command("clone")
  .description("Capture a website and reconstruct it as a runnable Next.js project")
  .argument("<url>", "Target website URL (http:// or https://)")
  .option("-o, --output <dir>", "Output directory for the generated project")
  .option(
    "-v, --viewports <list>",
    "Comma-separated viewports (desktop,tablet,mobile or WIDTHxHEIGHT)",
    "desktop,tablet,mobile",
  )
  .option("--timeout <ms>", "Navigation timeout in milliseconds", "30000")
  .option("--delay <ms>", "Post-hydration stabilization delay in milliseconds", "800")
  .option("--capture-only", "Only run the capture stage and save artifacts", false)
  .option("--skip-verify", "Skip visual verification stage", false)
  .option("--skip-zip", "Skip ZIP archive packaging", false)
  .option(
    "--allow-private-network",
    "Allow capturing localhost / private network URLs",
    false,
  )
  .action(async (rawUrl: string, opts: {
    output?: string;
    viewports: string;
    timeout: string;
    delay: string;
    captureOnly: boolean;
    skipVerify: boolean;
    skipZip: boolean;
    allowPrivateNetwork: boolean;
  }) => {
    try {
      const targetUrl = validateTargetUrl(rawUrl, {
        allowPrivateNetwork: opts.allowPrivateNetwork,
      });
      const viewports = parseViewports(opts.viewports);
      const timeoutMs = Number(opts.timeout);
      const stabilizationDelayMs = Number(opts.delay);

      if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) {
        throw new Error(`Invalid --timeout value: "${opts.timeout}"`);
      }
      if (!Number.isFinite(stabilizationDelayMs) || stabilizationDelayMs < 0) {
        throw new Error(`Invalid --delay value: "${opts.delay}"`);
      }

      const defaultDirName = targetUrl.hostname.replace(/[^a-z0-9.-]/gi, "-");
      const outputDir = resolve(opts.output ?? `./${defaultDirName}`);

      logger.info(`Cloning ${targetUrl.toString()} -> ${outputDir}`);
      const captureResult = await captureWebsite({
        url: targetUrl.toString(),
        outputDir,
        viewports,
        timeoutMs,
        stabilizationDelayMs,
        allowPrivateNetwork: opts.allowPrivateNetwork,
      });

      logger.success(
        `Capture complete: ${captureResult.metadata.stats.domNodeCount} DOM nodes, ` +
          `${captureResult.assetsManifest.stats.mirrored} assets mirrored, ` +
          `${captureResult.metadata.screenshots.length} viewports captured.`,
      );

      if (opts.captureOnly) {
        logger.info("Stopping after capture stage (--capture-only).");
        return;
      }

      logger.info("Reconstructing Next.js App Router project...");
      const reconstructResult = await reconstructProject(outputDir);
      logger.success(
        `Reconstruction complete: ${reconstructResult.components.length} components generated in ${outputDir}.`,
      );

      let verificationReport: VerificationReport | null = null;
      if (!opts.skipVerify) {
        logger.info("Running visual verification against captured references...");
        verificationReport = await verifyProject(outputDir);
        if (verificationReport.buildSuccess) {
          logger.success(
            `Verification passed: ${verificationReport.viewports
              .map((v) => `${v.viewport}=${v.similarityPercent}%`)
              .join(", ")}`,
          );
        } else {
          logger.warn(
            verificationReport.timedOut
              ? "Verification inconclusive: the build timed out (the machine may be busy)."
              : "Verification build failed. See yoink/reports/verification.json for details.",
          );
        }
      }

      logger.info("Generating AGENTS.md, TOUR.md, and packaging ZIP...");
      const handoff = await generateHandoffAndPackage({
        projectDir: outputDir,
        components: reconstructResult.components,
        verificationReport,
        skipZip: opts.skipZip,
      });

      logger.success(
        handoff.zipPath
          ? `Done! Project packaged at ${handoff.zipPath}`
          : `Done! Project ready at ${outputDir}`,
      );
    } catch (err) {
      logger.error(err instanceof Error ? err.message : String(err));
      process.exitCode = 1;
    }
  });

program
  .command("setup")
  .description("Download the Chromium build that Yoink uses to capture websites")
  .action(() => {
    const playwrightCli = join(dirname(createRequire(import.meta.url).resolve("playwright/package.json")), "cli.js");
    const res = spawnSync("node", [playwrightCli, "install", "chromium"], { stdio: "inherit" });
    process.exitCode = res.status ?? 1;
  });

program
  .command("inspect")
  .description("Inspect capture artifacts in a directory")
  .argument("<dir>", "Path to the output or capture directory")
  .action(async (dir: string) => {
    try {
      await inspectCapture(resolve(dir));
    } catch (err) {
      logger.error(err instanceof Error ? err.message : String(err));
      process.exitCode = 1;
    }
  });

program
  .command("verify")
  .description("Run visual and behavioral verification on a generated project")
  .argument("<dir>", "Path to the generated Next.js project")
  .option("--skip-install", "Skip bun install before building", false)
  .action(async (dir: string, opts: { skipInstall: boolean }) => {
    try {
      const report = await verifyProject(resolve(dir), {
        skipInstall: opts.skipInstall,
      });
      if (report.buildSuccess) {
        logger.success(
          `Verify complete: ${report.viewports
            .map((v) => `${v.viewport}=${v.similarityPercent}%`)
            .join(", ")}`,
        );
      } else {
        logger.error("Generated project failed to build. Check yoink/reports/verification.json.");
        process.exitCode = 1;
      }
    } catch (err) {
      logger.error(err instanceof Error ? err.message : String(err));
      process.exitCode = 1;
    }
  });

// Exit explicitly: a browser or server that refuses to shut down must not keep the CLI alive.
program.parseAsync(process.argv).then(
  () => process.exit(process.exitCode ?? 0),
).catch((err) => {
  logger.error(err instanceof Error ? err.message : String(err));
  process.exit(1);
});
