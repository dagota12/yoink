import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdtemp, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { captureWebsite } from "../src/capture";

const TINY_PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
  "base64",
);

describe("captureWebsite integration", () => {
  let server: ReturnType<typeof Bun.serve>;
  let baseUrl: string;
  let tempOut: string;

  beforeAll(async () => {
    tempOut = await mkdtemp(join(tmpdir(), "yoink-capture-test-"));
    server = Bun.serve({
      port: 0,
      fetch(req) {
        const url = new URL(req.url);
        if (url.pathname === "/logo.png") {
          return new Response(TINY_PNG, {
            headers: { "content-type": "image/png" },
          });
        }
        return new Response(
          `<!doctype html>
          <html lang="en">
            <head>
              <title>Test Fixture</title>
              <style>
                :root { --brand: #334697; }
                body { font-family: Arial, sans-serif; color: #222; margin: 0; }
                @media (min-width: 768px) { header { padding: 24px; } }
              </style>
            </head>
            <body>
              <header>
                <img src="/logo.png" alt="Logo" width="16" height="16" />
                <h1>Hello Yoink</h1>
              </header>
              <script>window.__testFlag = true;</script>
            </body>
          </html>`,
          { headers: { "content-type": "text/html; charset=utf-8" } },
        );
      },
    });
    baseUrl = `http://127.0.0.1:${server.port}`;
  });

  afterAll(async () => {
    server.stop(true);
    await rm(tempOut, { recursive: true, force: true });
  });

  test("captures DOM, CSS, assets, scripts, and screenshots", async () => {
    const result = await captureWebsite({
      url: baseUrl,
      outputDir: tempOut,
      viewports: [{ name: "desktop", width: 1440, height: 900 }],
      timeoutMs: 10000,
      stabilizationDelayMs: 100,
      allowPrivateNetwork: true,
    });

    expect(result.metadata.title).toBe("Test Fixture");
    expect(result.metadata.cssVariables["--brand"]).toBe("#334697");
    expect(result.metadata.breakpoints).toContain(768);
    expect(result.assetsManifest.stats.mirrored).toBe(1);
    expect(result.metadata.screenshots.length).toBe(1);

    const htmlStat = await stat(join(tempOut, "yoink/capture/page.html"));
    expect(htmlStat.size).toBeGreaterThan(100);
    const shotStat = await stat(join(tempOut, "yoink/references/desktop-full.png"));
    expect(shotStat.size).toBeGreaterThan(100);
  }, 20000);
});
