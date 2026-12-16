import { brandConfig } from '../config/brandConfig.js';
import { isCaptionReserved } from '../engines/captionRenderer.js';
import {
  describeWrapCoverage,
  evaluateClarityForSlot,
  getLamp2GapDegrees,
  getSlotWrapDeg,
} from '../engines/cropPhysics.js';
import { mountCropper2D } from '../engines/cropper2D.js';
import { drawSlotCropThumbnail } from '../engines/litTextureEngine.js';
import {
  getLamp2Stage,
  getUploadedPhotoCount,
  hasAllRequiredChoices,
} from '../state/intakeStore.js';
import { bindCaptionCard, buildCaptionCardHtml, syncCaptionCard } from './captionCard.js';
import { buildTopDownArcPath, mountCustomLampDial } from './customLampDial.js';
import {
  bindRearWallCard,
  buildRearWallCardHtml,
  formatRearWallLabel,
  syncRearWallCard,
} from './rearWallCard.js';
import { clearSpotlightBanners, spotlightCard } from './spotlight.js';

function escapeHtml(text) {
  return String(text ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function truncateName(name, max = 26) {
  const s = String(name || 'photo.jpg').trim();
  if (s.length <= max) return s;
  const dot = s.lastIndexOf('.');
  if (dot > 0 && s.length - dot <= 6) {
    const ext = s.slice(dot);
    return `${s.slice(0, max - ext.length - 1)}…${ext}`;
  }
  return `${s.slice(0, max - 1)}…`;
}

function renderClarityIconSvg(tier) {
  if (tier === 'great') {
    return `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M22 11.08V12a10 10 0 1 1-5.93-9.14"/><polyline points="22 4 12 14.01 9 11.01"/></svg>`;
  }
  if (tier === 'good') {
    return `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="10"/><line x1="12" y1="8" x2="12" y2="12"/><line x1="12" y1="16" x2="12.01" y2="16"/></svg>`;
  }
  return `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3Z"/><line x1="12" y1="9" x2="12" y2="13"/><line x1="12" y1="17" x2="12.01" y2="17"/></svg>`;
}

function buildHorseshoeBlockHtml(state) {
  const isTwo = state.productId === 'lamp-2';
  return `
    <div class="horseshoe-card" data-horseshoe-root>
      <svg class="horseshoe-svg" viewBox="0 0 68 70" aria-hidden="true">
        <line x1="34" y1="12" x2="34" y2="5" stroke="#3F3A35" stroke-width="2" stroke-linecap="round" opacity="0.7"/>
        <circle cx="34" cy="34" r="20" fill="#FFF9EE" stroke="#E4DDD0" stroke-width="5.5"/>
        <path data-hs-arc="0" fill="none" stroke="#D97706" stroke-width="5.5" stroke-linecap="butt"/>
        ${
          isTwo
            ? `<path data-hs-arc="1" fill="none" stroke="#2F7D57" stroke-width="5.5" stroke-linecap="butt"/>`
            : ''
        }
        <circle cx="34" cy="14" r="2.7" fill="#25211E"/>
        <text x="34" y="66" text-anchor="middle" class="hs-front-tag">FRONT</text>
      </svg>
      <div class="horseshoe-copy">
        <div class="horseshoe-title" data-hs-title></div>
        <div class="horseshoe-sub" data-hs-sub></div>
      </div>
    </div>
  `;
}

function buildLamp2ChecklistHtml(state, stage) {
  const s0Ready = !state.slots[0].isSample;
  const s1Ready = !state.slots[1].isSample;
  const active = state.activeSlot;

  let counterText = '0 of 2 photos';
  let counterClass = 'is-empty';
  if (stage === 'B' || stage === 'C') {
    counterText = '1 of 2 — Photo 2 required';
    counterClass = 'is-partial';
  } else if (stage === 'D') {
    counterText = '✓ Both photos ready';
    counterClass = 'is-done';
  }

  return `
    <div class="lamp2-progress-wrap">
      <div class="lamp2-progress-top">
        <span class="lamp2-progress-label">2-Photo Lamp Checklist</span>
        <span class="lamp2-counter-pill ${counterClass}">${escapeHtml(counterText)}</span>
      </div>
      <div class="lamp2-checklist-bar" role="tablist" aria-label="Lamp photo slots">
        <button
          type="button"
          class="lamp2-slot-chip ${active === 0 ? 'is-active' : ''} ${s0Ready ? 'is-ready' : ''}"
          data-select-slot="0"
          role="tab"
          aria-selected="${active === 0 ? 'true' : 'false'}"
        >
          ${
            s0Ready
              ? `<canvas class="chip-thumb-canvas" data-thumb-slot="0" width="64" height="64" aria-hidden="true"></canvas>`
              : `<span class="chip-num">1</span>`
          }
          <span class="chip-text">
            <span class="chip-title">Photo 1</span>
            <span class="chip-state">${s0Ready ? '✓ Ready' : 'Required'}</span>
          </span>
        </button>

        <span class="lamp2-connector ${s0Ready ? 'is-lit' : ''}" aria-hidden="true"></span>

        <button
          type="button"
          class="lamp2-slot-chip ${active === 1 ? 'is-active' : ''} ${s1Ready ? 'is-ready' : ''} ${!s0Ready && !s1Ready ? 'is-queued' : ''}"
          data-select-slot="1"
          role="tab"
          aria-selected="${active === 1 ? 'true' : 'false'}"
          ${!s0Ready && !s1Ready ? 'disabled' : ''}
        >
          ${
            s1Ready
              ? `<canvas class="chip-thumb-canvas" data-thumb-slot="1" width="64" height="64" aria-hidden="true"></canvas>`
              : `<span class="chip-num">2</span>`
          }
          <span class="chip-text">
            <span class="chip-title">Photo 2</span>
            <span class="chip-state">${s1Ready ? '✓ Ready' : s0Ready ? 'Add now' : 'Locked'}</span>
          </span>
        </button>
      </div>
    </div>
  `;
}

function buildUploadHeroCardHtml({ title, subtitle, buttonText, slotIdx, emphasis = 'primary' }) {
  return `
    <div class="upload-hero-card ${emphasis === 'primary' ? 'is-amber' : ''}" data-upload-hero="${slotIdx}">
      <button type="button" class="upload-hero-btn" data-upload-slot="${slotIdx}">
        <span class="upload-hero-icon" aria-hidden="true">
          <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round">
            <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/>
            <polyline points="17 8 12 3 7 8"/>
            <line x1="12" y1="3" x2="12" y2="15"/>
          </svg>
        </span>
        <span class="upload-hero-copy">
          <span class="upload-hero-title">${escapeHtml(title)}</span>
          <span class="upload-hero-sub">${escapeHtml(subtitle)}</span>
        </span>
        <span class="upload-hero-pill">${escapeHtml(buttonText)}</span>
      </button>
      <p class="upload-privacy-line">
        <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
          <rect x="3" y="11" width="18" height="11" rx="2" ry="2"/>
          <path d="M7 11V7a5 5 0 0 1 10 0v4"/>
        </svg>
        <span>${escapeHtml(brandConfig.localPreviewNote)}</span>
      </p>
    </div>
  `;
}

function buildCropperWorkspaceHtml(state, slotIdx, clarity) {
  const slot = state.slots[slotIdx];
  const isPlaque = state.productId === 'frame-1';
  const slotHeading =
    state.productId === 'lamp-2'
      ? `Framing Photo ${slotIdx + 1} · ${truncateName(slot.filename, 20)}`
      : truncateName(slot.filename, 28);

  const hintText = isPlaque
    ? 'Drag inside to position or pull any corner to frame your plaque.'
    : 'Drag inside to move, or pull corners & amber edges to adjust wrap width.';

  return `
    <div class="cropper-block">
      <div class="cropper-toolbar">
        <span class="cropper-filename" title="${escapeHtml(slot.filename)}">${escapeHtml(slotHeading)}</span>
        <div class="cropper-toolbar-actions">
          <button type="button" class="btn-tool" data-reset-crop="${slotIdx}">
            <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
              <path d="M3 12a9 9 0 1 0 3-6.7L3 8"/>
              <path d="M3 3v5h5"/>
            </svg>
            Reset Crop
          </button>
          <button type="button" class="btn-tool btn-tool-accent" data-upload-slot="${slotIdx}">
            <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
              <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/>
              <polyline points="17 8 12 3 7 8"/>
              <line x1="12" y1="3" x2="12" y2="15"/>
            </svg>
            Upload New Photo
          </button>
        </div>
      </div>

      <div class="cropper-canvas-frame ${clarity.isWarning ? 'is-warning' : ''}" data-cropper-frame>
        <canvas class="cropper-canvas" data-cropper-canvas></canvas>
      </div>

      <p class="cropper-micro-hint">${escapeHtml(hintText)}</p>

      <div class="clarity-banner is-${clarity.tier}" data-clarity-banner role="status" aria-live="polite">
        <span class="clarity-icon" data-clarity-icon>${renderClarityIconSvg(clarity.tier)}</span>
        <span class="clarity-message" data-clarity-message>${escapeHtml(clarity.message)}</span>
        <button
          type="button"
          class="clarity-reset-btn"
          data-reset-crop="${slotIdx}"
          ${clarity.isWarning ? '' : 'hidden'}
        >
          Reset Crop
        </button>
      </div>
    </div>
  `;
}

function buildPlaqueOrientationHtml(state) {
  const badgeLabel = state.orientationAutoDetected ? 'Auto-detected' : 'Custom override';
  const badgeClass = state.orientationAutoDetected ? 'is-auto' : 'is-custom';
  return `
    <div class="orientation-bar">
      <div class="orientation-header">
        <span class="control-label">Plaque Orientation</span>
        <span class="orientation-badge ${badgeClass}">${escapeHtml(badgeLabel)}</span>
      </div>
      <div class="segmented-row" role="group" aria-label="Plaque orientation">
        <button
          type="button"
          class="seg-btn ${state.orientation === 'portrait' ? 'is-active' : ''}"
          data-set-orientation="portrait"
          aria-pressed="${state.orientation === 'portrait' ? 'true' : 'false'}"
        >
          <span class="orient-icon-wrap" aria-hidden="true">
            <img class="orient-icon-img" src="/assets/icon-frame-1.png" alt="" draggable="false" />
          </span>
          <span class="orient-btn-label">Portrait · Tall</span>
        </button>
        <button
          type="button"
          class="seg-btn ${state.orientation === 'landscape' ? 'is-active' : ''}"
          data-set-orientation="landscape"
          aria-pressed="${state.orientation === 'landscape' ? 'true' : 'false'}"
        >
          <span class="orient-icon-wrap" aria-hidden="true">
            <img class="orient-icon-img" src="/assets/icon-orient-landscape.png" alt="" draggable="false" />
          </span>
          <span class="orient-btn-label">Landscape · Wide</span>
        </button>
      </div>
    </div>
  `;
}

function buildPlacementSectionHtml(state) {
  return `
    <div class="placement-section">
      <div class="orientation-header">
        <span class="control-label">Placement Around Lamp</span>
        <span class="placement-hint-tag">8° glowing divider</span>
      </div>
      <div class="placement-pills" role="group" aria-label="Placement around lamp">
        <button
          type="button"
          class="placement-btn ${state.cyl2Mode === 'front' ? 'is-active' : ''}"
          data-cyl2-mode="front"
          aria-pressed="${state.cyl2Mode === 'front' ? 'true' : 'false'}"
        >
          <span class="placement-icon-wrap" aria-hidden="true">
            <img class="placement-icon-img" src="/assets/icon-layout-side-by-side.png" alt="" draggable="false" />
          </span>
          <span class="placement-btn-copy">
            <span class="placement-btn-title">Side-by-Side Front</span>
            <span class="placement-btn-sub">Both visible together</span>
          </span>
        </button>
        <button
          type="button"
          class="placement-btn ${state.cyl2Mode === 'opposite' ? 'is-active' : ''}"
          data-cyl2-mode="opposite"
          aria-pressed="${state.cyl2Mode === 'opposite' ? 'true' : 'false'}"
        >
          <span class="placement-icon-wrap" aria-hidden="true">
            <img class="placement-icon-img" src="/assets/icon-layout-opposite.png" alt="" draggable="false" />
          </span>
          <span class="placement-btn-copy">
            <span class="placement-btn-title">Side-to-Side</span>
            <span class="placement-btn-sub">Widest wrap · Left &amp; right</span>
          </span>
        </button>
        <button
          type="button"
          class="placement-btn ${state.cyl2Mode === 'custom' ? 'is-active' : ''}"
          data-cyl2-mode="custom"
          aria-pressed="${state.cyl2Mode === 'custom' ? 'true' : 'false'}"
        >
          <span class="placement-icon-wrap" aria-hidden="true">
            <img class="placement-icon-img" src="/assets/icon-layout-custom.png" alt="" draggable="false" />
          </span>
          <span class="placement-btn-copy">
            <span class="placement-btn-title">Custom Spacing</span>
            <span class="placement-btn-sub">Drag around 360°</span>
          </span>
        </button>
      </div>
      ${state.cyl2Mode === 'custom' ? `<div data-custom-dial-host></div>` : ''}
    </div>
  `;
}

/**
 * Stateful controller for Step 2 so 60fps crop & angle drags update ONLY live meters,
 * thumbnails, cropper border tint, horseshoe SVG arcs, and 360° dial — never tearing down
 * the active `<canvas>` or pointer capture!
 */
export function createStepPhotoController(container, handlers) {
  let cropperHandle = null;
  let dialHandle = null;
  let latestState = null;

  function disposeWidgets() {
    if (cropperHandle) {
      cropperHandle.dispose();
      cropperHandle = null;
    }
    if (dialHandle) {
      dialHandle.dispose();
      dialHandle = null;
    }
  }

  function updateHorseshoe(state) {
    const root = container?.querySelector('[data-horseshoe-root]');
    if (!root) return;

    const arc0 = root.querySelector('[data-hs-arc="0"]');
    const arc1 = root.querySelector('[data-hs-arc="1"]');
    const titleEl = root.querySelector('[data-hs-title]');
    const subEl = root.querySelector('[data-hs-sub]');

    const captionActive = isCaptionReserved(state.caption);

    if (state.productId === 'lamp-1') {
      const w0 = getSlotWrapDeg(state.slots[0], undefined, captionActive);
      arc0?.setAttribute('d', buildTopDownArcPath(34, 34, 20, 0, w0));
      const pct = Math.round((w0 / 360) * 100);
      if (titleEl) titleEl.textContent = `${describeWrapCoverage(w0)} · ${Math.round(w0)}°`;
      if (subEl) subEl.textContent = `Covers about ${pct}% around the lamp · cord sits in back`;
    } else if (state.productId === 'lamp-2') {
      const s0 = state.slots[0];
      const s1 = state.slots[1];
      const w0 = getSlotWrapDeg(s0, undefined, captionActive);
      const w1 = getSlotWrapDeg(s1, undefined, captionActive);
      const s1Ready = !s1.isSample;
      arc0?.setAttribute('d', buildTopDownArcPath(34, 34, 20, s0.angleDeg, w0));
      if (arc1) {
        arc1.setAttribute('d', buildTopDownArcPath(34, 34, 20, s1.angleDeg, w1));
        arc1.setAttribute('stroke-dasharray', s1Ready ? '' : '3 3');
        arc1.setAttribute('opacity', s1Ready ? '1' : '0.45');
      }
      const { nearGapDeg } = getLamp2GapDegrees(s0, s1, undefined, captionActive);
      if (titleEl) {
        titleEl.textContent = s1Ready
          ? `Photo 1: ${Math.round(w0)}° · Photo 2: ${Math.round(w1)}°`
          : `Photo 1: ${Math.round(w0)}° · Photo 2 waiting`;
      }
      if (subEl) {
        const gapRound = Math.max(8, Math.round(nearGapDeg));
        subEl.textContent = s1Ready
          ? `${gapRound}° glowing space between photos · cord in back`
          : `Clean ${gapRound}° space reserved for Photo 2`;
      }
    }
  }

  function updateClarityUI(state) {
    const slotIdx = state.activeSlot;
    const clarity = evaluateClarityForSlot({
      slot: state.slots[slotIdx],
      productId: state.productId,
      orientation: state.orientation,
      captionActive: isCaptionReserved(state.caption),
    });

    const frame = container?.querySelector('[data-cropper-frame]');
    frame?.classList.toggle('is-warning', clarity.isWarning);

    const banner = container?.querySelector('[data-clarity-banner]');
    if (banner) {
      banner.className = `clarity-banner is-${clarity.tier}`;
      const iconEl = banner.querySelector('[data-clarity-icon]');
      const msgEl = banner.querySelector('[data-clarity-message]');
      const resetBtn = banner.querySelector('.clarity-reset-btn');
      if (iconEl) iconEl.innerHTML = renderClarityIconSvg(clarity.tier);
      if (msgEl) msgEl.textContent = clarity.message;
      if (resetBtn) resetBtn.hidden = !clarity.isWarning;
    }
  }

  function updateThumbnails(state) {
    container?.querySelectorAll('[data-thumb-slot]').forEach((el) => {
      const idx = Number(el.getAttribute('data-thumb-slot')) === 1 ? 1 : 0;
      const slot = state.slots[idx];
      if (slot && !slot.isSample && slot.image) {
        drawSlotCropThumbnail(el, slot);
      }
    });
  }

  function updateLiveMetrics(state) {
    latestState = state;
    updateHorseshoe(state);
    updateClarityUI(state);
    updateThumbnails(state);
    if (cropperHandle) cropperHandle.draw();
    if (dialHandle) dialHandle.update(state);
  }

  /** Lightweight in-place update during 360° dial drags: updates ONLY SVG arcs and textContent. */
  function updateAngleUI(state) {
    latestState = state;
    updateHorseshoe(state);
    if (dialHandle) dialHandle.update(state);
  }

  function syncRearWall(state) {
    latestState = state;
    clearSpotlightBanners(container);
    syncRearWallCard(container, state);
    if (state.productId === 'lamp-2') {
      const continueBtn = container?.querySelector('[data-step2-continue]');
      if (continueBtn) {
        continueBtn.textContent = state.rearWallChoice
          ? 'All Set — Continue to Final Details →'
          : 'Continue to Final Details →';
      }
    }
  }

  function syncCaption(state, opts = {}) {
    latestState = state;
    syncCaptionCard(container, state, opts);
  }

  function spotlightTarget(targetKind = 'photo-1', reminderText = '') {
    let target = null;
    if (targetKind === 'rear-wall') {
      target = container?.querySelector('[data-rear-wall-card]');
    } else if (targetKind === 'photo-2') {
      target =
        container?.querySelector('[data-upload-hero="1"]') ||
        container?.querySelector('[data-upload-hero]') ||
        container?.querySelector('[data-upload-slot="1"]');
    } else {
      target =
        container?.querySelector('[data-upload-hero="0"]') ||
        container?.querySelector('[data-upload-hero]') ||
        container?.querySelector('[data-upload-slot="0"]');
    }
    return spotlightCard(target, reminderText);
  }

  function hasMountedTarget(targetKind) {
    if (!container) return false;
    if (targetKind === 'rear-wall') return Boolean(container.querySelector('[data-rear-wall-card]'));
    if (targetKind === 'photo-2') {
      return Boolean(
        container.querySelector('[data-upload-hero="1"]') || container.querySelector('[data-upload-slot="1"]')
      );
    }
    return Boolean(
      container.querySelector('[data-upload-hero="0"]') || container.querySelector('[data-upload-slot="0"]')
    );
  }

  function pulseUploadCta({ scroll = true } = {}) {
    const target =
      container?.querySelector('[data-upload-hero]') ||
      container?.querySelector('[data-upload-slot]');
    if (!target) return;
    if (scroll) {
      spotlightCard(target);
      return;
    }
    target.classList.remove('gate-highlight');
    void target.offsetWidth;
    target.classList.add('gate-highlight');
    setTimeout(() => target.classList.remove('gate-highlight'), 1800);
  }

  function render(state) {
    if (!container) return;
    latestState = state;
    disposeWidgets();

    const isOpen = state.activeStep === 2 && !state.submitted;
    const ready = hasAllRequiredChoices(state);
    const isLamp2 = state.productId === 'lamp-2';
    const isPlaque = state.productId === 'frame-1';
    const stage = isLamp2 ? getLamp2Stage(state) : null;
    const uploadedCount = getUploadedPhotoCount(state);
    const captionActive = isCaptionReserved(state.caption);
    const rearLabel = formatRearWallLabel(state.rearWallChoice);

    container.classList.toggle('is-open', isOpen);
    container.classList.toggle('is-complete', ready && !isOpen);
    container.classList.toggle('is-locked', false);

    const stepTitle = isLamp2 ? 'Add & Frame Your Photos' : 'Add & Frame Your Photo';
    let summaryChip = 'No photo yet';
    let summaryWarn = false;
    if (isLamp2) {
      if (uploadedCount === 0) summaryChip = '0 of 2 photos · Required';
      else if (uploadedCount === 1) {
        summaryChip = '1 of 2 — Photo 2 required';
        summaryWarn = true;
      } else if (!rearLabel) {
        summaryChip = 'Pick back glow · Required';
        summaryWarn = true;
      } else {
        const modeTag =
          state.cyl2Mode === 'opposite'
            ? 'Side-to-side'
            : state.cyl2Mode === 'custom'
              ? 'Custom spacing'
              : 'Side-by-side';
        summaryChip = `Both ready · ${modeTag} · ${rearLabel}`;
      }
    } else if (!state.slots[0].isSample) {
      if (!isPlaque && !rearLabel) {
        summaryChip = 'Pick back glow · Required';
        summaryWarn = true;
      } else {
        summaryChip = rearLabel
          ? `${truncateName(state.slots[0].filename, 16)} · ${rearLabel}`
          : `${truncateName(state.slots[0].filename, 20)} · Ready`;
      }
    }

    let bodyHtml = '';

    if (isOpen) {
      if (!isLamp2) {
        const slot0 = state.slots[0];
        if (slot0.isSample) {
          bodyHtml = `
            ${buildUploadHeroCardHtml({
              title: 'Upload Your Photo',
              subtitle: isPlaque
                ? 'Choose a favorite portrait or wide photo — we auto-fit your plaque'
                : 'Pick a favorite photo from your phone or computer to see it glow in 3D',
              buttonText: 'Choose Photo',
              slotIdx: 0,
            })}
            ${isPlaque ? buildPlaqueOrientationHtml(state) : ''}
            <p class="step-quiet-note">
              ${
                isPlaque
                  ? 'Right now you’re seeing a sample photo. Once you add yours, you can drag and zoom to frame it cleanly inside the stepped border.'
                  : 'Right now you’re seeing a sample photo. Once you add yours, pull the corners or amber edge handles to choose how far it wraps around the lamp.'
              }
            </p>
          `;
        } else {
          const clarity = evaluateClarityForSlot({
            slot: slot0,
            productId: state.productId,
            orientation: state.orientation,
            captionActive,
          });
          bodyHtml = `
            ${isPlaque ? buildPlaqueOrientationHtml(state) : ''}
            ${buildCropperWorkspaceHtml(state, 0, clarity)}
            ${!isPlaque ? buildHorseshoeBlockHtml(state) : ''}
            ${!isPlaque ? buildRearWallCardHtml(state) : ''}
            ${buildCaptionCardHtml(state)}
            <button type="button" class="btn btn-primary btn-full" data-step2-continue>
              Continue to Final Details →
            </button>
          `;
        }
      } else {
        // Mandatory linear 2-photo flow (`lamp-2`): Stages A -> B -> C -> D
        const checklist = buildLamp2ChecklistHtml(state, stage);

        if (stage === 'A') {
          bodyHtml = `
            ${checklist}
            ${buildUploadHeroCardHtml({
              title: 'Step 1 of 2: Upload Your First Photo',
              subtitle: 'Choose your first memory — Photo 2 unlocks right after',
              buttonText: 'Add Photo 1',
              slotIdx: 0,
            })}
            <div class="queued-slot-row" aria-disabled="true">
              <span class="queued-lock-icon" aria-hidden="true">
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round">
                  <rect x="3" y="11" width="18" height="11" rx="2" ry="2"/>
                  <path d="M7 11V7a5 5 0 0 1 10 0v4"/>
                </svg>
              </span>
              <div class="queued-slot-copy">
                <div class="queued-slot-title">Step 2 of 2: Photo 2 — Required</div>
                <div class="queued-slot-sub">Unlocks right after Photo 1</div>
              </div>
              <span class="queued-pill">Next</span>
            </div>
            <button type="button" class="escape-hatch-link" data-switch-lamp1>
              Only have 1 photo? Switch to 1-Photo Lamp
            </button>
          `;
        } else if (stage === 'B') {
          const clarity0 = evaluateClarityForSlot({
            slot: state.slots[0],
            productId: 'lamp-2',
            orientation: 'portrait',
            captionActive,
          });
          bodyHtml = `
            ${checklist}
            ${buildCropperWorkspaceHtml(state, 0, clarity0)}
            ${buildHorseshoeBlockHtml(state)}
            <div class="amber-required-banner" role="note">
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                <circle cx="12" cy="12" r="10"/>
                <line x1="12" y1="8" x2="12" y2="12"/>
                <line x1="12" y1="16" x2="12.01" y2="16"/>
              </svg>
              <span>Photo 1 looks great! Your 2-Photo Lamp needs <strong>Photo 2</strong> before sending.</span>
            </div>
            <button type="button" class="btn btn-primary btn-full" data-goto-photo2>
              Photo 1 Looks Great → Add Photo 2 (Required)
            </button>
          `;
        } else if (stage === 'C') {
          const readyIdx = !state.slots[0].isSample ? 0 : 1;
          const missingIdx = readyIdx === 0 ? 1 : 0;
          const readySlot = state.slots[readyIdx];
          const readyWrap = Math.round(getSlotWrapDeg(readySlot, undefined, captionActive));
          bodyHtml = `
            ${checklist}
            <div class="ready-summary-card">
              <canvas class="ready-summary-thumb" data-thumb-slot="${readyIdx}" width="96" height="96" aria-hidden="true"></canvas>
              <div class="ready-summary-copy">
                <div class="ready-summary-badge">✓ Photo ${readyIdx + 1} Ready</div>
                <div class="ready-summary-meta">${escapeHtml(truncateName(readySlot.filename, 22))} · ${readyWrap}° wrap</div>
              </div>
              <button type="button" class="btn-link-edit" data-edit-slot="${readyIdx}">Edit</button>
            </div>

            ${buildUploadHeroCardHtml({
              title: `Step 2 of 2: Upload Photo ${missingIdx + 1} (Required)`,
              subtitle: 'We turned the 3D lamp to show where your second photo will glow',
              buttonText: `Add Photo ${missingIdx + 1}`,
              slotIdx: missingIdx,
            })}

            <button type="button" class="escape-hatch-link" data-switch-lamp1>
              Only have 1 photo? Switch to 1-Photo Lamp
            </button>
          `;
        } else {
          // Stage D: Both photos uploaded!
          const slotIdx = state.activeSlot;
          const clarity = evaluateClarityForSlot({
            slot: state.slots[slotIdx],
            productId: 'lamp-2',
            orientation: 'portrait',
            captionActive,
          });
          const stageDCta = state.rearWallChoice
            ? 'All Set — Continue to Final Details →'
            : 'Continue to Final Details →';
          bodyHtml = `
            ${checklist}
            ${buildCropperWorkspaceHtml(state, slotIdx, clarity)}
            ${buildHorseshoeBlockHtml(state)}
            ${buildPlacementSectionHtml(state)}
            ${buildRearWallCardHtml(state)}
            ${buildCaptionCardHtml(state)}
            <button type="button" class="btn btn-primary btn-full" data-step2-continue>
              ${stageDCta}
            </button>
          `;
        }
      }
    }

    container.innerHTML = `
      <button
        type="button"
        class="step-header-btn"
        data-step-toggle="2"
        aria-expanded="${isOpen ? 'true' : 'false'}"
      >
        <span class="step-num-badge ${ready && !isOpen ? 'is-done' : ''}" aria-hidden="true">
          ${ready && !isOpen ? '✓' : '2'}
        </span>
        <span class="step-header-copy">
          <span class="step-header-title">${escapeHtml(stepTitle)}</span>
          ${
            !isOpen
              ? `<span class="step-summary-chip ${ready ? 'is-ready' : summaryWarn ? 'is-warn' : ''}">${escapeHtml(summaryChip)}</span>`
              : ''
          }
        </span>
        ${!isOpen ? `<span class="step-edit-link">${ready ? 'Edit' : 'Open'}</span>` : ''}
      </button>

      ${isOpen ? `<div class="step-body">${bodyHtml}</div>` : ''}
    `;

    // Bind accordion header toggle
    container.querySelector('[data-step-toggle="2"]')?.addEventListener('click', () => {
      handlers.onToggleStep();
    });

    if (!isOpen) return;

    // Bind upload triggers
    container.querySelectorAll('[data-upload-slot]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const idx = Number(btn.getAttribute('data-upload-slot')) === 1 ? 1 : 0;
        handlers.onRequestUpload(idx);
      });
    });

    // Bind crop resets
    container.querySelectorAll('[data-reset-crop]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const idx = Number(btn.getAttribute('data-reset-crop')) === 1 ? 1 : 0;
        handlers.onResetCrop(idx);
      });
    });

    // Bind plaque orientation overrides
    container.querySelectorAll('[data-set-orientation]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const ori = btn.getAttribute('data-set-orientation');
        if (ori) handlers.onSetOrientation(ori);
      });
    });

    // Bind lamp-2 checklist slot switches
    container.querySelectorAll('[data-select-slot]').forEach((btn) => {
      btn.addEventListener('click', () => {
        if (btn.disabled) return;
        const idx = Number(btn.getAttribute('data-select-slot')) === 1 ? 1 : 0;
        handlers.onSelectSlot(idx);
      });
    });

    container.querySelectorAll('[data-edit-slot]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const idx = Number(btn.getAttribute('data-edit-slot')) === 1 ? 1 : 0;
        handlers.onSelectSlot(idx);
      });
    });

    // Stage B -> Stage C prompt button
    container.querySelector('[data-goto-photo2]')?.addEventListener('click', () => {
      handlers.onProceedToPhoto2();
    });

    // Escape hatch: switch to 1-Photo Lamp keeping Photo 1
    container.querySelector('[data-switch-lamp1]')?.addEventListener('click', () => {
      handlers.onSwitchToLamp1();
    });

    // Placement preset buttons
    container.querySelectorAll('[data-cyl2-mode]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const mode = btn.getAttribute('data-cyl2-mode');
        if (mode) handlers.onSetCyl2Mode(mode);
      });
    });

    // Back of Your Lamp required choice (cylinder lamps only)
    bindRearWallCard(container, (mode) => {
      handlers.onSelectRearWall?.(mode);
    });

    // Optional glowing caption collapsible card
    bindCaptionCard(
      container,
      () => latestState,
      (patch) => handlers.onUpdateCaption?.(patch),
      () => handlers.onCaptionFontLoaded?.()
    );

    // Continue to Step 3
    container.querySelector('[data-step2-continue]')?.addEventListener('click', () => {
      handlers.onContinue();
    });

    // Mount full-color 2D handle cropper canvas (zero wheel zoom!)
    const cropperCanvas = container.querySelector('[data-cropper-canvas]');
    if (cropperCanvas) {
      cropperHandle = mountCropper2D(cropperCanvas, {
        getContextData: () => {
          const s = latestState;
          const idx = s.activeSlot;
          const c = evaluateClarityForSlot({
            slot: s.slots[idx],
            productId: s.productId,
            orientation: s.orientation,
            captionActive: isCaptionReserved(s.caption),
          });
          return { state: s, slotIdx: idx, isWarning: c.isWarning };
        },
        onCropChange: (slotIdx, crop) => {
          handlers.onCropChange(slotIdx, crop);
        },
      });
    }

    // Mount interactive 360° custom spacing SVG dial (Stage D + custom mode)
    const dialHost = container.querySelector('[data-custom-dial-host]');
    if (dialHost) {
      dialHandle = mountCustomLampDial(dialHost, {
        getState: () => latestState,
        onAngleChange: (slotIdx, deg, meta) => handlers.onSlotAngleChange(slotIdx, deg, meta),
      });
    }

    // Populate live horseshoe wrap readout & cropped thumbnails
    updateHorseshoe(state);
    updateThumbnails(state);
  }

  return {
    render,
    updateLiveMetrics,
    updateAngleUI,
    syncRearWall,
    syncCaption,
    spotlightTarget,
    hasMountedTarget,
    pulseUploadCta,
    dispose: disposeWidgets,
  };
}
