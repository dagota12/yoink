import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { captureWebsite } from "../src/capture";

describe("Phase 4 runtime profiler", () => {
  let server: ReturnType<typeof Bun.serve>;
  let baseUrl: string;
  let tempOut: string;

  beforeAll(async () => {
    tempOut = await mkdtemp(join(tmpdir(), "yoink-profiler-test-"));
    server = Bun.serve({
      port: 0,
      fetch() {
        return new Response(
          `<!doctype html>
          <html lang="en">
            <head>
              <title>Profiler Fixture</title>
              <style>
                @keyframes pulse { 0% { opacity: 1; } 100% { opacity: 0.5; } }
                .box { transition: opacity 200ms ease-in; animation: pulse 1s infinite; }
              </style>
            </head>
            <body>
              <div class="box">Animated</div>
              <button id="toggle-btn" aria-expanded="false">Toggle Menu</button>
              <button id="danger-btn">Delete Account</button>
              <details>
                <summary>More Info</summary>
                <p>Expanded content</p>
              </details>
              <script>
                document.getElementById("toggle-btn").addEventListener("click", (e) => {
                  const btn = e.currentTarget;
                  const next = btn.getAttribute("aria-expanded") === "true" ? "false" : "true";
                  btn.setAttribute("aria-expanded", next);
                });
              </script>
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

  test("records safe interactions, skips unsafe controls, and captures motion/animations", async () => {
    const res = await captureWebsite({
      url: baseUrl,
      outputDir: tempOut,
      viewports: [{ name: "desktop", width: 1440, height: 900 }],
      timeoutMs: 10000,
      stabilizationDelayMs: 50,
      allowPrivateNetwork: true,
    });

    const labels = res.runtimeProfile.interactions.interactions.map((i) => i.label);
    expect(labels).toContain("Toggle Menu");
    expect(labels).toContain("More Info");
    expect(labels).not.toContain("Delete Account");

    const toggleRecord = res.runtimeProfile.interactions.interactions.find(
      (i) => i.label === "Toggle Menu",
    );
    expect(toggleRecord?.initialState.ariaExpanded).toBe("false");
    expect(toggleRecord?.resultingState.ariaExpanded).toBe("true");
    expect(toggleRecord?.domChanges).toContain("aria-expanded: false -> true");

    expect(res.runtimeProfile.motion.cssKeyframes.some((k) => k.name === "pulse")).toBe(true);
    expect(res.runtimeProfile.motion.cssTransitions.length).toBeGreaterThanOrEqual(1);
    expect(res.runtimeProfile.webAnimations.animations.length).toBeGreaterThanOrEqual(1);

    // Verify artifacts were persisted to disk
    const ixJson = JSON.parse(await readFile(join(tempOut, "yoink/interactions.json"), "utf8"));
    const motionJson = JSON.parse(await readFile(join(tempOut, "yoink/motion.json"), "utf8"));
    const waJson = JSON.parse(
      await readFile(join(tempOut, "yoink/web-animations.json"), "utf8"),
    );
    expect(ixJson.interactions.length).toBe(2);
    expect(motionJson.cssKeyframes.length).toBe(1);
    expect(waJson.animations.length).toBeGreaterThanOrEqual(1);
  }, 20000);
});
