import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import pixelmatch from "pixelmatch";
import sharp from "sharp";

export interface ImageDiffResult {
  width: number;
  height: number;
  mismatchPixels: number;
  totalPixels: number;
  similarityPercent: number;
}

/**
 * Compares two PNG images, padding the smaller one to a common canvas if heights differ,
 * and writes a pixel-difference image and a semi-transparent overlay image.
 */
export async function comparePngImages(
  originalPath: string,
  reconstructedPath: string,
  diffOutputPath: string,
  overlayOutputPath: string,
): Promise<ImageDiffResult> {
  const [origBuf, reconBuf] = await Promise.all([
    readFile(originalPath),
    readFile(reconstructedPath),
  ]);

  const origMeta = await sharp(origBuf).metadata();
  const reconMeta = await sharp(reconBuf).metadata();

  const width = Math.max(origMeta.width ?? 1, reconMeta.width ?? 1);
  const height = Math.max(origMeta.height ?? 1, reconMeta.height ?? 1);

  const normalize = async (buf: Buffer) =>
    sharp(buf)
      .resize(width, height, {
        fit: "contain",
        position: "left top",
        background: { r: 255, g: 255, b: 255, alpha: 1 },
      })
      .ensureAlpha()
      .raw()
      .toBuffer();

  const [img1, img2] = await Promise.all([normalize(origBuf), normalize(reconBuf)]);
  const diffRaw = Buffer.alloc(width * height * 4);

  const mismatchPixels = pixelmatch(img1, img2, diffRaw, width, height, {
    threshold: 0.1,
    includeAA: false,
  });

  const totalPixels = width * height;
  const similarityPercent = Number(
    (((totalPixels - mismatchPixels) / totalPixels) * 100).toFixed(2),
  );

  await mkdir(dirname(diffOutputPath), { recursive: true });
  await mkdir(dirname(overlayOutputPath), { recursive: true });

  await sharp(diffRaw, { raw: { width, height, channels: 4 } })
    .png()
    .toFile(diffOutputPath);

  // Create overlay: 50% reconstructed over original
  const reconPng = await sharp(img2, { raw: { width, height, channels: 4 } })
    .png()
    .toBuffer();

  const origPng = await sharp(img1, { raw: { width, height, channels: 4 } })
    .png()
    .toBuffer();

  await sharp(origPng)
    .composite([{ input: reconPng, blend: "difference" }])
    .png()
    .toFile(overlayOutputPath);

  // Ensure files exist even if sharp composite is fast
  await writeFile(diffOutputPath, await readFile(diffOutputPath));

  return {
    width,
    height,
    mismatchPixels,
    totalPixels,
    similarityPercent,
  };
}
