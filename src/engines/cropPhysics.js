import { getStudioDisplayConfig } from '../config/studioDisplayConfig.js';

const WRAP_EPSILON_DEG = 0.05;
const MIN_NORM_CROP = 0.08;

/** Clamp a numeric value into [min, max]. */
export function clamp(value, min, max) {
  const num = Number(value);
  if (!Number.isFinite(num)) return min;
  return Math.max(min, Math.min(max, num));
}

/** Normalize any angle in degrees into (-180, 180] so exact opposite stays `180`. */
export function normalizeAngleDeg(deg) {
  let a = Number(deg) || 0;
  a = ((((a + 180) % 360) + 360) % 360) - 180;
  if (a === -180) return 180;
  return Object.is(a, -0) ? 0 : a;
}

/** Shortest unsigned angular separation between two angles on a circle, in [0, 180]. */
export function shortestAngularDistanceDeg(aDeg, bDeg) {
  const diff = Math.abs(normalizeAngleDeg(aDeg - bDeg));
  return diff > 180 ? 360 - diff : diff;
}

/** Auto-detect portrait vs landscape from a photo's natural dimensions. */
export function detectPhotoOrientation(naturalWidth, naturalHeight) {
  return Number(naturalWidth) > Number(naturalHeight) ? 'landscape' : 'portrait';
}

/**
 * Exact zero-stretch cylinder wrap math:
 *   wrapDeg = ((cropW_px / cropH_px) * 140 / (Math.PI * 90)) * 360
 *
 * @param {number} cropW_px
 * @param {number} cropH_px
 * @param {object} [config]
 * @returns {number}
 */
export function computeCylinderWrapDeg(cropW_px, cropH_px, config = getStudioDisplayConfig()) {
  const w = Number(cropW_px) || 0;
  const h = Number(cropH_px) || 0;
  if (w <= 0 || h <= 0) return 0;
  const { diameterMm, heightMm } = config.dimensions.cylinder;
  return (((w / h) * heightMm) / (Math.PI * diameterMm)) * 360;
}

/** Inverse of `computeCylinderWrapDeg`: pixel aspect ratio (cropW_px / cropH_px) for a wrap arc. */
export function aspectRatioForWrapDeg(wrapDeg, config = getStudioDisplayConfig()) {
  const deg = Math.max(1, Number(wrapDeg) || 1);
  const { diameterMm, heightMm } = config.dimensions.cylinder;
  return ((deg / 360) * (Math.PI * diameterMm)) / heightMm;
}

/**
 * Return the active cylinder wrap span (degrees) for a slot using its normalized crop.
 *
 * @param {{ naturalWidth: number, naturalHeight: number, crop: { w: number, h: number } }} slot
 * @param {object} [config]
 * @returns {number}
 */
export function getSlotWrapDeg(slot, config = getStudioDisplayConfig()) {
  if (!slot || !slot.crop) return 0;
  const nw = Math.max(0, Number(slot.naturalWidth) || 0);
  const nh = Math.max(0, Number(slot.naturalHeight) || 0);
  if (!nw || !nh) return 0;
  const cropW_px = clamp(slot.crop.w, 0.001, 1) * nw;
  const cropH_px = clamp(slot.crop.h, 0.001, 1) * nh;
  return computeCylinderWrapDeg(cropW_px, cropH_px, config);
}

/** Ensure a normalized crop `{ x, y, w, h }` stays strictly inside `[0, 1] x [0, 1]`. */
export function sanitizeNormalizedCrop(crop = {}) {
  const w = clamp(crop.w ?? 1, MIN_NORM_CROP, 1);
  const h = clamp(crop.h ?? 1, MIN_NORM_CROP, 1);
  const x = clamp(crop.x ?? (1 - w) / 2, 0, 1 - w);
  const y = clamp(crop.y ?? (1 - h) / 2, 0, 1 - h);
  return {
    x: Number(x.toFixed(6)),
    y: Number(y.toFixed(6)),
    w: Number(w.toFixed(6)),
    h: Number(h.toFixed(6)),
  };
}

/**
 * Adjust a normalized crop around its current center so its cylinder wrap stays inside
 * `[minDeg, maxDeg]` without stretching.
 */
export function clampCropToWrapRange(
  crop,
  naturalWidth,
  naturalHeight,
  minDeg,
  maxDeg,
  config = getStudioDisplayConfig()
) {
  const nw = Math.max(1, Number(naturalWidth) || 1200);
  const nh = Math.max(1, Number(naturalHeight) || 1500);
  const safe = sanitizeNormalizedCrop(crop);
  const safeMin = Math.max(10, Number(minDeg) || 50);
  const safeMax = Math.max(safeMin, Number(maxDeg) || safeMin);

  const cx = safe.x + safe.w / 2;
  const cy = safe.y + safe.h / 2;
  let w = safe.w;
  let h = safe.h;

  const currentWrap = computeCylinderWrapDeg(w * nw, h * nh, config);

  if (currentWrap > safeMax) {
    const targetAspect = aspectRatioForWrapDeg(Math.max(safeMin, safeMax - WRAP_EPSILON_DEG), config);
    const neededW = (targetAspect * (h * nh)) / nw;
    if (neededW >= MIN_NORM_CROP) {
      w = Math.min(1, neededW);
    } else {
      w = MIN_NORM_CROP;
      h = Math.min(1, (w * nw) / (targetAspect * nh));
    }
  } else if (currentWrap < safeMin) {
    const targetAspect = aspectRatioForWrapDeg(safeMin + WRAP_EPSILON_DEG, config);
    const neededW = (targetAspect * (h * nh)) / nw;
    if (neededW <= 1) {
      w = Math.max(MIN_NORM_CROP, neededW);
    } else {
      w = 1;
      h = clamp((w * nw) / (targetAspect * nh), MIN_NORM_CROP, 1);
    }
  }

  const x = clamp(cx - w / 2, 0, 1 - w);
  const y = clamp(cy - h / 2, 0, 1 - h);
  return sanitizeNormalizedCrop({ x, y, w, h });
}

/**
 * Build the largest centered crop with a strictly locked pixel aspect ratio (`targetAspect`),
 * or refit an existing crop around its current center.
 */
export function fitLockedAspectCrop(naturalWidth, naturalHeight, targetAspect, existingCrop = null) {
  const nw = Math.max(1, Number(naturalWidth) || 1200);
  const nh = Math.max(1, Number(naturalHeight) || 1500);
  const imgAspect = nw / nh;
  const aspect = Math.max(0.1, Number(targetAspect) || 0.75);

  let maxW = 1;
  let maxH = 1;
  if (imgAspect > aspect) {
    maxW = aspect / imgAspect;
    maxH = 1;
  } else {
    maxW = 1;
    maxH = imgAspect / aspect;
  }

  if (!existingCrop) {
    return sanitizeNormalizedCrop({
      x: (1 - maxW) / 2,
      y: (1 - maxH) / 2,
      w: maxW,
      h: maxH,
    });
  }

  const prev = sanitizeNormalizedCrop(existingCrop);
  const cx = prev.x + prev.w / 2;
  const cy = prev.y + prev.h / 2;
  const prevAreaRatio = Math.sqrt((prev.w * prev.h) / Math.max(0.0001, maxW * maxH));
  const scale = clamp(prevAreaRatio, Math.max(MIN_NORM_CROP / maxW, MIN_NORM_CROP / maxH), 1);
  const w = maxW * scale;
  const h = maxH * scale;
  return sanitizeNormalizedCrop({
    x: clamp(cx - w / 2, 0, 1 - w),
    y: clamp(cy - h / 2, 0, 1 - h),
    w,
    h,
  });
}

/** Return the target pixel aspect ratio for `frame-1` in the given orientation. */
export function getPlaqueAspectRatio(orientation = 'portrait', config = getStudioDisplayConfig()) {
  const p = config.dimensions.plaque;
  return orientation === 'landscape' ? p.landscape.aspectRatio : p.portrait.aspectRatio;
}

/**
 * Compute dynamic `[minDeg, maxDeg]` wrap bounds for a cylinder slot, honoring the
 * `8°` glowing divider gap between both photos on `lamp-2`.
 */
export function getSlotWrapBounds(productId, slotIdx, slots, config = getStudioDisplayConfig()) {
  const { lamp1, lamp2 } = config.wrapLimits;
  if (productId === 'lamp-1') {
    return { minDeg: lamp1.minDeg, maxDeg: lamp1.maxDeg, gapLimitDeg: lamp1.maxDeg };
  }
  if (productId !== 'lamp-2') {
    return { minDeg: 0, maxDeg: 360, gapLimitDeg: 360 };
  }

  const slotA = slots?.[slotIdx];
  const slotB = slots?.[slotIdx === 0 ? 1 : 0];
  if (!slotA || !slotB) {
    return { minDeg: lamp2.minDeg, maxDeg: lamp2.maxDeg, gapLimitDeg: lamp2.maxDeg };
  }

  const sep = shortestAngularDistanceDeg(slotA.angleDeg, slotB.angleDeg);
  const otherWrap = getSlotWrapDeg(slotB, config);
  const maxSum = Math.max(lamp2.minDeg * 2, 2 * (sep - lamp2.dividerGapDeg));
  const gapLimitDeg = clamp(maxSum - otherWrap, lamp2.minDeg, lamp2.maxDeg);
  return {
    minDeg: lamp2.minDeg,
    maxDeg: Math.min(lamp2.maxDeg, gapLimitDeg),
    gapLimitDeg,
    separationDeg: sep,
    dividerGapDeg: lamp2.dividerGapDeg,
  };
}

/**
 * Compute the angular gap (in degrees) between the two photo arcs on `lamp-2`
 * along both the shorter arc and longer arc around the 360° cylinder.
 */
export function getLamp2GapDegrees(slot0, slot1, config = getStudioDisplayConfig()) {
  const sep = shortestAngularDistanceDeg(slot0.angleDeg, slot1.angleDeg);
  const halfSum = (getSlotWrapDeg(slot0, config) + getSlotWrapDeg(slot1, config)) / 2;
  return {
    separationDeg: sep,
    nearGapDeg: sep - halfSum,
    farGapDeg: 360 - sep - halfSum,
  };
}

/**
 * Clamp a custom rotation angle for `slotIdx` on `lamp-2` so both photo arcs always
 * maintain at least the configured `8°` glowing divider gap.
 */
export function clampLamp2AngleDeg(
  slotIdx,
  candidateDeg,
  slots,
  config = getStudioDisplayConfig()
) {
  const otherIdx = slotIdx === 0 ? 1 : 0;
  const slotA = slots?.[slotIdx];
  const slotB = slots?.[otherIdx];
  const candidate = normalizeAngleDeg(candidateDeg);
  if (!slotA || !slotB) return candidate;

  const { dividerGapDeg } = config.wrapLimits.lamp2;
  const wrapA = getSlotWrapDeg(slotA, config);
  const wrapB = getSlotWrapDeg(slotB, config);
  const minSep = Math.min(180, (wrapA + wrapB) / 2 + dividerGapDeg + WRAP_EPSILON_DEG);

  const otherAngle = normalizeAngleDeg(slotB.angleDeg);
  const signedDelta = normalizeAngleDeg(candidate - otherAngle);
  if (Math.abs(signedDelta) >= minSep) {
    return candidate;
  }

  // Keep slot on the same side of the other photo if delta is near 0
  const prevDelta = normalizeAngleDeg(slotA.angleDeg - otherAngle);
  const sign = signedDelta === 0 ? (prevDelta < 0 ? -1 : 1) : signedDelta < 0 ? -1 : 1;
  return normalizeAngleDeg(otherAngle + sign * minSep);
}

/**
 * Enforce `[50°, 155°]` individual bounds AND non-overlap with the `8°` glowing divider
 * gap across both `lamp-2` slots. Pure function — returns a new `[slot0, slot1]` tuple.
 *
 * When `mode === 'balanced'` (default, e.g. switching placement presets), narrow photos
 * keep their exact wrap and wider photos trim cleanly to share the available arc.
 * When `prioritySlot` is `0` or `1` and `mode === 'clamp-priority'`, only `prioritySlot`
 * trims unless `otherSlot` leaves less than `minDeg`.
 *
 * @param {Array<object>} slots
 * @param {{ mode?: 'balanced' | 'clamp-priority', prioritySlot?: 0 | 1, config?: object }} [options]
 */
export function enforceLamp2NonOverlapCrops(slots, options = {}) {
  const { mode = 'balanced', prioritySlot = 0, config = getStudioDisplayConfig() } = options;
  if (!Array.isArray(slots) || slots.length < 2) return slots || [];

  const { minDeg, maxDeg, dividerGapDeg } = config.wrapLimits.lamp2;
  let a0 = normalizeAngleDeg(slots[0].angleDeg ?? -58);
  let a1 = normalizeAngleDeg(slots[1].angleDeg ?? 58);

  // Guard degenerate separation where even two minDeg arcs + gap couldn't fit
  const absMinSep = minDeg + dividerGapDeg + WRAP_EPSILON_DEG;
  let sep = shortestAngularDistanceDeg(a0, a1);
  if (sep < absMinSep) {
    const mid = normalizeAngleDeg(a0 + normalizeAngleDeg(a1 - a0) / 2);
    const dir = normalizeAngleDeg(a1 - a0) >= 0 ? 1 : -1;
    a0 = normalizeAngleDeg(mid - dir * (absMinSep / 2));
    a1 = normalizeAngleDeg(mid + dir * (absMinSep / 2));
    sep = shortestAngularDistanceDeg(a0, a1);
  }

  let s0 = {
    ...slots[0],
    angleDeg: a0,
    crop: clampCropToWrapRange(slots[0].crop, slots[0].naturalWidth, slots[0].naturalHeight, minDeg, maxDeg, config),
  };
  let s1 = {
    ...slots[1],
    angleDeg: a1,
    crop: clampCropToWrapRange(slots[1].crop, slots[1].naturalWidth, slots[1].naturalHeight, minDeg, maxDeg, config),
  };

  const w0 = getSlotWrapDeg(s0, config);
  const w1 = getSlotWrapDeg(s1, config);
  const maxSum = Math.max(minDeg * 2, 2 * (sep - dividerGapDeg) - WRAP_EPSILON_DEG * 2);

  if (w0 + w1 <= maxSum + 1e-6) {
    return [s0, s1];
  }

  let target0 = w0;
  let target1 = w1;

  if (mode === 'clamp-priority') {
    if (prioritySlot === 0) {
      target0 = clamp(maxSum - w1, minDeg, maxDeg);
      target1 = Math.min(w1, Math.max(minDeg, maxSum - target0));
    } else {
      target1 = clamp(maxSum - w0, minDeg, maxDeg);
      target0 = Math.min(w0, Math.max(minDeg, maxSum - target1));
    }
  } else {
    const half = maxSum / 2;
    if (w0 <= half) {
      target0 = w0;
      target1 = clamp(maxSum - w0, minDeg, maxDeg);
    } else if (w1 <= half) {
      target1 = w1;
      target0 = clamp(maxSum - w1, minDeg, maxDeg);
    } else {
      target0 = clamp(half, minDeg, maxDeg);
      target1 = clamp(half, minDeg, maxDeg);
    }
  }

  s0 = {
    ...s0,
    crop: clampCropToWrapRange(s0.crop, s0.naturalWidth, s0.naturalHeight, minDeg, target0, config),
  };
  s1 = {
    ...s1,
    crop: clampCropToWrapRange(s1.crop, s1.naturalWidth, s1.naturalHeight, minDeg, target1, config),
  };

  return [s0, s1];
}

/**
 * Compute default full-frame-friendly initial crop for a newly loaded photo or reset action.
 */
export function computeInitialCrop({
  naturalWidth,
  naturalHeight,
  productId,
  orientation = 'portrait',
  maxWrapDeg = null,
  config = getStudioDisplayConfig(),
}) {
  const nw = Math.max(1, Number(naturalWidth) || 1200);
  const nh = Math.max(1, Number(naturalHeight) || 1500);

  if (productId === 'frame-1') {
    return fitLockedAspectCrop(nw, nh, getPlaqueAspectRatio(orientation, config));
  }

  const base = { x: 0, y: 0, w: 1, h: 1 };
  if (productId === 'lamp-1') {
    const { minDeg, maxDeg } = config.wrapLimits.lamp1;
    return clampCropToWrapRange(base, nw, nh, minDeg, maxWrapDeg ?? maxDeg, config);
  }

  const { minDeg, maxDeg } = config.wrapLimits.lamp2;
  const upper = maxWrapDeg ? clamp(maxWrapDeg, minDeg, maxDeg) : maxDeg;
  return clampCropToWrapRange(base, nw, nh, minDeg, upper, config);
}

/**
 * Real-time cropped sharpness evaluator comparing active cropped pixels against true
 * physical print inches:
 *   >= 180 px/in -> Sage (#2F7D57)
 *   120–179 px/in -> Amber (#D97706)
 *   < 120 px/in -> Soft Coral (#D94F4F)
 *
 * @param {{
 *   slot: { naturalWidth: number, naturalHeight: number, crop: { w: number, h: number } },
 *   productId: 'lamp-1' | 'lamp-2' | 'frame-1',
 *   orientation?: 'portrait' | 'landscape',
 *   config?: object,
 * }} params
 */
export function evaluateClarityForSlot({
  slot,
  productId = 'lamp-1',
  orientation = 'portrait',
  config = getStudioDisplayConfig(),
}) {
  const { clarityTiers, dimensions } = config;
  const mmPerInch = dimensions.mmPerInch;
  const nw = Math.max(0, Number(slot?.naturalWidth) || 0);
  const nh = Math.max(0, Number(slot?.naturalHeight) || 0);
  const cropW_px = nw * clamp(slot?.crop?.w ?? 1, 0.001, 1);
  const cropH_px = nh * clamp(slot?.crop?.h ?? 1, 0.001, 1);

  if (nw <= 0 || nh <= 0) {
    return {
      tier: clarityTiers.low.id,
      color: clarityTiers.low.color,
      message: clarityTiers.low.message,
      effectivePxPerIn: 0,
      croppedWidthPx: 0,
      croppedHeightPx: 0,
      isWarning: true,
    };
  }

  let widthMm = 0;
  let heightMm = 0;

  if (productId === 'frame-1') {
    const dim = orientation === 'landscape' ? dimensions.plaque.landscape : dimensions.plaque.portrait;
    widthMm = dim.widthMm;
    heightMm = dim.heightMm;
  } else {
    heightMm = dimensions.cylinder.heightMm;
    const wrapDeg = computeCylinderWrapDeg(cropW_px, cropH_px, config);
    widthMm = (wrapDeg / 360) * dimensions.cylinder.circumferenceMm;
  }

  const pxPerInX = widthMm > 0 ? cropW_px / (widthMm / mmPerInch) : 0;
  const pxPerInY = heightMm > 0 ? cropH_px / (heightMm / mmPerInch) : 0;
  const effectivePxPerIn = Math.min(pxPerInX, pxPerInY);

  let tierObj = clarityTiers.low;
  if (effectivePxPerIn >= clarityTiers.great.minPxPerIn) {
    tierObj = clarityTiers.great;
  } else if (effectivePxPerIn >= clarityTiers.good.minPxPerIn) {
    tierObj = clarityTiers.good;
  }

  return {
    tier: tierObj.id,
    color: tierObj.color,
    message: tierObj.message,
    effectivePxPerIn: Math.round(effectivePxPerIn * 10) / 10,
    croppedWidthPx: Math.round(cropW_px),
    croppedHeightPx: Math.round(cropH_px),
    isWarning: tierObj.id === 'low',
  };
}

/**
 * Convenience live clarity evaluator accepting `(slotIdx, state)` for store callers or tests.
 * @param {number} slotIdx
 * @param {object} state
 */
export function evaluateLiveClarity(slotIdx, state) {
  const slot = state?.slots?.[slotIdx];
  return evaluateClarityForSlot({
    slot,
    productId: state?.productId || 'lamp-1',
    orientation: state?.orientation || 'portrait',
  });
}

/** Plain-English wrap description (zero technical jargon). */
export function describeWrapCoverage(wrapDeg) {
  const d = Math.round(Number(wrapDeg) || 0);
  if (d >= 245) return 'Nearly full wrap';
  if (d >= 175) return 'Wide panoramic wrap';
  if (d >= 120) return 'Balanced wrap';
  if (d >= 85) return 'Classic portrait wrap';
  return 'Focused photo panel';
}
