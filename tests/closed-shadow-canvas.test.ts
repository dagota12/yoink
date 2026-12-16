import { describe, expect, test } from "bun:test";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chromium } from "playwright";
import { extractDomAndCss } from "../src/capture/dom-css";
import { installGlProbe } from "../src/capture/hydrate";

const HTML = `<!DOCTYPE html><body style="margin:0"><div id="host"></div><script>
  const host = document.getElementById("host");
  const canvas = document.createElement("canvas");
  canvas.style.cssText = "width:100vw;height:100vh;display:block";
  canvas.getContext("webgl");
  host.attachShadow({ mode: "closed" }).append(canvas);
</script></body>`;

describe("canvas inside a closed shadow root", () => {
  test("is counted and recognised as full screen", async () => {
    const browser = await chromium.launch({ headless: true });
    try {
      const page = await browser.newPage({ viewport: { width: 800, height: 500 } });
      await installGlProbe(page);
      await page.route("https://fixture.test/", (route) =>
        route.fulfill({ contentType: "text/html", body: HTML }),
      );
      await page.goto("https://fixture.test/");
      const dir = await mkdtemp(join(tmpdir(), "yoink-shadow-"));
      const result = await extractDomAndCss(page, dir);
      expect(result.canvasCount).toBe(1);
      expect(result.fullscreenCanvas).toBe(true);
    } finally {
      await browser.close();
    }
  }, 30_000);
});
