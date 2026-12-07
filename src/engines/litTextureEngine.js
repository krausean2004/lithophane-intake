import {
  defaultStudioDisplayConfig,
  getStudioDisplayConfig,
  hexToRgb,
} from '../config/studioDisplayConfig.js';
import { clamp, getSlotWrapDeg, normalizeAngleDeg } from './cropPhysics.js';

const CYL_TEX_WIDTH = 1536;
const CYL_TEX_HEIGHT = 768;
const PLAQUE_PORTRAIT_W = 768;
const PLAQUE_PORTRAIT_H = 1024;
const PLAQUE_LANDSCAPE_W = 1024;
const PLAQUE_LANDSCAPE_H = 768;

// Front-facing average studioShade & specular terms matching Lithophane Suite Pane 02
const AVG_STUDIO_SHADE = 0.647;
// For N=(0,0,1), V=(0,0,1), keyDir=normalize(0.55,0.76,0.72) -> H=normalize(0.464,0.641,1.608), N.H=0.896
const FRONT_SPEC_NH_POW26 = Math.pow(0.896, 26); // ~0.0578
const FRONT_FRESNEL = 0.035; // PLA IOR ~1.46 at normal incidence

/** Precomputed 256-entry ACES-tonemapped Beer-Lambert sRGB LUT updated by `rebuildOpticalLut()`. */
export const LUT_R = new Uint8ClampedArray(256);
export const LUT_G = new Uint8ClampedArray(256);
export const LUT_B = new Uint8ClampedArray(256);

const cachedInterleavedRgb = new Uint8ClampedArray(256 * 3);
let cachedConfigRef = null;
let cachedOpticsRef = null;
let cachedCylinderRef = null;
let cachedOpticalState = null;

function srgbByteToLinear(byte) {
  const c = clamp(byte / 255, 0, 1);
  return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
}

function linearToSrgbByte(linear) {
  const v = clamp(linear, 0, 1);
  const s = v <= 0.0031308 ? v * 12.92 : 1.055 * Math.pow(v, 1 / 2.4) - 0.055;
  return Math.round(clamp(s, 0, 1) * 255);
}

function perceivedLumRgb(rgb) {
  return rgb[0] * 0.299 + rgb[1] * 0.587 + rgb[2] * 0.114;
}

/**
 * Exact Stephen Hill ACESFilmic tone mapping matching Three.js `ACESFilmicToneMapping`.
 * Applies `color *= exposure / 0.6` -> `ACESInputMat` -> `RRTAndODTFit` -> `ACESOutputMat`.
 *
 * @param {number} r Linear R
 * @param {number} g Linear G
 * @param {number} b Linear B
 * @param {number} [exposure=1.04]
 * @returns {[number, number, number]} Tone-mapped linear RGB in `[0, 1]`
 */
export function applyACESFilmic(r, g, b, exposure = 1.04) {
  const safeExp = Number.isFinite(Number(exposure)) ? Math.max(0.05, Number(exposure)) : 1.04;
  const scale = safeExp / 0.6;
  const cr = Math.max(0, Number.isFinite(r) ? r : 0) * scale;
  const cg = Math.max(0, Number.isFinite(g) ? g : 0) * scale;
  const cb = Math.max(0, Number.isFinite(b) ? b : 0) * scale;

  // ACESInputMat * color (Three.js GLSL column-major matrix)
  const ix = 0.59719 * cr + 0.35458 * cg + 0.04823 * cb;
  const iy = 0.07600 * cr + 0.90834 * cg + 0.01566 * cb;
  const iz = 0.02840 * cr + 0.13383 * cg + 0.83777 * cb;

  // RRTAndODTFit(v)
  const rx =
    (ix * (ix + 0.0245786) - 0.000090537) / (ix * (0.983729 * ix + 0.4329510) + 0.238081);
  const ry =
    (iy * (iy + 0.0245786) - 0.000090537) / (iy * (0.983729 * iy + 0.4329510) + 0.238081);
  const rz =
    (iz * (iz + 0.0245786) - 0.000090537) / (iz * (0.983729 * iz + 0.4329510) + 0.238081);

  // ACESOutputMat * v
  const or = clamp(1.60475 * rx - 0.53108 * ry - 0.07367 * rz, 0, 1);
  const og = clamp(-0.10208 * rx + 1.10813 * ry - 0.00605 * rz, 0, 1);
  const ob = clamp(-0.00327 * rx - 0.07276 * ry + 1.07602 * rz, 0, 1);
  return [or, og, ob];
}

function resolveOpticsParams(config) {
  const dOpt = defaultStudioDisplayConfig.optics;
  const opt = config?.optics && typeof config.optics === 'object' ? config.optics : dOpt;

  const minT = Number.isFinite(Number(opt.minThicknessMm))
    ? clamp(Number(opt.minThicknessMm), 0.1, 6.0)
    : dOpt.minThicknessMm;
  const rawMaxT = Number.isFinite(Number(opt.maxThicknessMm))
    ? clamp(Number(opt.maxThicknessMm), 0.2, 12.0)
    : dOpt.maxThicknessMm;
  const maxT = rawMaxT > minT + 0.01 ? rawMaxT : Math.max(minT + 0.5, dOpt.maxThicknessMm);
  const k = Number.isFinite(Number(opt.absorptionCoeff))
    ? clamp(Number(opt.absorptionCoeff), 0, 10.0)
    : dOpt.absorptionCoeff;
  const invertHeightmap = Boolean(opt.invertHeightmap);
  const brightnessOffset = Number.isFinite(Number(opt.brightnessOffset))
    ? clamp(Number(opt.brightnessOffset), -0.5, 0.5)
    : dOpt.brightnessOffset;

  const ledRgb = hexToRgb(opt.backlightHex, [255, 241, 216]);
  // THREE.Color('#fff1d8') -> Linear RGB [1.000000, 0.880825, 0.686685]
  const ledLin = [
    srgbByteToLinear(ledRgb[0]),
    srgbByteToLinear(ledRgb[1]),
    srgbByteToLinear(ledRgb[2]),
  ];

  // uPlaAlbedo: [0.92, 0.91, 0.89] (#ebe8e3 Jade) | [0.92, 0.89, 0.83] (#ebe3d4 Ivory)
  const filRgb = hexToRgb(opt.filamentHex, [235, 232, 227]);
  const plaAlbedo = [filRgb[0] / 255, filRgb[1] / 255, filRgb[2] / 255];

  const ledRadiance = Number.isFinite(Number(opt.ledRadiance))
    ? clamp(Number(opt.ledRadiance), 0.5, 8.0)
    : dOpt.ledRadiance;
  const backlightIntensity = Number.isFinite(Number(opt.backlightIntensity))
    ? clamp(Number(opt.backlightIntensity), 0.2, 3.0)
    : dOpt.backlightIntensity;
  const emissiveGain = Number.isFinite(Number(opt.emissiveIntensity))
    ? clamp(Number(opt.emissiveIntensity), 0.2, 8.0)
    : ledRadiance * backlightIntensity;

  const scatterWarmth = Number.isFinite(Number(opt.scatterWarmth))
    ? clamp(Number(opt.scatterWarmth), 0, 1.5)
    : dOpt.scatterWarmth;
  const safeAmbient = Number.isFinite(Number(opt.ambientLift))
    ? Math.max(0, clamp(Number(opt.ambientLift), 0, 0.35))
    : dOpt.ambientLift;
  const toneMappingExposure = Number.isFinite(Number(opt.toneMappingExposure))
    ? clamp(Number(opt.toneMappingExposure), 0.4, 2.2)
    : dOpt.toneMappingExposure;

  const toneCurveLut =
    (Array.isArray(opt.toneCurveLut) || ArrayBuffer.isView(opt.toneCurveLut)) &&
    opt.toneCurveLut.length === 256
      ? opt.toneCurveLut
      : dOpt.toneCurveLut;

  const tMin = Math.exp(-k * maxT);
  const tMax = Math.exp(-k * minT);

  return {
    minT,
    maxT,
    k,
    invertHeightmap,
    brightnessOffset,
    ledLin,
    plaAlbedo,
    emissiveGain,
    scatterWarmth,
    safeAmbient,
    toneMappingExposure,
    toneCurveLut,
    tMin,
    tMax,
  };
}

function evalBeerLambertLinearInternal(thicknessMm, params, opts = {}) {
  const t = Number.isFinite(thicknessMm) ? Math.max(0, thicknessMm) : params.maxT;
  const verticalGlow = Number.isFinite(opts.verticalGlow) ? opts.verticalGlow : 1.0;
  const sideFactor = Number.isFinite(opts.sideFactor) ? opts.sideFactor : 1.0;
  const studioShade = Number.isFinite(opts.studioShade) ? opts.studioShade : AVG_STUDIO_SHADE;

  // Step 5: RAW unnormalized Beer-Lambert transmittance (NO normalization by exp(-k * tMin))
  const T = Math.exp(-params.k * t);

  // Step 6: 4000K backlight radiance & subsurface warm-scatter in Linear-sRGB
  const warmShift = clamp((t - 0.8) / 3.2, 0.0, 1.0) * params.scatterWarmth;
  const scatterR = 1.0 - 0.18 * warmShift;
  const scatterG = 1.0 - 0.36 * warmShift;
  const scatterB = 1.0 - 0.52 * warmShift;
  const transGain = T * params.emissiveGain * verticalGlow * sideFactor;

  const transR = params.ledLin[0] * scatterR * transGain;
  const transG = params.ledLin[1] * scatterG * transGain;
  const transB = params.ledLin[2] * scatterB * transGain;

  // Step 7: Front-surface studio fill & subtle dielectric PLA specular (Linear-sRGB)
  const fillGain = params.safeAmbient * studioShade;
  const fillR = params.plaAlbedo[0] * fillGain;
  const fillG = params.plaAlbedo[1] * fillGain;
  const fillB = params.plaAlbedo[2] * fillGain;

  const specScale = 2.4 * (1.0 - Math.exp(-params.safeAmbient * 3.5));
  const specTerm = (FRONT_SPEC_NH_POW26 * 0.012 + FRONT_FRESNEL * 0.009) * specScale;

  return [
    fillR + transR + 0.98 * specTerm,
    fillG + transG + 0.98 * specTerm,
    fillB + transB + 1.0 * specTerm,
  ];
}

function linearToBakedSrgb(linRgb, exposure) {
  const [tr, tg, tb] = applyACESFilmic(linRgb[0], linRgb[1], linRgb[2], exposure);
  return [linearToSrgbByte(tr), linearToSrgbByte(tg), linearToSrgbByte(tb)];
}

/**
 * Pure Pane 02 Beer-Lambert linear-sRGB radiance evaluator for physical thickness `thicknessMm`.
 *
 * @param {number} thicknessMm
 * @param {object} [optics]
 * @param {{ verticalGlow?: number, sideFactor?: number, studioShade?: number }} [opts]
 * @returns {[number, number, number]}
 */
export function computeBeerLambertLinear(
  thicknessMm,
  optics = getStudioDisplayConfig().optics,
  opts = {}
) {
  const params = resolveOpticsParams({ optics });
  return evalBeerLambertLinearInternal(thicknessMm, params, opts);
}

/**
 * Pure Pane 02 Beer-Lambert evaluator returning CPU-baked ACESFilmic-tonemapped 8-bit sRGB `[R, G, B]`.
 *
 * @param {number} thicknessMm
 * @param {object} [optics]
 * @param {{ verticalGlow?: number, sideFactor?: number, studioShade?: number }} [opts]
 * @returns {[number, number, number]}
 */
export function computeBeerLambertRgb(
  thicknessMm,
  optics = getStudioDisplayConfig().optics,
  opts = {}
) {
  const params = resolveOpticsParams({ optics });
  const lin = evalBeerLambertLinearInternal(thicknessMm, params, opts);
  return linearToBakedSrgb(lin, params.toneMappingExposure);
}

/**
 * Compute Pane 02 cylinder inner-cavity / rear-face glow RGB:
 * `litSurfaceFill * 0.85 + uLedColor * uPlaAlbedo * (0.14 * emissiveGain)`.
 *
 * @param {object} [config]
 * @returns {[number, number, number]}
 */
export function computeCavityGlowRgb(config = getStudioDisplayConfig()) {
  const params = resolveOpticsParams(config);
  const fillGain = params.safeAmbient * AVG_STUDIO_SHADE * 0.85;
  const cavityGain = 0.14 * params.emissiveGain;
  const lin = [
    params.plaAlbedo[0] * (fillGain + params.ledLin[0] * cavityGain),
    params.plaAlbedo[1] * (fillGain + params.ledLin[1] * cavityGain),
    params.plaAlbedo[2] * (fillGain + params.ledLin[2] * cavityGain),
  ];
  return linearToBakedSrgb(lin, params.toneMappingExposure);
}

/**
 * Compute the unprinted cylinder rear-wall color via the exact same Pane 02 Beer-Lambert model:
 * - `"solid"`: `max(maxThicknessMm + 0.6, 3.8)` mm dark opaque rear dead-space wall
 * - `"diffused"`: `cylinder.rearWallThicknessMm` (default `2.4` mm) translucent rear wall
 *
 * @param {object} [config]
 */
export function computeRearWallRgb(config = getStudioDisplayConfig()) {
  const dCyl = defaultStudioDisplayConfig.cylinder;
  const cyl = config?.cylinder && typeof config.cylinder === 'object' ? config.cylinder : dCyl;
  const mode = cyl.rearWallMode === 'solid' ? 'solid' : 'diffused';
  const params = resolveOpticsParams(config);

  const diffusedMm = Number.isFinite(Number(cyl.rearWallThicknessMm))
    ? clamp(Number(cyl.rearWallThicknessMm), 0.2, 12.0)
    : dCyl.rearWallThicknessMm;
  const solidDefaultMm = Math.max(params.maxT + 0.6, 3.8);
  const solidMm = Number.isFinite(Number(cyl.solidRearWallThicknessMm))
    ? Math.max(solidDefaultMm, clamp(Number(cyl.solidRearWallThicknessMm), 2.5, 12.0))
    : solidDefaultMm;

  const thicknessMm = mode === 'solid' ? solidMm : diffusedMm;
  const rgb = linearToBakedSrgb(
    evalBeerLambertLinearInternal(thicknessMm, params),
    params.toneMappingExposure
  );

  return {
    mode,
    thicknessMm,
    rgb,
    isDark: mode === 'solid' || perceivedLumRgb(rgb) < 128,
  };
}

/**
 * Rebuild the dynamic 256-entry Pane 02 Beer-Lambert 4000K optical lookup tables (`LUT_R`, `LUT_G`,
 * `LUT_B`) directly from `config.optics`:
 *   Rec.601 luma `L0` -> `brightnessOffset` -> `toneCurveLut` linear interpolation ->
 *   thickness `t = minT + h * (maxT - minT)` -> raw `T = exp(-absorptionCoeff * t)` ->
 *   4000K LED radiance + warm scatter + front-surface fill -> Stephen Hill ACESFilmic -> sRGB.
 *
 * Returns non-aliasing `Uint8ClampedArray` copies for callers/tests while updating module-level
 * `LUT_R`, `LUT_G`, `LUT_B` for zero-allocation 60fps compositing.
 *
 * @param {object} [config]
 */
export function rebuildOpticalLut(config = getStudioDisplayConfig()) {
  const activeCfg = config || defaultStudioDisplayConfig;
  const params = resolveOpticsParams(activeCfg);

  for (let i = 0; i < 256; i += 1) {
    // Steps 1-2: Rec.601 luma bin + brightnessOffset
    const l0 = i / 255.0;
    const l2 = clamp(l0 + params.brightnessOffset, 0.0, 1.0);

    // Step 3: Exact 256-entry toneCurveLut interpolation
    const fBin = l2 * 255.0;
    const b0 = Math.floor(fBin);
    const b1 = Math.min(255, b0 + 1);
    const frac = fBin - b0;
    const raw0 = Number(params.toneCurveLut[b0]);
    const raw1 = Number(params.toneCurveLut[b1]);
    const v0 = Number.isFinite(raw0) ? clamp(raw0, 0, 255) / 255.0 : b0 / 255.0;
    const v1 = Number.isFinite(raw1) ? clamp(raw1, 0, 255) / 255.0 : b1 / 255.0;
    const mappedLum = v0 * (1.0 - frac) + v1 * frac;

    // Step 4: Heightmap polarity & wall thickness t (mm)
    const h = params.invertHeightmap ? mappedLum : 1.0 - mappedLum;
    const thicknessMm = params.minT + h * (params.maxT - params.minT);

    // Steps 5-8: Raw Beer-Lambert + 4000K radiance + warm-scatter + fill -> ACESFilmic -> sRGB
    const lin = evalBeerLambertLinearInternal(thicknessMm, params);
    const [r, g, b] = linearToBakedSrgb(lin, params.toneMappingExposure);

    LUT_R[i] = r;
    LUT_G[i] = g;
    LUT_B[i] = b;

    const baseIdx = i * 3;
    cachedInterleavedRgb[baseIdx] = r;
    cachedInterleavedRgb[baseIdx + 1] = g;
    cachedInterleavedRgb[baseIdx + 2] = b;
  }

  const rear = computeRearWallRgb(activeCfg);
  const highlightRgb = linearToBakedSrgb(
    evalBeerLambertLinearInternal(params.minT, params),
    params.toneMappingExposure
  );
  // Cylinder rim/collar tone matches Pane 02 `sideFactor = 0.42` around `2.2 mm` wall
  const rimThicknessMm = rear.mode === 'solid' ? rear.thicknessMm : Math.min(params.maxT, 2.0);
  const topRimRgb = linearToBakedSrgb(
    evalBeerLambertLinearInternal(rimThicknessMm, params, { sideFactor: 0.42 }),
    params.toneMappingExposure
  );
  const cavityRgb = computeCavityGlowRgb(activeCfg);

  cachedConfigRef = activeCfg;
  cachedOpticsRef = activeCfg.optics;
  cachedCylinderRef = activeCfg.cylinder;
  cachedOpticalState = {
    rearWallMode: rear.mode,
    rearWallThicknessMm: rear.thicknessMm,
    rearWallRgb: rear.rgb,
    isDarkRearWall: rear.isDark,
    highlightRgb,
    topRimRgb,
    cavityRgb,
    tMin: params.tMin,
    tMax: params.tMax,
    contrastRatio: params.tMin > 1e-9 ? params.tMax / params.tMin : Infinity,
  };

  return {
    r: new Uint8ClampedArray(LUT_R),
    g: new Uint8ClampedArray(LUT_G),
    b: new Uint8ClampedArray(LUT_B),
    rgb: new Uint8ClampedArray(cachedInterleavedRgb),
    ...cachedOpticalState,
  };
}

function ensureOpticalLut(config) {
  const cfg = config || getStudioDisplayConfig();
  if (
    !cachedOpticalState ||
    cachedConfigRef !== cfg ||
    cachedOpticsRef !== cfg.optics ||
    cachedCylinderRef !== cfg.cylinder
  ) {
    rebuildOpticalLut(cfg);
  }
  return cachedOpticalState;
}

/**
 * Return the cached 256-entry interleaved RGB lookup table (`Uint8ClampedArray(768)`)
 * driven by the active Pane 02 Beer-Lambert 4000K calibration.
 */
export function get4000KLut(config = getStudioDisplayConfig()) {
  ensureOpticalLut(config);
  return cachedInterleavedRgb;
}

function getCylinderCollarRatios(config) {
  const cyl = config?.cylinder ?? defaultStudioDisplayConfig.cylinder;
  const heightMm = Math.max(1, Number(cyl.heightMm) || 140);
  const topRimMm = Math.max(0, Number(cyl.topRimHeightMm ?? 3.6));
  const botSkirtMm = Math.max(0, Number(cyl.bottomSkirtMm ?? 2.5));
  return {
    topRatio: topRimMm > 0 ? clamp(topRimMm / heightMm, 0.008, 0.12) : 0,
    bottomRatio: botSkirtMm > 0 ? clamp(botSkirtMm / heightMm, 0.008, 0.12) : 0,
  };
}

// Populate LUTs immediately from synchronously loaded cached/default calibration on frame 1.
rebuildOpticalLut(getStudioDisplayConfig());

/**
 * Reusable offscreen compositor engine (zero per-frame canvas allocation churn during 60fps dragging).
 */
export function createLitTextureEngine() {
  const cylCanvas = document.createElement('canvas');
  cylCanvas.width = CYL_TEX_WIDTH;
  cylCanvas.height = CYL_TEX_HEIGHT;
  const cylCtx = cylCanvas.getContext('2d', { willReadFrequently: false });

  const plaqueCanvas = document.createElement('canvas');
  plaqueCanvas.width = PLAQUE_PORTRAIT_W;
  plaqueCanvas.height = PLAQUE_PORTRAIT_H;
  const plaqueCtx = plaqueCanvas.getContext('2d', { willReadFrequently: false });

  // Single reused scratch canvas for per-photo LUT passes
  const scratchCanvas = document.createElement('canvas');
  scratchCanvas.width = CYL_TEX_WIDTH;
  scratchCanvas.height = CYL_TEX_HEIGHT;
  const scratchCtx = scratchCanvas.getContext('2d', { willReadFrequently: true });

  function renderSlotToScratchLit(slot, targetW, targetH, config) {
    const w = Math.max(2, Math.min(CYL_TEX_WIDTH, Math.round(targetW)));
    const h = Math.max(2, Math.min(CYL_TEX_HEIGHT, Math.round(targetH)));
    if (!scratchCtx || !slot?.image) return null;

    if (scratchCanvas.width < w) scratchCanvas.width = w;
    if (scratchCanvas.height < h) scratchCanvas.height = h;

    const img = slot.image;
    const nw = Math.max(1, Number(slot.naturalWidth) || img.naturalWidth || img.width || 1);
    const nh = Math.max(1, Number(slot.naturalHeight) || img.naturalHeight || img.height || 1);
    const crop = slot.crop || { x: 0, y: 0, w: 1, h: 1 };

    const sx = clamp(crop.x, 0, 1) * nw;
    const sy = clamp(crop.y, 0, 1) * nh;
    const sw = Math.max(1, clamp(crop.w, 0.01, 1 - clamp(crop.x, 0, 0.99)) * nw);
    const sh = Math.max(1, clamp(crop.h, 0.01, 1 - clamp(crop.y, 0, 0.99)) * nh);

    // Fill bright cream behind any transparent PNG regions
    scratchCtx.fillStyle = '#ffffff';
    scratchCtx.fillRect(0, 0, w, h);
    scratchCtx.imageSmoothingEnabled = true;
    scratchCtx.imageSmoothingQuality = 'high';
    scratchCtx.drawImage(img, sx, sy, sw, sh, 0, 0, w, h);

    const imgData = scratchCtx.getImageData(0, 0, w, h);
    const data = imgData.data;
    ensureOpticalLut(config);

    // Step 1: Rec.601 sRGB Luma (0.299*R + 0.587*G + 0.114*B) -> precomputed Pane 02 Beer-Lambert LUT
    for (let i = 0, len = data.length; i < len; i += 4) {
      const lum = Math.min(255, (data[i] * 77 + data[i + 1] * 150 + data[i + 2] * 29 + 128) >> 8);
      data[i] = LUT_R[lum];
      data[i + 1] = LUT_G[lum];
      data[i + 2] = LUT_B[lum];
      data[i + 3] = 255;
    }

    scratchCtx.putImageData(imgData, 0, 0);
    return { w, h };
  }

  function fillCylinderWallBackdrop(ctx, width, height, optical) {
    const [sr, sg, sb] = optical.rearWallRgb;
    // Match Pane 02 verticalGlow = mix(1.04, 0.90, smoothstep(0.30, 1.0, yNorm)) (top = y 0, bottom = y height)
    const grad = ctx.createLinearGradient(0, 0, 0, height);
    grad.addColorStop(0.0, `rgb(${Math.round(sr * 0.92)}, ${Math.round(sg * 0.91)}, ${Math.round(sb * 0.9)})`);
    grad.addColorStop(0.35, `rgb(${Math.round(sr * 0.97)}, ${Math.round(sg * 0.97)}, ${Math.round(sb * 0.96)})`);
    grad.addColorStop(0.72, `rgb(${sr}, ${sg}, ${sb})`);
    grad.addColorStop(1.0, `rgb(${Math.min(255, Math.round(sr * 1.03))}, ${Math.min(255, Math.round(sg * 1.03))}, ${Math.min(255, Math.round(sb * 1.02))})`);
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, width, height);
  }

  function fillPlaqueBackdrop(ctx, width, height, optical) {
    const [hr, hg, hb] = optical.highlightRgb;
    ctx.fillStyle = `rgb(${hr}, ${hg}, ${hb})`;
    ctx.fillRect(0, 0, width, height);
  }

  function applyCylinderVerticalGlowAndCollars(ctx, width, height, config, optical) {
    // Subtle top-to-bottom internal bulb taper matching Pane 02 `mix(1.04, 0.90, smoothstep(0.30, 1.0, yNorm))`
    const topTaper = ctx.createLinearGradient(0, 0, 0, height * 0.7);
    topTaper.addColorStop(0, 'rgba(16, 13, 10, 0.11)');
    topTaper.addColorStop(0.45, 'rgba(16, 13, 10, 0.04)');
    topTaper.addColorStop(1, 'rgba(16, 13, 10, 0)');
    ctx.fillStyle = topTaper;
    ctx.fillRect(0, 0, width, height * 0.7);

    // Subtle puck-base seat contact shadow right at the bottom edge
    const botSeat = ctx.createLinearGradient(0, height * 0.9, 0, height);
    botSeat.addColorStop(0, 'rgba(12, 10, 8, 0)');
    botSeat.addColorStop(1, 'rgba(12, 10, 8, 0.16)');
    ctx.fillStyle = botSeat;
    ctx.fillRect(0, height * 0.9, width, height * 0.1);

    const { topRatio, bottomRatio } = getCylinderCollarRatios(config);
    const [tr, tg, tb] = optical.topRimRgb;
    const [rr, rg, rb] = optical.rearWallRgb;

    const topBandH = Math.round(height * topRatio);
    if (topBandH > 0) {
      ctx.fillStyle = `rgb(${tr}, ${tg}, ${tb})`;
      ctx.fillRect(0, 0, width, topBandH);
      ctx.fillStyle = optical.isDarkRearWall
        ? 'rgba(255, 241, 216, 0.12)'
        : 'rgba(60, 48, 36, 0.22)';
      ctx.fillRect(0, topBandH, width, 2);
    }

    const botBandH = Math.round(height * bottomRatio);
    if (botBandH > 0) {
      ctx.fillStyle =
        optical.rearWallMode === 'solid'
          ? `rgb(${Math.round(rr * 0.94)}, ${Math.round(rg * 0.92)}, ${Math.round(rb * 0.9)})`
          : `rgb(${Math.round(tr * 0.94)}, ${Math.round(tg * 0.93)}, ${Math.round(tb * 0.91)})`;
      ctx.fillRect(0, height - botBandH, width, botBandH);
      ctx.fillStyle = optical.isDarkRearWall
        ? 'rgba(255, 241, 216, 0.1)'
        : 'rgba(60, 48, 36, 0.22)';
      ctx.fillRect(0, height - botBandH - 2, width, 2);
    }
  }

  /**
   * Draw an element centered at `angleDeg` (0° = Front = u=0.5, ±180° = Rear cord seam = u=0/1),
   * wrapping seamlessly across texture left/right edges when crossing ±180°.
   */
  function drawWrappedPanel(ctx, angleDeg, spanDeg, drawFn) {
    const normAngle = normalizeAngleDeg(angleDeg);
    const uCenter = (normAngle + 180) / 360;
    const panelW = (clamp(spanDeg, 10, 358) / 360) * CYL_TEX_WIDTH;
    const xStart = uCenter * CYL_TEX_WIDTH - panelW / 2;

    for (const shift of [-CYL_TEX_WIDTH, 0, CYL_TEX_WIDTH]) {
      const dx = xStart + shift;
      if (dx + panelW <= 0 || dx >= CYL_TEX_WIDTH) continue;
      drawFn(dx, panelW);
    }
  }

  function drawSoftPanelEdges(ctx, dx, topY, panelW, panelH, optical) {
    const [dr, dg, db] = optical.rearWallRgb;
    const fadeW = Math.min(8, panelW * 0.04);
    const edgeAlpha = optical.isDarkRearWall ? 0.62 : 0.78;

    // Delicate seam transitions blending into the calibrated rear/divider wall tone
    const leftFade = ctx.createLinearGradient(dx, 0, dx + fadeW, 0);
    leftFade.addColorStop(0, `rgba(${dr}, ${dg}, ${db}, ${edgeAlpha})`);
    leftFade.addColorStop(1, `rgba(${dr}, ${dg}, ${db}, 0)`);
    ctx.fillStyle = leftFade;
    ctx.fillRect(dx, topY, fadeW, panelH);

    const rightFade = ctx.createLinearGradient(dx + panelW - fadeW, 0, dx + panelW, 0);
    rightFade.addColorStop(0, `rgba(${dr}, ${dg}, ${db}, 0)`);
    rightFade.addColorStop(1, `rgba(${dr}, ${dg}, ${db}, ${edgeAlpha})`);
    ctx.fillStyle = rightFade;
    ctx.fillRect(dx + panelW - fadeW, topY, fadeW, panelH);

    // Subtle hairline recessed border edge framing each panel
    ctx.strokeStyle = optical.isDarkRearWall
      ? 'rgba(255, 241, 216, 0.18)'
      : 'rgba(132, 110, 86, 0.22)';
    ctx.lineWidth = 2;
    ctx.strokeRect(dx + 1, topY + 1, panelW - 2, panelH - 2);
  }

  /**
   * Softly glowing dashed "Photo 2 · Add Yours" placeholder rendered directly onto the
   * waiting side of the 3D cylinder when Photo 1 is uploaded and Photo 2 is still missing.
   * Adapts palette automatically so it stays crisp and legible on both `"solid"` and `"diffused"` rear walls.
   */
  function drawWaitingPhoto2Placeholder(
    ctx,
    dx,
    topY,
    panelW,
    panelH,
    slotLabel = 'Photo 2',
    isDarkBackdrop = true
  ) {
    const padX = Math.max(12, panelW * 0.085);
    const padY = Math.max(24, panelH * 0.07);
    const rx = dx + padX;
    const ry = topY + padY;
    const rw = Math.max(20, panelW - padX * 2);
    const rh = Math.max(40, panelH - padY * 2);
    const cornerR = Math.min(24, rw * 0.14);

    ctx.save();
    // Soft warm translucent recessed pill area
    ctx.beginPath();
    ctx.roundRect(rx, ry, rw, rh, cornerR);
    ctx.fillStyle = isDarkBackdrop ? 'rgba(255, 241, 216, 0.13)' : 'rgba(217, 119, 6, 0.075)';
    ctx.fill();

    // Glowing warm dashed border
    ctx.setLineDash([14, 10]);
    ctx.lineWidth = isDarkBackdrop ? 4.5 : 4;
    if (isDarkBackdrop) {
      ctx.shadowColor = 'rgba(251, 191, 36, 0.55)';
      ctx.shadowBlur = 10;
      ctx.strokeStyle = 'rgba(253, 210, 122, 0.92)';
    } else {
      ctx.strokeStyle = 'rgba(180, 112, 34, 0.66)';
    }
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.shadowBlur = 0;

    const cx = rx + rw / 2;
    const cy = ry + rh / 2;
    const badgeR = clamp(Math.min(rw, rh) * 0.145, 22, 42);

    // Warm halo behind plus badge
    const halo = ctx.createRadialGradient(cx, cy - 30, badgeR * 0.4, cx, cy - 30, badgeR * 2.2);
    halo.addColorStop(
      0,
      isDarkBackdrop ? 'rgba(255, 242, 212, 0.34)' : 'rgba(255, 250, 238, 0.95)'
    );
    halo.addColorStop(1, 'rgba(255, 250, 238, 0)');
    ctx.fillStyle = halo;
    ctx.beginPath();
    ctx.arc(cx, cy - 30, badgeR * 2.2, 0, Math.PI * 2);
    ctx.fill();

    // Circular plus badge
    ctx.beginPath();
    ctx.arc(cx, cy - 30, badgeR, 0, Math.PI * 2);
    ctx.fillStyle = isDarkBackdrop ? 'rgba(245, 158, 11, 0.28)' : 'rgba(217, 119, 6, 0.18)';
    ctx.fill();
    ctx.lineWidth = 3.5;
    ctx.strokeStyle = isDarkBackdrop ? 'rgba(253, 224, 156, 0.95)' : 'rgba(166, 94, 18, 0.85)';
    ctx.stroke();

    // Plus icon
    const plusArm = badgeR * 0.44;
    ctx.beginPath();
    ctx.moveTo(cx - plusArm, cy - 30);
    ctx.lineTo(cx + plusArm, cy - 30);
    ctx.moveTo(cx, cy - 30 - plusArm);
    ctx.lineTo(cx, cy - 30 + plusArm);
    ctx.lineWidth = 4.5;
    ctx.lineCap = 'round';
    ctx.strokeStyle = isDarkBackdrop ? 'rgba(255, 250, 238, 0.98)' : 'rgba(138, 72, 12, 0.92)';
    ctx.stroke();

    // Plain-English label: "Photo 2 · Add Yours"
    const titleSize = Math.round(clamp(rw * 0.115, 18, 30));
    const subSize = Math.round(clamp(rw * 0.088, 14, 22));
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    if (isDarkBackdrop) {
      ctx.shadowColor = 'rgba(0, 0, 0, 0.65)';
      ctx.shadowBlur = 6;
    }
    ctx.fillStyle = isDarkBackdrop ? 'rgba(255, 249, 236, 0.98)' : 'rgba(104, 62, 22, 0.92)';
    ctx.font = `600 ${titleSize}px Inter, system-ui, -apple-system, sans-serif`;
    ctx.fillText(slotLabel, cx, cy + badgeR + 12);

    ctx.fillStyle = isDarkBackdrop ? 'rgba(253, 218, 144, 0.95)' : 'rgba(140, 88, 34, 0.84)';
    ctx.font = `500 ${subSize}px Inter, system-ui, -apple-system, sans-serif`;
    ctx.fillText('Add Yours', cx, cy + badgeR + 12 + titleSize * 1.18);

    ctx.restore();
  }

  /**
   * Render the active 360° cylinder texture for `lamp-1` or `lamp-2`.
   * @param {object} state
   * @param {object} [configOverride]
   * @returns {HTMLCanvasElement}
   */
  function updateCylinderTexture(state, configOverride) {
    if (!cylCtx) return cylCanvas;
    const config = configOverride || getStudioDisplayConfig();
    const optical = ensureOpticalLut(config);
    fillCylinderWallBackdrop(cylCtx, CYL_TEX_WIDTH, CYL_TEX_HEIGHT, optical);

    const { topRatio, bottomRatio } = getCylinderCollarRatios(config);
    const topY = Math.round(CYL_TEX_HEIGHT * topRatio) + (topRatio > 0 ? 2 : 0);
    const botY = Math.round(CYL_TEX_HEIGHT * (1 - bottomRatio)) - (bottomRatio > 0 ? 2 : 0);
    const panelH = Math.max(8, botY - topY);

    if (state.productId === 'lamp-1') {
      const slot0 = state.slots[0];
      const spanDeg = getSlotWrapDeg(slot0, config) || 140;
      const panelW = Math.max(4, Math.round((spanDeg / 360) * CYL_TEX_WIDTH));
      const patch = renderSlotToScratchLit(slot0, panelW, panelH, config);
      if (patch) {
        drawWrappedPanel(cylCtx, 0, spanDeg, (dx, pw) => {
          cylCtx.drawImage(scratchCanvas, 0, 0, patch.w, patch.h, dx, topY, pw, panelH);
          drawSoftPanelEdges(cylCtx, dx, topY, pw, panelH, optical);
        });
      }
    } else {
      const s0 = state.slots[0];
      const s1 = state.slots[1];
      const showWaitingSlot2 = !s0.isSample && s1.isSample;
      const showWaitingSlot1 = s0.isSample && !s1.isSample;

      for (const [idx, slot] of [
        [0, s0],
        [1, s1],
      ]) {
        const spanDeg = getSlotWrapDeg(slot, config) || 100;
        const isWaiting = (idx === 1 && showWaitingSlot2) || (idx === 0 && showWaitingSlot1);

        if (isWaiting) {
          drawWrappedPanel(cylCtx, slot.angleDeg, spanDeg, (dx, pw) => {
            drawWaitingPhoto2Placeholder(
              cylCtx,
              dx,
              topY,
              pw,
              panelH,
              idx === 1 ? 'Photo 2' : 'Photo 1',
              optical.isDarkRearWall
            );
          });
        } else {
          const panelW = Math.max(4, Math.round((spanDeg / 360) * CYL_TEX_WIDTH));
          const patch = renderSlotToScratchLit(slot, panelW, panelH, config);
          if (patch) {
            drawWrappedPanel(cylCtx, slot.angleDeg, spanDeg, (dx, pw) => {
              cylCtx.drawImage(scratchCanvas, 0, 0, patch.w, patch.h, dx, topY, pw, panelH);
              drawSoftPanelEdges(cylCtx, dx, topY, pw, panelH, optical);
            });
          }
        }
      }
    }

    applyCylinderVerticalGlowAndCollars(cylCtx, CYL_TEX_WIDTH, CYL_TEX_HEIGHT, config, optical);
    return cylCanvas;
  }

  /**
   * Render the active flat backlit face texture for `frame-1` (3:4 portrait or 4:3 landscape).
   * Applies the crisp recessed inner-bezel contact shadow along the 4 inner aperture edges
   * so the glowing lithophane plate reads as genuinely seated inside the dark matte lightbox frame.
   *
   * @param {object} state
   * @param {object} [configOverride]
   * @returns {HTMLCanvasElement}
   */
  function updatePlaqueTexture(state, configOverride) {
    if (!plaqueCtx) return plaqueCanvas;
    const config = configOverride || getStudioDisplayConfig();
    const optical = ensureOpticalLut(config);
    const isLandscape = state.orientation === 'landscape';
    const targetW = isLandscape ? PLAQUE_LANDSCAPE_W : PLAQUE_PORTRAIT_W;
    const targetH = isLandscape ? PLAQUE_LANDSCAPE_H : PLAQUE_PORTRAIT_H;

    if (plaqueCanvas.width !== targetW || plaqueCanvas.height !== targetH) {
      plaqueCanvas.width = targetW;
      plaqueCanvas.height = targetH;
    }

    const slot0 = state.slots[0];
    fillPlaqueBackdrop(plaqueCtx, targetW, targetH, optical);

    const patch = renderSlotToScratchLit(slot0, targetW, targetH, config);
    if (patch) {
      plaqueCtx.drawImage(scratchCanvas, 0, 0, patch.w, patch.h, 0, 0, targetW, targetH);
    }

    // Tight dark recessed inner-bezel contact shadow + 54° perimeter bevel falloff (zero broad vignette)
    const edge = Math.round(Math.min(targetW, targetH) * 0.032);

    const topShadow = plaqueCtx.createLinearGradient(0, 0, 0, edge);
    topShadow.addColorStop(0.0, 'rgba(12, 14, 18, 0.42)');
    topShadow.addColorStop(0.32, 'rgba(12, 14, 18, 0.14)');
    topShadow.addColorStop(1.0, 'rgba(12, 14, 18, 0)');
    plaqueCtx.fillStyle = topShadow;
    plaqueCtx.fillRect(0, 0, targetW, edge);

    const botShadow = plaqueCtx.createLinearGradient(0, targetH - edge, 0, targetH);
    botShadow.addColorStop(0.0, 'rgba(12, 14, 18, 0)');
    botShadow.addColorStop(0.68, 'rgba(12, 14, 18, 0.1)');
    botShadow.addColorStop(1.0, 'rgba(12, 14, 18, 0.32)');
    plaqueCtx.fillStyle = botShadow;
    plaqueCtx.fillRect(0, targetH - edge, targetW, edge);

    const leftShadow = plaqueCtx.createLinearGradient(0, 0, edge, 0);
    leftShadow.addColorStop(0.0, 'rgba(12, 14, 18, 0.34)');
    leftShadow.addColorStop(0.32, 'rgba(12, 14, 18, 0.1)');
    leftShadow.addColorStop(1.0, 'rgba(12, 14, 18, 0)');
    plaqueCtx.fillStyle = leftShadow;
    plaqueCtx.fillRect(0, 0, edge, targetH);

    const rightShadow = plaqueCtx.createLinearGradient(targetW - edge, 0, targetW, 0);
    rightShadow.addColorStop(0.0, 'rgba(12, 14, 18, 0)');
    rightShadow.addColorStop(0.68, 'rgba(12, 14, 18, 0.1)');
    rightShadow.addColorStop(1.0, 'rgba(12, 14, 18, 0.34)');
    plaqueCtx.fillStyle = rightShadow;
    plaqueCtx.fillRect(targetW - edge, 0, edge, targetH);

    // Crisp 2px hairline bezel seat contact border
    plaqueCtx.strokeStyle = 'rgba(10, 12, 16, 0.5)';
    plaqueCtx.lineWidth = 3;
    plaqueCtx.strokeRect(1.5, 1.5, targetW - 3, targetH - 3);

    return plaqueCanvas;
  }

  return {
    cylCanvas,
    plaqueCanvas,
    rebuildOpticalLut,
    updateCylinderTexture,
    updatePlaqueTexture,
  };
}

/**
 * Draw a crisp full-color cropped miniature thumbnail into a small UI `<canvas>`.
 * Used by the `lamp-2` checklist bar and Stage C `"✓ Photo 1 Ready"` summary card.
 *
 * @param {HTMLCanvasElement | null} canvas
 * @param {object} slot
 */
export function drawSlotCropThumbnail(canvas, slot) {
  if (!canvas || !slot?.image) return;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  const w = canvas.width;
  const h = canvas.height;
  const img = slot.image;
  const nw = Math.max(1, Number(slot.naturalWidth) || img.naturalWidth || img.width || 1);
  const nh = Math.max(1, Number(slot.naturalHeight) || img.naturalHeight || img.height || 1);
  const crop = slot.crop || { x: 0, y: 0, w: 1, h: 1 };

  const sx = clamp(crop.x, 0, 1) * nw;
  const sy = clamp(crop.y, 0, 1) * nh;
  const sw = Math.max(1, clamp(crop.w, 0.01, 1 - clamp(crop.x, 0, 0.99)) * nw);
  const sh = Math.max(1, clamp(crop.h, 0.01, 1 - clamp(crop.y, 0, 0.99)) * nh);

  ctx.clearRect(0, 0, w, h);
  ctx.fillStyle = '#f3eee6';
  ctx.fillRect(0, 0, w, h);

  // Center-cover the cropped region neatly inside the square thumbnail
  const srcAspect = sw / sh;
  const dstAspect = w / h;
  let csx = sx;
  let csy = sy;
  let csw = sw;
  let csh = sh;
  if (srcAspect > dstAspect) {
    csw = sh * dstAspect;
    csx = sx + (sw - csw) / 2;
  } else {
    csh = sw / dstAspect;
    csy = sy + (sh - csh) / 2;
  }

  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(img, csx, csy, csw, csh, 0, 0, w, h);
}
