import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdtemp, readFile, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import JSZip from "jszip";
import { captureWebsite } from "../src/capture";
import { generateHandoffAndPackage } from "../src/handoff";
import { reconstructProject } from "../src/reconstruct";

describe("full capture -> reconstruct -> handoff -> zip pipeline", () => {
  let server: ReturnType<typeof Bun.serve>;
  let baseUrl: string;
  let tempOut: string;

  beforeAll(async () => {
    tempOut = await mkdtemp(join(tmpdir(), "yoink-e2e-"));
    server = Bun.serve({
      port: 0,
      fetch() {
        return new Response(
          `<!doctype html>
          <html lang="en">
            <head><title>E2E Demo</title></head>
            <body>
              <header><h1>E2E Title</h1></header>
              <main><section id="hero"><p>Welcome</p></section></main>
              <footer><small>Footer</small></footer>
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
    await rm(`${tempOut}.zip`, { force: true });
  });

  test("produces Next.js files, AGENTS.md, TOUR.md, yoink-manifest.json, and a valid ZIP", async () => {
    await captureWebsite({
      url: baseUrl,
      outputDir: tempOut,
      viewports: [{ name: "desktop", width: 1440, height: 900 }],
      timeoutMs: 10000,
      stabilizationDelayMs: 50,
      allowPrivateNetwork: true,
    });

    const recon = await reconstructProject(tempOut);
    expect(recon.components.length).toBeGreaterThanOrEqual(3);

    const handoff = await generateHandoffAndPackage({
      projectDir: tempOut,
      components: recon.components,
      verificationReport: null,
      skipZip: false,
    });

    expect(handoff.zipPath).toBe(`${tempOut}.zip`);
    const zipStat = await stat(handoff.zipPath!);
    expect(zipStat.size).toBeGreaterThan(500);

    const zipData = await readFile(handoff.zipPath!);
    const zip = await JSZip.loadAsync(zipData);
    expect(zip.file("AGENTS.md")).not.toBeNull();
    expect(zip.file("yoink/not-captured.md")).not.toBeNull();
    const agents = await zip.file("AGENTS.md")!.async("string");
    expect(agents).toContain("## What Was Not Captured");
    expect(agents).not.toContain("canvas-first");
    expect(zip.file("TOUR.md")).not.toBeNull();
    expect(zip.file("yoink-manifest.json")).not.toBeNull();
    expect(zip.file("scripts/check.mjs")).not.toBeNull();
    expect(zip.file("yoink/capture/scripts/inventory.md")).not.toBeNull();
    expect(zip.file("app/page.tsx")).not.toBeNull();
    expect(zip.file("components/Header.tsx")).not.toBeNull();
  }, 20000);
});
