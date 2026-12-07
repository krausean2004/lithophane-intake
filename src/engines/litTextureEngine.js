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

/** Precomputed 256-entry Beer-Lambert sRGB channels updated by `rebuildOpticalLut()`. */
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
  return rgb[0] * 0.2126 + rgb[1] * 0.7152 + rgb[2] * 0.0722;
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
  const brightnessOffset = Number.isFinite(Number(opt.brightnessOffset))
    ? clamp(Number(opt.brightnessOffset), -0.5, 0.5)
    : dOpt.brightnessOffset;

  const backRgb = hexToRgb(opt.backlightHex, [255, 241, 220]);
  const filRgb = hexToRgb(opt.filamentHex, [245, 239, 226]);
  const backLin = [
    srgbByteToLinear(backRgb[0]),
    srgbByteToLinear(backRgb[1]),
    srgbByteToLinear(backRgb[2]),
  ];
  const filLin = [
    srgbByteToLinear(filRgb[0]),
    srgbByteToLinear(filRgb[1]),
    srgbByteToLinear(filRgb[2]),
  ];

  const toneCurveLut =
    (Array.isArray(opt.toneCurveLut) || ArrayBuffer.isView(opt.toneCurveLut)) &&
    opt.toneCurveLut.length === 256
      ? opt.toneCurveLut
      : dOpt.toneCurveLut;

  const tMin = Math.exp(-k * maxT);
  const tMax = Math.exp(-k * minT);
  const tSpan = tMax - tMin;
  const baseShadow = clamp(tMin * 0.18, 0.006, 0.045);

  return { minT, maxT, k, brightnessOffset, backRgb, filRgb, backLin, filLin, toneCurveLut, tMin, tMax, tSpan, baseShadow };
}

function evalBeerLambertRgb(thicknessMm, params) {
  const t = Number.isFinite(thicknessMm) ? Math.max(0, thicknessMm) : params.maxT;
  const rawT = Math.exp(-params.k * t);
  const normT =
    params.tSpan > 1e-9
      ? clamp((rawT - params.tMin) / params.tSpan, 0, 1)
      : clamp((params.maxT - t) / (params.maxT - params.minT), 0, 1);

  const overAtten =
    t > params.maxT && params.tMin > 1e-9 ? clamp(rawT / params.tMin, 0.18, 1) : 1;
  const intensity = params.baseShadow * overAtten + normT * (1 - params.baseShadow);

  // Blend transmitted 4000K backlight & warm ivory filament cleanly from shadow -> highlight.
  // Because filLin[c] <= 1 and backLin[c] >= 0, each channel is strictly non-decreasing in normT.
  const highlightMix = 0.55 * normT;
  const rLin =
    intensity *
    (params.filLin[0] * params.backLin[0] * (1 - highlightMix) + params.backLin[0] * highlightMix);
  const gLin =
    intensity *
    (params.filLin[1] * params.backLin[1] * (1 - highlightMix) + params.backLin[1] * highlightMix);
  const bLin =
    intensity *
    (params.filLin[2] * params.backLin[2] * (1 - highlightMix) + params.backLin[2] * highlightMix);

  return [linearToSrgbByte(rLin), linearToSrgbByte(gLin), linearToSrgbByte(bLin)];
}

/**
 * Pure Beer-Lambert optical transmittance evaluator converting physical wall thickness (mm)
 * into an 8-bit sRGB `[R, G, B]` tuple under the calibrated 4000K backlight & filament.
 *
 * @param {number} thicknessMm
 * @param {object} [optics]
 * @returns {[number, number, number]}
 */
export function computeBeerLambertRgb(thicknessMm, optics = getStudioDisplayConfig().optics) {
  const params = resolveOpticsParams({ optics });
  return evalBeerLambertRgb(thicknessMm, params);
}

/**
 * Compute the unprinted cylinder rear-wall color for either:
 * - `"solid"`: darker opaque rear dead-space wall (low light transmission behind the photo)
 * - `"diffused"`: softly glowing translucent rear wall driven by `cylinder.rearWallThicknessMm`
 *
 * @param {object} [config]
 */
export function computeRearWallRgb(config = getStudioDisplayConfig()) {
  const dCyl = defaultStudioDisplayConfig.cylinder;
  const cyl = config?.cylinder && typeof config.cylinder === 'object' ? config.cylinder : dCyl;
  const mode = cyl.rearWallMode === 'solid' ? 'solid' : 'diffused';
  const rearThicknessMm = Number.isFinite(Number(cyl.rearWallThicknessMm))
    ? clamp(Number(cyl.rearWallThicknessMm), 0.2, 12.0)
    : dCyl.rearWallThicknessMm;
  const params = resolveOpticsParams(config);

  let rgb;
  if (mode === 'solid') {
    // Low-transmission opaque rear dead-space wall: strictly darker than maxThicknessMm transmittance
    const solidIntensity = Math.min(0.015, params.baseShadow * 0.6);
    const r = linearToSrgbByte(solidIntensity * params.filLin[0] * (0.45 + 0.55 * params.backLin[0]));
    const g = linearToSrgbByte(solidIntensity * params.filLin[1] * (0.45 + 0.55 * params.backLin[1]));
    const b = linearToSrgbByte(solidIntensity * params.filLin[2] * (0.45 + 0.55 * params.backLin[2]));
    rgb = [r, g, b];
  } else {
    rgb = evalBeerLambertRgb(rearThicknessMm, params);
  }

  return {
    mode,
    thicknessMm: rearThicknessMm,
    rgb,
    isDark: mode === 'solid' || perceivedLumRgb(rgb) < 118,
  };
}

/**
 * Rebuild the dynamic 256-entry Beer-Lambert 4000K optical lookup tables (`LUT_R`, `LUT_G`, `LUT_B`)
 * directly from `config.optics` (`toneCurveLut`, `brightnessOffset`, `minThicknessMm`,
 * `maxThicknessMm`, `absorptionCoeff`, `backlightHex`, `filamentHex`) and compute rear-wall tone.
 *
 * Returns non-aliasing `Uint8ClampedArray` copies so callers/tests can compare snapshots safely,
 * while also updating module-level `LUT_R`, `LUT_G`, `LUT_B` for zero-allocation 60fps compositing.
 *
 * @param {object} [config]
 */
export function rebuildOpticalLut(config = getStudioDisplayConfig()) {
  const activeCfg = config || defaultStudioDisplayConfig;
  const params = resolveOpticsParams(activeCfg);

  for (let i = 0; i < 256; i += 1) {
    const rawTone = Number(params.toneCurveLut[i]);
    const toneVal = Number.isFinite(rawTone) ? clamp(rawTone, 0, 255) : i;
    const norm = clamp(toneVal / 255 + params.brightnessOffset, 0, 1);
    // Thicker = darker, thinner = brighter
    const thicknessMm = params.maxT - norm * (params.maxT - params.minT);
    const [r, g, b] = evalBeerLambertRgb(thicknessMm, params);

    LUT_R[i] = r;
    LUT_G[i] = g;
    LUT_B[i] = b;

    const baseIdx = i * 3;
    cachedInterleavedRgb[baseIdx] = r;
    cachedInterleavedRgb[baseIdx + 1] = g;
    cachedInterleavedRgb[baseIdx + 2] = b;
  }

  const rear = computeRearWallRgb(activeCfg);
  const highlightRgb = evalBeerLambertRgb(params.minT, params);
  const topRimRgb = hexToRgb(
    activeCfg.cylinder?.topRimColorHex ?? defaultStudioDisplayConfig.cylinder.topRimColorHex,
    [255, 245, 228]
  );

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
    tMin: params.tMin,
    tMax: params.tMax,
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
 * driven by the active Beer-Lambert calibration.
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

    // Fill bright ivory behind any transparent PNG regions
    scratchCtx.fillStyle = '#ffffff';
    scratchCtx.fillRect(0, 0, w, h);
    scratchCtx.imageSmoothingEnabled = true;
    scratchCtx.imageSmoothingQuality = 'high';
    scratchCtx.drawImage(img, sx, sy, sw, sh, 0, 0, w, h);

    const imgData = scratchCtx.getImageData(0, 0, w, h);
    const data = imgData.data;
    ensureOpticalLut(config);

    // Perceptual 8-bit grayscale luminance -> precomputed Beer-Lambert 4000K LUT pass
    for (let i = 0, len = data.length; i < len; i += 4) {
      const lum = (data[i] * 54 + data[i + 1] * 183 + data[i + 2] * 19) >> 8;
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
    const grad = ctx.createLinearGradient(0, 0, 0, height);
    if (optical.rearWallMode === 'solid') {
      // Realistic opaque rear dead-space wall with subtle warm internal bounce near mid-height
      grad.addColorStop(0.0, `rgb(${Math.round(sr * 0.88)}, ${Math.round(sg * 0.88)}, ${Math.round(sb * 0.88)})`);
      grad.addColorStop(0.32, `rgb(${sr}, ${sg}, ${sb})`);
      grad.addColorStop(0.66, `rgb(${Math.min(255, sr + 4)}, ${Math.min(255, sg + 3)}, ${Math.min(255, sb + 2)})`);
      grad.addColorStop(1.0, `rgb(${Math.round(sr * 0.82)}, ${Math.round(sg * 0.82)}, ${Math.round(sb * 0.82)})`);
    } else {
      // Softly glowing Beer-Lambert translucent rear wall
      grad.addColorStop(0.0, `rgb(${Math.round(sr * 0.95)}, ${Math.round(sg * 0.94)}, ${Math.round(sb * 0.92)})`);
      grad.addColorStop(0.28, `rgb(${sr}, ${sg}, ${sb})`);
      grad.addColorStop(0.68, `rgb(${Math.min(255, sr + 4)}, ${Math.min(255, sg + 3)}, ${Math.min(255, sb + 2)})`);
      grad.addColorStop(1.0, `rgb(${Math.round(sr * 0.9)}, ${Math.round(sg * 0.88)}, ${Math.round(sb * 0.85)})`);
    }
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, width, height);
  }

  function fillPlaqueBackdrop(ctx, width, height, optical) {
    const [hr, hg, hb] = optical.highlightRgb;
    const grad = ctx.createLinearGradient(0, 0, 0, height);
    grad.addColorStop(0.0, `rgb(${Math.round(hr * 0.96)}, ${Math.round(hg * 0.95)}, ${Math.round(hb * 0.93)})`);
    grad.addColorStop(0.5, `rgb(${hr}, ${hg}, ${hb})`);
    grad.addColorStop(1.0, `rgb(${Math.round(hr * 0.93)}, ${Math.round(hg * 0.91)}, ${Math.round(hb * 0.89)})`);
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, width, height);
  }

  function applyVerticalInternalGlow(ctx, width, height, config, optical) {
    // Gentle warm bulb falloff toward top rim & dark puck base
    const topGrad = ctx.createLinearGradient(0, 0, 0, height * 0.14);
    topGrad.addColorStop(0, 'rgba(54, 38, 24, 0.11)');
    topGrad.addColorStop(1, 'rgba(54, 38, 24, 0)');
    ctx.fillStyle = topGrad;
    ctx.fillRect(0, 0, width, height * 0.14);

    const botGrad = ctx.createLinearGradient(0, height * 0.84, 0, height);
    botGrad.addColorStop(0, 'rgba(48, 34, 20, 0)');
    botGrad.addColorStop(1, 'rgba(48, 34, 20, 0.18)');
    ctx.fillStyle = botGrad;
    ctx.fillRect(0, height * 0.84, width, height * 0.16);

    const { topRatio, bottomRatio } = getCylinderCollarRatios(config);
    const [tr, tg, tb] = optical.topRimRgb;
    const [rr, rg, rb] = optical.rearWallRgb;

    const topBandH = Math.round(height * topRatio);
    if (topBandH > 0) {
      if (optical.rearWallMode === 'solid') {
        ctx.fillStyle = `rgba(${Math.round(tr * 0.42 + rr * 0.58)}, ${Math.round(tg * 0.42 + rg * 0.58)}, ${Math.round(tb * 0.42 + rb * 0.58)}, 0.96)`;
      } else {
        ctx.fillStyle = `rgba(${tr}, ${tg}, ${tb}, 0.94)`;
      }
      ctx.fillRect(0, 0, width, topBandH);
      ctx.fillStyle = optical.isDarkRearWall
        ? 'rgba(255, 242, 218, 0.16)'
        : 'rgba(130, 108, 84, 0.25)';
      ctx.fillRect(0, topBandH, width, 2);
    }

    const botBandH = Math.round(height * bottomRatio);
    if (botBandH > 0) {
      if (optical.rearWallMode === 'solid') {
        ctx.fillStyle = `rgba(${Math.round(rr * 0.92)}, ${Math.round(rg * 0.9)}, ${Math.round(rb * 0.88)}, 0.98)`;
      } else {
        ctx.fillStyle = `rgba(${Math.round(tr * 0.94)}, ${Math.round(tg * 0.93)}, ${Math.round(tb * 0.9)}, 0.95)`;
      }
      ctx.fillRect(0, height - botBandH, width, botBandH);
      ctx.fillStyle = optical.isDarkRearWall
        ? 'rgba(255, 242, 218, 0.14)'
        : 'rgba(130, 108, 84, 0.25)';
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
    const edgeAlpha = optical.isDarkRearWall ? 0.65 : 0.82;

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
      ? 'rgba(255, 240, 214, 0.22)'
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
    isDarkBackdrop = false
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
    ctx.fillStyle = isDarkBackdrop ? 'rgba(255, 241, 214, 0.14)' : 'rgba(217, 119, 6, 0.075)';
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
      isDarkBackdrop ? 'rgba(255, 242, 212, 0.36)' : 'rgba(255, 250, 238, 0.95)'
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

    applyVerticalInternalGlow(cylCtx, CYL_TEX_WIDTH, CYL_TEX_HEIGHT, config, optical);
    return cylCanvas;
  }

  /**
   * Render the active flat backlit face texture for `frame-1` (3:4 portrait or 4:3 landscape).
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

    // Subtle soft inner recessed backlight vignette where stepped ivory frame borders the photo
    const edge = Math.round(Math.min(targetW, targetH) * 0.04);
    const vgTop = plaqueCtx.createLinearGradient(0, 0, 0, edge);
    vgTop.addColorStop(0, 'rgba(65, 48, 30, 0.22)');
    vgTop.addColorStop(1, 'rgba(65, 48, 30, 0)');
    plaqueCtx.fillStyle = vgTop;
    plaqueCtx.fillRect(0, 0, targetW, edge);

    const vgBot = plaqueCtx.createLinearGradient(0, targetH - edge, 0, targetH);
    vgBot.addColorStop(0, 'rgba(65, 48, 30, 0)');
    vgBot.addColorStop(1, 'rgba(65, 48, 30, 0.2)');
    plaqueCtx.fillStyle = vgBot;
    plaqueCtx.fillRect(0, targetH - edge, targetW, edge);

    const vgLeft = plaqueCtx.createLinearGradient(0, 0, edge, 0);
    vgLeft.addColorStop(0, 'rgba(65, 48, 30, 0.16)');
    vgLeft.addColorStop(1, 'rgba(65, 48, 30, 0)');
    plaqueCtx.fillStyle = vgLeft;
    plaqueCtx.fillRect(0, 0, edge, targetH);

    const vgRight = plaqueCtx.createLinearGradient(targetW - edge, 0, targetW, 0);
    vgRight.addColorStop(0, 'rgba(65, 48, 30, 0)');
    vgRight.addColorStop(1, 'rgba(65, 48, 30, 0.16)');
    plaqueCtx.fillStyle = vgRight;
    plaqueCtx.fillRect(targetW - edge, 0, edge, targetH);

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
