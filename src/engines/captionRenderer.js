import {
  CAPTION_FONTS,
  CAPTION_FONT_IDS,
  DEFAULT_CAPTION_FONT_ID,
  ensureAllCaptionFontsLoaded,
  ensureCaptionFontLoaded,
  getCaptionFontById,
} from '../config/captionFonts.js';

/**
 * Pure, reusable backlit caption strip specification and 2D canvas renderer.
 * Draws grayscale-luminance strips BEFORE the Beer-Lambert 4000K LUT pass so lettering,
 * strip glow, vertical taper, and inner-bezel contact shadows share calibrated 4000K optics.
 */

export const FLAT_CAPTION_HEIGHT_MM = 15;
export const CYL_CAPTION_HEIGHT_MM = 16;

export {
  CAPTION_FONTS,
  CAPTION_FONT_IDS,
  DEFAULT_CAPTION_FONT_ID,
  ensureAllCaptionFontsLoaded,
  ensureCaptionFontLoaded,
  getCaptionFontById,
};

export const CAPTION_STYLE_IDS = Object.freeze(['light-band', 'dark-band']);

export const CAPTION_STYLES = Object.freeze({
  'light-band': Object.freeze({
    id: 'light-band',
    label: 'Glowing Band',
    bgHex: '#F2F2F2', // luma 242 -> bright glowing ivory after Beer-Lambert LUT
    textHex: '#1E1E1E', // luma 30 -> deep rich dark lettering
    dividerHex: '#B8B8B8', // luma 184 -> delicate hairline top rule
  }),
  'dark-band': Object.freeze({
    id: 'dark-band',
    label: 'Dark Band',
    bgHex: '#242424', // luma 36 -> rich dark backlit strip
    textHex: '#F6F6F6', // luma 246 -> crisp glowing ivory lettering
    dividerHex: '#5A5A5A', // luma 90 -> delicate hairline top rule
  }),
});

export const CAPTION_SPEC = Object.freeze({
  FLAT_CAPTION_HEIGHT_MM,
  CYL_CAPTION_HEIGHT_MM,
  MAX_CHARS: 35,
  BASE_HEIGHT_RATIO: 0.56, // multiplied by font.scaleFactor before width auto-fit
  MAX_HEIGHT_RATIO: 0.84, // vertical headroom cap so generous scripts never clip ascenders
  HORIZONTAL_MARGIN_RATIO: 0.08, // 8% padding each side -> 84% max text span
  MIN_HORIZONTAL_MARGIN_PX: 10,
  MIN_FONT_SIZE_RATIO: 0.2,
  MIN_FONT_SIZE_PX: 10,
  DIVIDER_HEIGHT_RATIO: 0.025,
  DIVIDER_MIN_PX: 1,
  DIVIDER_MAX_PX: 3,
  DEFAULT_FONT_ID: DEFAULT_CAPTION_FONT_ID,
  DEFAULT_STYLE: 'light-band',
  FONTS: CAPTION_FONTS,
  STYLES: CAPTION_STYLES,
});

function clampNum(value, min, max) {
  const n = Number(value);
  if (!Number.isFinite(n)) return min;
  return Math.max(min, Math.min(max, n));
}

function normDeg(deg) {
  let a = Number(deg) || 0;
  a = ((((a + 180) % 360) + 360) % 360) - 180;
  if (a === -180) return 180;
  return Object.is(a, -0) ? 0 : a;
}

/** Create the default collapsed caption state object. */
export function createDefaultCaption() {
  return {
    enabled: false,
    text: '',
    fontId: CAPTION_SPEC.DEFAULT_FONT_ID,
    style: CAPTION_SPEC.DEFAULT_STYLE,
  };
}

/**
 * Sanitize caption fields while preserving spaces mid-sentence during live typing.
 * Newlines are flattened to single spaces and total length is capped at 35 characters.
 */
export function normalizeCaptionState(raw) {
  const src = raw && typeof raw === 'object' ? raw : {};
  const text = String(src.text ?? '')
    .replace(/[\r\n]+/g, ' ')
    .slice(0, CAPTION_SPEC.MAX_CHARS);
  const fontId = CAPTION_FONT_IDS.includes(src.fontId) ? src.fontId : CAPTION_SPEC.DEFAULT_FONT_ID;
  const style = CAPTION_STYLE_IDS.includes(src.style) ? src.style : CAPTION_SPEC.DEFAULT_STYLE;
  return {
    enabled: Boolean(src.enabled),
    text,
    fontId,
    style,
  };
}

/** Return the trimmed single-line caption text rendered on the keepsake & stored on submit. */
export function getCaptionDisplayText(caption) {
  return String(caption?.text ?? '')
    .replace(/[\r\n]+/g, ' ')
    .trim()
    .slice(0, CAPTION_SPEC.MAX_CHARS);
}

/** Returns true whenever the caption toggle is switched ON (reserves space in cropper & wrap framing). */
export function isCaptionReserved(caption) {
  return Boolean(caption?.enabled);
}

/** Returns true only when caption is enabled AND has non-whitespace text to render. */
export function isCaptionActive(caption) {
  return Boolean(caption?.enabled && getCaptionDisplayText(caption).length > 0);
}

/** Shared physical caption strip height in mm for a given product ID. */
export function getCaptionStripHeightMm(productId) {
  return productId === 'frame-1' ? FLAT_CAPTION_HEIGHT_MM : CYL_CAPTION_HEIGHT_MM;
}

/** Look up validated font descriptor for a caption `fontId` (alias of `getCaptionFontById`). */
export function getCaptionFontSpec(fontId) {
  return getCaptionFontById(fontId);
}

/** Look up validated band luminance descriptor for a caption `style`. */
export function getCaptionStyleSpec(style) {
  return CAPTION_STYLES[style] || CAPTION_STYLES[CAPTION_SPEC.DEFAULT_STYLE];
}

/**
 * Compute the angular center and span (degrees) for the glowing caption strip on `lamp-2`:
 * - `"front"` mode: spans continuously from the outer left edge to the outer right edge
 *   across both front photos (including the center divider gap).
 * - `"opposite"` or `"custom"` mode: spans directly beneath Photo 1 at its angle and wrap width.
 */
export function getLamp2CaptionArc(slot0, slot1, cyl2Mode, span0Deg, span1Deg) {
  const a0 = normDeg(slot0?.angleDeg ?? -58);
  const w0 = clampNum(span0Deg, 10, 360);
  if (cyl2Mode !== 'front') {
    return { centerDeg: a0, spanDeg: w0 };
  }
  const a1 = normDeg(slot1?.angleDeg ?? 58);
  const w1 = clampNum(span1Deg, 10, 360);
  const leftEdge = Math.min(a0 - w0 / 2, a1 - w1 / 2);
  const rightEdge = Math.max(a0 + w0 / 2, a1 + w1 / 2);
  return {
    centerDeg: normDeg((leftEdge + rightEdge) / 2),
    spanDeg: clampNum(rightEdge - leftEdge, 10, 360),
  };
}

/** Build a CSS canvas `font` shorthand string for the given font descriptor and pixel size. */
export function buildCaptionCanvasFont(fontSpec, sizePx) {
  return `${fontSpec.weight} ${Number(sizePx).toFixed(2)}px ${fontSpec.family}`;
}

/**
 * Apply `letterSpacingEm` natively to a 2D canvas context when `ctx.letterSpacing` is supported,
 * preserving connected cursive brush strokes (`Dancing Script`, `Pacifico`).
 * Returns fallback per-character extra tracking px for environments without `ctx.letterSpacing`.
 */
export function applyCanvasLetterSpacing(ctx, fontSize, letterSpacingEm) {
  const em = Number(letterSpacingEm) || 0;
  const trackPx = Math.max(0, Number(fontSize) * em);
  if (ctx && 'letterSpacing' in ctx) {
    ctx.letterSpacing = `${trackPx.toFixed(2)}px`;
    return 0;
  }
  return trackPx;
}

/**
 * Auto-scale a bold print-safe font size using `fontSpec.scaleFactor` and `fontSpec.letterSpacingEm`
 * so `text` fits neatly on one horizontal line inside `rectW × availH` with generous left/right
 * horizontal margin (`max(10px, 8% of rectW)`).
 */
export function fitCaptionFontSize(ctx, text, rectW, availH, fontSpec) {
  const padX = Math.max(
    CAPTION_SPEC.MIN_HORIZONTAL_MARGIN_PX,
    rectW * CAPTION_SPEC.HORIZONTAL_MARGIN_RATIO
  );
  const maxTextW = Math.max(8, rectW - padX * 2);
  const safeH = Math.max(8, availH);
  const scaleFactor = Number(fontSpec?.scaleFactor) > 0 ? Number(fontSpec.scaleFactor) : 1.0;
  const rawBase = Math.max(
    CAPTION_SPEC.MIN_FONT_SIZE_PX,
    safeH * CAPTION_SPEC.BASE_HEIGHT_RATIO * scaleFactor
  );
  const baseSize = Math.min(safeH * CAPTION_SPEC.MAX_HEIGHT_RATIO, rawBase);
  const minSize = Math.min(
    baseSize,
    Math.max(CAPTION_SPEC.MIN_FONT_SIZE_PX, safeH * CAPTION_SPEC.MIN_FONT_SIZE_RATIO)
  );

  const measureWithTracking = (sizePx) => {
    ctx.font = buildCaptionCanvasFont(fontSpec, sizePx);
    const fallbackTrackPx = applyCanvasLetterSpacing(ctx, sizePx, fontSpec.letterSpacingEm);
    return ctx.measureText(text).width + Math.max(0, text.length - 1) * fallbackTrackPx;
  };

  let fontSize = baseSize;
  const measured = measureWithTracking(fontSize);
  if (measured > maxTextW && measured > 0) {
    fontSize = clampNum(baseSize * (maxTextW / measured), minSize, baseSize);
    const remeasured = measureWithTracking(fontSize);
    if (remeasured > maxTextW && remeasured > 0) {
      fontSize = Math.max(6, fontSize * (maxTextW / remeasured));
      ctx.font = buildCaptionCanvasFont(fontSpec, fontSize);
      applyCanvasLetterSpacing(ctx, fontSize, fontSpec.letterSpacingEm);
    }
  }

  return { fontSize, maxTextW, padX };
}

/**
 * Trigger browser loading of the curated bold print-safe caption Google Fonts when available
 * so canvas rendering transitions away from system fallback immediately.
 */
export function preloadCaptionFonts(fontId) {
  if (fontId) {
    return ensureCaptionFontLoaded(fontId);
  }
  return ensureAllCaptionFontsLoaded();
}

/**
 * Draw the calibrated high-contrast grayscale caption strip inside `rect = { x, y, w, h }`.
 * Invoke BEFORE applying the Beer-Lambert 4000K LUT so the strip & lettering share exact
 * backlit PLA warmth and surface shading.
 *
 * @param {CanvasRenderingContext2D} ctx
 * @param {{ x: number, y: number, w: number, h: number }} rect
 * @param {{ enabled?: boolean, text?: string, fontId?: string, style?: string }} caption
 */
export function drawCaptionStrip(ctx, rect, caption) {
  if (!ctx || !rect) return;
  const x = Number(rect.x) || 0;
  const y = Number(rect.y) || 0;
  const w = Number(rect.w) || 0;
  const h = Number(rect.h) || 0;
  if (w <= 0 || h <= 0) return;

  const text = getCaptionDisplayText(caption);
  const fontSpec = getCaptionFontById(caption?.fontId);
  const styleSpec = getCaptionStyleSpec(caption?.style);
  const dividerH = clampNum(
    Math.round(h * CAPTION_SPEC.DIVIDER_HEIGHT_RATIO),
    CAPTION_SPEC.DIVIDER_MIN_PX,
    CAPTION_SPEC.DIVIDER_MAX_PX
  );

  ctx.save();
  ctx.beginPath();
  ctx.rect(x, y, w, h);
  ctx.clip();

  // Calibrated neutral luminance strip backing
  ctx.fillStyle = styleSpec.bgHex;
  ctx.fillRect(x, y, w, h);

  // Delicate hairline top separator between photo band and caption strip
  ctx.fillStyle = styleSpec.dividerHex;
  ctx.fillRect(x, y, w, dividerH);

  if (text.length > 0) {
    const bodyH = Math.max(1, h - dividerH);
    const { fontSize, maxTextW } = fitCaptionFontSize(ctx, text, w, bodyH, fontSpec);
    ctx.font = buildCaptionCanvasFont(fontSpec, fontSize);
    applyCanvasLetterSpacing(ctx, fontSize, fontSpec.letterSpacingEm);
    ctx.fillStyle = styleSpec.textHex;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const yOffsetRatio = Number(fontSpec.yOffsetRatio) || 0;
    const cy = y + dividerH + bodyH * (0.5 + yOffsetRatio);
    ctx.fillText(text, x + w / 2, cy, maxTextW);
    if ('letterSpacing' in ctx) {
      ctx.letterSpacing = '0px';
    }
  }

  ctx.restore();
}
