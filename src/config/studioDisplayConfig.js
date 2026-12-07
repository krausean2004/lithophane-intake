import { doc, getDoc } from 'firebase/firestore/lite';

/**
 * Centralized physical dimensions, Beer-Lambert 4000K optical calibration, frame/base hardware
 * settings, cylinder wrap limits, and clarity guard thresholds.
 *
 * Syncs non-blockingly with public-read Firestore doc `studio_display_config/active`
 * (`schemaVersion: "1.0"`) published by Lithophane Suite, backed by synchronous
 * `localStorage` caching (`kk_studio_display_config_v1`) for zero-pop frame-1 rendering.
 */

export const STUDIO_DISPLAY_CONFIG_SCHEMA_VERSION = '1.0';
export const STUDIO_DISPLAY_CONFIG_COLLECTION = 'studio_display_config';
export const STUDIO_DISPLAY_CONFIG_DOC = 'active';
export const STUDIO_DISPLAY_CONFIG_STORAGE_KEY = 'kk_studio_display_config_v1';

const DEFAULT_TONE_CURVE_LUT = Object.freeze(Array.from({ length: 256 }, (_, i) => i));

export const defaultStudioDisplayConfig = Object.freeze({
  schemaVersion: STUDIO_DISPLAY_CONFIG_SCHEMA_VERSION,
  version: 1,
  publishedAt: null,

  optics: Object.freeze({
    kelvin: 4000,
    warmthToneCode: '4000K',
    minThicknessMm: 0.8,
    maxThicknessMm: 3.2,
    absorptionCoeff: 0.85,
    brightnessOffset: 0,
    backlightHex: '#FFF1DC',
    filamentHex: '#F5EFE2',
    toneCurveLut: DEFAULT_TONE_CURVE_LUT,
    toneMappingExposure: 1.02,
    emissiveHex: '#FFFFFF',
    emissiveIntensity: 0.96,
    internalLightHex: '#FFF1DC',
    internalLightIntensity: 2.4,
    ambientLightHex: '#EADFCE',
    ambientLightIntensity: 0.42,
    keyLightHex: '#FFF6E9',
    keyLightIntensity: 0.65,
    rimLightHex: '#D9E0EB',
    rimLightIntensity: 0.34,
  }),

  cylinder: Object.freeze({
    diameterMm: 90,
    heightMm: 140,
    wallThicknessMm: 3.4,
    topRimHeightMm: 3.6,
    bottomSkirtMm: 2.5,
    rearWallMode: 'diffused',
    rearWallThicknessMm: 1.2,
    baseDiameterMm: 99,
    baseHeightMm: 18,
    baseBevelMm: 2.2,
    baseColorHex: '#221F1C',
    baseRoughness: 0.76,
    topRimColorHex: '#FFF5E4',
    topRimEmissiveHex: '#FFEFD6',
    topRimEmissiveIntensity: 0.78,
    cordColorHex: '#171513',
  }),

  flatFrame: Object.freeze({
    portraitWidthMm: 108,
    portraitHeightMm: 144,
    landscapeWidthMm: 144,
    landscapeHeightMm: 108,
    depthMm: 11.5,
    borderWidthMm: 9.5,
    innerStepWidthMm: 3.9,
    outerBorderRatio: 0.088,
    innerStepRatio: 0.036,
    outerDepthRatio: 1.0,
    midStepDepthRatio: 0.68,
    faceRecessOffset: 0.34,
    backingGlowMargin: 0.015,
    frameColorHex: '#F4EAD9',
    frameStepColorHex: '#F7EFE0',
    frameBackColorHex: '#E9DEC9',
    frameRoughness: 0.48,
    frameEmissiveHex: '#FFEED3',
    frameEmissiveIntensity: 0.28,
    footColorHex: '#2A2623',
    footRoughness: 0.78,
    footWidthMm: 16,
    footHeightMm: 11,
    footDepthMm: 36,
    footInsetRatio: 0.24,
    cordColorHex: '#171513',
  }),

  lighting: Object.freeze({
    kelvin: 4000,
    warmthToneCode: '4000K',
    toneMappingExposure: 1.02,
    emissiveColor: 0xffffff,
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
    frameIvoryRoughness: 0.48,
    frameIvoryEmissive: 0xffeed3,
    frameIvoryEmissiveIntensity: 0.28,
    plaqueFootColor: 0x2a2623,
    // Plain unprinted backlit shell tone (warm-neutral 4000K ivory glow)
    shellGlowRgb: Object.freeze([249, 238, 219]),
    dividerGlowRgb: Object.freeze([253, 246, 232]),
    // Legacy reference stops retained for backwards compatibility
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
      bottomSkirtMm: 2.5,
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

/** Normalize `#RGB`, `#RRGGBB`, `RRGGBB`, or `0xRRGGBB` into `#RRGGBB` (or `fallbackHex`). */
export function parseHexColor(value, fallbackHex) {
  if (typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= 0xffffff) {
    return `#${value.toString(16).padStart(6, '0').toUpperCase()}`;
  }
  if (typeof value !== 'string') return fallbackHex;
  const trimmed = value.trim();
  const m6 = /^#?([0-9a-fA-F]{6})$/.exec(trimmed);
  if (m6) return `#${m6[1].toUpperCase()}`;
  const m3 = /^#?([0-9a-fA-F]{3})$/.exec(trimmed);
  if (m3) {
    const [r, g, b] = m3[1].toUpperCase();
    return `#${r}${r}${g}${g}${b}${b}`;
  }
  return fallbackHex;
}

/** Convert a `#RRGGBB` string (or valid hex int) to a 24-bit integer for Three.js colors. */
export function hexToInt(hex, fallback = 0xffffff) {
  const normalized = parseHexColor(hex, null);
  return normalized ? parseInt(normalized.slice(1), 16) : fallback;
}

/** Convert a `#RRGGBB` string to `[R, G, B]` bytes (`0..255`). */
export function hexToRgb(hex, fallback = [255, 255, 255]) {
  const n = hexToInt(hex, null);
  if (n === null) return fallback;
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function rgbToHex(r, g, b) {
  const toByte = (v) =>
    Math.max(0, Math.min(255, Math.round(v)))
      .toString(16)
      .padStart(2, '0')
      .toUpperCase();
  return `#${toByte(r)}${toByte(g)}${toByte(b)}`;
}

function shiftHexBrightness(hex, factor) {
  const [r, g, b] = hexToRgb(hex);
  if (factor >= 1) {
    const t = Math.min(1, factor - 1);
    return rgbToHex(r + (255 - r) * t, g + (255 - g) * t, b + (255 - b) * t);
  }
  return rgbToHex(r * factor, g * factor, b * factor);
}

function pickFiniteNumber(candidates, min, max, fallback) {
  for (const raw of candidates) {
    if (raw === undefined || raw === null || raw === '' || typeof raw === 'boolean') continue;
    const n = Number(raw);
    if (Number.isFinite(n) && n >= min && n <= max) {
      return n;
    }
  }
  return fallback;
}

function pickHexColor(candidates, fallbackHex) {
  for (const raw of candidates) {
    const parsed = parseHexColor(raw, null);
    if (parsed) return parsed;
  }
  return fallbackHex;
}

function normalizePublishedAt(raw) {
  if (raw === undefined || raw === null || raw === '') return null;
  try {
    if (typeof raw === 'object') {
      if (typeof raw.toDate === 'function') {
        const d = raw.toDate();
        return d instanceof Date && Number.isFinite(d.getTime()) ? d.toISOString() : null;
      }
      const secs = Number(raw.seconds ?? raw._seconds);
      if (Number.isFinite(secs)) {
        const nanos = Number(raw.nanoseconds ?? raw._nanoseconds) || 0;
        const d = new Date(secs * 1000 + Math.floor(nanos / 1e6));
        return Number.isFinite(d.getTime()) ? d.toISOString() : null;
      }
      return null;
    }
    if (typeof raw === 'number') {
      if (!Number.isFinite(raw) || raw <= 0) return null;
      const ms = raw < 1e11 ? raw * 1000 : raw;
      const d = new Date(ms);
      return Number.isFinite(d.getTime()) ? d.toISOString() : null;
    }
    if (typeof raw === 'string') {
      const trimmed = raw.trim();
      if (!trimmed) return null;
      const d = new Date(trimmed);
      return Number.isFinite(d.getTime()) ? d.toISOString() : null;
    }
  } catch {
    return null;
  }
  return null;
}

function isValidToneCurveStops(stops) {
  return (
    Array.isArray(stops) &&
    stops.length >= 2 &&
    stops.every(
      (stop) =>
        Array.isArray(stop) &&
        stop.length === 4 &&
        stop.every((n) => typeof n === 'number' && Number.isFinite(n)) &&
        stop[0] >= 0 &&
        stop[0] <= 1
    )
  );
}

/**
 * Validate a 256-entry toneCurveLut published by Lithophane Suite's `toneCurve.js`.
 * Supports standard `0..255` entries as well as normalized `0..1` float LUTs;
 * rejects wrong lengths, NaN, booleans, strings, or out-of-range values cleanly.
 */
function sanitizeToneCurveLut(rawLut, fallbackLut) {
  const isSeq = Array.isArray(rawLut) || (ArrayBuffer.isView(rawLut) && !(rawLut instanceof DataView));
  if (!isSeq || rawLut.length !== 256) return fallbackLut;

  let maxVal = -Infinity;
  let hasFractionalUnit = false;
  for (let i = 0; i < 256; i += 1) {
    const raw = rawLut[i];
    if (raw === null || raw === undefined || raw === '' || typeof raw === 'boolean') {
      return fallbackLut;
    }
    const n = Number(raw);
    if (!Number.isFinite(n) || n < 0 || n > 255) {
      return fallbackLut;
    }
    if (n > maxVal) maxVal = n;
    if (n > 0 && n < 1) hasFractionalUnit = true;
  }

  const scale = maxVal <= 1 && hasFractionalUnit ? 255 : 1;
  const out = new Array(256);
  for (let i = 0; i < 256; i += 1) {
    const v = Number(rawLut[i]) * scale;
    out[i] = Math.max(0, Math.min(255, Math.round(v * 1000) / 1000));
  }
  return Object.freeze(out);
}

function getDefaultStorage() {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      return window.localStorage;
    }
  } catch {
    // Restricted storage environment
  }
  return null;
}

function extractSerializableCalibration(config) {
  return {
    schemaVersion: STUDIO_DISPLAY_CONFIG_SCHEMA_VERSION,
    publishedAt: config.publishedAt ?? null,
    optics: {
      ...config.optics,
      toneCurveLut: Array.from(config.optics.toneCurveLut),
    },
    cylinder: { ...config.cylinder },
    flatFrame: { ...config.flatFrame },
    wrapLimits: {
      lamp1: { ...config.wrapLimits.lamp1 },
      lamp2: {
        minDeg: config.wrapLimits.lamp2.minDeg,
        maxDeg: config.wrapLimits.lamp2.maxDeg,
        dividerGapDeg: config.wrapLimits.lamp2.dividerGapDeg,
      },
    },
  };
}

function persistCachedCalibration(config, storage = getDefaultStorage()) {
  if (!storage || typeof storage.setItem !== 'function') return false;
  try {
    const envelope = {
      schemaVersion: STUDIO_DISPLAY_CONFIG_SCHEMA_VERSION,
      cachedAt: new Date().toISOString(),
      publishedAt: config.publishedAt ?? null,
      config: extractSerializableCalibration(config),
    };
    storage.setItem(STUDIO_DISPLAY_CONFIG_STORAGE_KEY, JSON.stringify(envelope));
    return true;
  } catch {
    return false;
  }
}

/**
 * Pure validator & merger for `schemaVersion: "1.0"` calibration documents (`optics`,
 * `cylinder`, `flatFrame`, `publishedAt`) plus backwards-compatible legacy fields.
 * Every missing, malformed, or out-of-range field falls back cleanly to defaults.
 *
 * @param {Record<string, any> | null | undefined} remoteDoc
 */
export function resolveStudioDisplayConfig(remoteDoc) {
  if (!remoteDoc || typeof remoteDoc !== 'object' || Array.isArray(remoteDoc)) {
    return defaultStudioDisplayConfig;
  }

  const dOpt = defaultStudioDisplayConfig.optics;
  const dCyl = defaultStudioDisplayConfig.cylinder;
  const dFrm = defaultStudioDisplayConfig.flatFrame;
  const dLight = defaultStudioDisplayConfig.lighting;

  const rOpt = remoteDoc.optics && typeof remoteDoc.optics === 'object' ? remoteDoc.optics : {};
  const rCyl = remoteDoc.cylinder && typeof remoteDoc.cylinder === 'object' ? remoteDoc.cylinder : {};
  const rFrm = remoteDoc.flatFrame && typeof remoteDoc.flatFrame === 'object' ? remoteDoc.flatFrame : {};
  const rLight = remoteDoc.lighting && typeof remoteDoc.lighting === 'object' ? remoteDoc.lighting : {};
  const rDimCyl =
    remoteDoc.dimensions?.cylinder && typeof remoteDoc.dimensions.cylinder === 'object'
      ? remoteDoc.dimensions.cylinder
      : {};
  const rDimPlaque =
    remoteDoc.dimensions?.plaque && typeof remoteDoc.dimensions.plaque === 'object'
      ? remoteDoc.dimensions.plaque
      : {};

  // ---- 1. Optics (locked 4000K + Beer-Lambert parameters + lighting intensities) ----
  let minThicknessMm = pickFiniteNumber([rOpt.minThicknessMm], 0.2, 3.5, dOpt.minThicknessMm);
  let maxThicknessMm = pickFiniteNumber([rOpt.maxThicknessMm], 0.6, 8.0, dOpt.maxThicknessMm);
  if (minThicknessMm >= maxThicknessMm - 0.1) {
    minThicknessMm = dOpt.minThicknessMm;
    maxThicknessMm = dOpt.maxThicknessMm;
  }

  const backlightHex = pickHexColor(
    [rOpt.backlightHex, rOpt.backlightColorHex, rOpt.backlightColor],
    dOpt.backlightHex
  );
  const filamentHex = pickHexColor(
    [rOpt.filamentHex, rOpt.filamentColorHex, rOpt.filamentColor],
    dOpt.filamentHex
  );
  const internalLightHex = pickHexColor(
    [rOpt.internalLightHex, rOpt.internalLightColor, rLight.internalLightColor, rOpt.backlightHex],
    backlightHex
  );
  const emissiveHex = pickHexColor(
    [rOpt.emissiveHex, rOpt.emissiveColor, rLight.emissiveColor],
    dOpt.emissiveHex
  );
  const emissiveIntensity = pickFiniteNumber(
    [rOpt.emissiveIntensity, rLight.emissiveIntensity, remoteDoc.emissiveIntensity],
    0.2,
    2.2,
    dOpt.emissiveIntensity
  );

  const nextOptics = Object.freeze({
    kelvin: 4000,
    warmthToneCode: '4000K',
    minThicknessMm,
    maxThicknessMm,
    absorptionCoeff: pickFiniteNumber(
      [rOpt.absorptionCoeff, rOpt.absorptionCoefficient],
      0.05,
      6.0,
      dOpt.absorptionCoeff
    ),
    brightnessOffset: pickFiniteNumber([rOpt.brightnessOffset], -0.5, 0.5, dOpt.brightnessOffset),
    backlightHex,
    filamentHex,
    toneCurveLut: sanitizeToneCurveLut(rOpt.toneCurveLut ?? remoteDoc.toneCurveLut, dOpt.toneCurveLut),
    toneMappingExposure: pickFiniteNumber(
      [rOpt.toneMappingExposure, rOpt.exposure, rLight.toneMappingExposure],
      0.4,
      2.2,
      dOpt.toneMappingExposure
    ),
    emissiveHex,
    emissiveIntensity,
    internalLightHex,
    internalLightIntensity: pickFiniteNumber(
      [rOpt.internalLightIntensity, rLight.internalLightIntensity],
      0,
      8.0,
      dOpt.internalLightIntensity
    ),
    ambientLightHex: pickHexColor(
      [rOpt.ambientLightHex, rOpt.ambientLightColor, rLight.ambientLightColor],
      dOpt.ambientLightHex
    ),
    ambientLightIntensity: pickFiniteNumber(
      [rOpt.ambientLightIntensity, rLight.ambientLightIntensity],
      0,
      3.0,
      dOpt.ambientLightIntensity
    ),
    keyLightHex: pickHexColor(
      [rOpt.keyLightHex, rOpt.keyLightColor, rLight.keyLightColor],
      dOpt.keyLightHex
    ),
    keyLightIntensity: pickFiniteNumber(
      [rOpt.keyLightIntensity, rLight.keyLightIntensity],
      0,
      3.0,
      dOpt.keyLightIntensity
    ),
    rimLightHex: pickHexColor(
      [rOpt.rimLightHex, rOpt.rimLightColor, rLight.rimLightColor],
      dOpt.rimLightHex
    ),
    rimLightIntensity: pickFiniteNumber(
      [rOpt.rimLightIntensity, rLight.rimLightIntensity],
      0,
      3.0,
      dOpt.rimLightIntensity
    ),
  });

  // ---- 2. Cylinder lamp geometry, rear wall mode & puck base ----
  const cylDiameterMm = pickFiniteNumber([rCyl.diameterMm, rDimCyl.diameterMm], 45, 200, dCyl.diameterMm);
  const cylHeightMm = pickFiniteNumber([rCyl.heightMm, rDimCyl.heightMm], 60, 280, dCyl.heightMm);
  const cylWallMm = pickFiniteNumber(
    [rCyl.wallThicknessMm, rDimCyl.wallThicknessMm],
    1.2,
    10,
    dCyl.wallThicknessMm
  );
  const topRimHeightMm = pickFiniteNumber(
    [rCyl.topRimHeightMm, rCyl.topRimMm, rDimCyl.topRimHeightMm],
    0,
    18,
    dCyl.topRimHeightMm
  );
  const bottomSkirtMm = pickFiniteNumber(
    [rCyl.bottomSkirtMm, rCyl.bottomSkirtHeightMm, rCyl.bottomBandMm, rDimCyl.bottomBandMm],
    0,
    20,
    dCyl.bottomSkirtMm
  );
  const rawRearMode = typeof rCyl.rearWallMode === 'string' ? rCyl.rearWallMode.trim().toLowerCase() : '';
  const rearWallMode =
    rawRearMode === 'solid' || rawRearMode === 'diffused' ? rawRearMode : dCyl.rearWallMode;
  const rearWallThicknessMm = pickFiniteNumber(
    [rCyl.rearWallThicknessMm],
    0.4,
    8.0,
    dCyl.rearWallThicknessMm
  );
  const fallbackBaseDiameterMm =
    cylDiameterMm === dCyl.diameterMm ? dCyl.baseDiameterMm : cylDiameterMm + 9;
  const baseDiameterMm = pickFiniteNumber(
    [rCyl.baseDiameterMm, rDimCyl.baseDiameterMm],
    Math.max(48, cylDiameterMm * 0.85),
    240,
    fallbackBaseDiameterMm
  );
  const baseHeightMm = pickFiniteNumber([rCyl.baseHeightMm, rDimCyl.baseHeightMm], 5, 50, dCyl.baseHeightMm);
  const baseBevelMm = pickFiniteNumber([rCyl.baseBevelMm, rDimCyl.baseBevelMm], 0, 8, dCyl.baseBevelMm);
  const baseColorHex = pickHexColor([rCyl.baseColorHex, rCyl.baseColor, rLight.baseColor], dCyl.baseColorHex);
  const baseRoughness = pickFiniteNumber(
    [rCyl.baseRoughness, rLight.baseRoughness],
    0.05,
    1.0,
    dCyl.baseRoughness
  );
  const topRimColorHex = pickHexColor(
    [rCyl.topRimColorHex, rCyl.topRimColor, rLight.topRimColor],
    dCyl.topRimColorHex
  );
  const topRimEmissiveHex = pickHexColor(
    [rCyl.topRimEmissiveHex, rCyl.topRimEmissive, rLight.topRimEmissive],
    dCyl.topRimEmissiveHex
  );
  const topRimEmissiveIntensity = pickFiniteNumber(
    [rCyl.topRimEmissiveIntensity, rLight.topRimEmissiveIntensity],
    0,
    2.2,
    dCyl.topRimEmissiveIntensity
  );
  const cylCordHex = pickHexColor([rCyl.cordColorHex, rLight.cordColor], dCyl.cordColorHex);

  const nextCylinder = Object.freeze({
    diameterMm: cylDiameterMm,
    heightMm: cylHeightMm,
    wallThicknessMm: cylWallMm,
    topRimHeightMm,
    bottomSkirtMm,
    rearWallMode,
    rearWallThicknessMm,
    baseDiameterMm,
    baseHeightMm,
    baseBevelMm,
    baseColorHex,
    baseRoughness,
    topRimColorHex,
    topRimEmissiveHex,
    topRimEmissiveIntensity,
    cordColorHex: cylCordHex,
  });

  // ---- 3. Framed Light Plaque geometry, stepped border, ivory finish & tabletop feet ----
  const portraitWidthMm = pickFiniteNumber(
    [rFrm.portraitWidthMm, rFrm.portrait?.widthMm, rDimPlaque.portrait?.widthMm],
    50,
    300,
    dFrm.portraitWidthMm
  );
  const portraitHeightMm = pickFiniteNumber(
    [rFrm.portraitHeightMm, rFrm.portrait?.heightMm, rDimPlaque.portrait?.heightMm],
    50,
    300,
    dFrm.portraitHeightMm
  );
  const landscapeWidthMm = pickFiniteNumber(
    [rFrm.landscapeWidthMm, rFrm.landscape?.widthMm, rDimPlaque.landscape?.widthMm],
    50,
    300,
    rFrm.portraitHeightMm !== undefined && rFrm.landscapeWidthMm === undefined
      ? portraitHeightMm
      : dFrm.landscapeWidthMm
  );
  const landscapeHeightMm = pickFiniteNumber(
    [rFrm.landscapeHeightMm, rFrm.landscape?.heightMm, rDimPlaque.landscape?.heightMm],
    50,
    300,
    rFrm.portraitWidthMm !== undefined && rFrm.landscapeHeightMm === undefined
      ? portraitWidthMm
      : dFrm.landscapeHeightMm
  );
  const plaqueDepthMm = pickFiniteNumber(
    [rFrm.depthMm, rFrm.frameDepthMm, rFrm.borderDepthMm, rDimPlaque.depthMm],
    4,
    40,
    dFrm.depthMm
  );

  const shortEdgeMm = Math.min(portraitWidthMm, portraitHeightMm);
  const remoteRatios =
    rFrm.steppedFrameRatios ?? rDimPlaque.steppedFrameRatios ?? remoteDoc.steppedFrameRatios ?? {};

  const mmOuterBorder = pickFiniteNumber([rFrm.borderWidthMm, rFrm.outerBorderMm], 3, 36, null);
  let outerBorderRatio = pickFiniteNumber(
    [
      rFrm.outerBorderRatio,
      rFrm.outerBorder,
      remoteRatios?.outerBorder,
      remoteDoc.frameBorderRatio,
      mmOuterBorder !== null ? mmOuterBorder / shortEdgeMm : undefined,
    ],
    0.04,
    0.18,
    dFrm.outerBorderRatio
  );

  const mmInnerStep = pickFiniteNumber([rFrm.innerStepWidthMm, rFrm.innerStepMm], 0.8, 22, null);
  let innerStepRatio = pickFiniteNumber(
    [
      rFrm.innerStepRatio,
      rFrm.innerStep,
      remoteRatios?.innerStep,
      mmInnerStep !== null ? mmInnerStep / shortEdgeMm : undefined,
    ],
    0.01,
    0.16,
    dFrm.innerStepRatio
  );
  if (innerStepRatio >= outerBorderRatio) {
    innerStepRatio = Number((outerBorderRatio * 0.4).toFixed(4));
  }

  const mmMidDepth = pickFiniteNumber([rFrm.innerStepDepthMm, rFrm.midStepDepthMm], 1.5, 36, null);
  const mmRecess = pickFiniteNumber([rFrm.faceRecessMm], 0.5, 24, null);
  const outerDepthRatio = pickFiniteNumber(
    [rFrm.outerDepthRatio, rFrm.outerDepth, remoteRatios?.outerDepth],
    0.5,
    1.5,
    dFrm.outerDepthRatio
  );
  const midStepDepthRatio = pickFiniteNumber(
    [
      rFrm.midStepDepthRatio,
      rFrm.midStepDepth,
      remoteRatios?.midStepDepth,
      mmMidDepth !== null ? mmMidDepth / plaqueDepthMm : undefined,
    ],
    0.3,
    1.2,
    dFrm.midStepDepthRatio
  );
  const faceRecessOffset = pickFiniteNumber(
    [
      rFrm.faceRecessOffset,
      remoteRatios?.faceRecessOffset,
      mmRecess !== null ? mmRecess / plaqueDepthMm : undefined,
    ],
    0.1,
    0.7,
    dFrm.faceRecessOffset
  );
  const backingGlowMargin = pickFiniteNumber(
    [rFrm.backingGlowMargin, remoteRatios?.backingGlowMargin],
    0,
    0.08,
    dFrm.backingGlowMargin
  );

  const explicitFrameHex = pickHexColor(
    [rFrm.frameColorHex, rFrm.ivoryColorHex, rFrm.frameIvoryHex, rFrm.colorHex, rLight.frameIvoryColor],
    null
  );
  const frameColorHex = explicitFrameHex ?? dFrm.frameColorHex;
  const frameStepColorHex = pickHexColor(
    [rFrm.frameStepColorHex, rFrm.stepColorHex],
    explicitFrameHex ? shiftHexBrightness(frameColorHex, 1.24) : dFrm.frameStepColorHex
  );
  const frameBackColorHex = pickHexColor(
    [rFrm.frameBackColorHex, rFrm.backColorHex],
    explicitFrameHex ? shiftHexBrightness(frameColorHex, 0.94) : dFrm.frameBackColorHex
  );
  const frameRoughness = pickFiniteNumber(
    [rFrm.frameRoughness, rFrm.ivoryRoughness, rFrm.roughness, rLight.frameIvoryRoughness],
    0.05,
    1.0,
    dFrm.frameRoughness
  );
  const frameEmissiveHex = pickHexColor(
    [rFrm.frameEmissiveHex, rFrm.ivoryEmissiveHex, rFrm.emissiveHex, rLight.frameIvoryEmissive],
    dFrm.frameEmissiveHex
  );
  const frameEmissiveIntensity = pickFiniteNumber(
    [rFrm.frameEmissiveIntensity, rFrm.ivoryEmissiveIntensity, rLight.frameIvoryEmissiveIntensity],
    0,
    1.6,
    dFrm.frameEmissiveIntensity
  );
  const footColorHex = pickHexColor(
    [rFrm.footColorHex, rFrm.standColorHex, rFrm.footColor, rLight.plaqueFootColor],
    dFrm.footColorHex
  );
  const footRoughness = pickFiniteNumber([rFrm.footRoughness], 0.05, 1.0, dFrm.footRoughness);
  const footWidthMm = pickFiniteNumber([rFrm.footWidthMm, rDimPlaque.foot?.widthMm], 6, 48, dFrm.footWidthMm);
  const footHeightMm = pickFiniteNumber([rFrm.footHeightMm, rDimPlaque.foot?.heightMm], 4, 32, dFrm.footHeightMm);
  const footDepthMm = pickFiniteNumber([rFrm.footDepthMm, rDimPlaque.foot?.depthMm], 14, 80, dFrm.footDepthMm);
  const footInsetRatio = pickFiniteNumber(
    [rFrm.footInsetRatio, rDimPlaque.foot?.insetRatio],
    0.08,
    0.42,
    dFrm.footInsetRatio
  );
  const frameCordHex = pickHexColor([rFrm.cordColorHex, rLight.cordColor], dFrm.cordColorHex);

  const nextFlatFrame = Object.freeze({
    portraitWidthMm,
    portraitHeightMm,
    landscapeWidthMm,
    landscapeHeightMm,
    depthMm: plaqueDepthMm,
    borderWidthMm: Number((outerBorderRatio * shortEdgeMm).toFixed(2)),
    innerStepWidthMm: Number((innerStepRatio * shortEdgeMm).toFixed(2)),
    outerBorderRatio,
    innerStepRatio,
    outerDepthRatio,
    midStepDepthRatio,
    faceRecessOffset,
    backingGlowMargin,
    frameColorHex,
    frameStepColorHex,
    frameBackColorHex,
    frameRoughness,
    frameEmissiveHex,
    frameEmissiveIntensity,
    footColorHex,
    footRoughness,
    footWidthMm,
    footHeightMm,
    footDepthMm,
    footInsetRatio,
    cordColorHex: frameCordHex,
  });

  // ---- 4. Synchronized legacy `lighting` & `dimensions` views ----
  const rawStops = rLight.toneCurveStops ?? remoteDoc.toneCurveStops;
  const nextLighting = Object.freeze({
    ...dLight,
    kelvin: 4000,
    warmthToneCode: '4000K',
    toneMappingExposure: nextOptics.toneMappingExposure,
    emissiveColor: hexToInt(nextOptics.emissiveHex, dLight.emissiveColor),
    emissiveIntensity: nextOptics.emissiveIntensity,
    internalLightColor: hexToInt(nextOptics.internalLightHex, dLight.internalLightColor),
    internalLightIntensity: nextOptics.internalLightIntensity,
    ambientLightColor: hexToInt(nextOptics.ambientLightHex, dLight.ambientLightColor),
    ambientLightIntensity: nextOptics.ambientLightIntensity,
    keyLightColor: hexToInt(nextOptics.keyLightHex, dLight.keyLightColor),
    keyLightIntensity: nextOptics.keyLightIntensity,
    rimLightColor: hexToInt(nextOptics.rimLightHex, dLight.rimLightColor),
    rimLightIntensity: nextOptics.rimLightIntensity,
    topRimColor: hexToInt(nextCylinder.topRimColorHex, dLight.topRimColor),
    topRimEmissive: hexToInt(nextCylinder.topRimEmissiveHex, dLight.topRimEmissive),
    topRimEmissiveIntensity: nextCylinder.topRimEmissiveIntensity,
    baseColor: hexToInt(nextCylinder.baseColorHex, dLight.baseColor),
    baseRoughness: nextCylinder.baseRoughness,
    cordColor: hexToInt(nextCylinder.cordColorHex, dLight.cordColor),
    frameIvoryColor: hexToInt(nextFlatFrame.frameColorHex, dLight.frameIvoryColor),
    frameIvoryRoughness: nextFlatFrame.frameRoughness,
    frameIvoryEmissive: hexToInt(nextFlatFrame.frameEmissiveHex, dLight.frameIvoryEmissive),
    frameIvoryEmissiveIntensity: nextFlatFrame.frameEmissiveIntensity,
    plaqueFootColor: hexToInt(nextFlatFrame.footColorHex, dLight.plaqueFootColor),
    toneCurveStops: isValidToneCurveStops(rawStops) ? rawStops : dLight.toneCurveStops,
  });

  const nextDimensions = Object.freeze({
    mmPerInch: defaultStudioDisplayConfig.dimensions.mmPerInch,
    cylinder: Object.freeze({
      diameterMm: nextCylinder.diameterMm,
      radiusMm: nextCylinder.diameterMm / 2,
      heightMm: nextCylinder.heightMm,
      circumferenceMm: Math.PI * nextCylinder.diameterMm,
      wallThicknessMm: nextCylinder.wallThicknessMm,
      topRimHeightMm: nextCylinder.topRimHeightMm,
      bottomBandMm: nextCylinder.bottomSkirtMm,
      bottomSkirtMm: nextCylinder.bottomSkirtMm,
      baseDiameterMm: nextCylinder.baseDiameterMm,
      baseHeightMm: nextCylinder.baseHeightMm,
      baseBevelMm: nextCylinder.baseBevelMm,
    }),
    plaque: Object.freeze({
      portrait: Object.freeze({
        widthMm: nextFlatFrame.portraitWidthMm,
        heightMm: nextFlatFrame.portraitHeightMm,
        aspectRatio: nextFlatFrame.portraitWidthMm / nextFlatFrame.portraitHeightMm,
      }),
      landscape: Object.freeze({
        widthMm: nextFlatFrame.landscapeWidthMm,
        heightMm: nextFlatFrame.landscapeHeightMm,
        aspectRatio: nextFlatFrame.landscapeWidthMm / nextFlatFrame.landscapeHeightMm,
      }),
      depthMm: nextFlatFrame.depthMm,
      steppedFrameRatios: Object.freeze({
        outerBorder: nextFlatFrame.outerBorderRatio,
        innerStep: nextFlatFrame.innerStepRatio,
        outerDepth: nextFlatFrame.outerDepthRatio,
        midStepDepth: nextFlatFrame.midStepDepthRatio,
        faceRecessOffset: nextFlatFrame.faceRecessOffset,
        backingGlowMargin: nextFlatFrame.backingGlowMargin,
      }),
      foot: Object.freeze({
        widthMm: nextFlatFrame.footWidthMm,
        heightMm: nextFlatFrame.footHeightMm,
        depthMm: nextFlatFrame.footDepthMm,
        insetRatio: nextFlatFrame.footInsetRatio,
      }),
    }),
  });

  // ---- 5. Wrap limits ----
  const nextWrap = {
    lamp1: { ...defaultStudioDisplayConfig.wrapLimits.lamp1 },
    lamp2: { ...defaultStudioDisplayConfig.wrapLimits.lamp2 },
  };
  if (remoteDoc.wrapLimits?.lamp1 && typeof remoteDoc.wrapLimits.lamp1 === 'object') {
    const minDeg = pickFiniteNumber([remoteDoc.wrapLimits.lamp1.minDeg], 30, 339, null);
    const maxDeg = pickFiniteNumber([remoteDoc.wrapLimits.lamp1.maxDeg], 31, 340, null);
    if (minDeg !== null && maxDeg !== null && minDeg < maxDeg) {
      nextWrap.lamp1.minDeg = minDeg;
      nextWrap.lamp1.maxDeg = maxDeg;
    }
  }
  if (remoteDoc.wrapLimits?.lamp2 && typeof remoteDoc.wrapLimits.lamp2 === 'object') {
    const minDeg = pickFiniteNumber([remoteDoc.wrapLimits.lamp2.minDeg], 30, 169, null);
    const maxDeg = pickFiniteNumber([remoteDoc.wrapLimits.lamp2.maxDeg], 31, 170, null);
    if (minDeg !== null && maxDeg !== null && minDeg < maxDeg) {
      nextWrap.lamp2.minDeg = minDeg;
      nextWrap.lamp2.maxDeg = maxDeg;
    }
    const gap = pickFiniteNumber([remoteDoc.wrapLimits.lamp2.dividerGapDeg], 2, 30, null);
    if (gap !== null) {
      nextWrap.lamp2.dividerGapDeg = gap;
    }
  }

  return Object.freeze({
    schemaVersion: STUDIO_DISPLAY_CONFIG_SCHEMA_VERSION,
    version: 1,
    publishedAt: normalizePublishedAt(remoteDoc.publishedAt),
    optics: nextOptics,
    cylinder: nextCylinder,
    flatFrame: nextFlatFrame,
    lighting: nextLighting,
    dimensions: nextDimensions,
    wrapLimits: Object.freeze({
      lamp1: Object.freeze(nextWrap.lamp1),
      lamp2: Object.freeze(nextWrap.lamp2),
    }),
    clarityTiers: defaultStudioDisplayConfig.clarityTiers,
    camera: defaultStudioDisplayConfig.camera,
  });
}

let activeConfig = defaultStudioDisplayConfig;
let syncMeta = Object.freeze({
  source: 'default',
  publishedAt: null,
  syncedAt: null,
  cachedAt: null,
});
let inFlightHydration = null;

/** Return the active studio display config (live, cached, or local defaults). */
export function getStudioDisplayConfig() {
  return activeConfig;
}

/** Return metadata describing the active calibration source (`"live" | "cache" | "default"`). */
export function getStudioDisplaySyncMeta() {
  return syncMeta;
}

/**
 * Validate and apply a remote/cached calibration snapshot as the active studio display config.
 * Passing `null` or `undefined` cleanly restores `defaultStudioDisplayConfig`.
 *
 * @param {Record<string, any> | null | undefined} remoteDoc
 * @param {{ source?: 'live' | 'cache' | 'default', syncedAt?: string | null, cachedAt?: string | null }} [metaOverride]
 */
export function mergeStudioDisplayConfig(remoteDoc, metaOverride) {
  if (!remoteDoc || typeof remoteDoc !== 'object' || Array.isArray(remoteDoc)) {
    activeConfig = defaultStudioDisplayConfig;
    syncMeta = Object.freeze({
      source: 'default',
      publishedAt: null,
      syncedAt: null,
      cachedAt: null,
    });
    return activeConfig;
  }

  activeConfig = resolveStudioDisplayConfig(remoteDoc);
  if (metaOverride && typeof metaOverride === 'object') {
    const src =
      metaOverride.source === 'live' || metaOverride.source === 'cache' || metaOverride.source === 'default'
        ? metaOverride.source
        : 'live';
    syncMeta = Object.freeze({
      source: src,
      publishedAt: activeConfig.publishedAt,
      syncedAt: metaOverride.syncedAt ?? null,
      cachedAt: metaOverride.cachedAt ?? null,
    });
  }
  return activeConfig;
}

/**
 * Synchronously hydrate any previously cached calibration from `localStorage`
 * (`kk_studio_display_config_v1`) so frame 1 renders with zero pop.
 *
 * @param {Pick<Storage, 'getItem'> | null} [storage]
 * @returns {{ loaded: boolean, config: typeof defaultStudioDisplayConfig, meta: typeof syncMeta }}
 */
export function loadCachedStudioDisplayConfig(storage = getDefaultStorage()) {
  if (!storage || typeof storage.getItem !== 'function') {
    return { loaded: false, config: activeConfig, meta: syncMeta };
  }
  try {
    const raw = storage.getItem(STUDIO_DISPLAY_CONFIG_STORAGE_KEY);
    if (!raw) {
      return { loaded: false, config: activeConfig, meta: syncMeta };
    }
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return { loaded: false, config: activeConfig, meta: syncMeta };
    }
    const payload = parsed.config && typeof parsed.config === 'object' ? parsed.config : parsed;
    const mergedPayload =
      payload.publishedAt !== undefined ? payload : { ...payload, publishedAt: parsed.publishedAt ?? null };
    const cachedAt = normalizePublishedAt(parsed.cachedAt);
    mergeStudioDisplayConfig(mergedPayload, {
      source: 'cache',
      syncedAt: null,
      cachedAt,
    });
    return { loaded: true, config: activeConfig, meta: syncMeta };
  } catch {
    return { loaded: false, config: activeConfig, meta: syncMeta };
  }
}

/** Remove any locally cached calibration snapshot (`kk_studio_display_config_v1`). */
export function clearCachedStudioDisplayConfig(storage = getDefaultStorage()) {
  if (!storage || typeof storage.removeItem !== 'function') return;
  try {
    storage.removeItem(STUDIO_DISPLAY_CONFIG_STORAGE_KEY);
  } catch {
    // ignore
  }
}

// Synchronously load cached calibration on startup for zero-pop frame 1 rendering.
loadCachedStudioDisplayConfig();

/**
 * Non-blocking live calibration hydrator for Firestore doc `studio_display_config/active`.
 *
 * Accepts either:
 *   `hydrateStudioDisplayConfig(db, onUpdate, { force = false, readDoc, storage })`
 * or legacy options form:
 *   `hydrateStudioDisplayConfig(db, { onUpdated, readDoc, force, storage })`
 *
 * Silently retains cached/default config when offline, missing, unconfigured, or denied.
 *
 * @param {import('firebase/firestore/lite').Firestore | null | undefined} db
 * @param {((config: typeof defaultStudioDisplayConfig, meta: typeof syncMeta) => void) | Record<string, any>} [onUpdateOrOptions]
 * @param {{
 *   force?: boolean,
 *   readDoc?: (segments: string[]) => Promise<Record<string, any> | null>,
 *   storage?: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> | null,
 * }} [maybeOptions]
 * @returns {Promise<{ updated: boolean, config: typeof defaultStudioDisplayConfig, meta: typeof syncMeta }>}
 */
export async function hydrateStudioDisplayConfig(db, onUpdateOrOptions, maybeOptions = {}) {
  let onUpdate = null;
  let opts = {};

  if (typeof onUpdateOrOptions === 'function') {
    onUpdate = onUpdateOrOptions;
    opts = maybeOptions && typeof maybeOptions === 'object' ? maybeOptions : {};
  } else if (onUpdateOrOptions && typeof onUpdateOrOptions === 'object') {
    opts = onUpdateOrOptions;
    onUpdate =
      typeof opts.onUpdate === 'function'
        ? opts.onUpdate
        : typeof opts.onUpdated === 'function'
          ? opts.onUpdated
          : null;
  } else if (maybeOptions && typeof maybeOptions === 'object') {
    opts = maybeOptions;
    onUpdate =
      typeof opts.onUpdate === 'function'
        ? opts.onUpdate
        : typeof opts.onUpdated === 'function'
          ? opts.onUpdated
          : null;
  }

  const { force = false, readDoc, storage = getDefaultStorage() } = opts;
  const hasCustomReader = typeof readDoc === 'function';

  if (!hasCustomReader && !db) {
    return { updated: false, config: activeConfig, meta: syncMeta };
  }

  if (!force && !hasCustomReader && inFlightHydration) {
    const shared = await inFlightHydration;
    if (shared.updated && typeof onUpdate === 'function') {
      onUpdate(shared.config, shared.meta);
    }
    return shared;
  }

  if (!force && !hasCustomReader && syncMeta.source === 'live') {
    return { updated: false, config: activeConfig, meta: syncMeta };
  }

  const runFetch = async () => {
    try {
      let remoteDoc = null;
      if (hasCustomReader) {
        remoteDoc = await readDoc([STUDIO_DISPLAY_CONFIG_COLLECTION, STUDIO_DISPLAY_CONFIG_DOC]);
      } else {
        const snap = await getDoc(doc(db, STUDIO_DISPLAY_CONFIG_COLLECTION, STUDIO_DISPLAY_CONFIG_DOC));
        remoteDoc = snap.exists() ? snap.data() : null;
      }

      if (!remoteDoc || typeof remoteDoc !== 'object' || Array.isArray(remoteDoc)) {
        return { updated: false, config: activeConfig, meta: syncMeta };
      }

      const nowIso = new Date().toISOString();
      const merged = mergeStudioDisplayConfig(remoteDoc, {
        source: 'live',
        syncedAt: nowIso,
        cachedAt: nowIso,
      });
      persistCachedCalibration(merged, storage);

      if (typeof onUpdate === 'function') {
        onUpdate(merged, syncMeta);
      }
      return { updated: true, config: merged, meta: syncMeta };
    } catch {
      // Silent fallback — offline, unmerged rules, or absent doc must never pollute console.
      return { updated: false, config: activeConfig, meta: syncMeta };
    }
  };

  if (hasCustomReader) {
    return runFetch();
  }

  const promise = runFetch().finally(() => {
    if (inFlightHydration === promise) {
      inFlightHydration = null;
    }
  });
  inFlightHydration = promise;
  return promise;
}

/**
 * Backwards-compatible wrapper around `hydrateStudioDisplayConfig`.
 * @param {{ enabled?: boolean, db?: any, force?: boolean, readDoc?: (segments: string[]) => Promise<object | null>, onUpdated?: (cfg: any) => void }} [options]
 */
export async function loadLiveStudioDisplayConfig(options = {}) {
  const { enabled = false, db = null, force = false, readDoc, onUpdated } = options;
  if (!enabled) {
    return activeConfig;
  }
  const res = await hydrateStudioDisplayConfig(db, onUpdated, { force, readDoc });
  return res.config;
}

export const studioDisplayConfig = defaultStudioDisplayConfig;
