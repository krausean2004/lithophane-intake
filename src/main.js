import './styles.css';
import { db } from './config/firebaseConfig.js';
import { getStudioDisplayConfig, hydrateStudioDisplayConfig } from './config/studioDisplayConfig.js';
import { getRearWallCameraAngle } from './engines/cropPhysics.js';
import { createFallbackSampleCanvas, loadAllSamplePhotos } from './engines/samplePhotos.js';
import { createStage3D } from './engines/stage3D.js';
import { submitIntake } from './services/submissionService.js';
import {
  getLamp2Stage,
  getUploadedPhotoCount,
  intakeStore,
} from './state/intakeStore.js';
import { renderHeaderBar } from './ui/headerBar.js';
import { renderSellerQuickLinks } from './ui/sellerQuickLinks.js';
import { renderStepFinal, updateStepFinalProgress } from './ui/stepFinal.js';
import { createStepPhotoController } from './ui/stepPhoto.js';
import { renderStepStyle } from './ui/stepStyle.js';
import { clearSpotlightBanners } from './ui/spotlight.js';
import { validateContactValue } from './utils/contactValidation.js';

const headerRoot = document.getElementById('header-root');
const stageHost = document.getElementById('stage-canvas-host');
const sampleBadgeEl = document.getElementById('stage-sample-badge');
const orbitHintEl = document.getElementById('stage-orbit-hint');
const stageCtaBtn = document.getElementById('stage-cta-btn');
const stageCtaLabel = document.getElementById('stage-cta-label');
const reminderRoot = document.getElementById('reminder-root');
const step1Root = document.getElementById('step-1-root');
const step2Root = document.getElementById('step-2-root');
const step3Root = document.getElementById('step-3-root');
const sellerRoot = document.getElementById('seller-root');
const fileInput = document.getElementById('hidden-photo-input');

let pendingUploadSlot = 0;

function escapeHtml(text) {
  return String(text ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function decodeUploadedFile(file) {
  return new Promise((resolve, reject) => {
    const objectUrl = URL.createObjectURL(file);
    const img = new Image();
    img.decoding = 'async';
    img.onload = () => {
      if (img.naturalWidth > 0 && img.naturalHeight > 0) {
        resolve({
          image: img,
          objectUrl,
          naturalWidth: img.naturalWidth,
          naturalHeight: img.naturalHeight,
          filename: file.name || 'photo.jpg',
          file,
        });
      } else {
        URL.revokeObjectURL(objectUrl);
        reject(new Error('Could not read photo dimensions. Please choose another image.'));
      }
    };
    img.onerror = () => {
      URL.revokeObjectURL(objectUrl);
      reject(new Error('That file could not be opened as a photo. Try a JPG or PNG image.'));
    };
    img.src = objectUrl;
  });
}

function openFilePickerForSlot(slotIdx) {
  pendingUploadSlot = slotIdx === 1 && intakeStore.getState().productId === 'lamp-2' ? 1 : 0;
  if (!fileInput) return;
  fileInput.value = '';
  fileInput.click();
}

function updateStageOverlay(state) {
  const uploadedCount = getUploadedPhotoCount(state);
  sampleBadgeEl?.classList.toggle('is-hidden', uploadedCount > 0);
  orbitHintEl?.classList.toggle('is-faded', Boolean(state.hasSpun3D));

  if (!stageCtaLabel) return;
  if (state.productId === 'lamp-2') {
    const stage = getLamp2Stage(state);
    if (stage === 'A') stageCtaLabel.textContent = 'Add Photo 1 (1 of 2)';
    else if (stage === 'B' || stage === 'C') stageCtaLabel.textContent = 'Add Photo 2 (Required)';
    else stageCtaLabel.textContent = `Change Photo ${state.activeSlot + 1}`;
  } else {
    stageCtaLabel.textContent = state.slots[0].isSample ? 'Try Your Photo' : 'Change Photo';
  }
}

function renderReminder(state) {
  if (!reminderRoot) return;
  if (!state.reminderMessage) {
    reminderRoot.innerHTML = '';
    return;
  }
  reminderRoot.innerHTML = `
    <div class="reminder-banner" role="alert">
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
        <circle cx="12" cy="12" r="10"/>
        <line x1="12" y1="8" x2="12" y2="12"/>
        <line x1="12" y1="16" x2="12.01" y2="16"/>
      </svg>
      <span>${escapeHtml(state.reminderMessage)}</span>
      <button type="button" class="reminder-close" aria-label="Dismiss message">×</button>
    </div>
  `;
  reminderRoot.querySelector('.reminder-close')?.addEventListener('click', () => {
    intakeStore.clearReminder();
  });
}

// Mount static studio header
renderHeaderBar(headerRoot);

// Mount Step 2 stateful controller before stage3D so font-ready callbacks never hit TDZ
const stepPhotoCtrl = createStepPhotoController(step2Root, {
  onToggleStep: () => intakeStore.setActiveStep(2),
  onRequestUpload: (slotIdx) => openFilePickerForSlot(slotIdx),
  onResetCrop: (slotIdx) => intakeStore.resetSlotCrop(slotIdx),
  onSetOrientation: (ori) => intakeStore.setOrientation(ori, true),
  onSelectSlot: (slotIdx) => intakeStore.setActiveSlot(slotIdx, { swingCamera: true }),
  onProceedToPhoto2: () => intakeStore.proceedToPhoto2Prompt(),
  onSwitchToLamp1: () => intakeStore.setProduct('lamp-1', { openStep: 2 }),
  onSetCyl2Mode: (mode) => intakeStore.setCyl2Mode(mode),
  onSelectRearWall: (mode) => intakeStore.setRearWallChoice(mode),
  onUpdateCaption: (patch) => intakeStore.setCaption(patch),
  onCaptionFontLoaded: () => {
    const s = intakeStore.getState();
    stage3D.updateFromState(s);
    if (s.activeStep === 2) stepPhotoCtrl.updateLiveMetrics(s);
  },
  onCropChange: (slotIdx, crop) => intakeStore.setSlotCrop(slotIdx, crop),
  onSlotAngleChange: (slotIdx, deg, meta) => intakeStore.setSlotAngle(slotIdx, deg, meta),
  onContinue: () => intakeStore.setActiveStep(3),
});

// Mount locked-4000K Three.js 3D stage (auto-falls back to 2D if WebGL unavailable)
let stage3D;
try {
  stage3D = stageHost
    ? createStage3D(stageHost, {
        onFirstOrbit: () => intakeStore.markSpun3D(),
        onFontsReady: () => {
          const s = intakeStore.getState();
          if (s.activeStep === 2) stepPhotoCtrl?.updateLiveMetrics(s);
        },
      })
    : null;
} catch (err) {
  console.error('[main] Failed to initialize 3D stage:', err);
  stage3D = null;
}
if (!stage3D) {
  stage3D = {
    isWebGL: false,
    updateFromState() {},
    swingCameraTo() {},
    resetCameraForProduct() {},
    applyStudioDisplayConfig() {},
    refreshDisplayConfig() {},
    dispose() {},
  };
}

// Seed synchronous procedural sample canvases for instant zero-flash first paint
intakeStore.setSampleAsset(0, {
  image: createFallbackSampleCanvas(0),
  naturalWidth: 1200,
  naturalHeight: 1500,
  filename: 'sample-1.jpg',
});
intakeStore.setSampleAsset(1, {
  image: createFallbackSampleCanvas(1),
  naturalWidth: 1200,
  naturalHeight: 1500,
  filename: 'sample-2.jpg',
});

async function handleSubmit() {
  const cur = intakeStore.getState();
  if (cur.submitting) return;

  // Hard guard before any photo chunk upload or Firestore write begins
  const firstName = String(cur.customer?.firstName || '').trim();
  if (!firstName) {
    intakeStore.setSubmitError('Please enter your first name.');
    return;
  }
  const contactCheck = validateContactValue(cur.customer?.contactChannel, cur.customer?.contactValue);
  if (!contactCheck.valid) {
    intakeStore.setSubmitError(contactCheck.message);
    return;
  }
  if (
    firstName !== cur.customer?.firstName ||
    contactCheck.normalized !== cur.customer?.contactValue
  ) {
    intakeStore.updateCustomer({
      firstName,
      contactValue: contactCheck.normalized,
    });
  }

  intakeStore.setSubmitting(true, 0, 'Preparing your photo...');
  try {
    const result = await submitIntake(intakeStore.getState(), {
      onProgress: ({ percent, label }) => intakeStore.setSubmitting(true, percent, label),
    });
    intakeStore.markSubmitted(result);
  } catch (err) {
    intakeStore.setSubmitError(
      err?.message ||
        'Your connection hiccupped — your photo and framing are safe. Tap below to try sending again.'
    );
  }
}

function handleCalibrationUpdated(config) {
  try {
    stage3D.applyStudioDisplayConfig(config);
    const currentState = intakeStore.getState();
    if (currentState.activeStep === 2) {
      stepPhotoCtrl.updateLiveMetrics(currentState);
    }
    renderSellerQuickLinks(sellerRoot, { onCalibrationUpdated: handleCalibrationUpdated });
  } catch (err) {
    console.error('[main] Calibration update failed:', err);
  }
}

function renderStep3(state) {
  renderStepFinal(step3Root, state, {
    onToggleStep: () => intakeStore.setActiveStep(3),
    onAdjustPhotos: () => intakeStore.setActiveStep(2),
    onUpdateCustomer: (patch) => intakeStore.updateCustomer(patch),
    onSubmit: handleSubmit,
    onEditOrder: () => intakeStore.editSubmittedOrder(),
    onStartAnother: () => intakeStore.startAnotherKeepsake(),
  });
}

function renderAllSteps(state, { showTopReminder = true } = {}) {
  if (showTopReminder) {
    renderReminder(state);
  } else if (reminderRoot) {
    reminderRoot.innerHTML = '';
  }

  renderStepStyle(step1Root, state, {
    onToggleStep: () => intakeStore.setActiveStep(1),
    onSelectProduct: (id) => intakeStore.setProduct(id),
    onContinue: () => intakeStore.setActiveStep(2, { spotlightMissing: true }),
  });

  stepPhotoCtrl.render(state);
  renderStep3(state);

  try {
    renderSellerQuickLinks(sellerRoot, { onCalibrationUpdated: handleCalibrationUpdated });
  } catch (err) {
    console.error('[main] Seller quick-links render failed:', err);
  }
  updateStageOverlay(state);
}

// Single floating white pill CTA on the 3D stage
stageCtaBtn?.addEventListener('click', () => {
  const state = intakeStore.getState();
  if (state.submitted) {
    intakeStore.editSubmittedOrder();
  }
  if (state.productId === 'lamp-2') {
    const stage = getLamp2Stage(state);
    if (stage === 'A') {
      openFilePickerForSlot(0);
    } else if (stage === 'B') {
      intakeStore.proceedToPhoto2Prompt();
      openFilePickerForSlot(1);
    } else if (stage === 'C') {
      openFilePickerForSlot(!state.slots[0].isSample ? 1 : 0);
    } else {
      openFilePickerForSlot(state.activeSlot);
    }
  } else {
    openFilePickerForSlot(0);
  }
});

fileInput?.addEventListener('change', async () => {
  const file = fileInput.files?.[0];
  if (!file) return;
  try {
    const decoded = await decodeUploadedFile(file);
    intakeStore.setUploadedPhoto(pendingUploadSlot, decoded);
  } catch (err) {
    window.alert(err?.message || 'Could not open that photo. Please try a JPG or PNG file.');
  }
});

// Fine-grained reactive updates keeping 60fps dragging free of DOM teardown
let pendingAngleRaf = 0;
let pendingAngleState = null;
let pendingAngleDeg = null;

function flushAngle3DSync() {
  pendingAngleRaf = 0;
  if (!pendingAngleState) return;
  const st = pendingAngleState;
  const deg = pendingAngleDeg;
  pendingAngleState = null;
  pendingAngleDeg = null;
  stage3D.updateFromState(st);
  if (Number.isFinite(deg)) {
    stage3D.swingCameraTo(deg);
  }
}

intakeStore.subscribe((state, changeType, detail) => {
  if (changeType === 'orbit') {
    updateStageOverlay(state);
    return;
  }

  if (changeType === 'crop') {
    stage3D.updateFromState(state);
    stepPhotoCtrl.updateLiveMetrics(state);
    return;
  }

  if (changeType === 'crop-reset') {
    stage3D.updateFromState(state);
    stepPhotoCtrl.updateLiveMetrics(state);
    return;
  }

  if (changeType === 'angle') {
    stepPhotoCtrl.updateAngleUI(state);
    pendingAngleState = state;
    pendingAngleDeg = detail?.angleDeg;
    if (detail?.isDragging) {
      if (!pendingAngleRaf) {
        pendingAngleRaf = requestAnimationFrame(flushAngle3DSync);
      }
    } else {
      if (pendingAngleRaf) {
        cancelAnimationFrame(pendingAngleRaf);
        pendingAngleRaf = 0;
      }
      flushAngle3DSync();
    }
    return;
  }

  if (changeType === 'sample') {
    stage3D.updateFromState(state);
    if (state.activeStep === 2) stepPhotoCtrl.updateLiveMetrics(state);
    return;
  }

  if (changeType === 'rear-wall') {
    stage3D.updateFromState(state);
    clearSpotlightBanners(document.getElementById('options-scroll') || document);
    stepPhotoCtrl.syncRearWall(state);
    renderStep3(state);
    renderReminder(state);
    if (detail?.swingCamera) {
      const { thetaDeg, phiDeg } = getRearWallCameraAngle(state, getStudioDisplayConfig());
      stage3D.swingCameraTo(thetaDeg, phiDeg);
    }
    return;
  }

  if (changeType === 'caption-toggle') {
    stage3D.updateFromState(state);
    stepPhotoCtrl.syncCaption(state, { focusInput: Boolean(detail?.enabled) });
    stepPhotoCtrl.updateLiveMetrics(state);
    renderStep3(state);
    return;
  }

  if (changeType === 'caption') {
    stage3D.updateFromState(state);
    stepPhotoCtrl.syncCaption(state, { focusInput: false });
    stepPhotoCtrl.updateLiveMetrics(state);
    return;
  }

  if (changeType === 'customer') {
    if (detail?.keys?.includes('contactChannel')) {
      renderStep3(state);
    }
    return;
  }

  if (changeType === 'submit-progress') {
    updateStepFinalProgress(step3Root, state);
    return;
  }

  if (changeType === 'reminder') {
    const targetKind = detail?.target || 'photo-1';
    if (detail?.swingCamera && state.productId === 'lamp-2') {
      stage3D.swingCameraTo(state.slots[1].angleDeg, 80);
    }
    if (stepPhotoCtrl.hasMountedTarget(targetKind)) {
      if (reminderRoot) reminderRoot.innerHTML = '';
      stepPhotoCtrl.spotlightTarget(targetKind, detail?.message || state.reminderMessage);
    } else {
      stage3D.updateFromState(state);
      renderAllSteps(state, { showTopReminder: false });
      requestAnimationFrame(() => {
        const hit = stepPhotoCtrl.spotlightTarget(targetKind, detail?.message || state.reminderMessage);
        if (!hit) {
          renderReminder(state);
          document.getElementById('options-scroll')?.scrollTo({ top: 0, behavior: 'smooth' });
        }
      });
    }
    return;
  }

  // Structural transitions (step, product, photo, slot, placement, orientation, submitted, reset)
  stage3D.updateFromState(state);
  renderAllSteps(state);

  if (changeType === 'step' && detail?.spotlightUpload1) {
    requestAnimationFrame(() => {
      stepPhotoCtrl.spotlightTarget('photo-1');
    });
  } else if (changeType === 'product' && detail?.changed) {
    if (state.productId === 'lamp-2' && state.cyl2Mode === 'front') {
      stage3D.swingCameraTo(0, 80);
    } else if (state.productId === 'lamp-1') {
      stage3D.swingCameraTo(0, 80);
    }
  } else if (changeType === 'photo' && detail?.swingCamera && state.productId === 'lamp-2') {
    stage3D.swingCameraTo(state.slots[detail.slotIdx].angleDeg, 80);
  } else if (changeType === 'slot') {
    if (detail?.swingCamera && state.productId === 'lamp-2') {
      stage3D.swingCameraTo(state.slots[detail.slotIdx].angleDeg, 80);
    }
    if (detail?.enteredStageC) {
      requestAnimationFrame(() => {
        stepPhotoCtrl.spotlightTarget('photo-2');
      });
    }
  } else if (changeType === 'placement' && detail?.swingCamera && state.productId === 'lamp-2') {
    if (detail.mode === 'front' || detail.mode === 'opposite') {
      stage3D.swingCameraTo(0, 80);
    }
  } else if (changeType === 'reset') {
    stage3D.resetCameraForProduct(state.productId, state.orientation);
  }
});

// Initial paint — render steps even if 3D stage encounters an unexpected error
const initialState = intakeStore.getState();
try {
  stage3D.updateFromState(initialState);
} catch (err) {
  console.error('[main] Initial 3D paint failed:', err);
}
renderAllSteps(initialState);

// Asynchronously swap in photorealistic public/samples/sample-1.jpg & sample-2.jpg
loadAllSamplePhotos((slotIdx, asset) => {
  intakeStore.setSampleAsset(slotIdx, asset);
});

// Non-blocking live calibration sync from `studio_display_config/active`
Promise.resolve(hydrateStudioDisplayConfig(db, handleCalibrationUpdated)).catch(() => {});
