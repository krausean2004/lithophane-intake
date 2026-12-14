/**
 * Single-source-of-truth registry for the 9 curated, print-safe bold caption fonts.
 * Preserves legacy font IDs ("serif", "sans", "script") for backward compatibility.
 */

export const DEFAULT_CAPTION_FONT_ID = 'serif';

export const CAPTION_FONT_CATEGORIES = Object.freeze([
  Object.freeze({ id: 'all', label: 'All (9)' }),
  Object.freeze({ id: 'classic', label: 'Classic' }),
  Object.freeze({ id: 'modern', label: 'Modern' }),
  Object.freeze({ id: 'handwritten', label: 'Handwritten' }),
]);

export const CAPTION_FONTS = Object.freeze([
  Object.freeze({
    id: 'serif',
    label: 'Classic Serif',
    category: 'classic',
    family: '"Playfair Display", Georgia, serif',
    weight: 700,
    scaleFactor: 1.0,
    yOffsetRatio: 0.0,
    letterSpacingEm: 0.02,
  }),
  Object.freeze({
    id: 'engraved',
    label: 'Heirloom',
    category: 'classic',
    family: '"Cinzel", Georgia, serif',
    weight: 700,
    scaleFactor: 0.92,
    yOffsetRatio: 0.02,
    letterSpacingEm: 0.06,
  }),
  Object.freeze({
    id: 'editorial',
    label: 'Warm Book',
    category: 'classic',
    family: '"Lora", Georgia, serif',
    weight: 700,
    scaleFactor: 0.98,
    yOffsetRatio: 0.0,
    letterSpacingEm: 0.01,
  }),
  Object.freeze({
    id: 'sans',
    label: 'Modern Clean',
    category: 'modern',
    family: '"Inter", system-ui, sans-serif',
    weight: 700,
    scaleFactor: 0.95,
    yOffsetRatio: 0.0,
    letterSpacingEm: 0.02,
  }),
  Object.freeze({
    id: 'geometric',
    label: 'Gallery Caps',
    category: 'modern',
    family: '"Montserrat", system-ui, sans-serif',
    weight: 700,
    scaleFactor: 0.93,
    yOffsetRatio: 0.0,
    letterSpacingEm: 0.05,
  }),
  Object.freeze({
    id: 'rounded',
    label: 'Gentle Round',
    category: 'modern',
    family: '"Nunito", system-ui, sans-serif',
    weight: 800,
    scaleFactor: 1.0,
    yOffsetRatio: 0.01,
    letterSpacingEm: 0.01,
  }),
  Object.freeze({
    id: 'script',
    label: 'Warm Script',
    category: 'handwritten',
    family: '"Caveat", cursive',
    weight: 700,
    scaleFactor: 1.24,
    yOffsetRatio: 0.02,
    letterSpacingEm: 0.01,
  }),
  Object.freeze({
    id: 'romantic',
    label: 'Celebration Script',
    category: 'handwritten',
    family: '"Dancing Script", cursive',
    weight: 700,
    scaleFactor: 1.16,
    yOffsetRatio: 0.02,
    letterSpacingEm: 0.0,
  }),
  Object.freeze({
    id: 'brush',
    label: 'Cozy Brush',
    category: 'handwritten',
    family: '"Pacifico", cursive',
    weight: 400,
    scaleFactor: 1.02,
    yOffsetRatio: -0.02,
    letterSpacingEm: 0.01,
  }),
]);

export const CAPTION_FONT_IDS = Object.freeze(CAPTION_FONTS.map((font) => font.id));

const CAPTION_FONTS_BY_ID = Object.freeze(
  Object.fromEntries(CAPTION_FONTS.map((font) => [font.id, font]))
);

/**
 * Look up a caption font entry by `fontId`, falling back cleanly to `"serif"` for unknown IDs.
 *
 * @param {string | null | undefined} fontId
 */
export function getCaptionFontById(fontId) {
  if (typeof fontId === 'string' && Object.prototype.hasOwnProperty.call(CAPTION_FONTS_BY_ID, fontId)) {
    return CAPTION_FONTS_BY_ID[fontId];
  }
  return CAPTION_FONTS_BY_ID[DEFAULT_CAPTION_FONT_ID];
}

function getPrimaryFamilyName(familyStack) {
  const first = String(familyStack || '')
    .split(',')[0]
    .trim();
  return first.replace(/^["']|["']$/g, '');
}

/**
 * Request that the browser download and activate the font face for `fontId` via `document.fonts.load()`.
 * Always resolves cleanly (never throws or rejects if offline or in non-DOM environments).
 *
 * @param {string} fontId
 * @returns {Promise<boolean>}
 */
export async function ensureCaptionFontLoaded(fontId) {
  if (typeof document === 'undefined' || !document.fonts || typeof document.fonts.load !== 'function') {
    return false;
  }
  const font = getCaptionFontById(fontId);
  const primary = getPrimaryFamilyName(font.family);
  if (!primary) return false;
  try {
    await document.fonts.load(`${font.weight} 36px "${primary}"`);
    return true;
  } catch {
    return false;
  }
}

/**
 * Trigger parallel background loading of all 9 curated caption font faces so the visual
 * font shelf and 3D canvas render in their true typefaces immediately.
 */
export function ensureAllCaptionFontsLoaded() {
  if (typeof document === 'undefined' || !document.fonts || typeof document.fonts.load !== 'function') {
    return Promise.resolve(false);
  }
  return Promise.all(CAPTION_FONTS.map((font) => ensureCaptionFontLoaded(font.id)))
    .then(() => true)
    .catch(() => false);
}
