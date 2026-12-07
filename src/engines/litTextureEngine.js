import { getStudioDisplayConfig } from '../config/studioDisplayConfig.js';
import { clamp, getSlotWrapDeg, normalizeAngleDeg } from './cropPhysics.js';

const CYL_TEX_WIDTH = 1536;
const CYL_TEX_HEIGHT = 768;
const PLAQUE_PORTRAIT_W = 768;
const PLAQUE_PORTRAIT_H = 1024;
const PLAQUE_LANDSCAPE_W = 1024;
const PLAQUE_LANDSCAPE_H = 768;

// Subtle vertical bands matching top rim collar & base seat
const CYL_TOP_PAD_RATIO = 0.024;
const CYL_BOTTOM_PAD_RATIO = 0.022;

let cachedLutStopsRef = null;
let cachedLut = null;

/**
 * Build (and cache) a 256-entry RGB lookup table from `studioDisplayConfig.lighting.toneCurveStops`.
 * Maps perceptual luminance [0..255] cleanly into locked 4000K backlit ivory tones with rich midtones.
 */
export function get4000KLut(config = getStudioDisplayConfig()) {
  const stops = config.lighting.toneCurveStops;
  if (cachedLut && cachedLutStopsRef === stops) {
    return cachedLut;
  }

  const lut = new Uint8ClampedArray(256 * 3);
  for (let i = 0; i < 256; i += 1) {
    const raw = i / 255;
    // Gentle optical midtone richness S-curve for sculpted backlit depth
    const shaped = clamp(raw * 0.78 + (raw * raw * (3 - 2 * raw)) * 0.22, 0, 1);

    let left = stops[0];
    let right = stops[stops.length - 1];
    for (let s = 0; s < stops.length - 1; s += 1) {
      if (shaped >= stops[s][0] && shaped <= stops[s + 1][0]) {
        left = stops[s];
        right = stops[s + 1];
        break;
      }
    }

    const span = right[0] - left[0];
    const t = span > 0 ? clamp((shaped - left[0]) / span, 0, 1) : 0;
    const baseIdx = i * 3;
    lut[baseIdx] = Math.round(left[1] + (right[1] - left[1]) * t);
    lut[baseIdx + 1] = Math.round(left[2] + (right[2] - left[2]) * t);
    lut[baseIdx + 2] = Math.round(left[3] + (right[3] - left[3]) * t);
  }

  cachedLutStopsRef = stops;
  cachedLut = lut;
  return lut;
}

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
    const lut = get4000KLut(config);

    // Perceptual luminance -> 4000K backlit ivory LUT pass
    for (let i = 0, len = data.length; i < len; i += 4) {
      const lum = (data[i] * 54 + data[i + 1] * 183 + data[i + 2] * 19) >> 8;
      const li = lum * 3;
      data[i] = lut[li];
      data[i + 1] = lut[li + 1];
      data[i + 2] = lut[li + 2];
      data[i + 3] = 255;
    }

    scratchCtx.putImageData(imgData, 0, 0);
    return { w, h };
  }

  function fillIvoryShellBackdrop(ctx, width, height, config) {
    const [sr, sg, sb] = config.lighting.shellGlowRgb;
    const grad = ctx.createLinearGradient(0, 0, 0, height);
    grad.addColorStop(0.0, `rgb(${Math.round(sr * 0.96)}, ${Math.round(sg * 0.95)}, ${Math.round(sb * 0.93)})`);
    grad.addColorStop(0.28, `rgb(${sr}, ${sg}, ${sb})`);
    grad.addColorStop(0.68, `rgb(${Math.min(255, sr + 3)}, ${Math.min(255, sg + 2)}, ${Math.min(255, sb + 1)})`);
    grad.addColorStop(1.0, `rgb(${Math.round(sr * 0.91)}, ${Math.round(sg * 0.89)}, ${Math.round(sb * 0.86)})`);
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, width, height);
  }

  function applyVerticalInternalGlow(ctx, width, height) {
    // Gentle warm bulb falloff toward top rim & dark puck base
    const topGrad = ctx.createLinearGradient(0, 0, 0, height * 0.14);
    topGrad.addColorStop(0, 'rgba(60, 44, 28, 0.11)');
    topGrad.addColorStop(1, 'rgba(60, 44, 28, 0)');
    ctx.fillStyle = topGrad;
    ctx.fillRect(0, 0, width, height * 0.14);

    const botGrad = ctx.createLinearGradient(0, height * 0.84, 0, height);
    botGrad.addColorStop(0, 'rgba(54, 38, 22, 0)');
    botGrad.addColorStop(1, 'rgba(54, 38, 22, 0.18)');
    ctx.fillStyle = botGrad;
    ctx.fillRect(0, height * 0.84, width, height * 0.16);

    // Subtle crisp top and bottom glowing trim collars
    const topBandH = Math.round(height * CYL_TOP_PAD_RATIO);
    const botBandH = Math.round(height * CYL_BOTTOM_PAD_RATIO);
    ctx.fillStyle = 'rgba(255, 248, 234, 0.94)';
    ctx.fillRect(0, 0, width, topBandH);
    ctx.fillStyle = 'rgba(242, 228, 205, 0.95)';
    ctx.fillRect(0, height - botBandH, width, botBandH);

    // Hairline bevel grooves separating collars from photo window
    ctx.fillStyle = 'rgba(130, 108, 84, 0.25)';
    ctx.fillRect(0, topBandH, width, 2);
    ctx.fillRect(0, height - botBandH - 2, width, 2);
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

  function drawSoftPanelEdges(ctx, dx, topY, panelW, panelH, config) {
    const [dr, dg, db] = config.lighting.dividerGlowRgb;
    const fadeW = Math.min(8, panelW * 0.04);

    // Delicate glowing seam transitions left & right
    const leftFade = ctx.createLinearGradient(dx, 0, dx + fadeW, 0);
    leftFade.addColorStop(0, `rgba(${dr}, ${dg}, ${db}, 0.85)`);
    leftFade.addColorStop(1, `rgba(${dr}, ${dg}, ${db}, 0)`);
    ctx.fillStyle = leftFade;
    ctx.fillRect(dx, topY, fadeW, panelH);

    const rightFade = ctx.createLinearGradient(dx + panelW - fadeW, 0, dx + panelW, 0);
    rightFade.addColorStop(0, `rgba(${dr}, ${dg}, ${db}, 0)`);
    rightFade.addColorStop(1, `rgba(${dr}, ${dg}, ${db}, 0.85)`);
    ctx.fillStyle = rightFade;
    ctx.fillRect(dx + panelW - fadeW, topY, fadeW, panelH);

    // Subtle hairline recessed border edge framing each panel
    ctx.strokeStyle = 'rgba(132, 110, 86, 0.22)';
    ctx.lineWidth = 2;
    ctx.strokeRect(dx + 1, topY + 1, panelW - 2, panelH - 2);
  }

  /**
   * Softly glowing dashed "Photo 2 · Add Yours" placeholder rendered directly onto the
   * waiting side of the 3D cylinder when Photo 1 is uploaded and Photo 2 is still missing.
   */
  function drawWaitingPhoto2Placeholder(ctx, dx, topY, panelW, panelH, slotLabel = 'Photo 2') {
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
    ctx.fillStyle = 'rgba(217, 119, 6, 0.075)';
    ctx.fill();

    // Glowing warm dashed border
    ctx.setLineDash([14, 10]);
    ctx.lineWidth = 4;
    ctx.strokeStyle = 'rgba(180, 112, 34, 0.62)';
    ctx.stroke();
    ctx.setLineDash([]);

    const cx = rx + rw / 2;
    const cy = ry + rh / 2;
    const badgeR = clamp(Math.min(rw, rh) * 0.145, 22, 42);

    // Warm halo behind plus badge
    const halo = ctx.createRadialGradient(cx, cy - 30, badgeR * 0.4, cx, cy - 30, badgeR * 2.1);
    halo.addColorStop(0, 'rgba(255, 250, 238, 0.95)');
    halo.addColorStop(1, 'rgba(255, 250, 238, 0)');
    ctx.fillStyle = halo;
    ctx.beginPath();
    ctx.arc(cx, cy - 30, badgeR * 2.1, 0, Math.PI * 2);
    ctx.fill();

    // Circular plus badge
    ctx.beginPath();
    ctx.arc(cx, cy - 30, badgeR, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(217, 119, 6, 0.18)';
    ctx.fill();
    ctx.lineWidth = 3.5;
    ctx.strokeStyle = 'rgba(166, 94, 18, 0.85)';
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
    ctx.strokeStyle = 'rgba(138, 72, 12, 0.92)';
    ctx.stroke();

    // Plain-English label: "Photo 2 · Add Yours"
    const titleSize = Math.round(clamp(rw * 0.115, 18, 30));
    const subSize = Math.round(clamp(rw * 0.088, 14, 22));
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = 'rgba(104, 62, 22, 0.92)';
    ctx.font = `600 ${titleSize}px Inter, system-ui, -apple-system, sans-serif`;
    ctx.fillText(slotLabel, cx, cy + badgeR + 12);

    ctx.fillStyle = 'rgba(140, 88, 34, 0.82)';
    ctx.font = `500 ${subSize}px Inter, system-ui, -apple-system, sans-serif`;
    ctx.fillText('Add Yours', cx, cy + badgeR + 12 + titleSize * 1.18);

    ctx.restore();
  }

  /**
   * Render the active 360° cylinder texture for `lamp-1` or `lamp-2`.
   * @param {object} state
   * @returns {HTMLCanvasElement}
   */
  function updateCylinderTexture(state) {
    if (!cylCtx) return cylCanvas;
    const config = getStudioDisplayConfig();
    fillIvoryShellBackdrop(cylCtx, CYL_TEX_WIDTH, CYL_TEX_HEIGHT, config);

    const topY = Math.round(CYL_TEX_HEIGHT * CYL_TOP_PAD_RATIO) + 2;
    const botY = Math.round(CYL_TEX_HEIGHT * (1 - CYL_BOTTOM_PAD_RATIO)) - 2;
    const panelH = botY - topY;

    if (state.productId === 'lamp-1') {
      const slot0 = state.slots[0];
      const spanDeg = getSlotWrapDeg(slot0, config) || 140;
      const panelW = Math.max(4, Math.round((spanDeg / 360) * CYL_TEX_WIDTH));
      const patch = renderSlotToScratchLit(slot0, panelW, panelH, config);
      if (patch) {
        drawWrappedPanel(cylCtx, 0, spanDeg, (dx, pw) => {
          cylCtx.drawImage(scratchCanvas, 0, 0, patch.w, patch.h, dx, topY, pw, panelH);
          drawSoftPanelEdges(cylCtx, dx, topY, pw, panelH, config);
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
            drawWaitingPhoto2Placeholder(cylCtx, dx, topY, pw, panelH, idx === 1 ? 'Photo 2' : 'Photo 1');
          });
        } else {
          const panelW = Math.max(4, Math.round((spanDeg / 360) * CYL_TEX_WIDTH));
          const patch = renderSlotToScratchLit(slot, panelW, panelH, config);
          if (patch) {
            drawWrappedPanel(cylCtx, slot.angleDeg, spanDeg, (dx, pw) => {
              cylCtx.drawImage(scratchCanvas, 0, 0, patch.w, patch.h, dx, topY, pw, panelH);
              drawSoftPanelEdges(cylCtx, dx, topY, pw, panelH, config);
            });
          }
        }
      }
    }

    applyVerticalInternalGlow(cylCtx, CYL_TEX_WIDTH, CYL_TEX_HEIGHT);
    return cylCanvas;
  }

  /**
   * Render the active flat backlit face texture for `frame-1` (3:4 portrait or 4:3 landscape).
   * @param {object} state
   * @returns {HTMLCanvasElement}
   */
  function updatePlaqueTexture(state) {
    if (!plaqueCtx) return plaqueCanvas;
    const config = getStudioDisplayConfig();
    const isLandscape = state.orientation === 'landscape';
    const targetW = isLandscape ? PLAQUE_LANDSCAPE_W : PLAQUE_PORTRAIT_W;
    const targetH = isLandscape ? PLAQUE_LANDSCAPE_H : PLAQUE_PORTRAIT_H;

    if (plaqueCanvas.width !== targetW || plaqueCanvas.height !== targetH) {
      plaqueCanvas.width = targetW;
      plaqueCanvas.height = targetH;
    }

    const slot0 = state.slots[0];
    fillIvoryShellBackdrop(plaqueCtx, targetW, targetH, config);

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
