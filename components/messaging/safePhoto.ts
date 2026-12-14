'use client';

/**
 * compressImage (lib/messaging/media) with one more check: never send a photo
 * that came out of the canvas blank.
 *
 * Why (T21, 13 Dec 2026: a photo above "check this out" showed as a solid black
 * bar). compressImage redraws the photo on a canvas and re-encodes it. On iOS
 * Safari a canvas silently draws NOTHING once the page's total canvas memory
 * runs out (compressImage never releases its canvases), and Safari cannot
 * encode WebP, so the empty canvas goes out as JPEG — and an empty canvas
 * encoded as JPEG is solid black. The result is smaller than the original, so
 * it was the one uploaded. Transparent PNGs go black the same way on Safari.
 *
 * This samples the compressed copy on a tiny canvas; if it is uniformly black
 * or fully transparent while the original is not, the original is sent
 * instead. The real fix belongs in lib/messaging/media.ts (fill white before
 * drawing, release the canvas): see the messaging report of 13 Dec 2026.
 */

import { compressImage } from '@/lib/messaging/media';

const SAMPLE = 16;

/** Mean brightness and max alpha of a 16×16 sample, or null if it cannot be read. */
async function sample(blob: Blob): Promise<{ bright: number; alpha: number } | null> {
  if (typeof createImageBitmap !== 'function' || typeof document === 'undefined') return null;
  let bmp: ImageBitmap | null = null;
  const canvas = document.createElement('canvas');
  try {
    bmp = await createImageBitmap(blob);
    canvas.width = SAMPLE;
    canvas.height = SAMPLE;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) return null;
    ctx.drawImage(bmp, 0, 0, SAMPLE, SAMPLE);
    const { data } = ctx.getImageData(0, 0, SAMPLE, SAMPLE);
    let sum = 0;
    let alpha = 0;
    for (let i = 0; i < data.length; i += 4) {
      sum += data[i] + data[i + 1] + data[i + 2];
      if (data[i + 3] > alpha) alpha = data[i + 3];
    }
    return { bright: sum / ((data.length / 4) * 3), alpha };
  } catch {
    return null;
  } finally {
    bmp?.close();
    // Hand the canvas memory back at once (the very thing that runs out on iOS).
    canvas.width = 0;
    canvas.height = 0;
  }
}

function blank(s: { bright: number; alpha: number }) {
  return s.alpha === 0 || s.bright < 3;
}

export async function compressPhotoSafely(file: File): Promise<File> {
  const out = await compressImage(file);
  if (out === file) return file;
  const after = await sample(out);
  if (!after || !blank(after)) return out;
  const before = await sample(file);
  // A genuinely black photo stays compressed; a blanked one falls back.
  if (before && blank(before)) return out;
  return file;
}
