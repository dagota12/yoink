import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { ScriptRecord } from "../schemas/capture";
import { downloadScript } from "./dom-css";

/** Upper bound on runtime-loaded scripts we save, so a chunk-heavy site stays cheap. */
export const MAX_RUNTIME_SCRIPTS = 40;

const JS_URL_RE = /\.(?:m?js)(?:[?#]|$)/i;

/** True for a network response that is JavaScript, judged by resource type or file extension. */
export function isScriptResponse(url: string, resourceType: string): boolean {
  return resourceType === "script" || JS_URL_RE.test(url.split("#")[0] ?? url);
}

const WORKER_RE =
  /new\s+(?:Shared)?Worker\(\s*(?:new\s+URL\(\s*)?["'`]([^"'`$\s]+\.m?js(?:\?[^"'`$\s]*)?)["'`]/g;

/**
 * Worker scripts named in the code. A worker that only starts after a click (audio, say) is never
 * requested during capture, so it has to be found by reading.
 */
export function extractWorkerUrls(js: string, pageUrl: string): string[] {
  const urls = new Set<string>();
  for (const m of js.matchAll(WORKER_RE)) {
    try {
      urls.add(new URL(m[1]!, pageUrl).toString());
    } catch {
      // Ignore malformed
    }
  }
  return [...urls];
}

/**
 * Picks script URLs the page loaded at runtime that are not already saved from `<script>` tags,
 * de-duplicated and capped. Order of first appearance is kept.
 */
export function selectRuntimeScriptUrls(
  loaded: Iterable<string>,
  known: Iterable<string | null>,
  max = MAX_RUNTIME_SCRIPTS,
): string[] {
  const seen = new Set<string>();
  for (const k of known) if (k) seen.add(k);
  const picked: string[] = [];
  for (const url of loaded) {
    if (seen.has(url)) continue;
    seen.add(url);
    if (!/^https?:/i.test(url)) continue;
    picked.push(url);
    if (picked.length >= max) break;
  }
  return picked;
}

/**
 * Saves scripts the page pulled in at runtime (dynamic `import()`, code-split chunks). These never
 * appear as `<script>` tags, yet on bundler-built sites they often hold the real app code.
 * `firstIndex` continues the numbering of the already-saved `<script>` records.
 */
export async function saveRuntimeScripts(
  urls: string[],
  scriptsDir: string,
  firstIndex: number,
  allowPrivateNetwork = false,
): Promise<ScriptRecord[]> {
  const records: ScriptRecord[] = [];
  for (const [i, src] of urls.entries()) {
    const id = `script-${String(firstIndex + i).padStart(3, "0")}`;
    const filename = `${id}-runtime.js`;
    const { content, fetchError } = await downloadScript(src, allowPrivateNetwork);
    await writeFile(join(scriptsDir, filename), content, "utf8");
    records.push({
      id,
      kind: "external",
      src,
      localPath: `yoink/capture/scripts/${filename}`,
      sizeBytes: Buffer.byteLength(content, "utf8"),
      fetchError,
      runtime: true,
    });
  }
  return records;
}
