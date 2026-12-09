import { describe, expect, test } from "bun:test";
import { extractShadersFromJs, extractUniforms } from "../src/capture/shaders";

describe("extractUniforms", () => {
  test("extracts simple uniform declarations", () => {
    const glsl = `
      uniform sampler2D tDiffuse;
      uniform float uTime;
      uniform vec3 uColor;
      void main() { gl_FragColor = texture2D(tDiffuse, vUv); }
    `;
    const u = extractUniforms(glsl);
    expect(u).toContain("tDiffuse");
    expect(u).toContain("uTime");
    expect(u).toContain("uColor");
  });

  test("returns empty array when no uniforms", () => {
    expect(extractUniforms("void main() { gl_Position = vec4(0.0); }")).toHaveLength(0);
  });
});

describe("extractShadersFromJs", () => {
  test("extracts vertexShader anchored double-quoted string", () => {
    const js = `const mat = { vertexShader: "precision mediump float;\\nvoid main() { gl_Position = vec4(0.); }" }`;
    const shaders = extractShadersFromJs(js);
    expect(shaders.length).toBeGreaterThanOrEqual(1);
    const vert = shaders.find((s) => s.type === "vertex");
    expect(vert).toBeDefined();
    expect(vert!.origin).toBe("anchored");
    expect(vert!.source).toContain("gl_Position");
  });

  test("extracts fragmentShader anchored string", () => {
    const js = `{ fragmentShader: "uniform sampler2D tDiffuse;\\nvoid main() { gl_FragColor = texture2D(tDiffuse, vUv); }" }`;
    const shaders = extractShadersFromJs(js);
    const frag = shaders.find((s) => s.type === "fragment");
    expect(frag).toBeDefined();
    expect(frag!.uniforms).toContain("tDiffuse");
  });

  test("classifies floating GLSL by content", () => {
    const js = `loader.compile("varying vec2 vUv;\\nvoid main() { gl_FragColor = vec4(vUv, 0., 1.); }")`;
    const shaders = extractShadersFromJs(js);
    const frag = shaders.find((s) => s.type === "fragment");
    expect(frag).toBeDefined();
    expect(frag!.origin).toBe("floating");
  });

  test("deduplicates identical shaders", () => {
    const src = `"void main() { gl_Position = vec4(position, 1.0); }"`;
    const js = `${src} ${src} ${src}`;
    const shaders = extractShadersFromJs(js);
    expect(shaders.length).toBe(1);
  });

  test("ignores strings too short to be shaders", () => {
    const js = `const x = "void main() {}"`;
    expect(extractShadersFromJs(js)).toHaveLength(0);
  });

  test("ignores strings without GLSL hints", () => {
    const js = `const path = "/assets/models/character.glb"; const label = "some long text that is definitely not a shader at all"`;
    expect(extractShadersFromJs(js)).toHaveLength(0);
  });

  test("extracts template literal shaders", () => {
    const js = "const s = `uniform float uTime;\\nvoid main() { gl_FragColor = vec4(uTime); }`";
    const shaders = extractShadersFromJs(js);
    expect(shaders.some((s) => s.source.includes("uTime"))).toBe(true);
  });
});

describe("extractShadersFromJs — junni bundle smoke test", () => {
  test("finds 10+ shaders in the real junni bundle", async () => {
    const { readFile } = await import("node:fs/promises");
    let js: string;
    try {
      js = await readFile(
        "test-runs/junni-clone/yoink/capture/scripts/script-003-external.js",
        "utf8",
      );
    } catch {
      console.log("Junni bundle not present — skipping smoke test");
      return;
    }
    const shaders = extractShadersFromJs(js);
    expect(shaders.length).toBeGreaterThan(10);
    const verts = shaders.filter((s) => s.type === "vertex");
    const frags = shaders.filter((s) => s.type === "fragment");
    expect(verts.length).toBeGreaterThan(0);
    expect(frags.length).toBeGreaterThan(0);
    // At least some should have uniforms
    const withUniforms = shaders.filter((s) => s.uniforms.length > 0);
    expect(withUniforms.length).toBeGreaterThan(0);
  });
});
