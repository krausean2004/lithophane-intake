import {
  applyCanvasLetterSpacing,
  buildCaptionCanvasFont,
  fitCaptionFontSize,
  getCaptionDisplayText,
  getCaptionFontById,
  isCaptionReserved,
} from './captionRenderer.js';
import {
  aspectRatioForWrapDeg,
  clamp,
  computeCylinderWrapDeg,
  getEffectiveCylinderPhotoHeightMm,
  getPlaqueAspectRatio,
  getPlaquePhotoDimensionsMm,
  getSlotWrapBounds,
  sanitizeNormalizedCrop,
} from './cropPhysics.js';

const MIN_NORM = 0.08;
const HANDLE_HIT_RADIUS_PX = 24;
const CORNER_RADIUS_PX = 7.5;
const PILL_LONG_PX = 22;
const PILL_SHORT_PX = 6.5;

const AMBER_HEX = '#D97706';
const AMBER_DARK_HEX = '#92400E';
const CORAL_HEX = '#D94F4F';
const CORAL_DARK_HEX = '#991B1B';

const HANDLE_CURSORS = {
  nw: 'nwse-resize',
  se: 'nwse-resize',
  ne: 'nesw-resize',
  sw: 'nesw-resize',
  n: 'ns-resize',
  s: 'ns-resize',
  e: 'ew-resize',
  w: 'ew-resize',
  move: 'grab',
  none: 'default',
};

/**
 * Interactive full-color 2D handle cropper:
 * - Rule-of-thirds grid + darkened outside scrim
 * - Drag inside to reposition
 * - 2-finger touch pinch-to-zoom
 * - ZERO mouse-wheel zoom (never attaches a `wheel` listener so wheel scrolling
 *   over the cropper smoothly scrolls the options column!)
 * - Cylinder Lamps (`lamp-1` & `lamp-2`): UNLOCKED aspect with 8 handles
 *   (4 corner circles + 4 amber mid-edge pills), clamped smoothly at physical wrap bounds
 * - Framed Light Plaque (`frame-1`): LOCKED 3:4 or 4:3 with 4 corner handles ONLY
 * - Tints crop border and handles to soft coral (`#D94F4F`) whenever live sharpness warns
 *
 * @param {HTMLCanvasElement} canvas
 * @param {{
 *   getContextData: () => { state: object, slotIdx: number, isWarning: boolean },
 *   onCropChange: (slotIdx: number, crop: { x: number, y: number, w: number, h: number }) => void,
 * }} options
 */
export function mountCropper2D(canvas, options) {
  const { getContextData, onCropChange } = options;
  const ctx = canvas.getContext('2d');

  // CSS-pixel image display rectangle inside canvas
  const layout = {
    cssW: 320,
    cssH: 260,
    dpr: 1,
    imgX: 0,
    imgY: 0,
    imgW: 320,
    imgH: 260,
  };

  const pointers = new Map();
  let interaction = null; // { mode: 'move'|'nw'|...|'pinch', startCrop, startPt, startDist, startMid }

  function computeLayout(slot, reserveCaptionBar = false) {
    const parent = canvas.parentElement;
    const availW = Math.max(200, Math.floor((parent?.clientWidth || canvas.clientWidth || 320)));
    const nw = Math.max(1, Number(slot?.naturalWidth) || 1200);
    const nh = Math.max(1, Number(slot?.naturalHeight) || 1500);
    const imgAspect = nw / nh;

    const padSide = 12;
    const padTop = 12;
    const padBottom = reserveCaptionBar ? 50 : 12;
    const innerMaxW = Math.max(140, availW - padSide * 2);
    const maxCanvasH = (window.innerWidth < 900 ? 275 : 320) + (reserveCaptionBar ? 38 : 0);
    const minCanvasH = 195 + (reserveCaptionBar ? 34 : 0);
    const innerMaxH = maxCanvasH - padTop - padBottom;

    let imgW = innerMaxW;
    let imgH = imgW / imgAspect;
    if (imgH > innerMaxH) {
      imgH = innerMaxH;
      imgW = imgH * imgAspect;
    }

    const cssH = Math.max(minCanvasH, Math.ceil(imgH + padTop + padBottom));
    const innerH = cssH - padTop - padBottom;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);

    layout.cssW = availW;
    layout.cssH = cssH;
    layout.dpr = dpr;
    layout.imgW = imgW;
    layout.imgH = imgH;
    layout.imgX = (availW - imgW) / 2;
    layout.imgY = padTop + Math.max(0, (innerH - imgH) / 2);

    const targetW = Math.round(availW * dpr);
    const targetH = Math.round(cssH * dpr);
    if (canvas.width !== targetW || canvas.height !== targetH) {
      canvas.width = targetW;
      canvas.height = targetH;
      canvas.style.width = `${availW}px`;
      canvas.style.height = `${cssH}px`;
    }
  }

  function getCropRectPx(crop) {
    return {
      x: layout.imgX + crop.x * layout.imgW,
      y: layout.imgY + crop.y * layout.imgH,
      w: crop.w * layout.imgW,
      h: crop.h * layout.imgH,
    };
  }

  function getHandles(crop, isLockedPlaque) {
    const r = getCropRectPx(crop);
    const corners = [
      { id: 'nw', x: r.x, y: r.y, kind: 'corner' },
      { id: 'ne', x: r.x + r.w, y: r.y, kind: 'corner' },
      { id: 'sw', x: r.x, y: r.y + r.h, kind: 'corner' },
      { id: 'se', x: r.x + r.w, y: r.y + r.h, kind: 'corner' },
    ];
    if (isLockedPlaque) return corners;
    return [
      ...corners,
      { id: 'n', x: r.x + r.w / 2, y: r.y, kind: 'pill-h' },
      { id: 's', x: r.x + r.w / 2, y: r.y + r.h, kind: 'pill-h' },
      { id: 'w', x: r.x, y: r.y + r.h / 2, kind: 'pill-v' },
      { id: 'e', x: r.x + r.w, y: r.y + r.h / 2, kind: 'pill-v' },
    ];
  }

  function hitTest(px, py, crop, isLockedPlaque) {
    const handles = getHandles(crop, isLockedPlaque);
    let bestId = null;
    let bestDist = HANDLE_HIT_RADIUS_PX;

    for (const h of handles) {
      const d = Math.hypot(px - h.x, py - h.y);
      if (d <= bestDist) {
        bestDist = d;
        bestId = h.id;
      }
    }
    if (bestId) return bestId;

    const r = getCropRectPx(crop);
    if (px >= r.x && px <= r.x + r.w && py >= r.y && py <= r.y + r.h) {
      return 'move';
    }
    return 'none';
  }

  function solveLockedCornerResize(handle, startCrop, dxNorm, dyNorm, nw, nh, targetAspect) {
    const anchorRight = handle.includes('w');
    const anchorBottom = handle.includes('n');
    const ax = anchorRight ? startCrop.x + startCrop.w : startCrop.x;
    const ay = anchorBottom ? startCrop.y + startCrop.h : startCrop.y;

    const rawW = anchorRight ? startCrop.w - dxNorm : startCrop.w + dxNorm;
    const rawH = anchorBottom ? startCrop.h - dyNorm : startCrop.h + dyNorm;

    const maxW = anchorRight ? ax : 1 - ax;
    const maxH = anchorBottom ? ay : 1 - ay;

    // Normalized w/h ratio that corresponds to `targetAspect` in actual photo pixels
    const normRatio = targetAspect * (nh / nw);

    // Choose driver axis with larger proportional pull for natural corner feel
    const candWFromX = rawW;
    const candWFromY = rawH * normRatio;
    let w = Math.abs(rawW - startCrop.w) >= Math.abs(rawH - startCrop.h) ? candWFromX : candWFromY;

    const hardMaxW = Math.min(maxW, maxH * normRatio);
    const hardMinW = Math.min(hardMaxW, Math.max(MIN_NORM, MIN_NORM * normRatio));
    w = clamp(w, hardMinW, hardMaxW);
    const h = w / normRatio;

    const x = anchorRight ? ax - w : ax;
    const y = anchorBottom ? ay - h : ay;
    return sanitizeNormalizedCrop({ x, y, w, h });
  }

  function solveUnlockedResize(
    handle,
    startCrop,
    dxNorm,
    dyNorm,
    nw,
    nh,
    minDeg,
    maxDeg,
    captionActive = false
  ) {
    const minAspect = aspectRatioForWrapDeg(minDeg + 0.08, undefined, captionActive);
    const maxAspect = aspectRatioForWrapDeg(Math.max(minDeg + 0.08, maxDeg - 0.08), undefined, captionActive);

    const left0 = startCrop.x;
    const top0 = startCrop.y;
    const right0 = startCrop.x + startCrop.w;
    const bottom0 = startCrop.y + startCrop.h;

    // Pure horizontal mid-edge pills (`w` or `e`): anchor opposite side, keep `h` fixed
    if (handle === 'e' || handle === 'w') {
      const h = startCrop.h;
      const minW = Math.max(MIN_NORM, (minAspect * h * nh) / nw);
      const maxWWrap = (maxAspect * h * nh) / nw;
      if (handle === 'e') {
        const w = clamp(startCrop.w + dxNorm, minW, Math.min(1 - left0, maxWWrap));
        return sanitizeNormalizedCrop({ x: left0, y: top0, w, h });
      }
      const w = clamp(startCrop.w - dxNorm, minW, Math.min(right0, maxWWrap));
      return sanitizeNormalizedCrop({ x: right0 - w, y: top0, w, h });
    }

    // Pure vertical mid-edge pills (`n` or `s`): anchor opposite side, keep `w` fixed
    if (handle === 'n' || handle === 's') {
      const w = startCrop.w;
      const minH = Math.max(MIN_NORM, (w * nw) / (maxAspect * nh));
      const maxHWrap = (w * nw) / (minAspect * nh);
      if (handle === 's') {
        const h = clamp(startCrop.h + dyNorm, minH, Math.min(1 - top0, maxHWrap));
        return sanitizeNormalizedCrop({ x: left0, y: top0, w, h });
      }
      const h = clamp(startCrop.h - dyNorm, minH, Math.min(bottom0, maxHWrap));
      return sanitizeNormalizedCrop({ x: left0, y: bottom0 - h, w, h });
    }

    // Corner handles (`nw`, `ne`, `sw`, `se`): unlocked aspect clamped smoothly at [minDeg, maxDeg]
    const anchorRight = handle.includes('w');
    const anchorBottom = handle.includes('n');
    const ax = anchorRight ? right0 : left0;
    const ay = anchorBottom ? bottom0 : top0;
    const maxAvailW = anchorRight ? ax : 1 - ax;
    const maxAvailH = anchorBottom ? ay : 1 - ay;

    let w = clamp(anchorRight ? startCrop.w - dxNorm : startCrop.w + dxNorm, MIN_NORM, maxAvailW);
    let h = clamp(anchorBottom ? startCrop.h - dyNorm : startCrop.h + dyNorm, MIN_NORM, maxAvailH);

    const wrap = computeCylinderWrapDeg(w * nw, h * nh, undefined, captionActive);
    if (wrap > maxDeg - 0.06) {
      const capW = (maxAspect * h * nh) / nw;
      if (capW >= MIN_NORM) {
        w = Math.min(maxAvailW, capW);
      } else {
        h = clamp((w * nw) / (maxAspect * nh), MIN_NORM, maxAvailH);
      }
    } else if (wrap < minDeg + 0.06) {
      const capH = (w * nw) / (minAspect * nh);
      if (capH >= MIN_NORM) {
        h = Math.min(maxAvailH, capH);
      } else {
        w = clamp((minAspect * h * nh) / nw, MIN_NORM, maxAvailW);
      }
    }

    const x = anchorRight ? ax - w : ax;
    const y = anchorBottom ? ay - h : ay;
    return sanitizeNormalizedCrop({ x, y, w, h });
  }

  function solvePinchZoom(startCrop, distRatio, midDeltaX, midDeltaY) {
    // Spreading fingers apart (`distRatio > 1`) zooms IN -> smaller crop box preserving exact aspect!
    const scale = 1 / clamp(distRatio, 0.25, 4);
    const maxScale = Math.min(1 / startCrop.w, 1 / startCrop.h);
    const minScale = Math.max(MIN_NORM / startCrop.w, MIN_NORM / startCrop.h);
    const s = clamp(scale, minScale, maxScale);

    const w = startCrop.w * s;
    const h = startCrop.h * s;
    const cx = startCrop.x + startCrop.w / 2 - midDeltaX / layout.imgW;
    const cy = startCrop.y + startCrop.h / 2 - midDeltaY / layout.imgH;

    return sanitizeNormalizedCrop({
      x: clamp(cx - w / 2, 0, 1 - w),
      y: clamp(cy - h / 2, 0, 1 - h),
      w,
      h,
    });
  }

  function drawReservedCaptionBar(r, state, isWarning) {
    const caption = state.caption;
    const isPlaque = state.productId === 'frame-1';
    let stripRatio = 0.14;
    if (isPlaque) {
      const dim = getPlaquePhotoDimensionsMm(state.orientation, undefined, true);
      stripRatio = dim.captionHeightMm / Math.max(1, dim.heightMm);
    } else {
      const photoH = getEffectiveCylinderPhotoHeightMm(undefined, true);
      stripRatio = 16 / Math.max(1, photoH);
    }

    const barH = clamp(Math.round(r.h * stripRatio) + 8, 32, 40);
    const bx = r.x;
    const by = r.y + r.h;
    const bw = Math.max(16, r.w);
    const isDark = caption?.style === 'dark-band';
    const text = getCaptionDisplayText(caption);

    ctx.save();
    ctx.beginPath();
    ctx.rect(bx - 1, by, bw + 2, barH + 2);
    ctx.clip();

    // Strip preview attached strictly beneath the active photo crop edge
    ctx.fillStyle = isDark ? '#24211D' : '#FBF4E5';
    ctx.fillRect(bx, by, bw, barH);

    // Subtle amber accent rails so the reserved caption zone reads cleanly off the photo scrim
    ctx.strokeStyle = isWarning ? CORAL_HEX : AMBER_HEX;
    ctx.lineWidth = 1.5;
    ctx.setLineDash([4, 3]);
    ctx.beginPath();
    ctx.moveTo(bx + 0.75, by);
    ctx.lineTo(bx + 0.75, by + barH - 0.75);
    ctx.lineTo(bx + bw - 0.75, by + barH - 0.75);
    ctx.lineTo(bx + bw - 0.75, by);
    ctx.stroke();
    ctx.setLineDash([]);

    const labelText = 'RESERVED FOR CAPTION';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = '700 7.5px Inter, system-ui, sans-serif';
    ctx.fillStyle = isDark ? 'rgba(232, 209, 166, 0.85)' : 'rgba(146, 92, 24, 0.85)';
    ctx.fillText(labelText, bx + bw / 2, by + 8.5, Math.max(10, bw - 10));

    if (text.length > 0) {
      const fontSpec = getCaptionFontById(caption.fontId);
      const fitted = fitCaptionFontSize(ctx, text, bw, barH - 12, fontSpec);
      const maxPreviewPx = Math.round(15 * (Number(fontSpec.scaleFactor) || 1));
      const previewSize = Math.min(fitted.fontSize, maxPreviewPx);
      ctx.font = buildCaptionCanvasFont(fontSpec, previewSize);
      applyCanvasLetterSpacing(ctx, previewSize, fontSpec.letterSpacingEm);
      ctx.fillStyle = isDark ? '#FAF0D9' : '#211C17';
      const yOff = Number(fontSpec.yOffsetRatio) || 0;
      ctx.fillText(text, bx + bw / 2, by + 13 + (barH - 13) * (0.5 + yOff), Math.max(10, bw - 14));
      if ('letterSpacing' in ctx) {
        ctx.letterSpacing = '0px';
      }
    } else {
      ctx.font = 'italic 500 10px Inter, system-ui, sans-serif';
      ctx.fillStyle = isDark ? 'rgba(218, 206, 186, 0.72)' : 'rgba(116, 102, 84, 0.78)';
      ctx.fillText('Your glowing caption appears here', bx + bw / 2, by + 13 + (barH - 13) * 0.5, Math.max(10, bw - 14));
    }

    ctx.restore();
  }

  function draw() {
    if (!ctx) return;
    const { state, slotIdx, isWarning } = getContextData();
    const slot = state?.slots?.[slotIdx];
    if (!slot) return;

    const captionReserved = isCaptionReserved(state.caption);
    computeLayout(slot, captionReserved);
    const { cssW, cssH, dpr, imgX, imgY, imgW, imgH } = layout;

    ctx.save();
    ctx.scale(dpr, dpr);
    ctx.clearRect(0, 0, cssW, cssH);

    // Subtle gallery mat surface behind photo
    ctx.fillStyle = '#EFEBE4';
    ctx.fillRect(0, 0, cssW, cssH);

    if (slot.image) {
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(slot.image, imgX, imgY, imgW, imgH);
    }

    const crop = sanitizeNormalizedCrop(slot.crop);
    const r = getCropRectPx(crop);

    // Darkened outside scrim strictly over the photo area
    ctx.fillStyle = 'rgba(20, 18, 16, 0.56)';
    // Top
    ctx.fillRect(imgX, imgY, imgW, Math.max(0, r.y - imgY));
    // Bottom
    ctx.fillRect(imgX, r.y + r.h, imgW, Math.max(0, imgY + imgH - (r.y + r.h)));
    // Left
    ctx.fillRect(imgX, r.y, Math.max(0, r.x - imgX), r.h);
    // Right
    ctx.fillRect(r.x + r.w, r.y, Math.max(0, imgX + imgW - (r.x + r.w)), r.h);

    // Subtle soft coral wash along border if clarity warning is active
    const borderColor = isWarning ? CORAL_HEX : '#FFFFFF';
    const pillFill = isWarning ? CORAL_HEX : AMBER_HEX;
    const pillStroke = isWarning ? CORAL_DARK_HEX : '#FFFFFF';
    const cornerStroke = isWarning ? CORAL_HEX : AMBER_DARK_HEX;

    // Rule-of-thirds grid inside active crop window
    ctx.save();
    ctx.beginPath();
    ctx.rect(r.x, r.y, r.w, r.h);
    ctx.clip();

    ctx.strokeStyle = isWarning ? 'rgba(255, 224, 224, 0.55)' : 'rgba(255, 255, 255, 0.44)';
    ctx.lineWidth = 1;
    for (const frac of [1 / 3, 2 / 3]) {
      const gx = r.x + r.w * frac;
      const gy = r.y + r.h * frac;
      ctx.beginPath();
      ctx.moveTo(gx, r.y);
      ctx.lineTo(gx, r.y + r.h);
      ctx.moveTo(r.x, gy);
      ctx.lineTo(r.x + r.w, gy);
      ctx.stroke();
    }
    ctx.restore();

    // Outer subtle drop halo so crop border pops on both bright skies & dark forests
    if (captionReserved) {
      drawReservedCaptionBar(r, state, isWarning);
    }

    ctx.strokeStyle = isWarning ? 'rgba(217, 79, 79, 0.35)' : 'rgba(0, 0, 0, 0.38)';
    ctx.lineWidth = isWarning ? 5 : 4;
    ctx.strokeRect(r.x, r.y, r.w, r.h);

    // Primary crisp crop border
    ctx.strokeStyle = borderColor;
    ctx.lineWidth = isWarning ? 2.5 : 2;
    ctx.strokeRect(r.x, r.y, r.w, r.h);

    // Draw handles: 4 corners only for plaque; 4 corners + 4 amber mid-edge pills for lamps
    const isLockedPlaque = state.productId === 'frame-1';
    const handles = getHandles(crop, isLockedPlaque);

    for (const h of handles) {
      ctx.save();
      ctx.shadowColor = 'rgba(0, 0, 0, 0.35)';
      ctx.shadowBlur = 4;
      ctx.shadowOffsetY = 1;

      if (h.kind === 'corner') {
        ctx.beginPath();
        ctx.arc(h.x, h.y, CORNER_RADIUS_PX, 0, Math.PI * 2);
        ctx.fillStyle = isWarning ? '#FFF1F1' : '#FFFFFF';
        ctx.fill();
        ctx.lineWidth = 2.5;
        ctx.strokeStyle = cornerStroke;
        ctx.stroke();
      } else {
        const pw = h.kind === 'pill-h' ? PILL_LONG_PX : PILL_SHORT_PX;
        const ph = h.kind === 'pill-h' ? PILL_SHORT_PX : PILL_LONG_PX;
        ctx.beginPath();
        ctx.roundRect(h.x - pw / 2, h.y - ph / 2, pw, ph, Math.min(pw, ph) / 2);
        ctx.fillStyle = pillFill;
        ctx.fill();
        ctx.lineWidth = 1.75;
        ctx.strokeStyle = pillStroke;
        ctx.stroke();
      }
      ctx.restore();
    }

    ctx.restore();
  }

  function clientToLocal(e) {
    const rect = canvas.getBoundingClientRect();
    return {
      x: e.clientX - rect.left,
      y: e.clientY - rect.top,
    };
  }

  function onPointerDown(e) {
    const { state, slotIdx } = getContextData();
    const slot = state?.slots?.[slotIdx];
    if (!slot) return;

    const pt = clientToLocal(e);
    pointers.set(e.pointerId, pt);

    if (pointers.size === 2) {
      const [p1, p2] = [...pointers.values()];
      interaction = {
        mode: 'pinch',
        slotIdx,
        startCrop: { ...slot.crop },
        startDist: Math.max(8, Math.hypot(p2.x - p1.x, p2.y - p1.y)),
        startMid: { x: (p1.x + p2.x) / 2, y: (p1.y + p2.y) / 2 },
      };
      canvas.setPointerCapture(e.pointerId);
      return;
    }

    const isLockedPlaque = state.productId === 'frame-1';
    const hit = hitTest(pt.x, pt.y, slot.crop, isLockedPlaque);
    if (hit === 'none') {
      pointers.delete(e.pointerId);
      return;
    }

    interaction = {
      mode: hit,
      slotIdx,
      startCrop: { ...slot.crop },
      startPt: pt,
    };
    canvas.setPointerCapture(e.pointerId);
    canvas.style.cursor = hit === 'move' ? 'grabbing' : HANDLE_CURSORS[hit] || 'default';
  }

  function onPointerMove(e) {
    const { state, slotIdx } = getContextData();
    const slot = state?.slots?.[slotIdx];
    if (!slot) return;
    const pt = clientToLocal(e);

    if (!interaction) {
      const hit = hitTest(pt.x, pt.y, slot.crop, state.productId === 'frame-1');
      canvas.style.cursor = HANDLE_CURSORS[hit] || 'default';
      return;
    }

    if (!pointers.has(e.pointerId)) return;
    pointers.set(e.pointerId, pt);

    if (interaction.mode === 'pinch' && pointers.size >= 2) {
      const [p1, p2] = [...pointers.values()];
      const dist = Math.max(8, Math.hypot(p2.x - p1.x, p2.y - p1.y));
      const mid = { x: (p1.x + p2.x) / 2, y: (p1.y + p2.y) / 2 };
      const next = solvePinchZoom(
        interaction.startCrop,
        dist / interaction.startDist,
        mid.x - interaction.startMid.x,
        mid.y - interaction.startMid.y
      );
      onCropChange(interaction.slotIdx, next);
      draw();
      return;
    }

    const dxNorm = (pt.x - interaction.startPt.x) / Math.max(1, layout.imgW);
    const dyNorm = (pt.y - interaction.startPt.y) / Math.max(1, layout.imgH);
    const sc = interaction.startCrop;
    const nw = Math.max(1, Number(slot.naturalWidth) || 1200);
    const nh = Math.max(1, Number(slot.naturalHeight) || 1500);

    const captionReserved = isCaptionReserved(state.caption);
    let nextCrop;
    if (interaction.mode === 'move') {
      nextCrop = sanitizeNormalizedCrop({
        x: clamp(sc.x + dxNorm, 0, 1 - sc.w),
        y: clamp(sc.y + dyNorm, 0, 1 - sc.h),
        w: sc.w,
        h: sc.h,
      });
    } else if (state.productId === 'frame-1') {
      const aspect = getPlaqueAspectRatio(state.orientation, undefined, captionReserved);
      nextCrop = solveLockedCornerResize(interaction.mode, sc, dxNorm, dyNorm, nw, nh, aspect);
    } else {
      const bounds = getSlotWrapBounds(
        state.productId,
        interaction.slotIdx,
        state.slots,
        undefined,
        captionReserved
      );
      nextCrop = solveUnlockedResize(
        interaction.mode,
        sc,
        dxNorm,
        dyNorm,
        nw,
        nh,
        bounds.minDeg,
        bounds.maxDeg,
        captionReserved
      );
    }

    onCropChange(interaction.slotIdx, nextCrop);
    draw();
  }

  function onPointerUp(e) {
    pointers.delete(e.pointerId);
    if (canvas.hasPointerCapture(e.pointerId)) {
      try {
        canvas.releasePointerCapture(e.pointerId);
      } catch {
        // ignore
      }
    }
    if (pointers.size === 0) {
      interaction = null;
      canvas.style.cursor = 'default';
    }
  }

  // NOTE: Intentionally NO `wheel` listener here — scrolling over the 2D cropper
  // MUST smoothly scroll the options column across ALL products!
  canvas.addEventListener('pointerdown', onPointerDown);
  canvas.addEventListener('pointermove', onPointerMove);
  canvas.addEventListener('pointerup', onPointerUp);
  canvas.addEventListener('pointercancel', onPointerUp);

  const ro = new ResizeObserver(() => draw());
  if (canvas.parentElement) ro.observe(canvas.parentElement);
  draw();

  return {
    draw,
    dispose() {
      ro.disconnect();
      canvas.removeEventListener('pointerdown', onPointerDown);
      canvas.removeEventListener('pointermove', onPointerMove);
      canvas.removeEventListener('pointerup', onPointerUp);
      canvas.removeEventListener('pointercancel', onPointerUp);
    },
  };
}
