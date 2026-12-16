import { describe, expect, test } from "bun:test";
import {
  buildReferenceCandidates,
  extractAssetDirLiterals,
  hasUnfilledTemplate,
  isHtmlResponse,
  isMirrorableResponse,
  sameOriginPublicPath,
} from "../src/capture/asset-resolve";
import { extractJsAssetReferences } from "../src/capture/assets";

const PAGE = "https://site.test/";
const bytes = (s: string) => Buffer.from(s);

describe("isHtmlResponse", () => {
  test("rejects an HTML fallback served for a texture", () => {
    expect(isHtmlResponse(`${PAGE}a.ktx2`, "text/html", bytes("<!DOCTYPE html>"))).toBe(true);
    expect(isHtmlResponse(`${PAGE}a.png`, "image/png", bytes("\n  <html lang='en'>"))).toBe(true);
  });
  test("accepts real files and real HTML urls", () => {
    expect(isHtmlResponse(`${PAGE}a.ktx2`, "image/ktx2", bytes("\u00abKTX 20"))).toBe(false);
    expect(isHtmlResponse(`${PAGE}a.svg`, "image/svg+xml", bytes("<svg/>"))).toBe(false);
    expect(isHtmlResponse(`${PAGE}a.html`, "text/html", bytes("<html>"))).toBe(false);
  });
});

describe("template strings", () => {
  test("are not treated as files", () => {
    expect(hasUnfilledTemplate("cubes/${a.name}_color.ktx2")).toBe(true);
    expect(hasUnfilledTemplate(`${PAGE}fonts/$%7Bi%7D.ktx2`)).toBe(true);
    expect(extractJsAssetReferences('x(`cubes/${n}.drc`); y("igloo.drc")')).toEqual(["igloo.drc"]);
  });
  test("new extensions are picked up", () => {
    expect(extractJsAssetReferences('["a.drc","b.ogg","c.wasm"]')).toEqual(["a.drc", "b.ogg", "c.wasm"]);
  });
});

describe("sameOriginPublicPath", () => {
  test("keeps the site's folders for same-origin files", () => {
    expect(sameOriginPublicPath(`${PAGE}assets/images/a.ktx2`, PAGE)).toBe("/assets/images/a.ktx2");
  });
  test("leaves cross-origin, query, _next and extensionless urls to the sorted layout", () => {
    expect(sameOriginPublicPath("https://cdn.test/a.png", PAGE)).toBeNull();
    expect(sameOriginPublicPath(`${PAGE}a.png?w=2`, PAGE)).toBeNull();
    expect(sameOriginPublicPath(`${PAGE}_next/static/a.png`, PAGE)).toBeNull();
    expect(sameOriginPublicPath(`${PAGE}avatar`, PAGE)).toBeNull();
  });
});

describe("buildReferenceCandidates", () => {
  test("tries the folder the same file type was loaded from, then code folders, then the root", () => {
    const [group] = buildReferenceCandidates(
      ["igloo.drc"],
      [`${PAGE}assets/geometry/floor.drc`],
      ["assets/models/"],
      PAGE,
    );
    expect(group).toEqual([
      `${PAGE}assets/geometry/igloo.drc`,
      `${PAGE}assets/models/igloo.drc`,
      `${PAGE}igloo.drc`,
    ]);
  });
  test("drops references the page already loaded", () => {
    expect(buildReferenceCandidates(["floor.drc"], [`${PAGE}g/floor.drc`], [], PAGE)).toEqual([]);
  });
  test("finds asset folders named in code", () => {
    expect(extractAssetDirLiterals('a="assets/audio/",b="and/or/",c="./draco/"')).toEqual([
      "assets/audio/",
      "./draco/",
    ]);
    expect(extractAssetDirLiterals("setPath(`${q.base}/assets/audio/`)")).toEqual(["assets/audio/"]);
  });
});

describe("isMirrorableResponse", () => {
  test("takes same-site JSON but not third-party JSON", () => {
    expect(isMirrorableResponse(`${PAGE}assets/fonts/Mono.json`, PAGE)).toBe(true);
    expect(isMirrorableResponse("https://stats.test/collect.json", PAGE)).toBe(false);
    expect(isMirrorableResponse("https://cdn.test/a.png", PAGE)).toBe(true);
  });
});
