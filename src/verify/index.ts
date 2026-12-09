import { spawn, type ChildProcess } from "node:child_process";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { createServer } from "node:net";
import { join } from "node:path";
import { chromium } from "playwright";
import { CaptureMetadataSchema } from "../schemas/capture";
import { SCHEMA_VERSION } from "../schemas/common";
import {
  VerificationReportSchema,
  type VerificationReport,
  type ViewportVerification,
} from "../schemas/manifest";
import { logger } from "../utils/logger";
import { comparePngImages } from "./diff";

async function getFreePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const srv = createServer();
    srv.listen(0, "127.0.0.1", () => {
      const addr = srv.address();
      if (addr && typeof addr === "object") {
        const port = addr.port;
        srv.close(() => resolve(port));
      } else {
        srv.close(() => reject(new Error("Failed to allocate free port")));
      }
    });
    srv.on("error", reject);
  });
}

async function runCommand(cmd: string, args: string[], cwd: string): Promise<{ code: number; output: string }> {
  return new Promise((resolve) => {
    const child = spawn(cmd, args, { cwd, stdio: ["ignore", "pipe", "pipe"] });
    let output = "";
    child.stdout.on("data", (d) => (output += d.toString()));
    child.stderr.on("data", (d) => (output += d.toString()));
    child.on("close", (code) => resolve({ code: code ?? 1, output }));
  });
}

async function waitForHttpReady(url: string, timeoutMs = 20000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(url);
      if (res.ok || res.status < 500) return;
    } catch {
      // Server not ready yet
    }
    await new Promise((r) => setTimeout(r, 300));
  }
  throw new Error(`Timed out waiting for local Next.js server at ${url}`);
}

export interface VerifyOptions {
  skipInstall?: boolean;
}

export async function verifyProject(
  projectDir: string,
  options: VerifyOptions = {},
): Promise<VerificationReport> {
  const captureDir = join(projectDir, "yoink", "capture");
  const reportsDir = join(projectDir, "yoink", "reports");
  const visualDiffDir = join(reportsDir, "visual-diff");
  await mkdir(visualDiffDir, { recursive: true });

  const metadataRaw = await readFile(join(captureDir, "metadata.json"), "utf8");
  const metadata = CaptureMetadataSchema.parse(JSON.parse(metadataRaw));

  const runtimeErrors: string[] = [];
  const consoleErrors: string[] = [];
  const failedRequests: string[] = [];
  const notes: string[] = [];

  if (!options.skipInstall) {
    logger.info("Installing generated project dependencies with bun...");
    const installRes = await runCommand("bun", ["install"], projectDir);
    if (installRes.code !== 0) {
      runtimeErrors.push(`bun install failed:\n${installRes.output.slice(-1000)}`);
    }
  }

  logger.info("Building generated Next.js application...");
  const buildRes = await runCommand("bun", ["run", "build"], projectDir);
  const buildSuccess = buildRes.code === 0;

  if (!buildSuccess) {
    runtimeErrors.push(`next build failed:\n${buildRes.output.slice(-1500)}`);
    const report = VerificationReportSchema.parse({
      schemaVersion: SCHEMA_VERSION,
      verifiedAt: new Date().toISOString(),
      buildSuccess: false,
      runtimeErrors,
      consoleErrors,
      failedRequests,
      viewports: [],
      notes: ["Build failed; visual comparison skipped."],
    });
    await writeFile(
      join(reportsDir, "verification.json"),
      JSON.stringify(report, null, 2),
      "utf8",
    );
    return report;
  }

  const port = await getFreePort();
  const baseUrl = `http://127.0.0.1:${port}`;
  let serverProc: ChildProcess | null = null;
  const viewports: ViewportVerification[] = [];

  try {
    logger.info(`Starting Next.js server on ${baseUrl}...`);
    serverProc = spawn("bun", ["run", "start", "--", "-p", String(port)], {
      cwd: projectDir,
      stdio: ["ignore", "pipe", "pipe"],
    });

    await waitForHttpReady(baseUrl);

    const browser = await chromium.launch({ headless: true });
    try {
      const context = await browser.newContext();
      const page = await context.newPage();

      page.on("console", (msg) => {
        if (msg.type() === "error") consoleErrors.push(msg.text());
      });
      page.on("pageerror", (err) => {
        runtimeErrors.push(err.message);
      });
      page.on("requestfailed", (req) => {
        failedRequests.push(`${req.method()} ${req.url()} (${req.failure()?.errorText ?? "failed"})`);
      });

      await page.goto(baseUrl, { waitUntil: "networkidle", timeout: 20000 }).catch(() => {});

      for (const refShot of metadata.screenshots) {
        await page.setViewportSize({ width: refShot.width, height: refShot.height });
        await page.waitForTimeout(250);

        const reconDocHeight = await page.evaluate(() =>
          Math.max(
            document.body?.scrollHeight ?? 0,
            document.documentElement?.scrollHeight ?? 0,
          ),
        );

        const reconRel = `yoink/reports/visual-diff/${refShot.viewport}-reconstructed.png`;
        const diffRel = `yoink/reports/visual-diff/${refShot.viewport}-diff.png`;
        const overlayRel = `yoink/reports/visual-diff/${refShot.viewport}-overlay.png`;

        await page.screenshot({
          path: join(projectDir, reconRel),
          fullPage: true,
          animations: "disabled",
          timeout: 60000,
        });

        const diffStats = await comparePngImages(
          join(projectDir, refShot.fullPagePath),
          join(projectDir, reconRel),
          join(projectDir, diffRel),
          join(projectDir, overlayRel),
        );

        viewports.push({
          viewport: refShot.viewport,
          width: refShot.width,
          height: refShot.height,
          originalDocumentHeight: refShot.documentHeight,
          reconstructedDocumentHeight: reconDocHeight,
          mismatchPixels: diffStats.mismatchPixels,
          totalPixels: diffStats.totalPixels,
          similarityPercent: diffStats.similarityPercent,
          originalScreenshotPath: refShot.fullPagePath,
          reconstructedScreenshotPath: reconRel,
          diffImagePath: diffRel,
          overlayImagePath: overlayRel,
        });
      }
    } finally {
      await browser.close();
    }
  } finally {
    if (serverProc && !serverProc.killed) {
      serverProc.kill("SIGTERM");
    }
  }

  if (consoleErrors.length > 0) {
    notes.push(`Detected ${consoleErrors.length} console error(s) during local verification.`);
  }
  if (failedRequests.length > 0) {
    notes.push(`Detected ${failedRequests.length} failed network request(s) during local verification.`);
  }

  const report = VerificationReportSchema.parse({
    schemaVersion: SCHEMA_VERSION,
    verifiedAt: new Date().toISOString(),
    buildSuccess,
    runtimeErrors,
    consoleErrors,
    failedRequests,
    viewports,
    notes,
  });

  await writeFile(
    join(reportsDir, "verification.json"),
    JSON.stringify(report, null, 2),
    "utf8",
  );

  return report;
}
