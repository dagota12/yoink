import { describe, expect, test } from "bun:test";
import { extractRootAttributes, findBodyElement, elementToJsx, styleStringToJsxObject } from "../src/reconstruct/html-to-jsx";
import { extractComponentsFromBody } from "../src/reconstruct/components";
import { buildCapturedSiteCss, buildGlobalsCss, findShadowedThemeVars } from "../src/reconstruct/css";

describe("reconstruction engine", () => {
  test("neutralizes Tailwind theme vars the captured CSS uses but does not define", () => {
    const css = `a { margin-top: var(--spacing, 1.5em); color: var(--color-ink); }
      :root { --color-ink: #111; } b { width: var(--my-own, 1px); }`;
    expect(findShadowedThemeVars(css)).toEqual(["--spacing"]);
    expect(buildGlobalsCss(css)).toContain("--spacing: initial;");
    expect(buildGlobalsCss("a{}")).not.toContain("initial");
    // a local (non-root) definition does not count as defined
    expect(
      findShadowedThemeVars(`.x > * + * { margin-top: var(--spacing, 1em); } .sig { --spacing: 2em; }`),
    ).toEqual(["--spacing"]);
  });

  test("keeps visible spaces between inline siblings and around text", () => {
    const html = `<!doctype html><html><body><h1><span>Where</span> <span>your</span>
      <span>plan</span></h1><p>Hello <b>world</b> again</p><div><div>a</div>
      <div>b</div></div></body></html>`;
    const body = findBodyElement(html)!;
    const jsx = elementToJsx(body, "https://example.com", {});
    const h1 = jsx.slice(jsx.indexOf("<h1"), jsx.indexOf("</h1>"));
    expect(h1.match(/\{" "\}/g)?.length).toBe(2);
    const p = jsx.slice(jsx.indexOf("<p"), jsx.indexOf("</p>"));
    expect(p.match(/\{" "\}/g)?.length).toBe(2);
    const blocks = jsx.slice(jsx.indexOf("<div>"));
    expect(blocks).not.toContain('{" "}');
  });

  test("extracts <html> and <body> attributes for the root layout", () => {
    const html = `<!doctype html><html lang="en" data-theme="dark" class="js" style="color-scheme: dark;" onclick="x()"><body class="antialiased"></body></html>`;
    const attrs = extractRootAttributes(html, "https://example.com", {});
    expect(attrs.html).toContain('data-theme={"dark"}');
    expect(attrs.html).toContain('className={"js"}');
    expect(attrs.html.some((a) => a.startsWith("style="))).toBe(true);
    expect(attrs.html.some((a) => a.startsWith("lang"))).toBe(false);
    expect(attrs.html.some((a) => a.toLowerCase().startsWith("onclick"))).toBe(false);
    expect(attrs.body).toContain('className={"antialiased"}');
  });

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
