import './styles.css';
import { db } from './config/firebaseConfig.js';
import { hydrateStudioDisplayConfig } from './config/studioDisplayConfig.js';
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

// Mount locked-4000K Three.js 3D stage (auto-falls back to 2D if WebGL unavailable)
const stage3D = createStage3D(stageHost, {
  onFirstOrbit: () => intakeStore.markSpun3D(),
});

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

// Mount Step 2 stateful controller
const stepPhotoCtrl = createStepPhotoController(step2Root, {
  onToggleStep: () => intakeStore.setActiveStep(2),
  onRequestUpload: (slotIdx) => openFilePickerForSlot(slotIdx),
  onResetCrop: (slotIdx) => intakeStore.resetSlotCrop(slotIdx),
  onSetOrientation: (ori) => intakeStore.setOrientation(ori, true),
  onSelectSlot: (slotIdx) => intakeStore.setActiveSlot(slotIdx, { swingCamera: true }),
  onDialFocusSlot: (slotIdx) => {
    if (intakeStore.getState().activeSlot !== slotIdx) {
      intakeStore.setActiveSlot(slotIdx, { swingCamera: false });
    }
  },
  onProceedToPhoto2: () => intakeStore.proceedToPhoto2Prompt(),
  onSwitchToLamp1: () => intakeStore.setProduct('lamp-1', { openStep: 2 }),
  onSetCyl2Mode: (mode) => intakeStore.setCyl2Mode(mode),
  onCropChange: (slotIdx, crop) => intakeStore.setSlotCrop(slotIdx, crop),
  onSlotAngleChange: (slotIdx, deg) => intakeStore.setSlotAngle(slotIdx, deg),
  onContinue: () => intakeStore.setActiveStep(3),
});

async function handleSubmit() {
  const cur = intakeStore.getState();
  if (cur.submitting) return;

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
  stage3D.applyStudioDisplayConfig(config);
  const currentState = intakeStore.getState();
  if (currentState.activeStep === 2) {
    stepPhotoCtrl.updateLiveMetrics(currentState);
  }
  renderSellerQuickLinks(sellerRoot, { onCalibrationUpdated: handleCalibrationUpdated });
}

function renderAllSteps(state) {
  renderReminder(state);

  renderStepStyle(step1Root, state, {
    onToggleStep: () => intakeStore.setActiveStep(1),
    onSelectProduct: (id) => intakeStore.setProduct(id),
    onContinue: () => intakeStore.setActiveStep(2),
  });

  stepPhotoCtrl.render(state);

  renderStepFinal(step3Root, state, {
    onToggleStep: () => intakeStore.setActiveStep(3),
    onAdjustPhotos: () => intakeStore.setActiveStep(2),
    onUpdateCustomer: (patch) => intakeStore.updateCustomer(patch),
    onSubmit: handleSubmit,
    onEditOrder: () => intakeStore.editSubmittedOrder(),
    onStartAnother: () => intakeStore.startAnotherKeepsake(),
  });

  renderSellerQuickLinks(sellerRoot, { onCalibrationUpdated: handleCalibrationUpdated });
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
    stage3D.updateFromState(state);
    stage3D.swingCameraTo(detail.angleDeg);
    stepPhotoCtrl.updateLiveMetrics(state);
    return;
  }

  if (changeType === 'sample') {
    stage3D.updateFromState(state);
    if (state.activeStep === 2) stepPhotoCtrl.updateLiveMetrics(state);
    return;
  }

  if (changeType === 'customer') {
    if (detail?.keys?.includes('contactChannel')) {
      renderStepFinal(step3Root, state, {
        onToggleStep: () => intakeStore.setActiveStep(3),
        onAdjustPhotos: () => intakeStore.setActiveStep(2),
        onUpdateCustomer: (patch) => intakeStore.updateCustomer(patch),
        onSubmit: handleSubmit,
        onEditOrder: () => intakeStore.editSubmittedOrder(),
        onStartAnother: () => intakeStore.startAnotherKeepsake(),
      });
    }
    return;
  }

  if (changeType === 'submit-progress') {
    updateStepFinalProgress(step3Root, state);
    return;
  }

  // Structural transitions (step, product, photo, slot, placement, orientation, reminder, submitted, reset)
  stage3D.updateFromState(state);
  renderAllSteps(state);

  if (changeType === 'product' && detail?.changed) {
    if (state.productId === 'lamp-2' && state.cyl2Mode === 'front') {
      stage3D.swingCameraTo(0, 80);
    } else if (state.productId === 'lamp-1') {
      stage3D.swingCameraTo(0, 80);
    }
  } else if (changeType === 'photo' && detail?.swingCamera && state.productId === 'lamp-2') {
    stage3D.swingCameraTo(state.slots[detail.slotIdx].angleDeg, 80);
  } else if (changeType === 'slot' && detail?.swingCamera && state.productId === 'lamp-2') {
    stage3D.swingCameraTo(state.slots[detail.slotIdx].angleDeg, 80);
  } else if (changeType === 'placement' && detail?.swingCamera && state.productId === 'lamp-2') {
    if (detail.mode === 'front') {
      stage3D.swingCameraTo(0, 80);
    } else if (detail.mode === 'opposite') {
      stage3D.swingCameraTo(state.slots[state.activeSlot].angleDeg, 80);
    }
  } else if (changeType === 'reminder') {
    if (detail?.swingCamera && state.productId === 'lamp-2') {
      stage3D.swingCameraTo(state.slots[1].angleDeg, 80);
    }
    requestAnimationFrame(() => {
      document.getElementById('options-scroll')?.scrollTo({ top: 0, behavior: 'smooth' });
      stepPhotoCtrl.pulseUploadCta({ scroll: false });
    });
  } else if (changeType === 'reset') {
    stage3D.resetCameraForProduct(state.productId, state.orientation);
  }
});

// Initial paint
const initialState = intakeStore.getState();
stage3D.updateFromState(initialState);
renderAllSteps(initialState);

// Asynchronously swap in photorealistic public/samples/sample-1.jpg & sample-2.jpg
loadAllSamplePhotos((slotIdx, asset) => {
  intakeStore.setSampleAsset(slotIdx, asset);
});

// Non-blocking live calibration sync from `studio_display_config/active`
hydrateStudioDisplayConfig(db, handleCalibrationUpdated);
