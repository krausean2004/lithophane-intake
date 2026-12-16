import { brandConfig } from '../config/brandConfig.js';
import { getProductById, resolveProductIdFromStyleParam } from '../config/productCatalog.js';
import { getStudioDisplayConfig } from '../config/studioDisplayConfig.js';
import {
  createDefaultCaption,
  isCaptionReserved,
  normalizeCaptionState,
} from '../engines/captionRenderer.js';
import {
  clampCropToWrapRange,
  clampLamp2AngleDeg,
  computeInitialCrop,
  detectPhotoOrientation,
  enforceLamp2NonOverlapCrops,
  evaluateClarityForSlot,
  fitLockedAspectCrop,
  getPlaqueAspectRatio,
  getSlotWrapBounds,
  sanitizeNormalizedCrop,
} from '../engines/cropPhysics.js';

const ORDER_REF_CHARS = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
const ALLOWED_CHANNELS = ['messenger', 'email', 'sms'];
const ALLOWED_REAR_WALL_MODES = ['diffused', 'solid'];
const DEFAULT_SAMPLE_W = 1200;
const DEFAULT_SAMPLE_H = 1500;

function isCylinderProduct(productId) {
  return productId === 'lamp-1' || productId === 'lamp-2';
}

/** Generate a readable 4-character reference ID prefixed with `KK-` (e.g., `KK-7M2Q`). */
export function generateOrderRef() {
  let code = '';
  for (let i = 0; i < 4; i += 1) {
    code += ORDER_REF_CHARS[Math.floor(Math.random() * ORDER_REF_CHARS.length)];
  }
  return `${brandConfig.orderPrefix}${code}`;
}

/**
 * Parse Marketplace URL deep-links:
 *   ?style=lamp -> 'lamp-1'
 *   ?style=lamp-2 -> 'lamp-2'
 *   ?style=frame -> 'frame-1'
 *   ?name=Sarah -> pre-fills customer.firstName + welcome greeting in Step 1
 *
 * @param {string} [searchString]
 */
export function parseDeepLinkParams(searchString) {
  const raw =
    searchString !== undefined
      ? String(searchString)
      : typeof window !== 'undefined' && window.location
        ? String(window.location.search || '')
        : '';

  const params = new URLSearchParams(raw.startsWith('?') ? raw : `?${raw}`);
  const resolvedProduct = resolveProductIdFromStyleParam(params.get('style'));
  const rawName = String(params.get('name') || '')
    .trim()
    .replace(/\s+/g, ' ')
    .slice(0, 40);

  return {
    productId: resolvedProduct || 'lamp-1',
    hasStyleParam: Boolean(resolvedProduct),
    firstName: rawName,
    welcomeGreeting: rawName ? `Welcome, ${rawName}` : '',
    isSeller: params.get('seller') === '1',
  };
}

/**
 * Returns true once every required photo slot for the active product has a customer-uploaded photo.
 * (`lamp-2` requires 2 uploaded photos; `lamp-1` and `frame-1` require 1.)
 */
export function hasAllRequiredPhotos(state) {
  if (!state || !Array.isArray(state.slots)) return false;
  if (state.productId === 'lamp-2') {
    return Boolean(state.slots[0] && !state.slots[0].isSample && state.slots[1] && !state.slots[1].isSample);
  }
  return Boolean(state.slots[0] && !state.slots[0].isSample);
}

/**
 * Resolve the effective rear-wall render mode for a cylinder lamp: uses the customer's
 * explicit `rearWallChoice` once picked, falling back to `studioDisplayConfig.cylinder.rearWallMode`.
 *
 * @param {object} state
 * @param {object} [config]
 * @returns {'diffused' | 'solid'}
 */
export function getEffectiveRearWallMode(state, config = getStudioDisplayConfig()) {
  if (ALLOWED_REAR_WALL_MODES.includes(state?.rearWallChoice)) {
    return state.rearWallChoice;
  }
  return config?.cylinder?.rearWallMode === 'solid' ? 'solid' : 'diffused';
}

/**
 * Return the first missing required choice in strict priority order:
 *   Photo 1 -> Photo 2 (`lamp-2` only) -> Back of Your Lamp (`lamp-1` & `lamp-2` only).
 * Returns `null` once every required choice is complete (caption is always optional).
 *
 * @param {object} state
 * @returns {{ kind: 'photo-1' | 'photo-2' | 'rear-wall', targetSlot: 0 | 1, swingCamera: boolean, message: string } | null}
 */
export function getFirstMissingRequirement(state) {
  if (!state || !Array.isArray(state.slots)) {
    return {
      kind: 'photo-1',
      targetSlot: 0,
      swingCamera: false,
      message: 'Please upload your photo first so I can prepare your free preview.',
    };
  }
  if (!state.slots[0] || state.slots[0].isSample) {
    return {
      kind: 'photo-1',
      targetSlot: 0,
      swingCamera: false,
      message:
        state.productId === 'lamp-2'
          ? 'Please upload Photo 1 first to start building your 2-Photo Lamp.'
          : 'Please upload your photo first so I can prepare your free preview.',
    };
  }
  if (state.productId === 'lamp-2' && (!state.slots[1] || state.slots[1].isSample)) {
    return {
      kind: 'photo-2',
      targetSlot: 1,
      swingCamera: true,
      message: 'Almost there! Your 2-Photo Lamp needs Photo 2 before sending for a preview.',
    };
  }
  if (isCylinderProduct(state.productId) && !ALLOWED_REAR_WALL_MODES.includes(state.rearWallChoice)) {
    return {
      kind: 'rear-wall',
      targetSlot: state.activeSlot === 1 ? 1 : 0,
      swingCamera: false,
      message: "One quick choice left: pick how you'd like the back of your lamp to glow.",
    };
  }
  return null;
}

/**
 * Returns true once Step 3 can unlock:
 * - `frame-1`: Photo 1 uploaded
 * - `lamp-1`: Photo 1 uploaded AND `rearWallChoice !== null`
 * - `lamp-2`: Photo 1 uploaded, Photo 2 uploaded, AND `rearWallChoice !== null`
 * Caption is always 100% optional.
 */
export function hasAllRequiredChoices(state) {
  return getFirstMissingRequirement(state) === null;
}

/** Count customer-uploaded photos for the currently selected keepsake. */
export function getUploadedPhotoCount(state) {
  if (!state || !Array.isArray(state.slots)) return 0;
  const required = state.productId === 'lamp-2' ? 2 : 1;
  let count = 0;
  for (let i = 0; i < required; i += 1) {
    if (state.slots[i] && !state.slots[i].isSample) count += 1;
  }
  return count;
}

/**
 * Mandatory linear 2-photo stage indicator for `lamp-2`:
 *   'A' — 0 of 2 uploaded
 *   'B' — Photo 1 uploaded, framing Photo 1
 *   'C' — Photo 1 uploaded, prompted for Photo 2 (or only Photo 2 uploaded)
 *   'D' — Both photos uploaded
 *
 * @param {object} state
 * @returns {'A' | 'B' | 'C' | 'D'}
 */
export function getLamp2Stage(state) {
  const s0Uploaded = Boolean(state?.slots?.[0] && !state.slots[0].isSample);
  const s1Uploaded = Boolean(state?.slots?.[1] && !state.slots[1].isSample);
  if (!s0Uploaded && !s1Uploaded) return 'A';
  if (s0Uploaded && s1Uploaded) return 'D';
  if (!s0Uploaded && s1Uploaded) return 'C';
  if (state.activeSlot === 1 || state.lamp2PromptedSlot2) return 'C';
  return 'B';
}

function getPresetAngles(cyl2Mode, config = getStudioDisplayConfig()) {
  const presets = config.wrapLimits.lamp2.presets;
  if (cyl2Mode === 'opposite') return [...presets.opposite];
  return [...presets.front];
}

function buildInitialSlot(index, productId, orientation, angleDeg) {
  const filename = index === 0 ? 'sample-1.jpg' : 'sample-2.jpg';
  const maxWrap = productId === 'lamp-2' ? 108 : null;
  return {
    index,
    isSample: true,
    filename,
    file: null,
    image: null,
    objectUrl: '',
    naturalWidth: DEFAULT_SAMPLE_W,
    naturalHeight: DEFAULT_SAMPLE_H,
    crop: computeInitialCrop({
      naturalWidth: DEFAULT_SAMPLE_W,
      naturalHeight: DEFAULT_SAMPLE_H,
      productId,
      orientation,
      maxWrapDeg: maxWrap,
    }),
    angleDeg,
  };
}

function createInitialState(searchString) {
  const deep = parseDeepLinkParams(searchString);
  const productId = deep.productId;
  const orientation = 'portrait';
  const cyl2Mode = 'front';
  const [a0, a1] = productId === 'lamp-2' ? getPresetAngles(cyl2Mode) : [0, 58];

  let slots = [
    buildInitialSlot(0, productId, orientation, a0),
    buildInitialSlot(1, productId, orientation, a1),
  ];

  if (productId === 'lamp-2') {
    slots = enforceLamp2NonOverlapCrops(slots, { mode: 'balanced' });
  }

  return {
    activeStep: 1,
    maxReachedStep: 1,
    productId,
    orientation,
    orientationAutoDetected: true,
    activeSlot: 0,
    cyl2Mode,
    rearWallChoice: null,
    caption: createDefaultCaption(),
    hasSpun3D: false,
    lamp2PromptedSlot2: false,
    slots,
    customer: {
      firstName: deep.firstName,
      contactChannel: 'messenger',
      contactValue: '',
      notes: '',
    },
    welcomeName: deep.firstName,
    welcomeGreeting: deep.welcomeGreeting,
    hasStyleDeepLink: deep.hasStyleParam,
    isSeller: deep.isSeller,
    orderRef: generateOrderRef(),
    hasSubmittedOnce: false,
    isRevision: false,
    submitted: false,
    submitting: false,
    submitProgress: 0,
    submitStatusMessage: '',
    submitError: '',
    lastSubmission: null,
    reminderMessage: '',
    pulseUploadToken: 0,
  };
}

function revokeSlotUrl(slot) {
  if (
    slot &&
    !slot.isSample &&
    slot.objectUrl &&
    slot.objectUrl.startsWith('blob:') &&
    typeof URL !== 'undefined' &&
    typeof URL.revokeObjectURL === 'function'
  ) {
    try {
      URL.revokeObjectURL(slot.objectUrl);
    } catch {
      // ignore
    }
  }
}

/**
 * Create an isolated single-source-of-truth reactive intake store instance.
 * Useful both for the browser singleton and deterministic Node unit tests.
 *
 * @param {string} [searchString]
 */
export function createIntakeStore(searchString) {
  let state = createInitialState(searchString);
  const sampleCache = [null, null];
  const listeners = new Set();

  function emit(changeType = 'ui', detail = {}) {
    for (const listener of listeners) {
      listener(state, changeType, detail);
    }
  }

  function applyProductLayout(nextProductId, options = {}) {
    const config = getStudioDisplayConfig();
    const { preserveCrop = true } = options;
    const captionActive = isCaptionReserved(state.caption);
    const product = getProductById(nextProductId);
    let orientation = state.orientation;
    let orientationAutoDetected = state.orientationAutoDetected;

    const s0 = { ...state.slots[0] };
    const s1 = { ...state.slots[1] };

    if (product.id === 'frame-1') {
      if (!s0.isSample) {
        orientation = detectPhotoOrientation(s0.naturalWidth, s0.naturalHeight);
        orientationAutoDetected = true;
      } else {
        orientation = 'portrait';
        orientationAutoDetected = true;
      }
      const targetAspect = getPlaqueAspectRatio(orientation, config, captionActive);
      s0.angleDeg = 0;
      s0.crop = fitLockedAspectCrop(
        s0.naturalWidth,
        s0.naturalHeight,
        targetAspect,
        preserveCrop && !s0.isSample ? s0.crop : null
      );
      return {
        orientation,
        orientationAutoDetected,
        activeSlot: 0,
        lamp2PromptedSlot2: false,
        slots: [s0, s1],
      };
    }

    if (product.id === 'lamp-1') {
      const { minDeg, maxDeg } = getSlotWrapBounds('lamp-1', 0, null, config, captionActive);
      s0.angleDeg = 0;
      s0.crop =
        preserveCrop && !s0.isSample
          ? clampCropToWrapRange(s0.crop, s0.naturalWidth, s0.naturalHeight, minDeg, maxDeg, config, captionActive)
          : computeInitialCrop({
              naturalWidth: s0.naturalWidth,
              naturalHeight: s0.naturalHeight,
              productId: 'lamp-1',
              config,
              captionActive,
            });
      return {
        orientation: 'portrait',
        orientationAutoDetected: true,
        activeSlot: 0,
        lamp2PromptedSlot2: false,
        slots: [s0, s1],
      };
    }

    // lamp-2
    const [a0, a1] =
      state.cyl2Mode === 'custom'
        ? [s0.angleDeg, s1.angleDeg]
        : getPresetAngles(state.cyl2Mode, config);
    s0.angleDeg = a0;
    s1.angleDeg = a1;

    if (!preserveCrop || s0.isSample) {
      s0.crop = computeInitialCrop({
        naturalWidth: s0.naturalWidth,
        naturalHeight: s0.naturalHeight,
        productId: 'lamp-2',
        config,
        captionActive,
      });
    }
    if (!preserveCrop || s1.isSample) {
      s1.crop = computeInitialCrop({
        naturalWidth: s1.naturalWidth,
        naturalHeight: s1.naturalHeight,
        productId: 'lamp-2',
        config,
        captionActive,
      });
    }

    const balanced = enforceLamp2NonOverlapCrops([s0, s1], {
      mode: 'balanced',
      config,
      captionActive,
    });
    return {
      orientation: 'portrait',
      orientationAutoDetected: true,
      activeSlot: !balanced[0].isSample && balanced[1].isSample && state.lamp2PromptedSlot2 ? 1 : 0,
      lamp2PromptedSlot2: false,
      slots: balanced,
    };
  }

  function refitSlotsForCaption(currentState, nextCaptionActive) {
    const config = getStudioDisplayConfig();
    const s0 = { ...currentState.slots[0] };
    const s1 = { ...currentState.slots[1] };

    if (currentState.productId === 'frame-1') {
      const targetAspect = getPlaqueAspectRatio(currentState.orientation, config, nextCaptionActive);
      s0.crop = fitLockedAspectCrop(s0.naturalWidth, s0.naturalHeight, targetAspect, s0.crop);
      return [s0, s1];
    }

    if (currentState.productId === 'lamp-1') {
      const { minDeg, maxDeg } = getSlotWrapBounds('lamp-1', 0, null, config, nextCaptionActive);
      s0.crop = clampCropToWrapRange(
        s0.crop,
        s0.naturalWidth,
        s0.naturalHeight,
        minDeg,
        maxDeg,
        config,
        nextCaptionActive
      );
      return [s0, s1];
    }

    return enforceLamp2NonOverlapCrops([s0, s1], {
      mode: 'balanced',
      config,
      captionActive: nextCaptionActive,
    });
  }

  return {
    getState() {
      return state;
    },

    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },

    hasAllRequiredPhotos() {
      return hasAllRequiredPhotos(state);
    },

    hasAllRequiredChoices() {
      return hasAllRequiredChoices(state);
    },

    getFirstMissingRequirement() {
      return getFirstMissingRequirement(state);
    },

    getUploadedPhotoCount() {
      return getUploadedPhotoCount(state);
    },

    getLamp2Stage() {
      return getLamp2Stage(state);
    },

    evaluateLiveClarity(slotIdx = state.activeSlot) {
      return evaluateClarityForSlot({
        slot: state.slots[slotIdx],
        productId: state.productId,
        orientation: state.orientation,
        captionActive: isCaptionReserved(state.caption),
      });
    },

    /** Attach a loaded sample image to slot 0 or 1 if the customer hasn't replaced it yet. */
    setSampleAsset(slotIdx, asset) {
      const idx = slotIdx === 1 ? 1 : 0;
      sampleCache[idx] = asset;
      const cur = state.slots[idx];
      if (!cur || !cur.isSample) return;

      const nw = Math.max(1, Number(asset.naturalWidth) || DEFAULT_SAMPLE_W);
      const nh = Math.max(1, Number(asset.naturalHeight) || DEFAULT_SAMPLE_H);
      const captionActive = isCaptionReserved(state.caption);
      const nextSlots = state.slots.map((s) => ({ ...s }));
      nextSlots[idx] = {
        ...cur,
        filename: asset.filename || cur.filename,
        image: asset.image || null,
        naturalWidth: nw,
        naturalHeight: nh,
        crop: computeInitialCrop({
          naturalWidth: nw,
          naturalHeight: nh,
          productId: state.productId,
          orientation: state.orientation,
          maxWrapDeg: state.productId === 'lamp-2' && state.cyl2Mode === 'front' ? 108 : null,
          captionActive,
        }),
      };

      const finalSlots =
        state.productId === 'lamp-2'
          ? enforceLamp2NonOverlapCrops(nextSlots, { mode: 'balanced', captionActive })
          : nextSlots;

      state = { ...state, slots: finalSlots };
      emit('sample', { slotIdx: idx });
    },

    setProduct(nextProductId, options = {}) {
      const product = getProductById(nextProductId);
      const changed = product.id !== state.productId;
      const layout = applyProductLayout(product.id, { preserveCrop: true });
      const nextActiveStep =
        options.openStep !== undefined
          ? options.openStep
          : state.activeStep === 3 &&
              !hasAllRequiredChoices({ ...state, productId: product.id, slots: layout.slots })
            ? 2
            : state.activeStep;

      state = {
        ...state,
        productId: product.id,
        orientation: layout.orientation,
        orientationAutoDetected: layout.orientationAutoDetected,
        activeSlot: layout.activeSlot,
        lamp2PromptedSlot2: layout.lamp2PromptedSlot2,
        slots: layout.slots,
        activeStep: nextActiveStep,
        maxReachedStep: Math.max(state.maxReachedStep, nextActiveStep),
        reminderMessage: '',
        isRevision: state.hasSubmittedOnce ? true : state.isRevision,
        submitted: false,
        submitError: '',
      };
      emit('product', { changed, productId: product.id });
    },

    setActiveStep(step, options = {}) {
      const target = step === 3 ? 3 : step === 2 ? 2 : 1;
      if (target === 3) {
        const missing = getFirstMissingRequirement(state);
        if (missing) {
          const isPhotoMissing = missing.kind === 'photo-1' || missing.kind === 'photo-2';
          const prompt2 = state.productId === 'lamp-2' && missing.kind === 'photo-2';
          state = {
            ...state,
            activeStep: 2,
            maxReachedStep: Math.max(state.maxReachedStep, 2),
            activeSlot: isPhotoMissing ? missing.targetSlot : state.activeSlot,
            lamp2PromptedSlot2: isPhotoMissing ? prompt2 : state.lamp2PromptedSlot2,
            reminderMessage: missing.message,
            pulseUploadToken: isPhotoMissing ? state.pulseUploadToken + 1 : state.pulseUploadToken,
          };
          emit('reminder', {
            target: missing.kind,
            targetSlot: missing.targetSlot,
            swingCamera: missing.swingCamera,
            message: missing.message,
          });
          return false;
        }
      }

      const spotlightUpload1 = Boolean(
        target === 2 && options.spotlightMissing && state.slots[0]?.isSample
      );
      state = {
        ...state,
        activeStep: target,
        maxReachedStep: Math.max(state.maxReachedStep, target),
        reminderMessage: '',
      };
      emit('step', { step: target, spotlightUpload1 });
      return true;
    },

    clearReminder() {
      if (!state.reminderMessage) return;
      state = { ...state, reminderMessage: '' };
      emit('ui');
    },

    triggerUploadPulse() {
      state = { ...state, pulseUploadToken: state.pulseUploadToken + 1 };
      emit('pulse');
    },

    setActiveSlot(slotIdx, options = {}) {
      const idx = slotIdx === 1 && state.productId === 'lamp-2' ? 1 : 0;
      const prompted2 =
        state.productId === 'lamp-2' && !state.slots[0].isSample && state.slots[1].isSample
          ? idx === 1
          : false;

      state = {
        ...state,
        activeSlot: idx,
        lamp2PromptedSlot2: options.promptPhoto2 !== undefined ? Boolean(options.promptPhoto2) : prompted2,
        reminderMessage: '',
      };
      emit('slot', { slotIdx: idx, swingCamera: options.swingCamera !== false });
    },

    proceedToPhoto2Prompt() {
      if (state.productId !== 'lamp-2') return;
      state = {
        ...state,
        activeStep: 2,
        maxReachedStep: Math.max(state.maxReachedStep, 2),
        activeSlot: 1,
        lamp2PromptedSlot2: true,
        reminderMessage: '',
      };
      emit('slot', { slotIdx: 1, swingCamera: true, enteredStageC: true });
    },

    setUploadedPhoto(slotIdx, payload) {
      const idx = slotIdx === 1 && state.productId === 'lamp-2' ? 1 : 0;
      const prev = state.slots[idx];
      revokeSlotUrl(prev);

      const nw = Math.max(1, Math.round(Number(payload.naturalWidth) || 0));
      const nh = Math.max(1, Math.round(Number(payload.naturalHeight) || 0));

      let orientation = state.orientation;
      let orientationAutoDetected = state.orientationAutoDetected;

      if (state.productId === 'frame-1') {
        orientation = detectPhotoOrientation(nw, nh);
        orientationAutoDetected = true;
      }

      const nextSlots = state.slots.map((s) => ({ ...s }));
      const config = getStudioDisplayConfig();
      const captionActive = isCaptionReserved(state.caption);
      const maxWrapForNew =
        state.productId === 'lamp-2'
          ? state.cyl2Mode === 'front'
            ? 108
            : config.wrapLimits.lamp2.maxDeg
          : null;

      nextSlots[idx] = {
        ...prev,
        isSample: false,
        filename: String(payload.filename || payload.file?.name || `photo-${idx + 1}.jpg`).slice(0, 160),
        file: payload.file || null,
        image: payload.image || null,
        objectUrl: payload.objectUrl || '',
        naturalWidth: nw,
        naturalHeight: nh,
        crop: computeInitialCrop({
          naturalWidth: nw,
          naturalHeight: nh,
          productId: state.productId,
          orientation,
          maxWrapDeg: maxWrapForNew,
          config,
          captionActive,
        }),
      };

      const finalSlots =
        state.productId === 'lamp-2'
          ? enforceLamp2NonOverlapCrops(nextSlots, {
              mode: !nextSlots[0].isSample && !nextSlots[1].isSample ? 'clamp-priority' : 'balanced',
              prioritySlot: idx,
              config,
              captionActive,
            })
          : nextSlots;

      const bothReady = !finalSlots[0].isSample && !finalSlots[1].isSample;
      const prompted2 = state.productId === 'lamp-2' && !bothReady && idx === 1;

      state = {
        ...state,
        activeStep: 2,
        maxReachedStep: Math.max(state.maxReachedStep, 2),
        activeSlot: idx,
        orientation,
        orientationAutoDetected,
        lamp2PromptedSlot2: prompted2,
        slots: finalSlots,
        reminderMessage: '',
        isRevision: state.hasSubmittedOnce ? true : state.isRevision,
        submitted: false,
        submitError: '',
      };
      emit('photo', { slotIdx: idx, orientationChanged: true, swingCamera: state.productId === 'lamp-2' });
    },

    setSlotCrop(slotIdx, rawCrop) {
      const idx = slotIdx === 1 && state.productId === 'lamp-2' ? 1 : 0;
      const cur = state.slots[idx];
      if (!cur) return;

      const config = getStudioDisplayConfig();
      const captionActive = isCaptionReserved(state.caption);
      let nextCrop = sanitizeNormalizedCrop(rawCrop);

      if (state.productId === 'frame-1') {
        const aspect = getPlaqueAspectRatio(state.orientation, config, captionActive);
        // Preserve exact locked aspect ratio
        const wPx = nextCrop.w * cur.naturalWidth;
        const hPx = nextCrop.h * cur.naturalHeight;
        if (Math.abs(wPx / hPx - aspect) > 0.004) {
          nextCrop = fitLockedAspectCrop(cur.naturalWidth, cur.naturalHeight, aspect, nextCrop);
        }
      } else {
        const bounds = getSlotWrapBounds(state.productId, idx, state.slots, config, captionActive);
        nextCrop = clampCropToWrapRange(
          nextCrop,
          cur.naturalWidth,
          cur.naturalHeight,
          bounds.minDeg,
          bounds.maxDeg,
          config,
          captionActive
        );
      }

      const nextSlots = state.slots.map((s, i) => (i === idx ? { ...s, crop: nextCrop } : s));
      state = { ...state, slots: nextSlots };
      emit('crop', { slotIdx: idx });
    },

    resetSlotCrop(slotIdx = state.activeSlot) {
      const idx = slotIdx === 1 && state.productId === 'lamp-2' ? 1 : 0;
      const cur = state.slots[idx];
      if (!cur) return;

      const config = getStudioDisplayConfig();
      const captionActive = isCaptionReserved(state.caption);
      let maxWrap = null;
      if (state.productId === 'lamp-2') {
        const bounds = getSlotWrapBounds('lamp-2', idx, state.slots, config, captionActive);
        maxWrap = bounds.maxDeg;
      }

      const freshCrop = computeInitialCrop({
        naturalWidth: cur.naturalWidth,
        naturalHeight: cur.naturalHeight,
        productId: state.productId,
        orientation: state.orientation,
        maxWrapDeg: maxWrap,
        config,
        captionActive,
      });

      const nextSlots = state.slots.map((s, i) => (i === idx ? { ...s, crop: freshCrop } : s));
      state = { ...state, slots: nextSlots };
      emit('crop-reset', { slotIdx: idx });
    },

    setOrientation(nextOrientation, isManual = true) {
      if (state.productId !== 'frame-1') return;
      const orientation = nextOrientation === 'landscape' ? 'landscape' : 'portrait';
      const s0 = state.slots[0];
      const nextCrop = fitLockedAspectCrop(
        s0.naturalWidth,
        s0.naturalHeight,
        getPlaqueAspectRatio(orientation, undefined, isCaptionReserved(state.caption))
      );

      state = {
        ...state,
        orientation,
        orientationAutoDetected: !isManual,
        slots: [{ ...s0, crop: nextCrop }, state.slots[1]],
      };
      emit('orientation', { orientation });
    },

    setCyl2Mode(mode) {
      if (state.productId !== 'lamp-2') return;
      const nextMode = mode === 'opposite' ? 'opposite' : mode === 'custom' ? 'custom' : 'front';
      if (nextMode === 'custom') {
        if (state.cyl2Mode === 'custom') return;
        state = { ...state, cyl2Mode: 'custom' };
        emit('placement', { mode: 'custom', swingCamera: false });
        return;
      }

      const [a0, a1] = getPresetAngles(nextMode);
      const updated = state.slots.map((s, i) => ({
        ...s,
        angleDeg: i === 0 ? a0 : a1,
      }));
      const balanced = enforceLamp2NonOverlapCrops(updated, {
        mode: 'balanced',
        captionActive: isCaptionReserved(state.caption),
      });

      state = {
        ...state,
        cyl2Mode: nextMode,
        slots: balanced,
      };
      emit('placement', { mode: nextMode, swingCamera: true });
    },

    setSlotAngle(slotIdx, candidateDeg, options = {}) {
      if (state.productId !== 'lamp-2') return;
      const idx = slotIdx === 1 ? 1 : 0;
      const clampedDeg = clampLamp2AngleDeg(
        idx,
        candidateDeg,
        state.slots,
        undefined,
        isCaptionReserved(state.caption)
      );
      const nextSlots = state.slots.map((s, i) => (i === idx ? { ...s, angleDeg: clampedDeg } : s));
      state = {
        ...state,
        cyl2Mode: 'custom',
        slots: nextSlots,
      };
      emit('angle', {
        slotIdx: idx,
        angleDeg: clampedDeg,
        isDragging: Boolean(options?.isDragging),
      });
    },

    /** Explicit buyer choice for the unprinted cylinder lamp back wall (`"diffused"` or `"solid"`). */
    setRearWallChoice(choice) {
      if (!ALLOWED_REAR_WALL_MODES.includes(choice)) return false;
      state = {
        ...state,
        rearWallChoice: choice,
        reminderMessage: '',
        isRevision: state.hasSubmittedOnce ? true : state.isRevision,
        submitted: false,
        submitError: '',
      };
      emit('rear-wall', { mode: choice, swingCamera: isCylinderProduct(state.productId) });
      return true;
    },

    /** Update optional glowing caption settings; re-clamps crops cleanly whenever `enabled` toggles. */
    setCaption(patch) {
      if (!patch || typeof patch !== 'object') return;
      const prevCaption = state.caption;
      const nextCaption = normalizeCaptionState({ ...prevCaption, ...patch });
      const prevReserved = isCaptionReserved(prevCaption);
      const nextReserved = isCaptionReserved(nextCaption);
      const nextSlots =
        prevReserved !== nextReserved ? refitSlotsForCaption(state, nextReserved) : state.slots;

      state = {
        ...state,
        caption: nextCaption,
        slots: nextSlots,
        isRevision: state.hasSubmittedOnce ? true : state.isRevision,
        submitted: false,
        submitError: '',
      };

      if (prevReserved !== nextReserved) {
        emit('caption-toggle', { enabled: nextCaption.enabled, caption: nextCaption });
      } else {
        emit('caption', { keys: Object.keys(patch), caption: nextCaption });
      }
    },

    markSpun3D() {
      if (state.hasSpun3D) return;
      state = { ...state, hasSpun3D: true };
      emit('orbit');
    },

    updateCustomer(patch) {
      const prev = state.customer;
      const nextChannel =
        patch.contactChannel && ALLOWED_CHANNELS.includes(patch.contactChannel)
          ? patch.contactChannel
          : prev.contactChannel;
      const channelChanged = nextChannel !== prev.contactChannel;
      const nextContactValue =
        patch.contactValue !== undefined
          ? String(patch.contactValue).slice(0, 160)
          : channelChanged
            ? ''
            : prev.contactValue;

      state = {
        ...state,
        customer: {
          firstName: patch.firstName !== undefined ? String(patch.firstName).slice(0, 80) : prev.firstName,
          contactChannel: nextChannel,
          contactValue: nextContactValue,
          notes: patch.notes !== undefined ? String(patch.notes).slice(0, 1000) : prev.notes,
        },
        submitError: '',
      };
      emit('customer', { keys: Object.keys(patch), channelChanged });
    },

    setSubmitting(submitting, progress = 0, statusMessage = '') {
      state = {
        ...state,
        submitting: Boolean(submitting),
        submitProgress: progress,
        submitStatusMessage: statusMessage,
        submitError: submitting ? '' : state.submitError,
      };
      emit('submit-progress');
    },

    setSubmitError(message) {
      state = {
        ...state,
        submitting: false,
        submitError: String(message || ''),
      };
      emit('submit-error');
    },

    markSubmitted(result) {
      state = {
        ...state,
        submitting: false,
        submitProgress: 100,
        submitStatusMessage: 'Preview request sent!',
        submitError: '',
        hasSubmittedOnce: true,
        submitted: true,
        lastSubmission: result || null,
      };
      emit('submitted');
    },

    editSubmittedOrder() {
      state = {
        ...state,
        submitted: false,
        isRevision: Boolean(state.hasSubmittedOnce),
        submitError: '',
        activeStep: 3,
      };
      emit('step', { step: 3 });
    },

    startAnotherKeepsake() {
      state.slots.forEach(revokeSlotUrl);
      const next = createInitialState('');
      next.customer.firstName = state.customer.firstName;
      next.customer.contactChannel = state.customer.contactChannel;
      next.customer.contactValue = state.customer.contactValue;
      next.welcomeName = state.welcomeName;
      next.welcomeGreeting = state.welcomeGreeting;
      next.isSeller = state.isSeller;
      next.hasSpun3D = state.hasSpun3D;

      for (let i = 0; i < 2; i += 1) {
        if (sampleCache[i]) {
          next.slots[i].image = sampleCache[i].image;
          next.slots[i].naturalWidth = sampleCache[i].naturalWidth;
          next.slots[i].naturalHeight = sampleCache[i].naturalHeight;
          next.slots[i].filename = sampleCache[i].filename;
          next.slots[i].crop = computeInitialCrop({
            naturalWidth: sampleCache[i].naturalWidth,
            naturalHeight: sampleCache[i].naturalHeight,
            productId: next.productId,
            orientation: next.orientation,
          });
        }
      }

      state = next;
      emit('reset');
    },
  };
}

export const intakeStore = createIntakeStore();
