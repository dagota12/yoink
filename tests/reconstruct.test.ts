import { describe, expect, test } from "bun:test";
import { findBodyElement, elementToJsx, styleStringToJsxObject } from "../src/reconstruct/html-to-jsx";
import { extractComponentsFromBody } from "../src/reconstruct/components";
import { buildCapturedSiteCss, buildGlobalsCss } from "../src/reconstruct/css";

describe("reconstruction engine", () => {
  test("converts inline styles to JSX object", () => {
    expect(styleStringToJsxObject("background-color: #fff; font-size: 16px; --x: 1")).toBe(
      '{ "backgroundColor": "#fff", "fontSize": "16px", "--x": "1" } as CSSProperties',
    );
  });

  test("converts HTML attributes, void tags, SVGs, and rewrites asset URLs", () => {
    const html = `<!doctype html><html><body>
      <header class="site-header" tabindex="0">
        <img src="https://example.com/logo.png" alt="Logo">
        <svg viewbox="0 0 24 24"><path stroke-width="2" d="M0 0h24v24H0z"/></svg>
        <input type="text" readonly value="hi">
        <script>alert("xss")</script>
      </header>
    </body></html>`;

    const body = findBodyElement(html)!;
    const { components } = extractComponentsFromBody(body, "https://example.com", {
      "https://example.com/logo.png": "/assets/media/logo.png",
    });

    expect(components.length).toBe(1);
    const header = components[0]!;
    expect(header.name).toBe("Header");
    expect(header.source).toContain('className={"site-header"}');
    expect(header.source).toContain("tabIndex={0}");
    expect(header.source).toContain('src={"/assets/media/logo.png"}');
    expect(header.source).toContain('viewBox={"0 0 24 24"}');
    expect(header.source).toContain('strokeWidth={"2"}');
    expect(header.source).toContain("readOnly");
    expect(header.source).toContain('defaultValue={"hi"}');
    expect(header.source).not.toContain("<script");
  });

  test("rewrites CSS url() references in captured-site.css and keeps globals.css clean", () => {
    const css = `@font-face { src: url("https://example.com/font.woff2"); }`;
    const globals = buildGlobalsCss();
    const siteCss = buildCapturedSiteCss(css, "https://example.com", {
      "https://example.com/font.woff2": "/assets/fonts/font.woff2",
    });
    expect(globals).toContain('@import "tailwindcss/theme.css";');
    expect(globals).toContain('@import "tailwindcss/utilities.css";');
    expect(globals).toContain('@source not "../yoink";');
    expect(siteCss).toContain('url("/assets/fonts/font.woff2")');
  });
});
