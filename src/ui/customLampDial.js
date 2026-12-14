import { isCaptionReserved } from '../engines/captionRenderer.js';
import { getLamp2GapDegrees, getSlotWrapDeg, normalizeAngleDeg } from '../engines/cropPhysics.js';

const SIZE = 224;
const CX = SIZE / 2;
const CY = SIZE / 2 + 4;
const RING_R = 64;
const KNOB_R = 14;

/**
 * Convert lamp `angleDeg` to top-down SVG coordinates:
 *   0° = Front (6 o'clock, facing viewer)
 *   -90° = Viewer's Left (9 o'clock)
 *   +90° = Viewer's Right (3 o'clock)
 *   ±180° = Rear USB cord (12 o'clock)
 */
function lampDegToPoint(deg, r = RING_R) {
  const rad = (deg * Math.PI) / 180;
  return {
    x: CX + r * Math.sin(rad),
    y: CY + r * Math.cos(rad),
  };
}

function pointToLampDeg(x, y) {
  const dx = x - CX;
  const dy = y - CY;
  return normalizeAngleDeg((Math.atan2(dx, dy) * 180) / Math.PI);
}

/** Build an SVG circular arc centered at `centerDeg` spanning `spanDeg`. */
export function buildTopDownArcPath(cx, cy, r, centerDeg, spanDeg) {
  const safeSpan = Math.max(4, Math.min(356, Number(spanDeg) || 4));
  const startDeg = centerDeg - safeSpan / 2;
  const endDeg = centerDeg + safeSpan / 2;
  const sRad = (startDeg * Math.PI) / 180;
  const eRad = (endDeg * Math.PI) / 180;
  const x1 = cx + r * Math.sin(sRad);
  const y1 = cy + r * Math.cos(sRad);
  const x2 = cx + r * Math.sin(eRad);
  const y2 = cy + r * Math.cos(eRad);
  const largeArc = safeSpan > 180 ? 1 : 0;
  // Sweep counter-clockwise in SVG screen coords increases `deg` from left (-90) through bottom (0) to right (+90)
  return `M ${x1.toFixed(2)} ${y1.toFixed(2)} A ${r} ${r} 0 ${largeArc} 0 ${x2.toFixed(2)} ${y2.toFixed(2)}`;
}

function describeAnglePosition(deg) {
  const a = normalizeAngleDeg(deg);
  const abs = Math.abs(a);
  if (abs <= 22) return 'Front';
  if (abs >= 158) return 'Back';
  if (abs <= 68) return a < 0 ? 'Front-left' : 'Front-right';
  if (abs <= 112) return a < 0 ? 'Left side' : 'Right side';
  return a < 0 ? 'Back-left' : 'Back-right';
}

/**
 * Mount the interactive 360° SVG Custom Spacing dial for `lamp-2` Stage D.
 * Supports smooth 60fps dragging of Photo 1 & Photo 2 knobs with live wrap arcs
 * and automatic 8° divider gap non-overlap protection.
 *
 * @param {HTMLElement} container
 * @param {{
 *   getState: () => object,
 *   onAngleChange: (slotIdx: 0 | 1, candidateDeg: number) => void,
 *   onSelectSlot: (slotIdx: 0 | 1) => void,
 * }} options
 */
export function mountCustomLampDial(container, options) {
  const { getState, onAngleChange, onSelectSlot } = options;

  container.innerHTML = `
    <div class="custom-dial-card">
      <div class="custom-dial-stage">
        <svg
          class="custom-dial-svg"
          viewBox="0 0 ${SIZE} ${SIZE}"
          role="application"
          aria-label="Custom spacing around lamp — drag 1 or 2 to reposition photos"
        >
          <!-- Rear USB cord tail & marker at 12 o'clock (180°) -->
          <path d="M ${CX} ${CY - RING_R - 4} C ${CX} ${CY - RING_R - 14}, ${CX + 11} ${CY - RING_R - 17}, ${CX + 23} ${CY - RING_R - 18}" stroke="#3F3A35" stroke-width="2.6" stroke-linecap="round" fill="none" opacity="0.65"/>
          <circle cx="${CX}" cy="${CY - RING_R}" r="4.5" fill="#272320"/>
          <text x="${CX}" y="14" text-anchor="middle" class="dial-cardinal-label">REAR CORD</text>
          <text x="${CX}" y="${SIZE - 8}" text-anchor="middle" class="dial-cardinal-label is-front">FRONT</text>

          <!-- Warm glowing base lamp ring -->
          <circle cx="${CX}" cy="${CY}" r="${RING_R}" fill="#FFF9EE" stroke="#E2D9C9" stroke-width="11"/>
          <circle cx="${CX}" cy="${CY}" r="${RING_R - 20}" fill="none" stroke="#EDE5D7" stroke-width="1" stroke-dasharray="3 4"/>

          <!-- Live wrap arcs (updated in place) -->
          <path data-dial-arc="0" fill="none" stroke="#D97706" stroke-width="11" stroke-linecap="butt"/>
          <path data-dial-arc="1" fill="none" stroke="#2F7D57" stroke-width="11" stroke-linecap="butt"/>

          <!-- Center subtle label -->
          <text x="${CX}" y="${CY - 5}" text-anchor="middle" class="dial-center-title">Top View</text>
          <text x="${CX}" y="${CY + 12}" text-anchor="middle" class="dial-center-sub" data-dial-gap>8° gap</text>

          <!-- Draggable handle knob for Photo 1 -->
          <g class="dial-knob dial-knob-0" data-dial-knob="0" role="slider" tabindex="0" aria-label="Photo 1 position around lamp">
            <circle cx="0" cy="0" r="${KNOB_R + 7}" fill="transparent"/>
            <circle cx="0" cy="0" r="${KNOB_R}" fill="#D97706" stroke="#FFFFFF" stroke-width="2.5"/>
            <text x="0" y="4.5" text-anchor="middle" class="dial-knob-num">1</text>
          </g>

          <!-- Draggable handle knob for Photo 2 -->
          <g class="dial-knob dial-knob-1" data-dial-knob="1" role="slider" tabindex="0" aria-label="Photo 2 position around lamp">
            <circle cx="0" cy="0" r="${KNOB_R + 7}" fill="transparent"/>
            <circle cx="0" cy="0" r="${KNOB_R}" fill="#2F7D57" stroke="#FFFFFF" stroke-width="2.5"/>
            <text x="0" y="4.5" text-anchor="middle" class="dial-knob-num">2</text>
          </g>
        </svg>
      </div>

      <div class="custom-dial-legend">
        <div class="dial-legend-row">
          <span class="dial-dot dial-dot-0" aria-hidden="true">1</span>
          <span data-dial-label="0">Photo 1 · Front-left</span>
        </div>
        <div class="dial-legend-row">
          <span class="dial-dot dial-dot-1" aria-hidden="true">2</span>
          <span data-dial-label="1">Photo 2 · Front-right</span>
        </div>
        <p class="dial-helper-text">Drag <strong>1</strong> or <strong>2</strong> around the ring. A glowing divider gap is kept automatically so photos never touch.</p>
      </div>
    </div>
  `;

  const svg = container.querySelector('.custom-dial-svg');
  const arc0 = container.querySelector('[data-dial-arc="0"]');
  const arc1 = container.querySelector('[data-dial-arc="1"]');
  const knob0 = container.querySelector('[data-dial-knob="0"]');
  const knob1 = container.querySelector('[data-dial-knob="1"]');
  const gapEl = container.querySelector('[data-dial-gap]');
  const label0 = container.querySelector('[data-dial-label="0"]');
  const label1 = container.querySelector('[data-dial-label="1"]');

  let activeDragSlot = null;

  function update(state = getState()) {
    if (!state || state.productId !== 'lamp-2') return;
    const s0 = state.slots[0];
    const s1 = state.slots[1];
    const captionActive = isCaptionReserved(state.caption);
    const w0 = getSlotWrapDeg(s0, undefined, captionActive);
    const w1 = getSlotWrapDeg(s1, undefined, captionActive);

    arc0?.setAttribute('d', buildTopDownArcPath(CX, CY, RING_R, s0.angleDeg, w0));
    arc1?.setAttribute('d', buildTopDownArcPath(CX, CY, RING_R, s1.angleDeg, w1));

    const p0 = lampDegToPoint(s0.angleDeg, RING_R);
    const p1 = lampDegToPoint(s1.angleDeg, RING_R);
    knob0?.setAttribute('transform', `translate(${p0.x.toFixed(2)}, ${p0.y.toFixed(2)})`);
    knob1?.setAttribute('transform', `translate(${p1.x.toFixed(2)}, ${p1.y.toFixed(2)})`);
    knob0?.classList.toggle('is-active', state.activeSlot === 0);
    knob1?.classList.toggle('is-active', state.activeSlot === 1);

    const { nearGapDeg } = getLamp2GapDegrees(s0, s1, undefined, captionActive);
    const roundedGap = Math.max(8, Math.round(nearGapDeg));
    if (gapEl) {
      gapEl.textContent = `${roundedGap}° min gap`;
    }
    if (label0) {
      label0.textContent = `Photo 1 · ${describeAnglePosition(s0.angleDeg)} (${Math.round(w0)}°)`;
    }
    if (label1) {
      label1.textContent = `Photo 2 · ${describeAnglePosition(s1.angleDeg)} (${Math.round(w1)}°)`;
    }
  }

  function clientToSvgPoint(e) {
    const rect = svg.getBoundingClientRect();
    return {
      x: ((e.clientX - rect.left) / Math.max(1, rect.width)) * SIZE,
      y: ((e.clientY - rect.top) / Math.max(1, rect.height)) * SIZE,
    };
  }

  function startDrag(slotIdx, e) {
    e.preventDefault();
    activeDragSlot = slotIdx;
    svg.setPointerCapture(e.pointerId);
    onSelectSlot(slotIdx);
    const pt = clientToSvgPoint(e);
    onAngleChange(slotIdx, pointToLampDeg(pt.x, pt.y));
    update();
  }

  knob0?.addEventListener('pointerdown', (e) => startDrag(0, e));
  knob1?.addEventListener('pointerdown', (e) => startDrag(1, e));

  // Keyboard accessibility for nudging photo placement
  [knob0, knob1].forEach((knob, idx) => {
    knob?.addEventListener('keydown', (e) => {
      if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
      e.preventDefault();
      const cur = getState().slots[idx].angleDeg;
      const step = e.shiftKey ? 15 : 5;
      const next = e.key === 'ArrowLeft' ? cur - step : cur + step;
      onSelectSlot(idx);
      onAngleChange(idx, next);
      update();
    });
  });

  const onMove = (e) => {
    if (activeDragSlot === null) return;
    const pt = clientToSvgPoint(e);
    onAngleChange(activeDragSlot, pointToLampDeg(pt.x, pt.y));
    update();
  };

  const onUp = (e) => {
    if (activeDragSlot === null) return;
    activeDragSlot = null;
    if (svg.hasPointerCapture(e.pointerId)) {
      try {
        svg.releasePointerCapture(e.pointerId);
      } catch {
        // ignore
      }
    }
  };

  svg?.addEventListener('pointermove', onMove);
  svg?.addEventListener('pointerup', onUp);
  svg?.addEventListener('pointercancel', onUp);

  update();

  return {
    update,
    dispose() {
      svg?.removeEventListener('pointermove', onMove);
      svg?.removeEventListener('pointerup', onUp);
      svg?.removeEventListener('pointercancel', onUp);
    },
  };
}
