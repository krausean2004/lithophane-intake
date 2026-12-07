/**
 * Pure Canvas & base64 preparation helpers for Spark-safe chunked Firestore staging.
 * - Full uncropped original photo: capped at 2400px longest edge (never upscaled), JPEG 0.90.
 * - Cropped preview thumbnail: uses the customer's active `slot.crop` rectangle,
 *   capped at 360px longest edge, JPEG 0.75 (for instant Lithophane Suite Inbox cards).
 * - Base64 chunking: splits full original into 500,000-character chunks (well under
 *   Firestore's 1 MiB document ceiling).
 */

export const FULL_MAX_EDGE_PX = 2400;
export const FULL_JPEG_QUALITY = 0.9;
export const THUMB_MAX_EDGE_PX = 360;
export const THUMB_JPEG_QUALITY = 0.75;
export const THUMB_FALLBACK_QUALITY = 0.55;
export const MAX_THUMB_DATA_URL_CHARS = 100_000;
export const DEFAULT_CHUNK_SIZE_CHARS = 500_000;
export const PREPARED_MIME_TYPE = 'image/jpeg';

function clampUnit(value, min, max) {
  const num = Number(value);
  if (!Number.isFinite(num)) return min;
  return Math.max(min, Math.min(max, num));
}

/**
 * Compute proportional dimensions constrained to `maxEdge` without upscaling.
 *
 * @param {number} naturalWidth
 * @param {number} naturalHeight
 * @param {number} maxEdge
 * @returns {{ width: number, height: number }}
 */
export function computeConstrainedDimensions(naturalWidth, naturalHeight, maxEdge) {
  const w = Math.max(0, Number(naturalWidth) || 0);
  const h = Math.max(0, Number(naturalHeight) || 0);
  const limit = Math.max(1, Math.round(Number(maxEdge) || FULL_MAX_EDGE_PX));

  if (w === 0 || h === 0) {
    return { width: 0, height: 0 };
  }

  const longest = Math.max(w, h);
  if (longest <= limit) {
    return { width: Math.round(w), height: Math.round(h) };
  }

  const scale = limit / longest;
  return {
    width: Math.max(1, Math.round(w * scale)),
    height: Math.max(1, Math.round(h * scale)),
  };
}

/**
 * Convert a normalized crop rectangle `{ x, y, w, h }` into clamped source pixel coordinates
 * bounded strictly within `[0, naturalWidth] × [0, naturalHeight]`.
 *
 * @param {number} naturalWidth
 * @param {number} naturalHeight
 * @param {{ x?: number, y?: number, w?: number, h?: number } | null | undefined} crop
 * @returns {{ sx: number, sy: number, sw: number, sh: number }}
 */
export function computeCropPixelRect(naturalWidth, naturalHeight, crop) {
  const nw = Math.max(1, Math.round(Number(naturalWidth) || 0));
  const nh = Math.max(1, Math.round(Number(naturalHeight) || 0));
  const nx = clampUnit(crop?.x ?? 0, 0, 0.99);
  const ny = clampUnit(crop?.y ?? 0, 0, 0.99);
  const nwFrac = clampUnit(crop?.w ?? 1, 0.01, 1 - nx);
  const nhFrac = clampUnit(crop?.h ?? 1, 0.01, 1 - ny);

  const sx = Math.max(0, Math.min(nw - 1, Math.round(nx * nw)));
  const sy = Math.max(0, Math.min(nh - 1, Math.round(ny * nh)));
  const sw = Math.max(1, Math.min(nw - sx, Math.round(nwFrac * nw)));
  const sh = Math.max(1, Math.min(nh - sy, Math.round(nhFrac * nh)));
  return { sx, sy, sw, sh };
}

/**
 * Strip an optional `data:<mime>;base64,` prefix, returning raw base64 characters.
 *
 * @param {string} dataUrlOrBase64
 * @returns {string}
 */
export function stripDataUrlPrefix(dataUrlOrBase64) {
  const value = String(dataUrlOrBase64 || '');
  if (!value.startsWith('data:')) return value;
  const commaIdx = value.indexOf(',');
  return commaIdx === -1 ? value : value.slice(commaIdx + 1);
}

/**
 * Split a string (e.g. raw JPEG base64) into ordered fixed-size chunks
 * (default `500000` characters, safely below Firestore's 1 MiB doc limit).
 *
 * @param {string} str
 * @param {number} [maxChars]
 * @returns {string[]}
 */
export function splitIntoChunks(str, maxChars = DEFAULT_CHUNK_SIZE_CHARS) {
  const text = String(str || '');
  const size = Math.floor(Number(maxChars));
  if (!Number.isFinite(size) || size <= 0) {
    throw new Error('maxChars must be a positive integer.');
  }
  if (!text) return [];

  const chunks = [];
  for (let offset = 0; offset < text.length; offset += size) {
    chunks.push(text.slice(offset, offset + size));
  }
  return chunks;
}

/**
 * Reassemble chunk strings or Firestore `{ chunkIndex, data }` documents back into the
 * original string. Validates contiguous zero-based indices when objects are supplied.
 *
 * @param {Array<string | { chunkIndex: number, data: string }>} chunks
 * @returns {string}
 */
export function reassembleChunks(chunks) {
  if (!Array.isArray(chunks) || chunks.length === 0) return '';

  if (typeof chunks[0] === 'string') {
    return chunks.join('');
  }

  const sorted = [...chunks].sort((a, b) => a.chunkIndex - b.chunkIndex);
  for (let i = 0; i < sorted.length; i += 1) {
    if (sorted[i]?.chunkIndex !== i) {
      throw new Error(`Missing or out-of-sequence photo chunk at index ${i}.`);
    }
  }
  return sorted.map((entry) => String(entry.data || '')).join('');
}

/** Backwards-compatible aliases for base64 chunking helpers. */
export const splitBase64IntoChunks = splitIntoChunks;
export const reassembleBase64Chunks = reassembleChunks;

/**
 * Reassemble chunks directly into an `<img src>`-ready data URL.
 *
 * @param {Array<string | { chunkIndex: number, data: string }>} chunks
 * @param {string} [mimeType]
 * @returns {string}
 */
export function reassemblePhotoDataUrl(chunks, mimeType = PREPARED_MIME_TYPE) {
  const joined = reassembleChunks(chunks);
  if (!joined) return '';
  return joined.startsWith('data:') ? joined : `data:${mimeType};base64,${joined}`;
}

function readFileAsDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('Could not read the selected photo file.'));
    reader.readAsDataURL(file);
  });
}

function loadImageElement(src) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Could not decode the selected photo.'));
    img.src = src;
  });
}

function renderRegionToJpegDataUrl(image, srcRect, dstWidth, dstHeight, quality) {
  const canvas = document.createElement('canvas');
  canvas.width = dstWidth;
  canvas.height = dstHeight;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Browser canvas is unavailable for photo preparation.');
  }
  // Fill bright white behind transparent PNGs so backlit backgrounds stay luminous.
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, dstWidth, dstHeight);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(
    image,
    srcRect.sx,
    srcRect.sy,
    srcRect.sw,
    srcRect.sh,
    0,
    0,
    dstWidth,
    dstHeight
  );
  return canvas.toDataURL(PREPARED_MIME_TYPE, quality);
}

/**
 * Prepare an uploaded customer photo slot for Spark-safe Firestore staging:
 * 1. Encodes the **full uncropped original** up to 2400px longest edge (never upscaled) as JPEG 0.90.
 * 2. Encodes a **cropped preview thumbnail** (360px max edge, JPEG 0.75) matching `slot.crop`
 *    so Lithophane Suite's Inbox shows the buyer's exact framed keepsake immediately.
 * 3. Splits the full image base64 payload into 500,000-char chunks.
 *
 * @param {object} slot
 * @param {'lamp-1' | 'lamp-2' | 'frame-1'} [productId]
 * @param {'portrait' | 'landscape'} [orientation]
 * @param {{
 *   slotIndex?: number,
 *   fullMaxEdge?: number,
 *   fullQuality?: number,
 *   thumbMaxEdge?: number,
 *   thumbQuality?: number,
 *   chunkSizeChars?: number,
 * }} [options]
 */
export async function preparePhotoForStaging(
  slot,
  productId = 'lamp-1',
  orientation = 'portrait',
  options = {}
) {
  const {
    slotIndex = Number(slot?.index) || 0,
    fullMaxEdge = FULL_MAX_EDGE_PX,
    fullQuality = FULL_JPEG_QUALITY,
    thumbMaxEdge = THUMB_MAX_EDGE_PX,
    thumbQuality = THUMB_JPEG_QUALITY,
    chunkSizeChars = DEFAULT_CHUNK_SIZE_CHARS,
  } = options;

  let image = null;
  if (slot?.image && (slot.image.naturalWidth > 0 || slot.image.width > 0)) {
    image = slot.image;
  } else {
    let sourceDataUrl = slot?.dataUrl || slot?.objectUrl || '';
    if (!sourceDataUrl && slot?.file) {
      sourceDataUrl = await readFileAsDataUrl(slot.file);
    }
    if (!sourceDataUrl) {
      throw new Error(`Photo ${slotIndex + 1} is missing. Please go back and add your photo.`);
    }
    image = await loadImageElement(sourceDataUrl);
  }

  const naturalWidth = Math.max(0, Math.round(image.naturalWidth || image.width || 0));
  const naturalHeight = Math.max(0, Math.round(image.naturalHeight || image.height || 0));
  if (!naturalWidth || !naturalHeight) {
    throw new Error(`Photo ${slotIndex + 1} could not be measured. Please choose another image.`);
  }

  // 1. Full uncropped original (<= 2400px longest edge, never upscaled, JPEG 0.90)
  const fullDims = computeConstrainedDimensions(naturalWidth, naturalHeight, fullMaxEdge);
  const fullDataUrl = renderRegionToJpegDataUrl(
    image,
    { sx: 0, sy: 0, sw: naturalWidth, sh: naturalHeight },
    fullDims.width,
    fullDims.height,
    fullQuality
  );
  const fullBase64 = stripDataUrlPrefix(fullDataUrl);
  const chunks = splitIntoChunks(fullBase64, chunkSizeChars);

  // 2. Cropped preview thumbnail (<= 360px longest edge, JPEG 0.75) using active `slot.crop`
  const cropRect = computeCropPixelRect(naturalWidth, naturalHeight, slot?.crop);
  const thumbDims = computeConstrainedDimensions(cropRect.sw, cropRect.sh, thumbMaxEdge);
  let thumbnailDataUrl = renderRegionToJpegDataUrl(
    image,
    cropRect,
    thumbDims.width,
    thumbDims.height,
    thumbQuality
  );
  if (thumbnailDataUrl.length > MAX_THUMB_DATA_URL_CHARS) {
    thumbnailDataUrl = renderRegionToJpegDataUrl(
      image,
      cropRect,
      thumbDims.width,
      thumbDims.height,
      THUMB_FALLBACK_QUALITY
    );
  }

  const rawName = slot?.file?.name || slot?.filename || `photo-${slotIndex + 1}.jpg`;
  const filename = String(rawName).trim().slice(0, 160) || `photo-${slotIndex + 1}.jpg`;

  return {
    productId,
    orientation,
    filename,
    naturalWidth,
    naturalHeight,
    preparedWidth: fullDims.width,
    preparedHeight: fullDims.height,
    thumbnailWidth: thumbDims.width,
    thumbnailHeight: thumbDims.height,
    thumbnailDataUrl,
    chunks,
    chunkCount: chunks.length,
  };
}

/** Backwards-compatible wrapper accepting `(slot, options)`. */
export async function preparePhotoForUpload(slot, options = {}) {
  return preparePhotoForStaging(slot, options.productId, options.orientation, options);
}
