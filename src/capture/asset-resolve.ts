import { posix } from "node:path";

/** Binary asset types worth recording from the network and hunting for in JS. */
export const ASSET_EXTENSIONS =
  "glb|gltf|drc|bin|wasm|hdr|exr|ktx2|ktx|basis|glsl|vert|frag|wgsl|png|jpe?g|webp|avif|gif|svg|woff2|woff|ttf|otf|mp4|webm|mp3|ogg|m4a|wav|aac|opus";

export const NETWORK_ASSET_EXT_RE = new RegExp(`\\.(?:${ASSET_EXTENSIONS})(?:\\?|$)`, "i");

/**
 * True for a network response worth mirroring: a known binary asset type from anywhere, or a
 * `.json` data file (font layouts, scene descriptions) from the site itself. Third-party JSON is
 * mostly analytics and API traffic, so it is left out.
 */
export function isMirrorableResponse(url: string, pageUrl: string): boolean {
  if (NETWORK_ASSET_EXT_RE.test(url)) return true;
  try {
    const target = new URL(url);
    return /\.json$/i.test(target.pathname) && target.origin === new URL(pageUrl).origin;
  } catch {
    return false;
  }
}

/** Upper bounds that keep the folder search cheap. */
const MAX_CANDIDATES_PER_REFERENCE = 8;
const MAX_REFERENCES = 300;

/**
 * True when a response body is an HTML page. Single-page sites answer unknown paths with HTTP 200
 * and their index page, which must not be saved as a texture or model.
 */
export function isHtmlResponse(url: string, mimeType: string | null, body: Uint8Array): boolean {
  if (/\.html?(?:[?#]|$)/i.test(url)) return false;
  if ((mimeType ?? "").toLowerCase().includes("text/html")) return true;
  const head = Buffer.from(body.subarray(0, 256)).toString("utf8").replace(/^\uFEFF/, "").trimStart();
  return /^<(?:!doctype html|html|head)\b/i.test(head);
}

/** True for strings that still contain a `${...}` placeholder, so are not real URLs. */
export function hasUnfilledTemplate(value: string): boolean {
  return /\$(?:\{|%7B)/i.test(value);
}

/**
 * Where to put a same-origin file under `public/` so it keeps the site's own path, which is what
 * the original code requests. Returns null when the old sorted-by-type layout should be used.
 */
export function sameOriginPublicPath(assetUrl: string, pageUrl: string): string | null {
  const asset = new URL(assetUrl);
  if (asset.origin !== new URL(pageUrl).origin || asset.search) return null;
  const segments = asset.pathname.split("/").filter(Boolean).map((segment) => {
    let decoded = segment;
    try {
      decoded = decodeURIComponent(segment);
    } catch {
      // Keep the raw segment.
    }
    return decoded.replace(/[^a-zA-Z0-9._@~+-]/g, "-").slice(0, 120);
  });
  const last = segments[segments.length - 1];
  if (!last || !posix.extname(last) || segments.some((s) => s === "." || s === "..")) return null;
  // Next.js serves /_next itself; files placed there would collide with the generated app.
  if (segments[0] === "_next") return null;
  return `/${segments.join("/")}`;
}

/**
 * Directory string literals in JS that look like asset folders, e.g. "assets/audio/", including
 * ones written after a base-path placeholder: `${base}/assets/audio/`.
 */
export function extractAssetDirLiterals(js: string): string[] {
  const re = /(?:["'`]|\$\{[^}`]*\}\/)((?:\.{0,2}\/)?(?:[\w-]+\/){1,5})["'`]/g;
  const found = new Set<string>();
  for (const m of js.matchAll(re)) {
    const dir = m[1]!;
    if (/asset|audio|sound|model|geometr|mesh|texture|image|media|static|draco|basis|libs?\//i.test(dir)) {
      found.add(dir);
    }
    if (found.size >= 30) break;
  }
  return [...found];
}

function extensionOf(value: string): string {
  return posix.extname(value.split(/[?#]/)[0] ?? "").toLowerCase();
}

/**
 * Turns the asset strings found in JS into lists of URLs to try, best guess first. A bare name such
 * as "igloo.drc" is tried in the folders the page really loaded that file type from, then in asset
 * folders named in the code, then at the site root. References the page already loaded are dropped.
 */
export function buildReferenceCandidates(
  references: Iterable<string>,
  observedUrls: Iterable<string>,
  dirLiterals: Iterable<string>,
  pageUrl: string,
): string[][] {
  const observed = [...observedUrls];
  const dirsByExt = new Map<string, Set<string>>();
  for (const url of observed) {
    const ext = extensionOf(url);
    const dir = url.split(/[?#]/)[0]!.replace(/[^/]*$/, "");
    if (!dirsByExt.has(ext)) dirsByExt.set(ext, new Set());
    dirsByExt.get(ext)!.add(dir);
  }
  const literals = [...dirLiterals];
  const resolve = (path: string, base: string): string | null => {
    try {
      return new URL(path, base).toString();
    } catch {
      return null;
    }
  };

  const groups: string[][] = [];
  for (const ref of new Set(references)) {
    if (groups.length >= MAX_REFERENCES) break;
    if (hasUnfilledTemplate(ref)) continue;
    // Full and root-absolute URLs are unambiguous.
    if (/^(?:[a-z]+:)?\/\//i.test(ref) || ref.startsWith("/")) {
      const url = resolve(ref, pageUrl);
      if (url && !observed.includes(url)) groups.push([url]);
      continue;
    }
    const bare = ref.replace(/^(?:\.{1,2}\/)+/, "");
    if (observed.some((u) => (u.split(/[?#]/)[0] ?? "").endsWith(`/${bare}`))) continue;

    const candidates = new Set<string>();
    const add = (url: string | null) => {
      if (url && candidates.size < MAX_CANDIDATES_PER_REFERENCE - 1) candidates.add(url);
    };
    for (const dir of dirsByExt.get(extensionOf(ref)) ?? []) {
      add(resolve(bare, dir));
      // "igloo/cage.drc" may belong beside a folder rather than inside the one we saw.
      if (bare.includes("/")) add(resolve(`../${bare}`, dir));
    }
    for (const literal of literals) add(resolve(literal + bare, pageUrl));
    const fallback = resolve(ref, pageUrl);
    if (fallback) candidates.add(fallback);
    if (candidates.size > 0) groups.push([...candidates]);
  }
  return groups;
}
