// Image helpers. Originals are never modified: a crop is stored as fractions
// (0..1) of the rotated image, and every rendering is derived from the
// original blob on demand.

// iOS Safari refuses canvases above roughly 16.7 million pixels.
const MAX_CANVAS_PIXELS = 16_000_000;

export const FULL_CROP = Object.freeze({ x: 0, y: 0, w: 1, h: 1 });

// Decode a blob into an <img>. The caller must call release() when finished.
// Browsers apply EXIF orientation automatically, so naturalWidth/Height are
// the upright dimensions.
export function loadImage(blob) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(blob);
    const img = new Image();
    img.decoding = 'async';
    img.onload = () => resolve({ img, release: () => URL.revokeObjectURL(url) });
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('This image format could not be read.'));
    };
    img.src = url;
  });
}

export function normalizeRotation(deg) {
  return ((deg % 360) + 360) % 360;
}

// Size of the image after rotation.
export function rotatedSize(img, rotation) {
  const W = img.naturalWidth;
  const H = img.naturalHeight;
  return normalizeRotation(rotation) % 180 ? { w: H, h: W } : { w: W, h: H };
}

// Convert a crop rectangle so it stays on the same part of the photo after
// the photo is rotated 90 degrees clockwise.
export function rotateCropClockwise(c) {
  return { x: 1 - (c.y + c.h), y: c.x, w: c.h, h: c.w };
}

export function isFullCrop(c) {
  const e = 0.002;
  return !c || (c.x < e && c.y < e && c.w > 1 - 2 * e && c.h > 1 - 2 * e);
}

// Pixel size of the cropped region of the rotated image.
export function croppedSize(img, crop, rotation) {
  const r = rotatedSize(img, rotation);
  const c = crop || FULL_CROP;
  return { w: Math.max(1, c.w * r.w), h: Math.max(1, c.h * r.h) };
}

// Draw the cropped, rotated region onto a new canvas no larger than
// maxW x maxH (never upscaled). Transparent areas become white.
export function renderToCanvas(img, crop, rotation, maxW, maxH) {
  const rot = normalizeRotation(rotation);
  const W = img.naturalWidth;
  const H = img.naturalHeight;
  const r = rotatedSize(img, rot);
  const c = crop || FULL_CROP;
  const cx = c.x * r.w;
  const cy = c.y * r.h;
  const cw = Math.max(1, c.w * r.w);
  const ch = Math.max(1, c.h * r.h);

  let s = Math.min(1, maxW / cw, maxH / ch);
  if (cw * s * ch * s > MAX_CANVAS_PIXELS) s = Math.sqrt(MAX_CANVAS_PIXELS / (cw * ch));
  const ow = Math.max(1, Math.round(cw * s));
  const oh = Math.max(1, Math.round(ch * s));

  const canvas = document.createElement('canvas');
  canvas.width = ow;
  canvas.height = oh;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, ow, oh);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.scale(ow / cw, oh / ch);
  ctx.translate(-cx, -cy);
  ctx.translate(r.w / 2, r.h / 2);
  ctx.rotate((rot * Math.PI) / 180);
  ctx.drawImage(img, -W / 2, -H / 2);
  return canvas;
}

export function canvasToBlob(canvas, type = 'image/jpeg', quality = 0.85) {
  return new Promise((resolve, reject) => {
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('Could not encode image.'))), type, quality);
  });
}

// Free a canvas's backing memory right away (matters on iOS).
export function releaseCanvas(canvas) {
  canvas.width = 0;
  canvas.height = 0;
}

// Make a JPEG thumbnail object URL of the cropped image for on-screen lists.
export async function makeThumbnail(blob, crop, rotation, maxSize = 1000) {
  const { img, release } = await loadImage(blob);
  try {
    const canvas = renderToCanvas(img, crop, rotation, maxSize, maxSize);
    const out = await canvasToBlob(canvas, 'image/jpeg', 0.85);
    releaseCanvas(canvas);
    return URL.createObjectURL(out);
  } finally {
    release();
  }
}
