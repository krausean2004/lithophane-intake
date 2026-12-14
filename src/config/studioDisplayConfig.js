import { doc, getDoc } from 'firebase/firestore/lite';

/**
 * Centralized physical dimensions, exact Pane 02 Beer-Lambert 4000K optical calibration,
 * dark matte self-standing lightbox & cylinder hardware settings, wrap limits, and clarity guard.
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
    absorptionCoeff: 1.62, // Bambu Jade White default (Ivory Matte: 1.88 /mm)
    invertHeightmap: false,
    brightnessOffset: 0,
    backlightHex: '#FFF1D8', // 4000K Neutral LED -> linear [1.000000, 0.880825, 0.686685]
    filamentHex: '#EBE8E3', // Bambu Jade White PLA albedo [0.92, 0.91, 0.89]
    ledRadiance: 3.25,
    backlightIntensity: 1.0,
    emissiveHex: '#FFFFFF',
    emissiveIntensity: 3.25, // = ledRadiance * backlightIntensity
    scatterWarmth: 0.42, // Jade: 0.42, Ivory: 0.62
    ambientLift: 0.01, // Front-surface studio fill floor (~0.006 lin)
    toneCurveLut: DEFAULT_TONE_CURVE_LUT,
    toneMappingExposure: 1.04,
    internalLightHex: '#FFF1D8',
    internalLightIntensity: 2.6, // Cylinder internal PointLight (2.6 * backlightIntensity)
    flatCavityLightIntensity: 1.85, // Flat cavity PointLight (1.85 * backlightIntensity)
    hemiSkyHex: '#F8FAFC',
    hemiGroundHex: '#181B22',
    hemiLightIntensity: 0.36,
    ambientLightHex: '#F8FAFC',
    ambientLightIntensity: 0.36,
    keyLightHex: '#FFF7ED',
    keyLightIntensity: 1.25,
    rimLightHex: '#9BD8FF',
    rimLightIntensity: 0.52,
    undersideFillHex: '#FFDFC4',
    undersideFillIntensity: 0.58,
    envIntensity: 0.42,
  }),

  cylinder: Object.freeze({
    diameterMm: 90,
    heightMm: 140,
    wallThicknessMm: 3.4,
    topRimHeightMm: 2.5,
    bottomSkirtHeightMm: 5.03, // Exact STEP CAD runnerChannel.grooveDepth (Pane 03 displays 5.0 mm rounded)
    bottomSkirtMm: 5.03, // Backwards-compatible alias kept synced with bottomSkirtHeightMm
    printableHeightMm: 132.47, // Exact heightMm - topRimHeightMm - bottomSkirtHeightMm
    minDeadSpaceDeg: 0, // Max lamp-1 wrap = 360 - minDeadSpaceDeg (360°)
    maxDeadSpaceDeg: 300, // Min lamp-1 wrap = 360 - maxDeadSpaceDeg (60°)
    rearWallMode: 'diffused',
    rearWallThicknessMm: 2.4, // Pane 02 diffused rear wall default (solid = max(maxT + 0.6, 3.8))
    solidRearWallThicknessMm: 3.8,
    baseDiameterMm: 99,
    baseHeightMm: 18,
    baseBevelMm: 2.2,
    baseColorHex: '#22252B',
    baseRoughness: 0.62,
    topRimEnabled: true,
    topRimColorHex: '#22252B',
    topRimRoughness: 0.58,
    topRimMetalness: 0.06,
    topRimSeatOffsetMm: -4.0,
    topRimEmissiveHex: '#FFF1D8',
    topRimEmissiveIntensity: 0.32,
    cordColorHex: '#171513',
  }),

  flatFrame: Object.freeze({
    style: 'lightbox',
    hasProtrudingFeet: false,
    portraitWidthMm: 108,
    portraitHeightMm: 144,
    landscapeWidthMm: 144,
    landscapeHeightMm: 108,
    bezelWidthMm: 13.0, // Uniform 13.0 mm bezel -> Portrait 130x166 mm, Landscape 166x130 mm
    plateOverlapMm: 2.0, // 2.0 mm per side -> Portrait aperture 104x140 mm, Landscape 140x104 mm
    depthMm: 30.0, // Self-standing 30.0 mm closed lightbox housing resting flat on y = 0
    frontRecessDepthMm: 1.0,
    rearPanelDepthMm: 6.5,
    outerCornerRadiusMm: 2.0,
    frontOuterChamferMm: 1.0,
    innerLipBevelMm: 0.5,
    borderWidthMm: 13.0,
    outerBorderRatio: Number((13.0 / 108).toFixed(4)),
    frameColorHex: '#22252B',
    frameRoughness: 0.54,
    frameMetalness: 0.06,
    frameEmissiveHex: '#000000',
    frameEmissiveIntensity: 0,
    frameEnvMapIntensity: 0.72,
    rearPanelColorHex: '#1A1C21',
    frameBackColorHex: '#1A1C21',
    rearPanelRoughness: 0.6,
    rearPanelMetalness: 0.05,
    rearPanelEnvMapIntensity: 0.6,
    cordColorHex: '#171513',
  }),

  lighting: Object.freeze({
    kelvin: 4000,
    warmthToneCode: '4000K',
    toneMappingExposure: 1.04,
    emissiveColor: 0xffffff,
    emissiveIntensity: 3.25,
    internalLightColor: 0xfff1d8,
    internalLightIntensity: 2.6,
    ambientLightColor: 0xf8fafc,
    ambientLightIntensity: 0.36,
    keyLightColor: 0xfff7ed,
    keyLightIntensity: 1.25,
    rimLightColor: 0x9bd8ff,
    rimLightIntensity: 0.52,
    tableSpillColor: 0xffdfb8,
    tableSpillOpacity: 0.34,
    topRimColor: 0x22252b,
    topRimEmissive: 0xfff1d8,
    topRimEmissiveIntensity: 0.32,
    baseColor: 0x22252b,
    baseRoughness: 0.62,
    cordColor: 0x171513,
    frameColor: 0x22252b,
    frameRoughness: 0.54,
    frameEmissive: 0x000000,
    frameEmissiveIntensity: 0,
    rearPanelColor: 0x1a1c21,
    // Legacy reference stops retained for backwards compatibility
    shellGlowRgb: Object.freeze([224, 219, 211]),
    dividerGlowRgb: Object.freeze([80, 74, 64]),
    toneCurveStops: Object.freeze([
      Object.freeze([0.0, 26, 23, 19]),
      Object.freeze([0.14, 42, 38, 32]),
      Object.freeze([0.3, 68, 62, 52]),
      Object.freeze([0.5, 105, 96, 81]),
      Object.freeze([0.68, 146, 136, 118]),
      Object.freeze([0.84, 186, 178, 162]),
      Object.freeze([0.95, 213, 207, 197]),
      Object.freeze([1.0, 224, 219, 211]),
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
      topRimHeightMm: 2.5,
      bottomBandMm: 5.03,
      bottomSkirtMm: 5.03,
      bottomSkirtHeightMm: 5.03,
      printableHeightMm: 132.47,
      minDeadSpaceDeg: 0,
      maxDeadSpaceDeg: 300,
      baseDiameterMm: 99,
      baseHeightMm: 18,
      baseBevelMm: 2.2,
    }),
    plaque: Object.freeze({
      portrait: Object.freeze({ widthMm: 108, heightMm: 144, aspectRatio: 3 / 4 }),
      landscape: Object.freeze({ widthMm: 144, heightMm: 108, aspectRatio: 4 / 3 }),
      depthMm: 30.0,
      bezelWidthMm: 13.0,
      plateOverlapMm: 2.0,
      frontRecessDepthMm: 1.0,
      rearPanelDepthMm: 6.5,
      outerCornerRadiusMm: 2.0,
      frontOuterChamferMm: 1.0,
      innerLipBevelMm: 0.5,
      // Retained for backwards compatibility with legacy border-ratio consumers
      steppedFrameRatios: Object.freeze({
        outerBorder: Number((13.0 / 108).toFixed(4)),
        innerStep: 0.0046,
        outerDepth: 1.0,
        midStepDepth: 0.22,
        faceRecessOffset: 0.06,
        backingGlowMargin: 0,
      }),
    }),
  }),

  wrapLimits: Object.freeze({
    lamp1: Object.freeze({
      minDeg: 60, // 360 - maxDeadSpaceDeg (300°)
      maxDeg: 360, // 360 - minDeadSpaceDeg (0°)
      defaultCenterDeg: 0,
    }),
    lamp2: Object.freeze({
      minDeg: 50,
      maxDeg: 155,
      dividerGapDeg: 8,
      presets: Object.freeze({
        front: Object.freeze([-58, 58]),
        opposite: Object.freeze([-90, 90]),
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
      radius: 4.15,
      minRadius: 2.55,
      maxRadius: 6.2,
      defaultThetaDeg: -14,
      defaultPhiDeg: 84,
      targetY: 0.04,
    }),
    plaqueLandscape: Object.freeze({
      radius: 4.3,
      minRadius: 2.6,
      maxRadius: 6.4,
      defaultThetaDeg: -14,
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

  // ---- 1. Optics (Pane 02 exact 4000K Beer-Lambert + scene lighting) ----
  let minThicknessMm = pickFiniteNumber([rOpt.minThicknessMm], 0.2, 3.5, dOpt.minThicknessMm);
  let maxThicknessMm = pickFiniteNumber([rOpt.maxThicknessMm], 0.6, 8.0, dOpt.maxThicknessMm);
  if (minThicknessMm >= maxThicknessMm - 0.1) {
    minThicknessMm = dOpt.minThicknessMm;
    maxThicknessMm = dOpt.maxThicknessMm;
  }

  const backlightHex = pickHexColor(
    [rOpt.backlightHex, rOpt.ledColorHex, rOpt.backlightColorHex, rOpt.backlightColor],
    dOpt.backlightHex
  );
  const filamentHex = pickHexColor(
    [rOpt.filamentHex, rOpt.plaAlbedoHex, rOpt.filamentColorHex, rOpt.filamentColor],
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

  const ledRadiance = pickFiniteNumber([rOpt.ledRadiance, rOpt.uLedRadiance], 0.5, 8.0, dOpt.ledRadiance);
  const backlightIntensity = pickFiniteNumber(
    [rOpt.backlightIntensity, rOpt.backlightMult],
    0.2,
    3.0,
    dOpt.backlightIntensity
  );
  const derivedEmissiveGain = Number((ledRadiance * backlightIntensity).toFixed(4));
  const explicitEmissive = pickFiniteNumber(
    [rOpt.emissiveIntensity, rLight.emissiveIntensity, remoteDoc.emissiveIntensity],
    0.2,
    8.0,
    null
  );
  const emissiveIntensity = explicitEmissive !== null ? explicitEmissive : derivedEmissiveGain;

  const hemiLightIntensity = pickFiniteNumber(
    [rOpt.hemiLightIntensity, rOpt.ambientLightIntensity, rLight.ambientLightIntensity],
    0,
    3.0,
    dOpt.hemiLightIntensity
  );
  const hemiSkyHex = pickHexColor(
    [rOpt.hemiSkyHex, rOpt.ambientLightHex, rOpt.ambientLightColor, rLight.ambientLightColor],
    dOpt.hemiSkyHex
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
    invertHeightmap: typeof rOpt.invertHeightmap === 'boolean' ? rOpt.invertHeightmap : dOpt.invertHeightmap,
    brightnessOffset: pickFiniteNumber([rOpt.brightnessOffset], -0.5, 0.5, dOpt.brightnessOffset),
    backlightHex,
    filamentHex,
    ledRadiance,
    backlightIntensity,
    emissiveHex,
    emissiveIntensity,
    scatterWarmth: pickFiniteNumber([rOpt.scatterWarmth], 0, 1.5, dOpt.scatterWarmth),
    ambientLift: pickFiniteNumber([rOpt.ambientLift], 0, 0.35, dOpt.ambientLift),
    toneCurveLut: sanitizeToneCurveLut(rOpt.toneCurveLut ?? remoteDoc.toneCurveLut, dOpt.toneCurveLut),
    toneMappingExposure: pickFiniteNumber(
      [rOpt.toneMappingExposure, rOpt.exposure, rLight.toneMappingExposure],
      0.4,
      2.2,
      dOpt.toneMappingExposure
    ),
    internalLightHex,
    internalLightIntensity: pickFiniteNumber(
      [rOpt.internalLightIntensity, rLight.internalLightIntensity],
      0,
      8.0,
      Number((dOpt.internalLightIntensity * backlightIntensity).toFixed(4))
    ),
    flatCavityLightIntensity: pickFiniteNumber(
      [rOpt.flatCavityLightIntensity],
      0,
      8.0,
      Number((dOpt.flatCavityLightIntensity * backlightIntensity).toFixed(4))
    ),
    hemiSkyHex,
    hemiGroundHex: pickHexColor([rOpt.hemiGroundHex], dOpt.hemiGroundHex),
    hemiLightIntensity,
    ambientLightHex: hemiSkyHex,
    ambientLightIntensity: hemiLightIntensity,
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
    undersideFillHex: pickHexColor([rOpt.undersideFillHex], dOpt.undersideFillHex),
    undersideFillIntensity: pickFiniteNumber(
      [rOpt.undersideFillIntensity],
      0,
      3.0,
      dOpt.undersideFillIntensity
    ),
    envIntensity: pickFiniteNumber(
      [rOpt.envIntensity, rOpt.environmentIntensity],
      0,
      2.0,
      dOpt.envIntensity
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
  const isLegacyPreParityCylBand =
    rCyl.bottomSkirtHeightMm === undefined &&
    rCyl.printableHeightMm === undefined &&
    rCyl.minDeadSpaceDeg === undefined &&
    rCyl.maxDeadSpaceDeg === undefined &&
    Number(rCyl.topRimHeightMm) === 3.6 &&
    Number(rCyl.bottomSkirtMm) === 2.5;
  let topRimHeightMm = isLegacyPreParityCylBand
    ? dCyl.topRimHeightMm
    : pickFiniteNumber(
        [rCyl.topRimHeightMm, rCyl.topRimMm, rDimCyl.topRimHeightMm],
        0,
        18,
        dCyl.topRimHeightMm
      );
  let bottomSkirtHeightMm = isLegacyPreParityCylBand
    ? dCyl.bottomSkirtHeightMm
    : pickFiniteNumber(
        [
          rCyl.bottomSkirtHeightMm,
          rCyl.bottomSkirtMm,
          rCyl.bottomBandMm,
          rDimCyl.bottomSkirtHeightMm,
          rDimCyl.bottomSkirtMm,
          rDimCyl.bottomBandMm,
        ],
        0,
        20,
        dCyl.bottomSkirtHeightMm
      );
  if (topRimHeightMm + bottomSkirtHeightMm >= cylHeightMm - 10) {
    topRimHeightMm = dCyl.topRimHeightMm;
    bottomSkirtHeightMm = dCyl.bottomSkirtHeightMm;
  }
  const hasExplicitBandDimension =
    !isLegacyPreParityCylBand &&
    [
      rCyl.heightMm,
      rDimCyl.heightMm,
      rCyl.topRimHeightMm,
      rCyl.topRimMm,
      rDimCyl.topRimHeightMm,
      rCyl.bottomSkirtHeightMm,
      rCyl.bottomSkirtMm,
      rCyl.bottomBandMm,
      rDimCyl.bottomSkirtHeightMm,
      rDimCyl.bottomSkirtMm,
      rDimCyl.bottomBandMm,
    ].some((v) => v !== undefined && v !== null && v !== '');
  const derivedPrintableHeightMm = Math.max(
    10,
    Number((cylHeightMm - topRimHeightMm - bottomSkirtHeightMm).toFixed(4))
  );
  const explicitPrintableHeightMm = pickFiniteNumber(
    [rCyl.printableHeightMm, rDimCyl.printableHeightMm],
    10,
    cylHeightMm,
    null
  );
  const printableHeightMm =
    !hasExplicitBandDimension && explicitPrintableHeightMm !== null
      ? Number(explicitPrintableHeightMm.toFixed(4))
      : derivedPrintableHeightMm;

  let minDeadSpaceDeg = pickFiniteNumber(
    [rCyl.minDeadSpaceDeg, rDimCyl.minDeadSpaceDeg],
    0,
    330,
    dCyl.minDeadSpaceDeg
  );
  let maxDeadSpaceDeg = pickFiniteNumber(
    [rCyl.maxDeadSpaceDeg, rDimCyl.maxDeadSpaceDeg],
    0,
    350,
    dCyl.maxDeadSpaceDeg
  );
  if (minDeadSpaceDeg >= maxDeadSpaceDeg) {
    minDeadSpaceDeg = dCyl.minDeadSpaceDeg;
    maxDeadSpaceDeg = dCyl.maxDeadSpaceDeg;
  }
  const rawRearMode = typeof rCyl.rearWallMode === 'string' ? rCyl.rearWallMode.trim().toLowerCase() : '';
  const rearWallMode =
    rawRearMode === 'solid' || rawRearMode === 'diffused' ? rawRearMode : dCyl.rearWallMode;
  const rearWallThicknessMm = pickFiniteNumber(
    [rCyl.rearWallThicknessMm],
    0.4,
    8.0,
    dCyl.rearWallThicknessMm
  );
  const defaultSolidRearMm = Math.max(maxThicknessMm + 0.6, 3.8);
  const solidRearWallThicknessMm = pickFiniteNumber(
    [rCyl.solidRearWallThicknessMm],
    2.5,
    10.0,
    defaultSolidRearMm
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
  const topRimEnabled =
    typeof rCyl.topRimEnabled === 'boolean' ? rCyl.topRimEnabled : true;
  const isLegacyPreGltfRimCache =
    rCyl.topRimEnabled === undefined &&
    rCyl.topRimRoughness === undefined &&
    rCyl.topRimSeatOffsetMm === undefined &&
    parseHexColor(rCyl.topRimColorHex, null) === '#EBE8E3';
  const topRimColorHex = isLegacyPreGltfRimCache
    ? dCyl.topRimColorHex
    : pickHexColor([rCyl.topRimColorHex, rCyl.topRimColor], dCyl.topRimColorHex);
  const topRimRoughness = pickFiniteNumber(
    [rCyl.topRimRoughness],
    0.05,
    1.0,
    dCyl.topRimRoughness
  );
  const topRimMetalness = pickFiniteNumber(
    [rCyl.topRimMetalness],
    0,
    1.0,
    dCyl.topRimMetalness
  );
  const topRimSeatOffsetMm = pickFiniteNumber(
    [rCyl.topRimSeatOffsetMm],
    -12,
    12,
    dCyl.topRimSeatOffsetMm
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
    bottomSkirtHeightMm,
    bottomSkirtMm: bottomSkirtHeightMm,
    printableHeightMm,
    minDeadSpaceDeg,
    maxDeadSpaceDeg,
    rearWallMode,
    rearWallThicknessMm,
    solidRearWallThicknessMm,
    baseDiameterMm,
    baseHeightMm,
    baseBevelMm,
    baseColorHex,
    baseRoughness,
    topRimEnabled,
    topRimColorHex,
    topRimRoughness,
    topRimMetalness,
    topRimSeatOffsetMm,
    topRimEmissiveHex,
    topRimEmissiveIntensity,
    cordColorHex: cylCordHex,
  });

  // ---- 3. Dark Matte Self-Standing Lightbox Frame (Spec B — no protruding feet) ----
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
    [rFrm.depthMm, rFrm.housingDepthMm, rFrm.frameDepthMm, rFrm.borderDepthMm, rDimPlaque.depthMm],
    10,
    60,
    dFrm.depthMm
  );

  const shortEdgeMm = Math.min(portraitWidthMm, portraitHeightMm);
  const remoteRatios =
    rFrm.steppedFrameRatios ?? rDimPlaque.steppedFrameRatios ?? remoteDoc.steppedFrameRatios ?? {};

  const explicitRatio = pickFiniteNumber(
    [rFrm.outerBorderRatio, rFrm.outerBorder, remoteRatios?.outerBorder, remoteDoc.frameBorderRatio],
    0.04,
    0.25,
    null
  );
  const bezelWidthMm = pickFiniteNumber(
    [
      rFrm.bezelWidthMm,
      rFrm.borderWidthMm,
      rFrm.outerBorderMm,
      explicitRatio !== null ? Number((explicitRatio * shortEdgeMm).toFixed(2)) : undefined,
    ],
    4,
    32,
    dFrm.bezelWidthMm
  );
  const outerBorderRatio = Number((bezelWidthMm / shortEdgeMm).toFixed(4));
  const plateOverlapMm = pickFiniteNumber(
    [rFrm.plateOverlapMm, rFrm.perimeterOverlapMm],
    0,
    6,
    dFrm.plateOverlapMm
  );
  const frontRecessDepthMm = pickFiniteNumber(
    [rFrm.frontRecessDepthMm, rFrm.recessDepthMm, rFrm.faceRecessMm],
    0.5,
    12,
    dFrm.frontRecessDepthMm
  );
  const rearPanelDepthMm = pickFiniteNumber(
    [rFrm.rearPanelDepthMm, rFrm.backPanelDepthMm],
    2,
    15,
    dFrm.rearPanelDepthMm
  );
  const outerCornerRadiusMm = pickFiniteNumber(
    [rFrm.outerCornerRadiusMm, rFrm.cornerRadiusMm],
    0,
    8,
    dFrm.outerCornerRadiusMm
  );
  const frontOuterChamferMm = pickFiniteNumber(
    [rFrm.frontOuterChamferMm, rFrm.outerChamferMm],
    0,
    4,
    dFrm.frontOuterChamferMm
  );
  const innerLipBevelMm = pickFiniteNumber(
    [rFrm.innerLipBevelMm, rFrm.innerBevelMm],
    0,
    3,
    dFrm.innerLipBevelMm
  );

  const explicitFrameHex = pickHexColor(
    [rFrm.frameColorHex, rFrm.bezelColorHex, rFrm.housingColorHex, rFrm.colorHex, rLight.frameColor],
    null
  );
  const frameColorHex = explicitFrameHex ?? dFrm.frameColorHex;
  const frameRoughness = pickFiniteNumber(
    [rFrm.frameRoughness, rFrm.bezelRoughness, rFrm.roughness, rLight.frameRoughness],
    0.05,
    1.0,
    dFrm.frameRoughness
  );
  const frameMetalness = pickFiniteNumber(
    [rFrm.frameMetalness, rFrm.metalness],
    0,
    1.0,
    dFrm.frameMetalness
  );
  const frameEmissiveHex = pickHexColor(
    [rFrm.frameEmissiveHex, rFrm.emissiveHex],
    dFrm.frameEmissiveHex
  );
  const frameEmissiveIntensity = pickFiniteNumber(
    [rFrm.frameEmissiveIntensity],
    0,
    1.0,
    dFrm.frameEmissiveIntensity
  );
  const frameEnvMapIntensity = pickFiniteNumber(
    [rFrm.frameEnvMapIntensity, rFrm.envMapIntensity],
    0,
    2.0,
    dFrm.frameEnvMapIntensity
  );

  const rearPanelColorHex = pickHexColor(
    [rFrm.rearPanelColorHex, rFrm.backPanelColorHex, rFrm.frameBackColorHex, rFrm.backColorHex],
    explicitFrameHex ? shiftHexBrightness(frameColorHex, 0.78) : dFrm.rearPanelColorHex
  );
  const rearPanelRoughness = pickFiniteNumber(
    [rFrm.rearPanelRoughness, rFrm.backPanelRoughness],
    0.05,
    1.0,
    dFrm.rearPanelRoughness
  );
  const rearPanelMetalness = pickFiniteNumber(
    [rFrm.rearPanelMetalness, rFrm.backPanelMetalness],
    0,
    1.0,
    dFrm.rearPanelMetalness
  );
  const rearPanelEnvMapIntensity = pickFiniteNumber(
    [rFrm.rearPanelEnvMapIntensity, rFrm.backPanelEnvMapIntensity],
    0,
    2.0,
    dFrm.rearPanelEnvMapIntensity
  );
  const frameCordHex = pickHexColor([rFrm.cordColorHex, rLight.cordColor], dFrm.cordColorHex);

  const nextFlatFrame = Object.freeze({
    style: 'lightbox',
    hasProtrudingFeet: false,
    portraitWidthMm,
    portraitHeightMm,
    landscapeWidthMm,
    landscapeHeightMm,
    bezelWidthMm,
    plateOverlapMm,
    depthMm: plaqueDepthMm,
    frontRecessDepthMm,
    rearPanelDepthMm,
    outerCornerRadiusMm,
    frontOuterChamferMm,
    innerLipBevelMm,
    borderWidthMm: bezelWidthMm,
    outerBorderRatio,
    frameColorHex,
    frameRoughness,
    frameMetalness,
    frameEmissiveHex,
    frameEmissiveIntensity,
    frameEnvMapIntensity,
    rearPanelColorHex,
    frameBackColorHex: rearPanelColorHex,
    rearPanelRoughness,
    rearPanelMetalness,
    rearPanelEnvMapIntensity,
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
    frameColor: hexToInt(nextFlatFrame.frameColorHex, dLight.frameColor),
    frameRoughness: nextFlatFrame.frameRoughness,
    frameEmissive: hexToInt(nextFlatFrame.frameEmissiveHex, dLight.frameEmissive),
    frameEmissiveIntensity: nextFlatFrame.frameEmissiveIntensity,
    rearPanelColor: hexToInt(nextFlatFrame.rearPanelColorHex, dLight.rearPanelColor),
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
      bottomBandMm: nextCylinder.bottomSkirtHeightMm,
      bottomSkirtMm: nextCylinder.bottomSkirtHeightMm,
      bottomSkirtHeightMm: nextCylinder.bottomSkirtHeightMm,
      printableHeightMm: nextCylinder.printableHeightMm,
      minDeadSpaceDeg: nextCylinder.minDeadSpaceDeg,
      maxDeadSpaceDeg: nextCylinder.maxDeadSpaceDeg,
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
      bezelWidthMm: nextFlatFrame.bezelWidthMm,
      plateOverlapMm: nextFlatFrame.plateOverlapMm,
      frontRecessDepthMm: nextFlatFrame.frontRecessDepthMm,
      rearPanelDepthMm: nextFlatFrame.rearPanelDepthMm,
      outerCornerRadiusMm: nextFlatFrame.outerCornerRadiusMm,
      frontOuterChamferMm: nextFlatFrame.frontOuterChamferMm,
      innerLipBevelMm: nextFlatFrame.innerLipBevelMm,
      steppedFrameRatios: Object.freeze({
        outerBorder: nextFlatFrame.outerBorderRatio,
        innerStep: Number((nextFlatFrame.innerLipBevelMm / shortEdgeMm).toFixed(4)),
        outerDepth: 1.0,
        midStepDepth: Number((nextFlatFrame.rearPanelDepthMm / nextFlatFrame.depthMm).toFixed(4)),
        faceRecessOffset: Number((nextFlatFrame.frontRecessDepthMm / nextFlatFrame.depthMm).toFixed(4)),
        backingGlowMargin: 0,
      }),
    }),
  });

  // ---- 5. Wrap limits (lamp-1 bounded strictly by Suite's [360 - maxDeadSpaceDeg, 360 - minDeadSpaceDeg]) ----
  const derivedLamp1Min = Number((360 - maxDeadSpaceDeg).toFixed(4));
  const derivedLamp1Max = Number((360 - minDeadSpaceDeg).toFixed(4));
  const nextWrap = {
    lamp1: {
      ...defaultStudioDisplayConfig.wrapLimits.lamp1,
      minDeg: derivedLamp1Min,
      maxDeg: derivedLamp1Max,
    },
    lamp2: { ...defaultStudioDisplayConfig.wrapLimits.lamp2 },
  };
  if (remoteDoc.wrapLimits?.lamp1 && typeof remoteDoc.wrapLimits.lamp1 === 'object') {
    const rWrapL1 = remoteDoc.wrapLimits.lamp1;
    const isLegacyPreParityWrap =
      rCyl.minDeadSpaceDeg === undefined &&
      rCyl.maxDeadSpaceDeg === undefined &&
      Number(rWrapL1.minDeg) === 55 &&
      Number(rWrapL1.maxDeg) === 300;
    if (!isLegacyPreParityWrap) {
      const minDeg = pickFiniteNumber([rWrapL1.minDeg], 10, 359, null);
      const maxDeg = pickFiniteNumber([rWrapL1.maxDeg], 11, 360, null);
      if (minDeg !== null && maxDeg !== null && minDeg < maxDeg) {
        const clampedMin = Math.max(derivedLamp1Min, minDeg);
        const clampedMax = Math.min(derivedLamp1Max, maxDeg);
        if (clampedMin < clampedMax) {
          nextWrap.lamp1.minDeg = clampedMin;
          nextWrap.lamp1.maxDeg = clampedMax;
        }
      }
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
