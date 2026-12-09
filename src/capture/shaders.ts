import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";

export interface ShaderRecord {
  id: string;
  type: "vertex" | "fragment" | "unknown";
  source: string;
  uniforms: string[];
  localPath: string | null;
  /** How the shader was found: key-anchored (vertexShader:/fragmentShader:) or free-floating GLSL string */
  origin: "anchored" | "floating";
}

export interface ShadersArtifact {
  count: number;
  shaders: ShaderRecord[];
}

/**
 * Decode a JS string literal's escape sequences (\n, \t, \\, \", \r)
 * without eval() — the bundle is untrusted data.
 */
function decodeJsStringEscapes(raw: string): string {
  return raw
    .replace(/\\n/g, "\n")
    .replace(/\\t/g, "\t")
    .replace(/\\r/g, "\r")
    .replace(/\\"/g, '"')
    .replace(/\\'/g, "'")
    .replace(/\\`/g, "`")
    .replace(/\\\\/g, "\\");
}

const GLSL_HINT_RE = /(?:void\s+main\s*\(|gl_FragColor|gl_Position|glsl_program|precision\s+(?:highp|mediump|lowp)\s+float)/;
const MIN_SHADER_LEN = 40;

/** Extract uniform names from GLSL source: `uniform sampler2D tEquirect;` -> `tEquirect` */
export function extractUniforms(glsl: string): string[] {
  const uniforms: string[] = [];
  const re = /uniform\s+\w+\s+([A-Za-z_][A-Za-z0-9_]*)\s*(?:,([A-Za-z_][A-Za-z0-9_]*))*\s*;/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(glsl)) !== null) {
    if (m[1]) uniforms.push(m[1]);
    if (m[2]) uniforms.push(m[2]);
  }
  return uniforms;
}

/**
 * Extract GLSL shader sources from a (possibly minified) JS bundle.
 *
 * Two strategies:
 * 1. Anchored: string literals following `vertexShader:` / `fragmentShader:` keys
 *    (ShaderMaterial, PostProcessing, three.js pattern) — typed with high confidence.
 * 2. Floating: any quoted/template-literal that looks like GLSL (contains void main etc.)
 *    and is long enough — catches glslify, WebGL1/2 raw programs, and custom loaders.
 *
 * Escapes are decoded manually (never eval) — the bundle is untrusted data.
 */
export function extractShadersFromJs(js: string): Omit<ShaderRecord, "id" | "localPath">[] {
  const found: Array<Omit<ShaderRecord, "id" | "localPath">> = [];
  const seen = new Set<string>();

  const push = (raw: string, type: "vertex" | "fragment" | "unknown", origin: "anchored" | "floating") => {
    const source = decodeJsStringEscapes(raw).trim();
    const dedupeKey = source.slice(0, 400);
    if (
      source.length < MIN_SHADER_LEN ||
      !GLSL_HINT_RE.test(source) ||
      seen.has(dedupeKey)
    ) {
      return;
    }
    // A hint of the opposite stage disambiguates better than the anchor sometimes.
    let resolvedType = type;
    if (type === "unknown") {
      if (/\bgl_FragColor\b/.test(source) || /\bgl_PointCoord\b/.test(source)) {
        resolvedType = "fragment";
      } else if (/\bgl_Position\b/.test(source)) {
        resolvedType = "vertex";
      }
    }
    seen.add(dedupeKey);
    found.push({
      type: resolvedType,
      source,
      uniforms: extractUniforms(source),
      origin,
    });
  };

  // --- 1. Anchored extraction ---
  // vertexShader: "..."  /  vertexShader: `...`  /  vertexShader: '...'
  const anchoredRe =
    /(vertexShader|fragmentShader|VertexShader|FragmentShader)\s*:\s*("((?:[^"\\]|\\.)*)"|`((?:[^`\\]|\\.)*)`|'((?:[^'\\]|\\.)*)')/g;
  let m: RegExpExecArray | null;
  while ((m = anchoredRe.exec(js)) !== null) {
    const key = (m[1] ?? "").toLowerCase();
    const raw = m[3] ?? m[4] ?? m[5] ?? "";
    if (!raw) continue;
    push(raw, key.includes("vertex") ? "vertex" : "fragment", "anchored");
  }

  // --- 2. Floating extraction ---
  // Long double-quoted strings that look like GLSL
  const doubleQuotedRe = /"((?:[^"\\]|\\.){40,4000})"/g;
  while ((m = doubleQuotedRe.exec(js)) !== null) {
    push(m[1] ?? "", "unknown", "floating");
  }
  // Template literals
  const templateRe = /`((?:[^`\\]|\\.){40,4000})`/g;
  while ((m = templateRe.exec(js)) !== null) {
    push(m[1] ?? "", "unknown", "floating");
  }
  // Single-quoted strings
  const singleQuotedRe = /'((?:[^'\\]|\\.){40,4000})'/g;
  while ((m = singleQuotedRe.exec(js)) !== null) {
    push(m[1] ?? "", "unknown", "floating");
  }

  return found;
}

/**
 * Extract shaders from all archived scripts and write them to
 * `<outputDir>/yoink/capture/shaders/`. Returns the artifact for metadata.
 */
export async function extractAndSaveShaders(
  scripts: Array<{ id: string; localPath: string | null; sizeBytes: number }>,
  outputDir: string,
): Promise<ShadersArtifact> {
  const shadersDir = join(outputDir, "yoink", "capture", "shaders");
  await mkdir(shadersDir, { recursive: true });

  const records: ShaderRecord[] = [];
  const { readFile } = await import("node:fs/promises");

  for (const script of scripts) {
    if (!script.localPath || script.sizeBytes < 1000) continue;
    let js: string;
    try {
      js = await readFile(join(outputDir, script.localPath), "utf8");
    } catch {
      continue;
    }

    const found = extractShadersFromJs(js);
    for (let i = 0; i < found.length; i++) {
      const f = found[i]!;
      const ext = f.type === "vertex" ? "vert" : f.type === "fragment" ? "frag" : "glsl";
      const id = `${script.id}-shader-${String(i + 1).padStart(3, "0")}`;
      const filename = `${id}.${ext}.glsl`;
      const header = [
        `/* Extracted by Yoink from ${script.id} (${f.origin} match) */`,
        `/* Uniforms: ${f.uniforms.length > 0 ? f.uniforms.join(", ") : "none declared"} */`,
        "",
      ].join("\n");
      await writeFile(join(shadersDir, filename), header + f.source + "\n", "utf8");
      records.push({
        ...f,
        id,
        localPath: `yoink/capture/shaders/${filename}`,
      });
    }
  }

  return { count: records.length, shaders: records };
}
