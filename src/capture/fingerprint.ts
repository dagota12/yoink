import type { LibraryFingerprint } from "../schemas/capture";

/** Version markers popular libraries leave on `window`. Serialized into the page, so keep it self-contained. */
export function readLibraryGlobals(): Record<string, string> {
  const w = window as any;
  const found: Record<string, string> = {};
  const put = (name: string, value: unknown) => {
    if (typeof value === "string" || typeof value === "number") found[name] = String(value);
  };
  put("three", w.__THREE__);
  put("gsap", w.gsap?.version ?? w.gsapVersions?.[0]);
  put("lenis", w.lenisVersion);
  put("jquery", w.jQuery?.fn?.jquery);
  put("next", w.next?.version);
  put("pixi.js", w.PIXI?.VERSION);
  put("swiper", w.Swiper?.version);
  put("lottie", w.lottie?.version);
  return found;
}

/** Signatures that survive minification. A capture group, when present, is the version. */
const BUNDLE_SIGNATURES: Array<[string, RegExp]> = [
  ["three", /__THREE__\s*=\s*["'](\d+(?:dev)?)["']/],
  ["cannon", /github\.com\/schteppe\/cannon\.js|\bcannon-es\b/i],
  ["ScrollTrigger", /\bScrollTrigger\b/],
  ["locomotive-scroll", /\blocomotive-scroll\b/i],
  ["barba", /@barba\/core|data-barba/],
];

export function libraryNote(name: string, version: string | null): string | null {
  if (name !== "three" || !version) return null;
  const rev = parseInt(version, 10);
  if (!Number.isFinite(rev)) return null;
  const changes: string[] = [];
  if (rev < 152) changes.push("colour management (changed in r152)");
  if (rev < 155) changes.push("light intensity units (changed in r155)");
  const why = changes.length > 0 ? ` Newer releases differ in ${changes.join(" and ")}.` : "";
  return `Install three@0.${rev} exactly when reusing the captured shaders and scene code.${why}`;
}

export function fingerprintLibraries(
  globals: Record<string, string>,
  scripts: string[],
): LibraryFingerprint[] {
  const found = new Map<string, LibraryFingerprint>();
  const add = (name: string, version: string | null, source: "runtime" | "bundle") => {
    const existing = found.get(name);
    if (existing && (existing.version || !version)) return;
    found.set(name, { name, version, source, note: libraryNote(name, version) });
  };

  for (const [name, version] of Object.entries(globals)) add(name, version, "runtime");
  for (const js of scripts) {
    for (const [name, re] of BUNDLE_SIGNATURES) {
      const m = re.exec(js);
      if (m) add(name, m[1] ?? null, "bundle");
    }
  }
  return [...found.values()].sort((a, b) => a.name.localeCompare(b.name));
}
