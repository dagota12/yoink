import { describe, expect, test } from "bun:test";
import { extractUrlsFromCss, extractUrlsFromGltf, extractUrlsFromJs, rewriteCssUrls } from "../src/capture/assets";

const BASE = "https://example.com/";

describe("extractUrlsFromCss", () => {
  test("extracts plain url() references", () => {
    const css = `body { background: url("/images/bg.png"); }`;
    expect(extractUrlsFromCss(css, BASE)).toContain("https://example.com/images/bg.png");
  });

  test("extracts @font-face src urls", () => {
    const css = `
      @font-face {
        font-family: "Bebas";
        src: url("https://fonts.gstatic.com/s/bebasneue/v14/JTUSjIg69CK48gW7PXooxW4.woff2") format("woff2");
      }
    `;
    const urls = extractUrlsFromCss(css, BASE);
    expect(urls).toContain("https://fonts.gstatic.com/s/bebasneue/v14/JTUSjIg69CK48gW7PXooxW4.woff2");
  });

  test("extracts multiple url() refs from same rule", () => {
    const css = `
      .card {
        background-image: url("/img/top.png");
        border-image: url("/img/border.png");
      }
    `;
    const urls = extractUrlsFromCss(css, BASE);
    expect(urls).toContain("https://example.com/img/top.png");
    expect(urls).toContain("https://example.com/img/border.png");
  });

  test("ignores data: and blob: urls", () => {
    const css = `body { background: url("data:image/png;base64,abc"); }`;
    expect(extractUrlsFromCss(css, BASE)).toHaveLength(0);
  });

  test("resolves relative paths against baseUrl", () => {
    const css = `body { background: url("../fonts/myfont.woff2"); }`;
    const urls = extractUrlsFromCss(css, "https://example.com/css/style.css");
    expect(urls).toContain("https://example.com/fonts/myfont.woff2");
  });
});

describe("extractUrlsFromGltf", () => {
  test("extracts texture URIs from GLTF JSON buffer", () => {
    const gltf = {
      asset: { version: "2.0" },
      images: [{ uri: "textures/baseColor.png" }, { uri: "textures/normal.png" }],
      buffers: [{ uri: "mesh.bin", byteLength: 1024 }],
    };
    const buf = Buffer.from(JSON.stringify(gltf));
    const urls = extractUrlsFromGltf(buf, "https://example.com/models/scene.gltf");
    expect(urls).toContain("https://example.com/models/textures/baseColor.png");
    expect(urls).toContain("https://example.com/models/textures/normal.png");
    expect(urls).toContain("https://example.com/models/mesh.bin");
  });

  test("extracts JSON chunk from GLB binary", () => {
    const gltf = {
      asset: { version: "2.0" },
      images: [{ uri: "tex.png" }],
      buffers: [],
    };
    const jsonBytes = Buffer.from(JSON.stringify(gltf));
    // Pad JSON chunk to multiple of 4 with spaces
    const paddedLength = Math.ceil(jsonBytes.length / 4) * 4;
    const jsonChunk = Buffer.alloc(paddedLength, 0x20);
    jsonBytes.copy(jsonChunk);

    const glb = Buffer.alloc(12 + 8 + paddedLength);
    // Header: magic, version, total length
    glb.writeUInt32LE(0x46546C67, 0);  // magic "glTF"
    glb.writeUInt32LE(2, 4);            // version
    glb.writeUInt32LE(glb.length, 8);   // total length
    // JSON chunk header
    glb.writeUInt32LE(paddedLength, 12); // chunk length
    glb.writeUInt32LE(0x4E4F534A, 16);  // chunk type "JSON"
    jsonChunk.copy(glb, 20);

    const urls = extractUrlsFromGltf(glb, "https://example.com/models/scene.glb");
    expect(urls).toContain("https://example.com/models/tex.png");
  });

  test("ignores data: URIs inside GLTF", () => {
    const gltf = { images: [{ uri: "data:image/png;base64,abc" }], buffers: [] };
    const urls = extractUrlsFromGltf(Buffer.from(JSON.stringify(gltf)), BASE);
    expect(urls).toHaveLength(0);
  });

  test("returns empty array for non-GLTF binary", () => {
    expect(extractUrlsFromGltf(Buffer.from("not json"), BASE)).toHaveLength(0);
  });
});

describe("extractUrlsFromJs", () => {
  test("extracts .glb references from JS bundle", () => {
    const js = `const model = loader.load("/assets/models/character.glb");`;
    const urls = extractUrlsFromJs(js, BASE);
    expect(urls).toContain("https://example.com/assets/models/character.glb");
  });

  test("extracts texture and HDR references", () => {
    const js = `
      const tex = textureLoader.load('/textures/matcap.png');
      const env = rgbeLoader.load('/textures/env.hdr');
    `;
    const urls = extractUrlsFromJs(js, BASE);
    expect(urls).toContain("https://example.com/textures/matcap.png");
    expect(urls).toContain("https://example.com/textures/env.hdr");
  });

  test("extracts woff2 font references from JS", () => {
    const js = `const font = new FontLoader().load("/fonts/bebas.woff2");`;
    expect(extractUrlsFromJs(js, BASE)).toContain("https://example.com/fonts/bebas.woff2");
  });

  test("does not extract non-asset strings", () => {
    const js = `const name = "component.tsx"; const page = "/about";`;
    expect(extractUrlsFromJs(js, BASE)).toHaveLength(0);
  });
});

describe("rewriteCssUrls", () => {
  test("rewrites matched url() to local path", () => {
    const css = `body { background: url("https://fonts.gstatic.com/s/font.woff2"); }`;
    const map = new Map([["https://fonts.gstatic.com/s/font.woff2", "/assets/fonts/font.woff2"]]);
    const result = rewriteCssUrls(css, BASE, map);
    expect(result).toContain('url("/assets/fonts/font.woff2")');
    expect(result).not.toContain("fonts.gstatic.com");
  });

  test("resolves relative url before looking up in map", () => {
    const css = `@font-face { src: url("../fonts/myfont.woff2"); }`;
    const map = new Map([["https://example.com/fonts/myfont.woff2", "/assets/fonts/myfont.woff2"]]);
    const result = rewriteCssUrls(css, "https://example.com/css/style.css", map);
    expect(result).toContain('url("/assets/fonts/myfont.woff2")');
  });

  test("leaves unmatched url() unchanged", () => {
    const css = `body { background: url("/images/unknown.png"); }`;
    const result = rewriteCssUrls(css, BASE, new Map());
    expect(result).toContain('url("/images/unknown.png")');
  });

  test("preserves data: urls unchanged", () => {
    const css = `body { background: url("data:image/png;base64,abc"); }`;
    const result = rewriteCssUrls(css, BASE, new Map());
    expect(result).toContain("data:image/png;base64,abc");
  });
});
