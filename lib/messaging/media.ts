'use client';

/**
 * Shrinking files before they are uploaded to a chat (no dependencies: the
 * browser's own canvas and MediaRecorder).
 *
 * Photos: scaled down to at most 1600 px wide and re-encoded as WebP at 80%
 * (JPEG at 80% where the browser cannot encode WebP, e.g. older Safari). If the
 * result is not smaller, the original is kept. GIFs are left alone (they may
 * be animated); HEIC is left alone where the browser cannot decode it.
 *
 * Voice notes: Opus at ~24 kbps (audio/webm;codecs=opus, or Ogg), falling back
 * to AAC in MP4 on Safari, which has no Opus recorder. The blob is labelled
 * with the type the recorder ACTUALLY produced, never a hard-coded one. Notes
 * stop by themselves at VOICE_NOTE_MAX_SECONDS.
 */

export const IMAGE_MAX_WIDTH = 1600;
export const IMAGE_QUALITY = 0.8;
export const VOICE_BITS_PER_SECOND = 24_000;
export const VOICE_NOTE_MAX_SECONDS = 120;

function canvasToBlob(canvas: HTMLCanvasElement, type: string, quality: number): Promise<Blob | null> {
  return new Promise((resolve) => canvas.toBlob((b) => resolve(b), type, quality));
}

async function decode(file: Blob): Promise<{ draw: (ctx: CanvasRenderingContext2D, w: number, h: number) => void; width: number; height: number; close: () => void } | null> {
  if (typeof createImageBitmap === 'function') {
    try {
      const bmp = await createImageBitmap(file);
      return {
        width: bmp.width,
        height: bmp.height,
        draw: (ctx, w, h) => ctx.drawImage(bmp, 0, 0, w, h),
        close: () => bmp.close(),
      };
    } catch {
      // fall through to <img>
    }
  }
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('decode'));
      el.src = url;
    });
    return {
      width: img.naturalWidth,
      height: img.naturalHeight,
      draw: (ctx, w, h) => ctx.drawImage(img, 0, 0, w, h),
      close: () => URL.revokeObjectURL(url),
    };
  } catch {
    URL.revokeObjectURL(url);
    return null;
  }
}

/** A smaller copy of a photo for upload, or the original when that is not possible or not smaller. */
export async function compressImage(file: File): Promise<File> {
  const type = file.type.toLowerCase();
  if (!type.startsWith('image/') || type === 'image/gif' || typeof document === 'undefined') return file;

  const img = await decode(file);
  if (!img || !img.width || !img.height) return file;
  let canvas: HTMLCanvasElement | null = null;
  try {
    const scale = Math.min(1, IMAGE_MAX_WIDTH / img.width);
    const w = Math.max(1, Math.round(img.width * scale));
    const h = Math.max(1, Math.round(img.height * scale));
    canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');
    if (!ctx) return file;
    // JPEG has no alpha: without a white ground, transparent pixels encode as black.
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, w, h);
    img.draw(ctx, w, h);

    let blob = await canvasToBlob(canvas, 'image/webp', IMAGE_QUALITY);
    // A browser that cannot encode WebP hands back PNG: use JPEG instead.
    if (!blob || blob.type !== 'image/webp') blob = await canvasToBlob(canvas, 'image/jpeg', IMAGE_QUALITY);
    if (!blob || (blob.size >= file.size && type !== 'image/heic' && type !== 'image/heif')) return file;

    const ext = blob.type === 'image/webp' ? 'webp' : 'jpg';
    const base = file.name.replace(/\.[^.]+$/, '') || 'photo';
    return new File([blob], `${base}.${ext}`, { type: blob.type, lastModified: Date.now() });
  } catch {
    return file;
  } finally {
    img.close();
    // iOS Safari never reclaims canvas memory on its own; once it runs out, canvases draw nothing (a black upload).
    if (canvas) canvas.width = canvas.height = 0;
  }
}

const VOICE_TYPES = ['audio/webm;codecs=opus', 'audio/ogg;codecs=opus', 'audio/mp4;codecs=mp4a.40.2', 'audio/mp4', 'audio/webm'];

/** The best voice-note format this browser can record, or undefined for its default. */
export function pickVoiceMimeType(): string | undefined {
  if (typeof MediaRecorder === 'undefined' || typeof MediaRecorder.isTypeSupported !== 'function') return undefined;
  return VOICE_TYPES.find((t) => {
    try {
      return MediaRecorder.isTypeSupported(t);
    } catch {
      return false;
    }
  });
}

/** A MediaRecorder for a voice note: Opus ~24 kbps where possible. */
export function createVoiceRecorder(stream: MediaStream): MediaRecorder {
  const mimeType = pickVoiceMimeType();
  try {
    return new MediaRecorder(stream, {
      ...(mimeType ? { mimeType } : {}),
      audioBitsPerSecond: VOICE_BITS_PER_SECOND,
    });
  } catch {
    return new MediaRecorder(stream);
  }
}

/** The finished note, labelled with what the recorder really produced. */
export function voiceBlob(chunks: Blob[], recorder: MediaRecorder | null): Blob {
  const type = recorder?.mimeType || chunks[0]?.type || 'audio/webm';
  return new Blob(chunks, { type });
}

export function formatVoiceSeconds(s: number): string {
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}
