import { spawn, type ChildProcess } from "node:child_process";
import { existsSync, readdirSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { createServer } from "node:net";
import { homedir } from "node:os";
import { delimiter, join } from "node:path";
import { chromium } from "playwright";
import { CaptureMetadataSchema } from "../schemas/capture";
import { SCHEMA_VERSION } from "../schemas/common";
import {
  VerificationReportSchema,
  type VerificationReport,
  type ViewportVerification,
} from "../schemas/manifest";
import { logger } from "../utils/logger";
import { closeBrowser } from "../utils/browser";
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

const INSTALL_TIMEOUT_MS = 180_000;
const BUILD_TIMEOUT_MS = 600_000;

/** Kill a child and everything it spawned (children are started detached as their own process group). */
function killTree(child: ChildProcess, signal: NodeJS.Signals = "SIGTERM"): void {
  if (child.pid === undefined) return;
  try {
    process.kill(-child.pid, signal);
  } catch {
    try {
      child.kill(signal);
    } catch {
      // already gone
    }
  }
}

async function runCommand(
  cmd: string,
  args: string[],
  cwd: string,
  timeoutMs: number,
): Promise<{ code: number; output: string; timedOut: boolean }> {
  return new Promise((resolve) => {
    const child = spawn(cmd, args, { cwd, stdio: ["ignore", "pipe", "pipe"], detached: true });
    let output = "";
    let timedOut = false;
    let settled = false;
    const finish = (code: number) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve({ code, output, timedOut });
    };
    const timer = setTimeout(() => {
      timedOut = true;
      killTree(child, "SIGKILL");
      // Don't wait for 'close': orphaned grandchildren can keep the pipes open indefinitely.
      setTimeout(() => finish(1), 2_000);
    }, timeoutMs);
    child.stdout.on("data", (d) => (output += d.toString()));
    child.stderr.on("data", (d) => (output += d.toString()));
    child.on("error", (err) => {
      output += String(err);
      finish(1);
    });
    child.on("close", (code) => finish(code ?? 1));
  });
}

/** Keep the start of the error (that's where Next prints it), with long lines clipped. */
function summarizeBuildFailure(output: string): string {
  const clipped = output
    .split("\n")
    .map((l) => (l.length > 240 ? l.slice(0, 240) + "…" : l))
    .join("\n");
  const at = clipped.search(/Failed to compile|Error:|error TS|Type error/);
  return clipped.slice(at >= 0 ? at : 0).slice(0, 2000);
}

/**
 * Locate a Node.js binary. Generated Next.js projects must be built with Node, not Bun
 * (Bun hits a CommonJS wrapper bug during page data collection and can hang).
 */
function findNode(): string | null {
  for (const dir of (process.env.PATH ?? "").split(delimiter)) {
    const candidate = join(dir, "node");
    if (dir && existsSync(candidate)) return candidate;
  }
  const nvmRoot = join(homedir(), ".nvm", "versions", "node");
  try {
    const versions = readdirSync(nvmRoot).sort().reverse();
    for (const v of versions) {
      const candidate = join(nvmRoot, v, "bin", "node");
      if (existsSync(candidate)) return candidate;
    }
  } catch {
    // no nvm
  }
  return null;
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
    const installRes = await runCommand("bun", ["install"], projectDir, INSTALL_TIMEOUT_MS);
    if (installRes.code !== 0) {
      runtimeErrors.push(
        installRes.timedOut
          ? `bun install timed out after ${INSTALL_TIMEOUT_MS / 1000}s`
          : `bun install failed:\n${installRes.output.slice(-1000)}`,
      );
    }
  }

  const nodeBin = findNode();
  const nextBin = join(projectDir, "node_modules", "next", "dist", "bin", "next");
  const useNode = nodeBin !== null && existsSync(nextBin);
  if (!useNode) {
    logger.warn("Node.js not found; falling back to Bun for build/start (may hang on some sites).");
  }

  logger.info(`Building generated Next.js application with ${useNode ? "Node" : "Bun"}...`);
  const buildRes = useNode
    ? await runCommand(nodeBin!, [nextBin, "build"], projectDir, BUILD_TIMEOUT_MS)
    : await runCommand("bun", ["run", "build"], projectDir, BUILD_TIMEOUT_MS);
  const buildSuccess = buildRes.code === 0;

  if (!buildSuccess) {
    runtimeErrors.push(
      buildRes.timedOut
        ? `next build timed out after ${BUILD_TIMEOUT_MS / 1000}s`
        : `next build failed:\n${summarizeBuildFailure(buildRes.output)}`,
    );
    const report = VerificationReportSchema.parse({
      schemaVersion: SCHEMA_VERSION,
      verifiedAt: new Date().toISOString(),
      buildSuccess: false,
      timedOut: buildRes.timedOut,
      runtimeErrors,
      consoleErrors,
      failedRequests,
      viewports: [],
      notes: [
        buildRes.timedOut
          ? "Verification inconclusive: the build timed out. Run `npm run build` to check the project."
          : "Build failed; visual comparison skipped.",
      ],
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
    const startCmd = useNode ? nodeBin! : "bun";
    const startArgs = useNode
      ? [nextBin, "start", "-p", String(port)]
      : ["run", "start", "--", "-p", String(port)];
    serverProc = spawn(startCmd, startArgs, {
      cwd: projectDir,
      stdio: ["ignore", "pipe", "pipe"],
      detached: true,
    });
    // Drain output so the child never blocks on a full pipe.
    serverProc.stdout?.resume();
    serverProc.stderr?.resume();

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
      await closeBrowser(browser);
    }
  } finally {
    if (serverProc) killTree(serverProc, "SIGTERM");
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
