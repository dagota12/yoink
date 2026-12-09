import { readdir, readFile, writeFile } from "node:fs/promises";
import { join, relative } from "node:path";
import JSZip from "jszip";

const EXCLUDED_DIRS = new Set(["node_modules", ".next", ".git", ".turbo"]);
const EXCLUDED_REL_PREFIXES = ["yoink/reports/visual-diff"];

async function collectFiles(rootDir: string, currentDir: string, out: string[]): Promise<void> {
  const entries = await readdir(currentDir, { withFileTypes: true });
  entries.sort((a, b) => a.name.localeCompare(b.name));

  for (const entry of entries) {
    if (EXCLUDED_DIRS.has(entry.name)) continue;
    const fullPath = join(currentDir, entry.name);
    const rel = relative(rootDir, fullPath).replace(/\\/g, "/");
    if (EXCLUDED_REL_PREFIXES.some((prefix) => rel === prefix || rel.startsWith(`${prefix}/`))) {
      continue;
    }
    if (entry.isDirectory()) {
      await collectFiles(rootDir, fullPath, out);
    } else if (entry.isFile()) {
      out.push(rel);
    }
  }
}

export async function packageProjectZip(
  projectDir: string,
  zipOutputPath: string,
): Promise<{ zipPath: string; fileCount: number; sizeBytes: number }> {
  const files: string[] = [];
  await collectFiles(projectDir, projectDir, files);

  const zip = new JSZip();
  for (const relPath of files) {
    const data = await readFile(join(projectDir, relPath));
    zip.file(relPath.replace(/\\/g, "/"), data);
  }

  const buffer = await zip.generateAsync({
    type: "nodebuffer",
    compression: "DEFLATE",
    compressionOptions: { level: 6 },
  });

  await writeFile(zipOutputPath, buffer);
  return {
    zipPath: zipOutputPath,
    fileCount: files.length,
    sizeBytes: buffer.byteLength,
  };
}
