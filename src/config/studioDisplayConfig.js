import { doc, getDoc } from 'firebase/firestore/lite';

/**
 * Centralized physical dimensions, locked 4000K backlit tone curve, frame border ratios,
 * cylinder wrap limits, and clarity guard thresholds.
 *
 * Structured so Phase 3 can optionally merge live overrides from a public-read Firestore
 * `studio_display_config` document published by Lithophane Suite.
 */

export const STUDIO_DISPLAY_CONFIG_COLLECTION = 'studio_display_config';
export const STUDIO_DISPLAY_CONFIG_DOC = 'active';

export const defaultStudioDisplayConfig = Object.freeze({
  version: 1,
  lighting: Object.freeze({
    kelvin: 4000,
    warmthToneCode: '4000K',
    emissiveIntensity: 0.96,
    internalLightColor: 0xfff1dc,
    internalLightIntensity: 2.4,
    ambientLightColor: 0xeadfce,
    ambientLightIntensity: 0.42,
    keyLightColor: 0xfff6e9,
    keyLightIntensity: 0.65,
    rimLightColor: 0xd9e0eb,
    rimLightIntensity: 0.34,
    tableSpillColor: 0xffdfb8,
    tableSpillOpacity: 0.34,
    topRimColor: 0xfff5e4,
    topRimEmissive: 0xffefd6,
    topRimEmissiveIntensity: 0.78,
    baseColor: 0x221f1c,
    baseRoughness: 0.76,
    cordColor: 0x171513,
    frameIvoryColor: 0xf4ead9,
    frameIvoryEmissive: 0xffeed3,
    frameIvoryEmissiveIntensity: 0.28,
    plaqueFootColor: 0x2a2623,
    // Plain unprinted backlit shell tone (warm-neutral 4000K ivory glow)
    shellGlowRgb: Object.freeze([249, 238, 219]),
    dividerGlowRgb: Object.freeze([253, 246, 232]),
    // Ordered [inputLuminance 0..1, R, G, B] stops simulating 4000K backlit ivory depth
    toneCurveStops: Object.freeze([
      Object.freeze([0.0, 26, 20, 16]),
      Object.freeze([0.14, 58, 46, 36]),
      Object.freeze([0.3, 106, 87, 68]),
      Object.freeze([0.5, 166, 143, 117]),
      Object.freeze([0.68, 214, 193, 166]),
      Object.freeze([0.84, 243, 229, 207]),
      Object.freeze([0.95, 253, 246, 233]),
      Object.freeze([1.0, 255, 252, 245]),
    ]),
  }),

  dimensions: Object.freeze({
    mmPerInch: 25.4,
    cylinder: Object.freeze({
      diameterMm: 90,
      radiusMm: 45,
      heightMm: 140,
      circumferenceMm: Math.PI * 90,
      wallThicknessMm: 3.4,
      topRimHeightMm: 3.6,
      bottomBandMm: 2.5,
      baseDiameterMm: 99,
      baseHeightMm: 18,
      baseBevelMm: 2.2,
    }),
    plaque: Object.freeze({
      portrait: Object.freeze({ widthMm: 108, heightMm: 144, aspectRatio: 3 / 4 }),
      landscape: Object.freeze({ widthMm: 144, heightMm: 108, aspectRatio: 4 / 3 }),
      depthMm: 11.5,
      // Integrated stepped ivory gallery border ratios relative to shortest printed face edge
      steppedFrameRatios: Object.freeze({
        outerBorder: 0.088,
        innerStep: 0.036,
        outerDepth: 1.0,
        midStepDepth: 0.68,
        faceRecessOffset: 0.34,
        backingGlowMargin: 0.015,
      }),
      foot: Object.freeze({
        widthMm: 16,
        heightMm: 11,
        depthMm: 36,
        insetRatio: 0.24,
      }),
    }),
  }),

  wrapLimits: Object.freeze({
    lamp1: Object.freeze({
      minDeg: 55,
      maxDeg: 300,
      defaultCenterDeg: 0,
    }),
    lamp2: Object.freeze({
      minDeg: 50,
      maxDeg: 155,
      dividerGapDeg: 8,
      presets: Object.freeze({
        front: Object.freeze([-58, 58]),
        opposite: Object.freeze([0, 180]),
      }),
    }),
  }),

  clarityTiers: Object.freeze({
    great: Object.freeze({
      id: 'great',
      minPxPerIn: 180,
      color: '#2F7D57',
      message: 'Great clarity — this will look super crisp!',
    }),
    good: Object.freeze({
      id: 'good',
      minPxPerIn: 120,
      color: '#D97706',
      message: 'Good clarity — ready to craft.',
    }),
    low: Object.freeze({
      id: 'low',
      minPxPerIn: 0,
      color: '#D94F4F',
      message: 'Zoomed in a bit tight — zoom out slightly for sharper detail.',
    }),
  }),

  camera: Object.freeze({
    fovDeg: 34,
    cylinder: Object.freeze({
      radius: 4.15,
      minRadius: 2.55,
      maxRadius: 6.4,
      defaultThetaDeg: 0,
      defaultPhiDeg: 80,
      targetY: 0.06,
    }),
    plaquePortrait: Object.freeze({
      radius: 4.1,
      minRadius: 2.55,
      maxRadius: 6.2,
      defaultThetaDeg: -10,
      defaultPhiDeg: 84,
      targetY: 0.04,
    }),
    plaqueLandscape: Object.freeze({
      radius: 4.25,
      minRadius: 2.6,
      maxRadius: 6.4,
      defaultThetaDeg: -10,
      defaultPhiDeg: 84,
      targetY: 0.02,
    }),
    minPhiDeg: 34,
    maxPhiDeg: 112,
    damping: 0.11,
  }),
});

let activeConfig = defaultStudioDisplayConfig;

/** Return the active studio display config (defaults unless Phase 3 remote override was merged). */
export function getStudioDisplayConfig() {
  return activeConfig;
}

function isValidToneCurveStops(stops) {
  return (
    Array.isArray(stops) &&
    stops.length >= 2 &&
    stops.every(
      (stop) =>
        Array.isArray(stop) &&
        stop.length === 4 &&
        stop.every((n) => Number.isFinite(n)) &&
        stop[0] >= 0 &&
        stop[0] <= 1
    )
  );
}

/**
 * Shallow-safe merge for live Firestore `studio_display_config/active` calibration documents.
 * Validates numeric ranges before accepting remote overrides so malformed data never breaks rendering.
 * Accepts both nested keys (`lighting.*`, `dimensions.plaque.steppedFrameRatios.*`) and
 * top-level shorthand keys (`emissiveIntensity`, `toneCurveStops`, `frameBorderRatio`, `steppedFrameRatios`).
 *
 * @param {Record<string, any> | null | undefined} remoteDoc
 */
export function mergeStudioDisplayConfig(remoteDoc) {
  if (!remoteDoc || typeof remoteDoc !== 'object') {
    activeConfig = defaultStudioDisplayConfig;
    return activeConfig;
  }

  const nextLighting = { ...defaultStudioDisplayConfig.lighting };
  const rawEmissive =
    remoteDoc.lighting?.emissiveIntensity !== undefined
      ? remoteDoc.lighting.emissiveIntensity
      : remoteDoc.emissiveIntensity;
  const ei = Number(rawEmissive);
  if (rawEmissive !== undefined && Number.isFinite(ei) && ei >= 0.4 && ei <= 1.6) {
    nextLighting.emissiveIntensity = ei;
  }

  const rawStops = remoteDoc.lighting?.toneCurveStops ?? remoteDoc.toneCurveStops;
  if (isValidToneCurveStops(rawStops)) {
    nextLighting.toneCurveStops = rawStops;
  }

  const baseRatios = defaultStudioDisplayConfig.dimensions.plaque.steppedFrameRatios;
  const nextRatios = { ...baseRatios };
  const remoteRatios =
    remoteDoc.dimensions?.plaque?.steppedFrameRatios ?? remoteDoc.steppedFrameRatios;
  if (remoteRatios && typeof remoteRatios === 'object') {
    const ob = Number(remoteRatios.outerBorder);
    if (Number.isFinite(ob) && ob >= 0.04 && ob <= 0.18) nextRatios.outerBorder = ob;
    const is = Number(remoteRatios.innerStep);
    if (Number.isFinite(is) && is >= 0.01 && is < nextRatios.outerBorder) nextRatios.innerStep = is;
    const od = Number(remoteRatios.outerDepth);
    if (Number.isFinite(od) && od >= 0.5 && od <= 1.5) nextRatios.outerDepth = od;
    const md = Number(remoteRatios.midStepDepth);
    if (Number.isFinite(md) && md >= 0.3 && md <= 1.2) nextRatios.midStepDepth = md;
    const fr = Number(remoteRatios.faceRecessOffset);
    if (Number.isFinite(fr) && fr >= 0.1 && fr <= 0.7) nextRatios.faceRecessOffset = fr;
  }
  const flatBorder = Number(remoteDoc.frameBorderRatio);
  if (remoteDoc.frameBorderRatio !== undefined && Number.isFinite(flatBorder) && flatBorder >= 0.04 && flatBorder <= 0.18) {
    nextRatios.outerBorder = flatBorder;
    if (nextRatios.innerStep >= flatBorder) {
      nextRatios.innerStep = Number((flatBorder * 0.4).toFixed(4));
    }
  }

  const nextDimensions = {
    ...defaultStudioDisplayConfig.dimensions,
    plaque: {
      ...defaultStudioDisplayConfig.dimensions.plaque,
      steppedFrameRatios: nextRatios,
    },
  };

  const nextWrap = {
    lamp1: { ...defaultStudioDisplayConfig.wrapLimits.lamp1 },
    lamp2: { ...defaultStudioDisplayConfig.wrapLimits.lamp2 },
  };
  if (remoteDoc.wrapLimits?.lamp1) {
    const { minDeg, maxDeg } = remoteDoc.wrapLimits.lamp1;
    if (Number.isFinite(minDeg) && Number.isFinite(maxDeg) && minDeg >= 30 && maxDeg <= 340 && minDeg < maxDeg) {
      nextWrap.lamp1.minDeg = minDeg;
      nextWrap.lamp1.maxDeg = maxDeg;
    }
  }
  if (remoteDoc.wrapLimits?.lamp2) {
    const { minDeg, maxDeg, dividerGapDeg } = remoteDoc.wrapLimits.lamp2;
    if (Number.isFinite(minDeg) && Number.isFinite(maxDeg) && minDeg >= 30 && maxDeg <= 170 && minDeg < maxDeg) {
      nextWrap.lamp2.minDeg = minDeg;
      nextWrap.lamp2.maxDeg = maxDeg;
    }
    if (Number.isFinite(dividerGapDeg) && dividerGapDeg >= 2 && dividerGapDeg <= 30) {
      nextWrap.lamp2.dividerGapDeg = dividerGapDeg;
    }
  }

  activeConfig = {
    ...defaultStudioDisplayConfig,
    lighting: nextLighting,
    dimensions: nextDimensions,
    wrapLimits: nextWrap,
  };
  return activeConfig;
}

/**
 * Non-blocking optional live display calibration hook.
 * Silently attempts a single read of Firestore doc `studio_display_config/active` on startup.
 * If the document exists, merges validated visual overrides and triggers `onUpdated(config)`.
 * If offline, missing, unconfigured, or blocked by rules, silently retains local defaults
 * with zero console noise or startup delay.
 *
 * @param {import('firebase/firestore/lite').Firestore | null | undefined} db
 * @param {{
 *   onUpdated?: (config: typeof defaultStudioDisplayConfig) => void,
 *   readDoc?: (segments: string[]) => Promise<Record<string, any> | null>,
 * }} [options]
 * @returns {Promise<{ updated: boolean, config: typeof defaultStudioDisplayConfig }>}
 */
export async function hydrateStudioDisplayConfig(db, options = {}) {
  const { onUpdated, readDoc } = options;
  if (!readDoc && !db) {
    return { updated: false, config: activeConfig };
  }

  try {
    let remoteDoc = null;
    if (typeof readDoc === 'function') {
      remoteDoc = await readDoc([STUDIO_DISPLAY_CONFIG_COLLECTION, STUDIO_DISPLAY_CONFIG_DOC]);
    } else {
      const snap = await getDoc(doc(db, STUDIO_DISPLAY_CONFIG_COLLECTION, STUDIO_DISPLAY_CONFIG_DOC));
      remoteDoc = snap.exists() ? snap.data() : null;
    }

    if (!remoteDoc || typeof remoteDoc !== 'object') {
      return { updated: false, config: activeConfig };
    }

    const merged = mergeStudioDisplayConfig(remoteDoc);
    if (typeof onUpdated === 'function') {
      onUpdated(merged);
    }
    return { updated: true, config: merged };
  } catch {
    // Silent fallback — offline, unmerged rules, or absent doc must never pollute console.
    return { updated: false, config: activeConfig };
  }
}

/**
 * Backwards-compatible wrapper around `hydrateStudioDisplayConfig`.
 * @param {{ enabled?: boolean, db?: any, readDoc?: (segments: string[]) => Promise<object | null>, onUpdated?: (cfg: any) => void }} [options]
 */
export async function loadLiveStudioDisplayConfig(options = {}) {
  const { enabled = false, db = null, readDoc, onUpdated } = options;
  if (!enabled) {
    return activeConfig;
  }
  const res = await hydrateStudioDisplayConfig(db, { readDoc, onUpdated });
  return res.config;
}

export const studioDisplayConfig = defaultStudioDisplayConfig;
