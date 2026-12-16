import { defaultStudioDisplayConfig, getStudioDisplayConfig } from '../config/studioDisplayConfig.js';
import {
  CYL_CAPTION_HEIGHT_MM,
  FLAT_CAPTION_HEIGHT_MM,
  isCaptionReserved,
} from './captionRenderer.js';

const WRAP_EPSILON_DEG = 0.05;
const MIN_NORM_CROP = 0.08;

/** Default single-photo lamp wrap arc bounds aligned with Suite's `[360 - maxDeadSpaceDeg, 360 - minDeadSpaceDeg]`. */
export const LAMP1_MIN_ARC = defaultStudioDisplayConfig.wrapLimits.lamp1.minDeg;
export const LAMP1_MAX_ARC = defaultStudioDisplayConfig.wrapLimits.lamp1.maxDeg;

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

/** Wrap any signed angular delta (degrees) strictly into [-180, +180]. */
export function wrapDeltaDeg(deltaDeg) {
  let d = Number(deltaDeg) || 0;
  d = ((((d + 180) % 360) + 360) % 360) - 180;
  return Object.is(d, -0) ? 0 : d;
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
 * Return the active printable cylinder photo band height in mm:
 *   `printableHeightMm = heightMm - topRimHeightMm - bottomSkirtHeightMm`
 * Default: `140 - 2.5 - 5.03 = 132.47 mm`, driven live by `studioDisplayConfig.cylinder`.
 *
 * @param {object} [config]
 * @returns {number}
 */
export function getCylinderPrintableHeightMm(config = getStudioDisplayConfig()) {
  const dCyl = defaultStudioDisplayConfig.cylinder;
  const cyl = config?.cylinder || config?.dimensions?.cylinder || dCyl;
  const hasExplicitRimOrSkirt =
    cyl.topRimHeightMm !== undefined ||
    cyl.bottomSkirtHeightMm !== undefined ||
    cyl.bottomSkirtMm !== undefined ||
    cyl.bottomBandMm !== undefined;
  if (!hasExplicitRimOrSkirt && Number.isFinite(Number(cyl.printableHeightMm)) && Number(cyl.printableHeightMm) > 0) {
    return Number(cyl.printableHeightMm);
  }
  const heightMm = Number.isFinite(Number(cyl.heightMm)) && Number(cyl.heightMm) > 0
    ? Number(cyl.heightMm)
    : dCyl.heightMm;
  const topRimHeightMm = Number.isFinite(Number(cyl.topRimHeightMm))
    ? Math.max(0, Number(cyl.topRimHeightMm))
    : dCyl.topRimHeightMm;
  const rawBottom = cyl.bottomSkirtHeightMm ?? cyl.bottomSkirtMm ?? cyl.bottomBandMm;
  const bottomSkirtHeightMm = Number.isFinite(Number(rawBottom))
    ? Math.max(0, Number(rawBottom))
    : dCyl.bottomSkirtHeightMm;
  const derived = Number((heightMm - topRimHeightMm - bottomSkirtHeightMm).toFixed(6));
  if (Number.isFinite(derived) && derived > 0) {
    return derived;
  }
  return dCyl.printableHeightMm;
}

function getCylinderDiameterMm(config = getStudioDisplayConfig()) {
  const dCyl = defaultStudioDisplayConfig.cylinder;
  const cyl = config?.cylinder || config?.dimensions?.cylinder || dCyl;
  const diameterMm = Number(cyl.diameterMm);
  return Number.isFinite(diameterMm) && diameterMm > 0 ? diameterMm : dCyl.diameterMm;
}

/**
 * Return the active cylinder photo height in mm, deducting `CYL_CAPTION_HEIGHT_MM` (16 mm)
 * whenever the optional glowing caption strip is enabled so wrap math stays strictly zero-stretch.
 *
 * @param {object} [config]
 * @param {boolean} [captionActive=false]
 * @returns {number}
 */
export function getEffectiveCylinderPhotoHeightMm(
  config = getStudioDisplayConfig(),
  captionActive = false
) {
  const printableH = getCylinderPrintableHeightMm(config);
  if (!captionActive) return printableH;
  return Math.max(10, Number((printableH - CYL_CAPTION_HEIGHT_MM).toFixed(6)));
}

/**
 * Exact zero-stretch cylinder wrap math driven live by `studioDisplayConfig.cylinder`:
 *   wrapDeg = ((cropW_px / cropH_px) * photoHeightMm / (Math.PI * diameterMm)) * 360
 * Default (`90 mm` diameter, `132.47 mm` printable photo band height; `116.47 mm` with 16 mm caption).
 *
 * @param {number} cropW_px
 * @param {number} cropH_px
 * @param {object} [config]
 * @param {boolean} [captionActive=false]
 * @returns {number}
 */
export function computeCylinderWrapDeg(
  cropW_px,
  cropH_px,
  config = getStudioDisplayConfig(),
  captionActive = false
) {
  const w = Number(cropW_px) || 0;
  const h = Number(cropH_px) || 0;
  if (w <= 0 || h <= 0) return 0;
  const diameterMm = getCylinderDiameterMm(config);
  const photoHeightMm = getEffectiveCylinderPhotoHeightMm(config, captionActive);
  return (((w / h) * photoHeightMm) / (Math.PI * diameterMm)) * 360;
}

/** Inverse of `computeCylinderWrapDeg`: pixel aspect ratio (cropW_px / cropH_px) for a wrap arc. */
export function aspectRatioForWrapDeg(
  wrapDeg,
  config = getStudioDisplayConfig(),
  captionActive = false
) {
  const deg = Math.max(1, Number(wrapDeg) || 1);
  const diameterMm = getCylinderDiameterMm(config);
  const photoHeightMm = getEffectiveCylinderPhotoHeightMm(config, captionActive);
  return ((deg / 360) * (Math.PI * diameterMm)) / photoHeightMm;
}

/** Alias matching framing parity spec naming for `aspectRatioForWrapDeg`. */
export const wrapDegToAspect = aspectRatioForWrapDeg;

/**
 * Return the active cylinder wrap span (degrees) for a slot using its normalized crop.
 *
 * @param {{ naturalWidth: number, naturalHeight: number, crop: { w: number, h: number } }} slot
 * @param {object} [config]
 * @param {boolean} [captionActive=false]
 * @returns {number}
 */
export function getSlotWrapDeg(slot, config = getStudioDisplayConfig(), captionActive = false) {
  if (!slot || !slot.crop) return 0;
  const nw = Math.max(0, Number(slot.naturalWidth) || 0);
  const nh = Math.max(0, Number(slot.naturalHeight) || 0);
  if (!nw || !nh) return 0;
  const cropW_px = clamp(slot.crop.w, 0.001, 1) * nw;
  const cropH_px = clamp(slot.crop.h, 0.001, 1) * nh;
  return computeCylinderWrapDeg(cropW_px, cropH_px, config, captionActive);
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
  config = getStudioDisplayConfig(),
  captionActive = false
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

  const currentWrap = computeCylinderWrapDeg(w * nw, h * nh, config, captionActive);

  if (currentWrap > safeMax) {
    const targetAspect = aspectRatioForWrapDeg(
      Math.max(safeMin, safeMax - WRAP_EPSILON_DEG),
      config,
      captionActive
    );
    const neededW = (targetAspect * (h * nh)) / nw;
    if (neededW >= MIN_NORM_CROP) {
      w = Math.min(1, neededW);
    } else {
      w = MIN_NORM_CROP;
      h = Math.min(1, (w * nw) / (targetAspect * nh));
    }
  } else if (currentWrap < safeMin) {
    const targetAspect = aspectRatioForWrapDeg(safeMin + WRAP_EPSILON_DEG, config, captionActive);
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

/**
 * Return the active physical photo dimensions in mm for `frame-1`, deducting
 * `FLAT_CAPTION_HEIGHT_MM` (15 mm) from height when the optional caption strip is enabled
 * (`108×129 mm` portrait or `144×93 mm` landscape by default).
 */
export function getPlaquePhotoDimensionsMm(
  orientation = 'portrait',
  config = getStudioDisplayConfig(),
  captionActive = false
) {
  const p = config?.dimensions?.plaque || defaultStudioDisplayConfig.dimensions.plaque;
  const dim = orientation === 'landscape' ? p.landscape : p.portrait;
  const widthMm = dim.widthMm;
  const fullHeightMm = dim.heightMm;
  const captionHeightMm = captionActive ? FLAT_CAPTION_HEIGHT_MM : 0;
  const heightMm = captionActive
    ? Math.max(10, Number((fullHeightMm - FLAT_CAPTION_HEIGHT_MM).toFixed(6)))
    : fullHeightMm;
  return {
    widthMm,
    fullHeightMm,
    heightMm,
    captionHeightMm,
    aspectRatio: captionActive ? widthMm / heightMm : dim.aspectRatio,
  };
}

/** Return the target pixel aspect ratio for `frame-1` in the given orientation. */
export function getPlaqueAspectRatio(
  orientation = 'portrait',
  config = getStudioDisplayConfig(),
  captionActive = false
) {
  return getPlaquePhotoDimensionsMm(orientation, config, captionActive).aspectRatio;
}

/**
 * Compute dynamic `[minDeg, maxDeg]` wrap bounds for a cylinder slot, honoring the
 * `8°` glowing divider gap between both photos on `lamp-2`.
 */
export function getSlotWrapBounds(
  productId,
  slotIdx,
  slots,
  config = getStudioDisplayConfig(),
  captionActive = false
) {
  const { lamp1, lamp2 } = config?.wrapLimits || defaultStudioDisplayConfig.wrapLimits;
  if (productId === 'lamp-1') {
    const dCyl = defaultStudioDisplayConfig.cylinder;
    const cyl = config?.cylinder || config?.dimensions?.cylinder || dCyl;
    const suiteMin = Number.isFinite(Number(cyl.maxDeadSpaceDeg))
      ? 360 - Number(cyl.maxDeadSpaceDeg)
      : LAMP1_MIN_ARC;
    const suiteMax = Number.isFinite(Number(cyl.minDeadSpaceDeg))
      ? 360 - Number(cyl.minDeadSpaceDeg)
      : LAMP1_MAX_ARC;
    const minDeg = Math.max(suiteMin, Number(lamp1?.minDeg ?? suiteMin));
    const maxDeg = Math.min(suiteMax, Number(lamp1?.maxDeg ?? suiteMax));
    const safeMin = minDeg < maxDeg ? minDeg : suiteMin;
    const safeMax = minDeg < maxDeg ? maxDeg : suiteMax;
    return { minDeg: safeMin, maxDeg: safeMax, gapLimitDeg: safeMax };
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
  const otherWrap = getSlotWrapDeg(slotB, config, captionActive);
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
export function getLamp2GapDegrees(
  slot0,
  slot1,
  config = getStudioDisplayConfig(),
  captionActive = false
) {
  const sep = shortestAngularDistanceDeg(slot0.angleDeg, slot1.angleDeg);
  const halfSum =
    (getSlotWrapDeg(slot0, config, captionActive) + getSlotWrapDeg(slot1, config, captionActive)) / 2;
  return {
    separationDeg: sep,
    nearGapDeg: sep - halfSum,
    farGapDeg: 360 - sep - halfSum,
  };
}

/**
 * Compute the minimum center-to-center angular separation (in degrees) required between
 * the two `lamp-2` slots so their wrap half-widths plus the `8°` glowing divider never overlap.
 */
export function getLamp2MinCenterSeparationDeg(
  slotA,
  slotB,
  config = getStudioDisplayConfig(),
  captionActive = false
) {
  const { dividerGapDeg } = config.wrapLimits.lamp2;
  const halfWrapA = getSlotWrapDeg(slotA, config, captionActive) / 2;
  const halfWrapB = getSlotWrapDeg(slotB, config, captionActive) / 2;
  return Math.min(180, halfWrapA + halfWrapB + dividerGapDeg + WRAP_EPSILON_DEG);
}

/**
 * Convert `angleDeg` into a continuous positive circular offset relative to `otherAngleDeg`
 * in `[0, 360)`. In this coordinate space, the valid non-overlapping arc is always the single
 * connected interval `[minSep, 360 - minSep]` with zero seams at 0° (Front) or ±180° (Rear).
 */
export function getLamp2RelativeOffsetDeg(angleDeg, otherAngleDeg) {
  const rel = (((Number(angleDeg) || 0) - (Number(otherAngleDeg) || 0)) % 360 + 360) % 360;
  return Object.is(rel, -0) ? 0 : rel;
}

/**
 * Advance a `lamp-2` slot continuously around the 360° circle by an incremental `deltaDeg`
 * (wrapped strictly into `[-180, +180]`), clamping smoothly at both 8° glowing divider stops
 * in circular arc space without ever flipping or teleporting across the other photo.
 *
 * @param {0 | 1} slotIdx
 * @param {number} currentRawRelDeg Current continuous relative angle from `otherAngleDeg`
 * @param {number} deltaDeg Incremental pointer/keyboard delta in degrees
 * @param {Array<object>} slots
 * @param {object} [config]
 * @param {boolean} [captionActive=false]
 * @returns {{ angleDeg: number, rawRelDeg: number, clampedRelDeg: number, minSep: number, hitStop: boolean }}
 */
export function stepLamp2AngleByDelta(
  slotIdx,
  currentRawRelDeg,
  deltaDeg,
  slots,
  config = getStudioDisplayConfig(),
  captionActive = false
) {
  const otherIdx = slotIdx === 0 ? 1 : 0;
  const slotA = slots?.[slotIdx];
  const slotB = slots?.[otherIdx];
  const wrappedDelta = wrapDeltaDeg(deltaDeg);
  if (!slotA || !slotB) {
    const nextAngle = normalizeAngleDeg((Number(slotA?.angleDeg) || 0) + wrappedDelta);
    return {
      angleDeg: nextAngle,
      rawRelDeg: Number(currentRawRelDeg) || 0,
      clampedRelDeg: Number(currentRawRelDeg) || 0,
      minSep: 0,
      hitStop: false,
    };
  }

  const otherAngle = normalizeAngleDeg(slotB.angleDeg);
  const minSep = getLamp2MinCenterSeparationDeg(slotA, slotB, config, captionActive);
  const lowerStop = minSep;
  const upperStop = Math.max(minSep, 360 - minSep);

  const seedRel = Number.isFinite(Number(currentRawRelDeg))
    ? Number(currentRawRelDeg)
    : clamp(getLamp2RelativeOffsetDeg(slotA.angleDeg, otherAngle), lowerStop, upperStop);
  const nextRawRel = seedRel + wrappedDelta;
  const clampedRel = clamp(nextRawRel, lowerStop, upperStop);
  const hitStop = Math.abs(clampedRel - nextRawRel) > 1e-6;

  return {
    angleDeg: normalizeAngleDeg(otherAngle + clampedRel),
    rawRelDeg: nextRawRel,
    clampedRelDeg: clampedRel,
    minSep,
    hitStop,
  };
}

/**
 * Clamp a custom rotation angle for `slotIdx` on `lamp-2` so both photo arcs always
 * maintain at least the configured `8°` glowing divider gap without flipping across the other photo.
 */
export function clampLamp2AngleDeg(
  slotIdx,
  candidateDeg,
  slots,
  config = getStudioDisplayConfig(),
  captionActive = false
) {
  const otherIdx = slotIdx === 0 ? 1 : 0;
  const slotA = slots?.[slotIdx];
  const slotB = slots?.[otherIdx];
  const candidate = normalizeAngleDeg(candidateDeg);
  if (!slotA || !slotB) return candidate;

  const minSep = getLamp2MinCenterSeparationDeg(slotA, slotB, config, captionActive);
  const otherAngle = normalizeAngleDeg(slotB.angleDeg);
  const signedDelta = normalizeAngleDeg(candidate - otherAngle);
  if (Math.abs(signedDelta) >= minSep - 1e-6) {
    return candidate;
  }

  // Stay on the slot's existing side of the other photo so pushing into the gap never teleports across it
  const prevDelta = normalizeAngleDeg(slotA.angleDeg - otherAngle);
  let sign;
  if (Math.abs(prevDelta) > 1e-6 && Math.abs(prevDelta) < 179.5) {
    sign = prevDelta < 0 ? -1 : 1;
  } else {
    sign = signedDelta < 0 ? -1 : 1;
  }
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
  const {
    mode = 'balanced',
    prioritySlot = 0,
    config = getStudioDisplayConfig(),
    captionActive = false,
  } = options;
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
    crop: clampCropToWrapRange(
      slots[0].crop,
      slots[0].naturalWidth,
      slots[0].naturalHeight,
      minDeg,
      maxDeg,
      config,
      captionActive
    ),
  };
  let s1 = {
    ...slots[1],
    angleDeg: a1,
    crop: clampCropToWrapRange(
      slots[1].crop,
      slots[1].naturalWidth,
      slots[1].naturalHeight,
      minDeg,
      maxDeg,
      config,
      captionActive
    ),
  };

  const w0 = getSlotWrapDeg(s0, config, captionActive);
  const w1 = getSlotWrapDeg(s1, config, captionActive);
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
    crop: clampCropToWrapRange(
      s0.crop,
      s0.naturalWidth,
      s0.naturalHeight,
      minDeg,
      target0,
      config,
      captionActive
    ),
  };
  s1 = {
    ...s1,
    crop: clampCropToWrapRange(
      s1.crop,
      s1.naturalWidth,
      s1.naturalHeight,
      minDeg,
      target1,
      config,
      captionActive
    ),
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
  captionActive = false,
}) {
  const nw = Math.max(1, Number(naturalWidth) || 1200);
  const nh = Math.max(1, Number(naturalHeight) || 1500);

  if (productId === 'frame-1') {
    return fitLockedAspectCrop(nw, nh, getPlaqueAspectRatio(orientation, config, captionActive));
  }

  const base = { x: 0, y: 0, w: 1, h: 1 };
  if (productId === 'lamp-1') {
    const { minDeg, maxDeg } = getSlotWrapBounds('lamp-1', 0, null, config, captionActive);
    const upper = maxWrapDeg !== null && maxWrapDeg !== undefined ? clamp(maxWrapDeg, minDeg, maxDeg) : maxDeg;
    return clampCropToWrapRange(base, nw, nh, minDeg, upper, config, captionActive);
  }

  const { minDeg, maxDeg } = config.wrapLimits.lamp2;
  const upper = maxWrapDeg ? clamp(maxWrapDeg, minDeg, maxDeg) : maxDeg;
  return clampCropToWrapRange(base, nw, nh, minDeg, upper, config, captionActive);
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
  captionActive = false,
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
    const dim = getPlaquePhotoDimensionsMm(orientation, config, captionActive);
    widthMm = dim.widthMm;
    heightMm = dim.heightMm;
  } else {
    heightMm = getEffectiveCylinderPhotoHeightMm(config, captionActive);
    const wrapDeg = computeCylinderWrapDeg(cropW_px, cropH_px, config, captionActive);
    widthMm = (wrapDeg / 360) * (Math.PI * getCylinderDiameterMm(config));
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
    captionActive: isCaptionReserved(state?.caption),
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

/**
 * Compute the 3D camera target `(thetaDeg, phiDeg)` when revealing the cylinder rear wall
 * ("Soft Warm Glow" / "Photo Spotlight") so customers always see past the photo edge onto
 * the exposed back wall.
 *
 * For `lamp-2` in Side-to-Side widest-wrap mode (`opposite`, photos at -90° & +90°), the
 * exposed back seam sits at 180°, so the camera swings past Photo 2's trailing edge toward
 * the rear wall (`160°–180°`, `phiDeg = 70` ≈ 0.35 rad upward tilt).
 *
 * @param {object} state
 * @param {object} [config]
 * @returns {{ thetaDeg: number, phiDeg: number }}
 */
export function getRearWallCameraAngle(state, config = getStudioDisplayConfig()) {
  const phiDeg = 70; // ~0.35 rad above horizontal so photo edge, full back wall, and top rim peek are visible
  const captionReserved = isCaptionReserved(state?.caption);

  if (state?.productId === 'lamp-2' && state?.cyl2Mode === 'opposite') {
    const slot1 = state?.slots?.[1];
    const w1 = getSlotWrapDeg(slot1, config, captionReserved);
    const a1 = normalizeAngleDeg(slot1?.angleDeg ?? 90);
    // Swing past Photo 2's rear edge toward the exposed 180° back wall
    const rearEdge = Math.abs(a1) + w1 / 2;
    const thetaDeg = Math.min(180, Math.max(160, Math.round(rearEdge + 22)));
    return { thetaDeg, phiDeg };
  }

  let wrapDeg = getSlotWrapDeg(state?.slots?.[0], config, captionReserved);
  if (state?.productId === 'lamp-2') {
    const w0 = wrapDeg;
    const w1 = getSlotWrapDeg(state?.slots?.[1], config, captionReserved);
    const a0 = Number(state?.slots?.[0]?.angleDeg) || 0;
    const a1 = Number(state?.slots?.[1]?.angleDeg) || 0;
    const leftEdge = Math.min(a0 - w0 / 2, a1 - w1 / 2);
    const rightEdge = Math.max(a0 + w0 / 2, a1 + w1 / 2);
    wrapDeg = Math.max(w0, w1, rightEdge - leftEdge);
  }

  const thetaDeg = Math.min(165, Math.max(125, Math.round(wrapDeg / 2 + 32)));
  return { thetaDeg, phiDeg };
}
