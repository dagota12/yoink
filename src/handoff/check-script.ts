/**
 * Returns the standalone scripts/check.mjs source bundled into every generated
 * Next.js project so coding agents can re-verify visual fidelity, console errors,
 * and failed requests after making edits.
 */
export function buildCheckScript(): string {
  return `#!/usr/bin/env node
import { spawn } from "node:child_process";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { createServer } from "node:net";
import { join } from "node:path";
import pixelmatch from "pixelmatch";
import { chromium } from "playwright";
import { PNG } from "pngjs";

const rootDir = process.cwd();

async function getFreePort() {
  return new Promise((resolve, reject) => {
    const srv = createServer();
    srv.listen(0, "127.0.0.1", () => {
      const addr = srv.address();
      srv.close(() => resolve(addr.port));
    });
    srv.on("error", reject);
  });
}

async function waitForReady(url, timeoutMs = 20000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(url);
      if (res.ok || res.status < 500) return;
    } catch {}
    await new Promise((r) => setTimeout(r, 300));
  }
  throw new Error("Timed out waiting for Next.js server at " + url);
}

function padPng(png, targetW, targetH) {
  if (png.width === targetW && png.height === targetH) return png.data;
  const out = Buffer.alloc(targetW * targetH * 4, 255);
  for (let y = 0; y < Math.min(png.height, targetH); y++) {
    const srcStart = y * png.width * 4;
    const srcEnd = srcStart + Math.min(png.width, targetW) * 4;
    const dstStart = y * targetW * 4;
    png.data.copy(out, dstStart, srcStart, srcEnd);
  }
  return out;
}

async function main() {
  const metadata = JSON.parse(
    await readFile(join(rootDir, "yoink/capture/metadata.json"), "utf8"),
  );
  const diffDir = join(rootDir, "yoink/reports/visual-diff");
  await mkdir(diffDir, { recursive: true });

  const port = await getFreePort();
  const baseUrl = \`http://127.0.0.1:\${port}\`;
  console.log(\`[check] Starting Next.js server on \${baseUrl}...\`);

  const server = spawn("npx", ["next", "start", "-p", String(port)], {
    cwd: rootDir,
    stdio: ["ignore", "pipe", "pipe"],
  });

  const consoleErrors = [];
  const failedRequests = [];

  try {
    await waitForReady(baseUrl);
    const browser = await chromium.launch({ headless: true });

    try {
      const page = await browser.newPage();
      page.on("console", (msg) => {
        if (msg.type() === "error") consoleErrors.push(msg.text());
      });
      page.on("pageerror", (err) => consoleErrors.push(err.message));
      page.on("requestfailed", (req) => {
        failedRequests.push(\`\${req.method()} \${req.url()}\`);
      });

      await page.goto(baseUrl, { waitUntil: "networkidle", timeout: 20000 }).catch(() => {});

      const results = [];
      for (const shot of metadata.screenshots) {
        await page.setViewportSize({ width: shot.width, height: shot.height });
        await page.waitForTimeout(250);

        const docHeight = await page.evaluate(() =>
          Math.max(
            document.body?.scrollHeight ?? 0,
            document.documentElement?.scrollHeight ?? 0,
          ),
        );

        const reconPath = join(diffDir, \`\${shot.viewport}-reconstructed.png\`);
        const diffPath = join(diffDir, \`\${shot.viewport}-diff.png\`);

        await page.screenshot({
          path: reconPath,
          fullPage: true,
          animations: "disabled",
          timeout: 60000,
        });

        const origPng = PNG.sync.read(await readFile(join(rootDir, shot.fullPagePath)));
        const reconPng = PNG.sync.read(await readFile(reconPath));

        const width = Math.max(origPng.width, reconPng.width);
        const height = Math.max(origPng.height, reconPng.height);

        const img1 = padPng(origPng, width, height);
        const img2 = padPng(reconPng, width, height);
        const diff = new PNG({ width, height });

        const mismatch = pixelmatch(img1, img2, diff.data, width, height, {
          threshold: 0.1,
          includeAA: false,
        });

        await writeFile(diffPath, PNG.sync.write(diff));

        const total = width * height;
        const similarity = Number((((total - mismatch) / total) * 100).toFixed(2));
        results.push({
          viewport: shot.viewport,
          similarityPercent: similarity,
          origHeight: shot.documentHeight,
          reconHeight: docHeight,
        });
        console.log(
          \`[check] \${shot.viewport} (\${shot.width}x\${shot.height}): \${similarity}% similarity (height \${docHeight}px vs orig \${shot.documentHeight}px)\`,
        );
      }

      console.log(\`[check] Console errors: \${consoleErrors.length}\`);
      console.log(\`[check] Failed requests: \${failedRequests.length}\`);
      if (consoleErrors.length > 0) console.log(consoleErrors);
      if (failedRequests.length > 0) console.log(failedRequests);
    } finally {
      await browser.close();
    }
  } finally {
    if (!server.killed) server.kill("SIGTERM");
  }
}

main().catch((err) => {
  console.error("[check] Failed:", err.message);
  process.exit(1);
});
`;
}
