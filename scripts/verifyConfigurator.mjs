import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as THREE from 'three';

import { brandConfig, buildMessengerFollowUp } from '../src/config/brandConfig.js';
import {
  FIREBASE_HOSTING_SITE_ID,
  FIREBASE_HOSTING_TARGET,
  FIREBASE_HOSTING_URL,
  db as exportedDb,
  firebaseApp,
  firebaseConfig,
  isFirebaseConfigured,
} from '../src/config/firebaseConfig.js';
import { productCatalog } from '../src/config/productCatalog.js';
import {
  STUDIO_DISPLAY_CONFIG_COLLECTION,
  STUDIO_DISPLAY_CONFIG_DOC,
  STUDIO_DISPLAY_CONFIG_SCHEMA_VERSION,
  STUDIO_DISPLAY_CONFIG_STORAGE_KEY,
  clearCachedStudioDisplayConfig,
  defaultStudioDisplayConfig,
  getStudioDisplayConfig,
  getStudioDisplaySyncMeta,
  hydrateStudioDisplayConfig,
  loadCachedStudioDisplayConfig,
  loadLiveStudioDisplayConfig,
  mergeStudioDisplayConfig,
  resolveStudioDisplayConfig,
} from '../src/config/studioDisplayConfig.js';
import {
  LUT_B,
  LUT_G,
  LUT_R,
  angleDegToCylinderU,
  applyACESFilmic,
  computeBeerLambertLinear,
  computeBeerLambertRgb,
  computeCavityGlowRgb,
  computeRearWallRgb,
  createLitTextureEngine,
  get4000KLut,
  getCylinderVerticalBandFractions,
  rebuildOpticalLut,
  resolveEffectiveCylinderConfig,
} from '../src/engines/litTextureEngine.js';
import {
  CAPTION_FONTS,
  CAPTION_FONT_IDS,
  ensureCaptionFontLoaded,
  getCaptionFontById,
} from '../src/config/captionFonts.js';
import {
  CAPTION_SPEC,
  CYL_CAPTION_HEIGHT_MM,
  FLAT_CAPTION_HEIGHT_MM,
  drawCaptionStrip,
  getLamp2CaptionArc,
  isCaptionActive,
  isCaptionReserved,
} from '../src/engines/captionRenderer.js';
import {
  LAMP1_MAX_ARC,
  LAMP1_MIN_ARC,
  aspectRatioForWrapDeg,
  clampCropToWrapRange,
  clampLamp2AngleDeg,
  computeCylinderWrapDeg,
  detectPhotoOrientation,
  enforceLamp2NonOverlapCrops,
  evaluateClarityForSlot,
  evaluateLiveClarity,
  getCylinderPrintableHeightMm,
  getEffectiveCylinderPhotoHeightMm,
  getLamp2GapDegrees,
  getLamp2MinCenterSeparationDeg,
  getLamp2RelativeOffsetDeg,
  getPlaqueAspectRatio,
  getPlaquePhotoDimensionsMm,
  getRearWallCameraAngle,
  getSlotWrapBounds,
  getSlotWrapDeg,
  shortestAngularDistanceDeg,
  stepLamp2AngleByDelta,
  wrapDegToAspect,
  wrapDeltaDeg,
} from '../src/engines/cropPhysics.js';
import { validateContactValue } from '../src/utils/contactValidation.js';
import {
  DEFAULT_CHUNK_SIZE_CHARS,
  FULL_JPEG_QUALITY,
  FULL_MAX_EDGE_PX,
  THUMB_JPEG_QUALITY,
  THUMB_MAX_EDGE_PX,
  computeConstrainedDimensions,
  computeCropPixelRect,
  preparePhotoForStaging,
  reassembleChunks,
  reassemblePhotoDataUrl,
  splitIntoChunks,
  stripDataUrlPrefix,
} from '../src/engines/photoUploadPrep.js';
import {
  INTAKE_COLLECTION,
  LOCKED_WARMTH_TONE,
  PHOTO_CHUNKS_SUBCOLLECTION,
  RECENT_SUBMISSIONS_STORAGE_KEY,
  RETRY_ERROR_MESSAGE,
  SUBMISSION_SCHEMA_VERSION,
  SUBMISSION_STATUS_NEW,
  buildSubmissionPayload,
  firebaseStagingAdapter,
  generateSubmissionId,
  getDefaultSubmissionAdapter,
  getLastLocalSubmission,
  isLiveCloudStagingActive,
  localPreviewAdapter,
  submitIntake,
} from '../src/services/submissionService.js';
import {
  createIntakeStore,
  getEffectiveRearWallMode,
  getFirstMissingRequirement,
  getLamp2Stage,
  hasAllRequiredChoices,
  hasAllRequiredPhotos,
  parseDeepLinkParams,
} from '../src/state/intakeStore.js';
import {
  buildSellerShareUrl,
  formatCalibrationReadout,
  formatCalibrationStatusLabel,
} from '../src/ui/sellerQuickLinks.js';

const ROOT_DIR = join(dirname(fileURLToPath(import.meta.url)), '..');

function createMemoryStorage() {
  const map = new Map();
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, String(v)),
    removeItem: (k) => map.delete(k),
  };
}

function makeFakeBase64(length) {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
  const block = alphabet.repeat(1024);
  return block.repeat(Math.ceil(length / block.length)).slice(0, length);
}

function approxEqual(actual, expected, tol = 0.05, msg = '') {
  assert.ok(
    Math.abs(actual - expected) <= tol,
    `${msg} Expected ${actual} ≈ ${expected} (±${tol})`
  );
}

/**
 * Exact JavaScript mirror of `isValidIntakeSubmission()` + `isValidPhotoChunk()`
 * in `firestore.intake.rules` so every generated cloud submission is verified against
 * every single write-only Firestore rule constraint.
 */
function assertSatisfiesIntakeSubmissionRules(data, submissionId, serverTimestampSentinel) {
  assert.equal(typeof submissionId, 'string');
  assert.ok(submissionId.length >= 6 && submissionId.length <= 64, `Bad submissionId length: ${submissionId}`);
  assert.match(submissionId, /^[A-Za-z0-9_-]+$/);

  const expectedParentKeys = [
    'brand',
    'caption',
    'createdAt',
    'customer',
    'cyl2Mode',
    'isRevision',
    'notes',
    'orderRef',
    'orientation',
    'orientationAutoDetected',
    'photoSpecs',
    'productId',
    'rearWallMode',
    'schemaVersion',
    'status',
    'warmthTone',
  ];
  assert.deepEqual(Object.keys(data).sort(), expectedParentKeys, 'Parent doc keys must match firestore.intake.rules exactly');

  assert.equal(data.schemaVersion, '1.0');
  assert.equal(data.status, 'new');
  assert.equal(typeof data.orderRef, 'string');
  assert.ok(data.orderRef.length >= 6 && data.orderRef.length <= 16, `orderRef length must be 6..16: ${data.orderRef}`);
  assert.match(data.orderRef, /^KK-[A-Za-z0-9-]+$/);
  assert.equal(typeof data.isRevision, 'boolean');
  assert.equal(data.createdAt, serverTimestampSentinel, 'createdAt must be serverTimestamp() == request.time');
  assert.equal(data.brand, 'Krause Kreations');
  assert.ok(['lamp-1', 'lamp-2', 'frame-1'].includes(data.productId));
  assert.ok(['portrait', 'landscape'].includes(data.orientation));
  assert.equal(typeof data.orientationAutoDetected, 'boolean');
  assert.equal(data.warmthTone, '4000K');
  assert.ok(data.cyl2Mode === null || ['front', 'opposite', 'custom'].includes(data.cyl2Mode));
  if (data.productId === 'frame-1') {
    assert.equal(data.rearWallMode, null, 'frame-1 rearWallMode must be null');
  } else {
    assert.ok(['diffused', 'solid'].includes(data.rearWallMode), `cylinder rearWallMode invalid: ${data.rearWallMode}`);
  }
  assert.deepEqual(Object.keys(data.caption).sort(), ['enabled', 'fontId', 'stripHeightMm', 'style', 'text']);
  assert.equal(typeof data.caption.enabled, 'boolean');
  assert.equal(typeof data.caption.text, 'string');
  assert.ok(data.caption.text.length <= 35);
  assert.ok(CAPTION_FONT_IDS.includes(data.caption.fontId), `Invalid caption.fontId: ${data.caption.fontId}`);
  assert.ok(['light-band', 'dark-band'].includes(data.caption.style));
  assert.equal(typeof data.caption.stripHeightMm, 'number');
  assert.ok(data.caption.stripHeightMm >= 0 && data.caption.stripHeightMm <= 30);
  assert.equal(typeof data.notes, 'string');
  assert.ok(data.notes.length <= 1000);

  // customer map
  assert.deepEqual(Object.keys(data.customer).sort(), ['contactChannel', 'contactValue', 'firstName']);
  assert.equal(typeof data.customer.firstName, 'string');
  assert.ok(data.customer.firstName.length >= 1 && data.customer.firstName.length <= 80);
  assert.ok(['messenger', 'email', 'sms'].includes(data.customer.contactChannel));
  assert.equal(typeof data.customer.contactValue, 'string');
  assert.ok(data.customer.contactValue.length >= 1 && data.customer.contactValue.length <= 160);

  // photoSpecs list
  assert.ok(Array.isArray(data.photoSpecs));
  assert.ok(data.photoSpecs.length >= 1 && data.photoSpecs.length <= 2);

  const expectedSpecKeys = [
    'angleDeg',
    'chunkCount',
    'clarityLevel',
    'crop',
    'filename',
    'naturalHeight',
    'naturalWidth',
    'preparedHeight',
    'preparedWidth',
    'slotIndex',
    'slotLabel',
    'thumbnailDataUrl',
    'wrapDeg',
  ];

  for (const spec of data.photoSpecs) {
    assert.deepEqual(Object.keys(spec).sort(), expectedSpecKeys, 'photoSpec keys must match firestore.intake.rules exactly');
    assert.ok(spec.slotIndex === 0 || spec.slotIndex === 1);
    assert.equal(typeof spec.slotLabel, 'string');
    assert.ok(spec.slotLabel.length >= 1 && spec.slotLabel.length <= 60);
    assert.equal(typeof spec.filename, 'string');
    assert.ok(spec.filename.length >= 1 && spec.filename.length <= 160);
    assert.ok(Number.isInteger(spec.naturalWidth) && spec.naturalWidth >= 1 && spec.naturalWidth <= 30000);
    assert.ok(Number.isInteger(spec.naturalHeight) && spec.naturalHeight >= 1 && spec.naturalHeight <= 30000);
    assert.ok(Number.isInteger(spec.preparedWidth) && spec.preparedWidth >= 1 && spec.preparedWidth <= 2400);
    assert.ok(Number.isInteger(spec.preparedHeight) && spec.preparedHeight >= 1 && spec.preparedHeight <= 2400);
    assert.deepEqual(Object.keys(spec.crop).sort(), ['h', 'w', 'x', 'y']);
    assert.ok(spec.crop.x >= 0 && spec.crop.x <= 1);
    assert.ok(spec.crop.y >= 0 && spec.crop.y <= 1);
    assert.ok(spec.crop.w > 0 && spec.crop.w <= 1);
    assert.ok(spec.crop.h > 0 && spec.crop.h <= 1);
    assert.ok(spec.wrapDeg === null || (typeof spec.wrapDeg === 'number' && spec.wrapDeg >= 0 && spec.wrapDeg <= 360));
    assert.ok(typeof spec.angleDeg === 'number' && spec.angleDeg >= -180 && spec.angleDeg <= 180);
    assert.ok(['great', 'good', 'low'].includes(spec.clarityLevel));
    assert.equal(typeof spec.thumbnailDataUrl, 'string');
    assert.ok(spec.thumbnailDataUrl.length <= 120000);
    assert.ok(
      spec.thumbnailDataUrl.length === 0 ||
        (spec.thumbnailDataUrl.length > 23 && spec.thumbnailDataUrl.startsWith('data:image/jpeg;base64,'))
    );
    assert.ok(Number.isInteger(spec.chunkCount) && spec.chunkCount >= 1 && spec.chunkCount <= 40);
  }
}

function assertSatisfiesPhotoChunkRules(data, submissionId, chunkId) {
  assert.ok(submissionId.length >= 6 && submissionId.length <= 64);
  assert.deepEqual(Object.keys(data).sort(), ['chunkIndex', 'data', 'slotIndex']);
  assert.ok(data.slotIndex === 0 || data.slotIndex === 1);
  assert.ok(Number.isInteger(data.chunkIndex) && data.chunkIndex >= 0 && data.chunkIndex < 40);
  assert.equal(chunkId, `${data.slotIndex}_${data.chunkIndex}`);
  assert.equal(typeof data.data, 'string');
  assert.ok(data.data.length > 0 && data.data.length <= 700000);
}

function testStudioConfigAndBrand() {
  assert.equal(brandConfig.studioName, 'Krause Kreations');
  assert.ok(brandConfig.subtitle.includes('Calgary, AB'));
  assert.equal(brandConfig.orderPrefix, 'KK-');
  assert.equal(
    buildMessengerFollowUp('KK-7M2Q'),
    'Hi! Just sent my photo — Ref #KK-7M2Q'
  );

  assert.equal(STUDIO_DISPLAY_CONFIG_COLLECTION, 'studio_display_config');
  assert.equal(STUDIO_DISPLAY_CONFIG_DOC, 'active');

  const cfg = defaultStudioDisplayConfig;
  assert.equal(cfg.lighting.kelvin, 4000);
  assert.equal(cfg.lighting.emissiveIntensity, 3.25);
  assert.equal(cfg.optics.absorptionCoeff, 1.62);
  assert.equal(cfg.optics.toneMappingExposure, 1.04);
  assert.equal(cfg.optics.scatterWarmth, 0.42);
  assert.equal(cfg.optics.ambientLift, 0.01);
  assert.equal(cfg.optics.backlightHex, '#FFF1D8');
  assert.equal(cfg.optics.filamentHex, '#EBE8E3');
  assert.equal(cfg.cylinder.rearWallThicknessMm, 2.4);
  assert.equal(cfg.dimensions.cylinder.diameterMm, 90);
  assert.equal(cfg.dimensions.cylinder.heightMm, 140);
  assert.equal(cfg.cylinder.topRimHeightMm, 2.5);
  assert.equal(cfg.cylinder.bottomSkirtHeightMm, 5.03);
  assert.equal(cfg.cylinder.bottomSkirtMm, 5.03);
  assert.equal(cfg.cylinder.printableHeightMm, 132.47);
  assert.equal(cfg.cylinder.minDeadSpaceDeg, 0);
  assert.equal(cfg.cylinder.maxDeadSpaceDeg, 300);
  assert.equal(cfg.dimensions.cylinder.printableHeightMm, 132.47);
  assert.equal(cfg.dimensions.plaque.portrait.widthMm, 108);
  assert.equal(cfg.dimensions.plaque.portrait.heightMm, 144);
  assert.equal(cfg.dimensions.plaque.landscape.widthMm, 144);
  assert.equal(cfg.dimensions.plaque.landscape.heightMm, 108);
  assert.equal(cfg.flatFrame.hasProtrudingFeet, false);
  assert.equal(cfg.flatFrame.bezelWidthMm, 13);
  assert.equal(cfg.flatFrame.plateOverlapMm, 2);
  assert.equal(cfg.flatFrame.depthMm, 30);
  assert.equal(cfg.flatFrame.frontRecessDepthMm, 1);
  assert.equal(cfg.flatFrame.rearPanelDepthMm, 6.5);
  assert.equal(cfg.flatFrame.outerCornerRadiusMm, 2);
  assert.equal(cfg.flatFrame.frontOuterChamferMm, 1);
  assert.equal(cfg.flatFrame.innerLipBevelMm, 0.5);
  assert.equal(cfg.flatFrame.frameColorHex, '#22252B');
  assert.equal(cfg.flatFrame.frameRoughness, 0.54);
  assert.equal(cfg.flatFrame.frameMetalness, 0.06);
  assert.equal(cfg.flatFrame.frameEmissiveIntensity, 0);
  assert.equal(cfg.flatFrame.rearPanelColorHex, '#1A1C21');
  assert.equal(cfg.wrapLimits.lamp1.minDeg, 60);
  assert.equal(cfg.wrapLimits.lamp1.maxDeg, 360);
  assert.equal(LAMP1_MIN_ARC, 60);
  assert.equal(LAMP1_MAX_ARC, 360);
  assert.equal(cfg.wrapLimits.lamp2.minDeg, 50);
  assert.equal(cfg.wrapLimits.lamp2.maxDeg, 155);
  assert.equal(cfg.wrapLimits.lamp2.dividerGapDeg, 8);

  // Verify Phase 2/3 remote config merge guard (nested & flat) + restore default
  mergeStudioDisplayConfig({
    lighting: { emissiveIntensity: 3.5 },
    flatFrame: { bezelWidthMm: 15, depthMm: 34, frameColorHex: '#1e2127' },
  });
  assert.equal(getStudioDisplayConfig().lighting.emissiveIntensity, 3.5);
  assert.equal(getStudioDisplayConfig().flatFrame.bezelWidthMm, 15);
  assert.equal(getStudioDisplayConfig().flatFrame.depthMm, 34);
  assert.equal(getStudioDisplayConfig().flatFrame.frameColorHex, '#1E2127');

  mergeStudioDisplayConfig({ lighting: { emissiveIntensity: 99 }, frameBorderRatio: 0.9 }); // rejected out-of-range
  assert.equal(getStudioDisplayConfig().lighting.emissiveIntensity, 3.25);
  assert.equal(getStudioDisplayConfig().flatFrame.bezelWidthMm, 13);
  mergeStudioDisplayConfig(null);

  assert.deepEqual(
    productCatalog.map((p) => p.id),
    ['lamp-1', 'lamp-2', 'frame-1']
  );
  assert.equal(productCatalog[0].name, 'Glowing Photo Lamp · 1 Photo');
  assert.equal(productCatalog[1].name, 'Glowing Photo Lamp · 2 Photos — Requires 2 photos');
  assert.equal(productCatalog[2].name, 'Framed Light Plaque · Portrait / Landscape');
}

async function testLiveDisplayConfigHydration() {
  // Missing db returns silently without throwing
  const noDb = await hydrateStudioDisplayConfig(null);
  assert.equal(noDb.updated, false);

  // Missing remote doc leaves local defaults untouched
  let queriedPath = null;
  const missing = await hydrateStudioDisplayConfig(null, {
    readDoc: async (segments) => {
      queriedPath = segments.join('/');
      return null;
    },
  });
  assert.equal(queriedPath, 'studio_display_config/active');
  assert.equal(missing.updated, false);

  // Valid remote doc merges overrides & invokes onUpdated
  let callbackCount = 0;
  const hydrated = await hydrateStudioDisplayConfig(null, {
    readDoc: async () => ({
      emissiveIntensity: 1.05,
      frameBorderRatio: 0.11,
      toneCurveStops: [
        [0, 20, 16, 12],
        [1, 255, 252, 246],
      ],
    }),
    onUpdated: () => {
      callbackCount += 1;
    },
  });
  assert.equal(hydrated.updated, true);
  assert.equal(callbackCount, 1);
  assert.equal(getStudioDisplayConfig().lighting.emissiveIntensity, 1.05);
  approxEqual(getStudioDisplayConfig().dimensions.plaque.steppedFrameRatios.outerBorder, 0.11, 0.001);

  // Permission-denied / offline error is swallowed silently
  const failed = await hydrateStudioDisplayConfig(null, {
    readDoc: async () => {
      const err = new Error('permission-denied');
      err.code = 'permission-denied';
      throw err;
    },
  });
  assert.equal(failed.updated, false);

  // Backwards-compatible wrapper respects enabled: false
  let called = false;
  await loadLiveStudioDisplayConfig({
    enabled: false,
    readDoc: async () => {
      called = true;
      return null;
    },
  });
  assert.equal(called, false);

  // Restore defaults for downstream checks
  mergeStudioDisplayConfig(null);
}

function assertMonotonicValidLut(lutResult, label, { allowFlat = false } = {}) {
  assert.equal(lutResult.r.length, 256, `${label}: LUT_R must have 256 entries`);
  assert.equal(lutResult.g.length, 256, `${label}: LUT_G must have 256 entries`);
  assert.equal(lutResult.b.length, 256, `${label}: LUT_B must have 256 entries`);
  assert.equal(lutResult.rgb.length, 768, `${label}: interleaved LUT must have 768 entries`);

  for (let i = 0; i < 256; i += 1) {
    for (const [chName, arr] of [
      ['R', lutResult.r],
      ['G', lutResult.g],
      ['B', lutResult.b],
    ]) {
      const val = arr[i];
      assert.ok(
        Number.isFinite(val) && !Number.isNaN(val) && val >= 0 && val <= 255,
        `${label}: ${chName}[${i}] out of range or NaN (${val})`
      );
      if (i > 0) {
        assert.ok(
          val >= arr[i - 1],
          `${label}: ${chName} not monotonic at index ${i} (${arr[i - 1]} -> ${val})`
        );
      }
    }
    assert.equal(lutResult.rgb[i * 3], lutResult.r[i]);
    assert.equal(lutResult.rgb[i * 3 + 1], lutResult.g[i]);
    assert.equal(lutResult.rgb[i * 3 + 2], lutResult.b[i]);
  }
  if (!allowFlat) {
    assert.ok(
      lutResult.r[255] > lutResult.r[0],
      `${label}: expected bright end (${lutResult.r[255]}) > dark end (${lutResult.r[0]})`
    );
  }
  for (const c of lutResult.rearWallRgb) {
    assert.ok(Number.isFinite(c) && !Number.isNaN(c) && c >= 0 && c <= 255);
  }
}

async function testBeerLambertOpticalLutAndCalibrationSync() {
  assert.equal(STUDIO_DISPLAY_CONFIG_SCHEMA_VERSION, '1.0');
  assert.equal(STUDIO_DISPLAY_CONFIG_STORAGE_KEY, 'kk_studio_display_config_v1');

  // 1. Default schema structure & Beer-Lambert LUT monotonicity
  mergeStudioDisplayConfig(null);
  const defCfg = getStudioDisplayConfig();
  assert.equal(defCfg.schemaVersion, '1.0');
  assert.equal(defCfg.publishedAt, null);
  assert.equal(defCfg.optics.toneCurveLut.length, 256);
  assert.equal(defCfg.optics.toneCurveLut[0], 0);
  assert.equal(defCfg.optics.toneCurveLut[255], 255);
  assert.equal(defCfg.cylinder.rearWallMode, 'diffused');
  assert.equal(getStudioDisplaySyncMeta().source, 'default');

  const defLut = rebuildOpticalLut(defCfg);
  assertMonotonicValidLut(defLut, 'default Beer-Lambert');
  assert.equal(LUT_R[0], defLut.r[0]);
  assert.equal(LUT_G[128], defLut.g[128]);
  assert.equal(LUT_B[255], defLut.b[255]);
  assert.equal(get4000KLut(defCfg)[128 * 3], defLut.r[128]);

  // 4000K warm-neutral highlight tint check (R >= G >= B) & exact Pane 02 dynamic range parity
  assert.ok(defLut.r[255] >= defLut.g[255] && defLut.g[255] >= defLut.b[255]);
  approxEqual(defLut.tMax, 0.27362, 1e-4, 'RAW T(0.8 mm) at k=1.62');
  approxEqual(defLut.tMin, 0.005606, 1e-4, 'RAW T(3.2 mm) at k=1.62');
  approxEqual(defLut.contrastRatio, 48.8, 0.15, '48.8:1 Beer-Lambert optical contrast ratio');
  // Highlights must stay luminous cream without clipping to flat 255 white; midtones keep warm tonal depth
  assert.ok(defLut.r[255] >= 210 && defLut.r[255] <= 240, `Highlight R should not clip flat white: ${defLut.r[255]}`);
  assert.ok(defLut.r[128] >= 88 && defLut.r[128] <= 125, `Midtone R should stay sculpted: ${defLut.r[128]}`);
  assert.ok(defLut.r[0] >= 18 && defLut.r[0] <= 40, `Shadow R should keep velvety floor: ${defLut.r[0]}`);
  // ACESFilmic helper & linear radiance sanity check
  const peakLin = computeBeerLambertLinear(0.8, defCfg.optics);
  approxEqual(peakLin[0], 0.895, 0.01, 'Peak highlight linear R');
  const peakAces = applyACESFilmic(peakLin[0], peakLin[1], peakLin[2], 1.04);
  assert.ok(peakAces[0] > 0.65 && peakAces[0] < 0.85);
  const cavityRgb = computeCavityGlowRgb(defCfg);
  assert.ok(cavityRgb[0] > defLut.r[0] && cavityRgb[0] < defLut.r[255]);
  // Bambu Ivory Matte preset (k=1.88, backlightIntensity=1.06, scatterWarmth=0.62)
  const ivoryCfg = resolveStudioDisplayConfig({
    optics: {
      absorptionCoeff: 1.88,
      backlightIntensity: 1.06,
      scatterWarmth: 0.62,
      filamentHex: '#EBE3D4',
    },
  });
  approxEqual(ivoryCfg.optics.emissiveIntensity, 3.445, 1e-3, 'Ivory emissiveGain = 3.25 * 1.06');
  assertMonotonicValidLut(rebuildOpticalLut(ivoryCfg), 'Bambu Ivory Matte preset');
  // Thinner lithophane transmits strictly more light than thicker lithophane
  const thinRgb = computeBeerLambertRgb(0.8, defCfg.optics);
  const midRgb = computeBeerLambertRgb(2.0, defCfg.optics);
  const thickRgb = computeBeerLambertRgb(3.2, defCfg.optics);
  assert.ok(thinRgb[0] > midRgb[0] && midRgb[0] > thickRgb[0]);

  // 2. High vs low absorptionCoeff (lower k transmits brighter midtones than higher k)
  const lowKCfg = resolveStudioDisplayConfig({
    schemaVersion: '1.0',
    optics: { minThicknessMm: 0.6, maxThicknessMm: 3.4, absorptionCoeff: 0.35 },
  });
  const highKCfg = resolveStudioDisplayConfig({
    schemaVersion: '1.0',
    optics: { minThicknessMm: 0.6, maxThicknessMm: 3.4, absorptionCoeff: 2.4 },
  });
  const lowKLut = rebuildOpticalLut(lowKCfg);
  const highKLut = rebuildOpticalLut(highKCfg);
  assertMonotonicValidLut(lowKLut, 'low absorptionCoeff (0.35)');
  assertMonotonicValidLut(highKLut, 'high absorptionCoeff (2.4)');
  assert.ok(
    lowKLut.r[128] > highKLut.r[128],
    `Expected low-k midtone (${lowKLut.r[128]}) > high-k midtone (${highKLut.r[128]})`
  );

  // Degenerate zero absorption fallback stays non-NaN and monotonic (flat transmittance T=1)
  const zeroK = rebuildOpticalLut({
    ...defCfg,
    optics: { ...defCfg.optics, absorptionCoeff: 0 },
  });
  assertMonotonicValidLut(zeroK, 'zero absorptionCoeff guard', { allowFlat: true });
  assert.equal(zeroK.r[0], zeroK.r[255]);

  // 3. Custom 256-entry toneCurveLut (smooth S-curve + normalized 0..1 LUT + brightnessOffset)
  const sCurve255 = Array.from({ length: 256 }, (_, i) => {
    const x = i / 255;
    const s = x * x * (3 - 2 * x);
    return Math.round(s * 255);
  });
  const sCurveCfg = resolveStudioDisplayConfig({
    schemaVersion: '1.0',
    optics: {
      toneCurveLut: sCurve255,
      brightnessOffset: 0.08,
      backlightHex: '#FFEED4',
      filamentHex: '#F3E9D8',
    },
  });
  const sCurveLut = rebuildOpticalLut(sCurveCfg);
  assertMonotonicValidLut(sCurveLut, 'custom 0..255 S-curve + brightnessOffset');
  assert.ok(sCurveLut.r[128] > defLut.r[128], 'Positive brightnessOffset should lift midtones');

  const negOffsetCfg = resolveStudioDisplayConfig({
    schemaVersion: '1.0',
    optics: { brightnessOffset: -0.15 },
  });
  const negOffsetLut = rebuildOpticalLut(negOffsetCfg);
  assertMonotonicValidLut(negOffsetLut, 'negative brightnessOffset');
  assert.ok(negOffsetLut.r[128] < defLut.r[128], 'Negative brightnessOffset should darken midtones');

  const unitCurve = Array.from({ length: 256 }, (_, i) => Number((i / 255).toFixed(4)));
  const unitCfg = resolveStudioDisplayConfig({ optics: { toneCurveLut: unitCurve } });
  approxEqual(unitCfg.optics.toneCurveLut[255], 255, 0.05, 'Normalized 0..1 LUT scaled to 255');
  assertMonotonicValidLut(rebuildOpticalLut(unitCfg), 'normalized 0..1 toneCurveLut');

  // 4. Cylinder rear wall modes: "solid" vs "diffused" & thickness attenuation
  const diffusedThinCfg = resolveStudioDisplayConfig({
    cylinder: { rearWallMode: 'diffused', rearWallThicknessMm: 1.0 },
  });
  const diffusedThickCfg = resolveStudioDisplayConfig({
    cylinder: { rearWallMode: 'diffused', rearWallThicknessMm: 2.6 },
  });
  const solidCfg = resolveStudioDisplayConfig({
    cylinder: { rearWallMode: 'solid', rearWallThicknessMm: 1.0 },
  });
  const rearThin = computeRearWallRgb(diffusedThinCfg);
  const rearThick = computeRearWallRgb(diffusedThickCfg);
  const rearSolid = computeRearWallRgb(solidCfg);
  assert.equal(rearThin.mode, 'diffused');
  assert.equal(rearThin.isDark, false);
  assert.equal(rearSolid.mode, 'solid');
  assert.equal(rearSolid.isDark, true);
  assert.ok(
    rearThin.rgb[0] > rearThick.rgb[0] && rearThick.rgb[0] > rearSolid.rgb[0],
    `Expected diffused thin (${rearThin.rgb[0]}) > diffused thick (${rearThick.rgb[0]}) > solid (${rearSolid.rgb[0]})`
  );
  const solidLut = rebuildOpticalLut(solidCfg);
  assertMonotonicValidLut(solidLut, 'solid rear wall mode');
  assert.equal(solidLut.rearWallMode, 'solid');
  assert.equal(solidLut.isDarkRearWall, true);

  // 5. Safe fallback when malformed or partial Firestore config fields are merged
  const malformed = resolveStudioDisplayConfig({
    schemaVersion: '1.0',
    publishedAt: 'not-a-valid-date',
    optics: {
      minThicknessMm: 4.5, // invalid: > 3.5
      maxThicknessMm: 99, // invalid: > 8.0
      absorptionCoeff: Number.NaN,
      brightnessOffset: false, // boolean must not coerce to 0 over validation
      backlightHex: 'not-hex',
      filamentHex: '#12345',
      toneCurveLut: [0, 128, 255], // wrong length
      toneMappingExposure: -4,
      emissiveIntensity: Infinity,
      internalLightIntensity: '',
      ambientLightIntensity: 'oops',
    },
    cylinder: {
      diameterMm: -10,
      heightMm: 9999,
      topRimHeightMm: 'bad',
      bottomSkirtMm: null,
      rearWallMode: 'invisible-laser',
      rearWallThicknessMm: 0,
      baseDiameterMm: 5,
      baseHeightMm: 200,
      baseColorHex: {},
      baseRoughness: 5.5,
    },
    flatFrame: {
      portraitWidthMm: 10,
      depthMm: -5,
      borderWidthMm: 500,
      frameColorHex: 'rgb(1,2,3)',
      frameRoughness: -1,
      frameEmissiveIntensity: 99,
      footColorHex: 123456789,
    },
  });
  assert.equal(malformed.publishedAt, null);
  assert.equal(malformed.optics.minThicknessMm, defCfg.optics.minThicknessMm);
  assert.equal(malformed.optics.maxThicknessMm, defCfg.optics.maxThicknessMm);
  assert.equal(malformed.optics.absorptionCoeff, defCfg.optics.absorptionCoeff);
  assert.equal(malformed.optics.backlightHex, defCfg.optics.backlightHex);
  assert.equal(malformed.optics.filamentHex, defCfg.optics.filamentHex);
  assert.equal(malformed.optics.toneCurveLut.length, 256);
  assert.equal(malformed.optics.toneMappingExposure, defCfg.optics.toneMappingExposure);
  assert.equal(malformed.optics.emissiveIntensity, defCfg.optics.emissiveIntensity);
  assert.equal(malformed.optics.internalLightIntensity, defCfg.optics.internalLightIntensity);
  assert.equal(malformed.optics.ambientLightIntensity, defCfg.optics.ambientLightIntensity);
  assert.equal(malformed.cylinder.diameterMm, defCfg.cylinder.diameterMm);
  assert.equal(malformed.cylinder.heightMm, defCfg.cylinder.heightMm);
  assert.equal(malformed.cylinder.rearWallMode, 'diffused');
  assert.equal(malformed.cylinder.rearWallThicknessMm, defCfg.cylinder.rearWallThicknessMm);
  assert.equal(malformed.cylinder.baseColorHex, defCfg.cylinder.baseColorHex);
  assert.equal(malformed.cylinder.baseRoughness, defCfg.cylinder.baseRoughness);
  assert.equal(malformed.flatFrame.portraitWidthMm, defCfg.flatFrame.portraitWidthMm);
  assert.equal(malformed.flatFrame.depthMm, defCfg.flatFrame.depthMm);
  assert.equal(malformed.flatFrame.bezelWidthMm, defCfg.flatFrame.bezelWidthMm);
  assert.equal(malformed.flatFrame.outerBorderRatio, defCfg.flatFrame.outerBorderRatio);
  assert.equal(malformed.flatFrame.frameColorHex, defCfg.flatFrame.frameColorHex);
  assert.equal(malformed.flatFrame.rearPanelColorHex, defCfg.flatFrame.rearPanelColorHex);

  // LUT with 256 entries containing a single NaN or out-of-range value falls back cleanly
  const badLut = Array.from({ length: 256 }, (_, i) => i);
  badLut[100] = Number.NaN;
  assert.deepEqual(
    Array.from(resolveStudioDisplayConfig({ optics: { toneCurveLut: badLut } }).optics.toneCurveLut),
    Array.from(defCfg.optics.toneCurveLut)
  );
  const badLutHigh = Array.from({ length: 256 }, (_, i) => i);
  badLutHigh[200] = 300;
  assert.deepEqual(
    Array.from(resolveStudioDisplayConfig({ optics: { toneCurveLut: badLutHigh } }).optics.toneCurveLut),
    Array.from(defCfg.optics.toneCurveLut)
  );

  // Inverted min/max thickness pair resets both cleanly to defaults
  const invertedThick = resolveStudioDisplayConfig({
    optics: { minThicknessMm: 2.8, maxThicknessMm: 2.4 },
  });
  assert.equal(invertedThick.optics.minThicknessMm, defCfg.optics.minThicknessMm);
  assert.equal(invertedThick.optics.maxThicknessMm, defCfg.optics.maxThicknessMm);

  // Partial update preserves untouched defaults & derives dark lightbox rear panel color cleanly
  const partialFrame = resolveStudioDisplayConfig({
    publishedAt: { seconds: 1796581800, nanoseconds: 0 },
    flatFrame: {
      bezelWidthMm: 12,
      frameColorHex: '#2a2e36',
    },
    cylinder: {
      diameterMm: 100,
      baseColorHex: '#181512',
      baseRoughness: 0.62,
    },
  });
  assert.ok(partialFrame.publishedAt.startsWith('2026-'));
  assert.equal(partialFrame.flatFrame.bezelWidthMm, 12);
  approxEqual(partialFrame.flatFrame.outerBorderRatio, 12 / 108, 1e-4, 'bezelWidthMm -> ratio');
  assert.equal(partialFrame.flatFrame.frameColorHex, '#2A2E36');
  assert.notEqual(partialFrame.flatFrame.rearPanelColorHex, defCfg.flatFrame.rearPanelColorHex);
  assert.equal(partialFrame.flatFrame.hasProtrudingFeet, false);
  assert.equal(partialFrame.dimensions.cylinder.diameterMm, 100);
  assert.equal(partialFrame.dimensions.cylinder.baseDiameterMm, 109);
  assert.equal(partialFrame.cylinder.baseColorHex, '#181512');
  assert.equal(partialFrame.cylinder.baseRoughness, 0.62);

  // 6. Positional hydrateStudioDisplayConfig(db, onUpdate, { force: true }) + localStorage round-trip
  const memStorage = createMemoryStorage();
  const publishedIso = '2026-12-06T20:15:00.000Z';
  let seenCfg = null;
  const res = await hydrateStudioDisplayConfig(
    null,
    (cfg) => {
      seenCfg = cfg;
    },
    {
      force: true,
      storage: memStorage,
      readDoc: async () => ({
        schemaVersion: '1.0',
        publishedAt: publishedIso,
        optics: {
          minThicknessMm: 0.7,
          maxThicknessMm: 3.1,
          absorptionCoeff: 1.15,
          toneCurveLut: sCurve255,
          toneMappingExposure: 1.08,
        },
        cylinder: {
          rearWallMode: 'solid',
          rearWallThicknessMm: 2.2,
          baseColorHex: '#1f1c19',
          baseRoughness: 0.82,
        },
        flatFrame: {
          frameColorHex: '#f6ede0',
          frameRoughness: 0.42,
          footColorHex: '#201d1a',
        },
      }),
    }
  );
  assert.equal(res.updated, true);
  assert.equal(res.meta.source, 'live');
  assert.equal(res.meta.publishedAt, publishedIso);
  assert.ok(seenCfg && seenCfg.optics.absorptionCoeff === 1.15);
  assert.ok(memStorage.getItem(STUDIO_DISPLAY_CONFIG_STORAGE_KEY));

  // Verify seller bar badge & readout formatters for live, cache, and default states
  assert.ok(formatCalibrationStatusLabel(res.meta).startsWith('Calibration: Live Synced'));
  assert.equal(formatCalibrationReadout(res.config), '0.7–3.1 mm · Solid rear wall');

  // Reset to defaults, then reload synchronously from localStorage cache
  mergeStudioDisplayConfig(null);
  assert.equal(getStudioDisplaySyncMeta().source, 'default');
  assert.equal(formatCalibrationStatusLabel(), 'Calibration: Local Defaults');
  assert.equal(formatCalibrationReadout(), '0.8–3.2 mm · Diffused rear wall (2.4 mm)');

  const cached = loadCachedStudioDisplayConfig(memStorage);
  assert.equal(cached.loaded, true);
  assert.equal(cached.meta.source, 'cache');
  assert.equal(cached.meta.publishedAt, publishedIso);
  assert.equal(getStudioDisplayConfig().optics.minThicknessMm, 0.7);
  assert.equal(getStudioDisplayConfig().optics.maxThicknessMm, 3.1);
  assert.equal(getStudioDisplayConfig().cylinder.rearWallMode, 'solid');
  assert.ok(formatCalibrationStatusLabel(cached.meta).startsWith('Calibration: Cached'));

  // Corrupted cache JSON does not throw or corrupt state
  clearCachedStudioDisplayConfig(memStorage);
  assert.equal(memStorage.getItem(STUDIO_DISPLAY_CONFIG_STORAGE_KEY), null);
  memStorage.setItem(STUDIO_DISPLAY_CONFIG_STORAGE_KEY, '{bad json!!!');
  mergeStudioDisplayConfig(null);
  const corrupt = loadCachedStudioDisplayConfig(memStorage);
  assert.equal(corrupt.loaded, false);
  assert.equal(getStudioDisplaySyncMeta().source, 'default');

  // Restore defaults & LUT cache cleanly for downstream checks
  mergeStudioDisplayConfig(null);
  rebuildOpticalLut(getStudioDisplayConfig());
}

function testPhotoUploadPrepAndChunking() {
  assert.equal(typeof preparePhotoForStaging, 'function');
  assert.equal(FULL_MAX_EDGE_PX, 2400);
  assert.equal(FULL_JPEG_QUALITY, 0.9);
  assert.equal(THUMB_MAX_EDGE_PX, 360);
  assert.equal(THUMB_JPEG_QUALITY, 0.75);
  assert.equal(DEFAULT_CHUNK_SIZE_CHARS, 500_000);

  // Never upscale smaller images; proportionally constrain larger images
  assert.deepEqual(computeConstrainedDimensions(4000, 3000, 2400), { width: 2400, height: 1800 });
  assert.deepEqual(computeConstrainedDimensions(3000, 4000, 2400), { width: 1800, height: 2400 });
  assert.deepEqual(computeConstrainedDimensions(1200, 1500, 2400), { width: 1200, height: 1500 });
  assert.deepEqual(computeConstrainedDimensions(1800, 900, 360), { width: 360, height: 180 });
  assert.deepEqual(computeConstrainedDimensions(200, 150, 360), { width: 200, height: 150 });
  assert.deepEqual(computeConstrainedDimensions(0, 0, 2400), { width: 0, height: 0 });

  // Cropped thumbnail source rect respects active slot.crop & stays inside image bounds
  assert.deepEqual(
    computeCropPixelRect(2000, 1000, { x: 0.25, y: 0.1, w: 0.5, h: 0.8 }),
    { sx: 500, sy: 100, sw: 1000, sh: 800 }
  );
  const clampedRect = computeCropPixelRect(1000, 1000, { x: 0.8, y: 0.9, w: 0.9, h: 0.9 });
  assert.ok(clampedRect.sx + clampedRect.sw <= 1000);
  assert.ok(clampedRect.sy + clampedRect.sh <= 1000);
  const croppedThumbDims = computeConstrainedDimensions(1000, 800, THUMB_MAX_EDGE_PX);
  assert.deepEqual(croppedThumbDims, { width: 360, height: 288 });

  assert.equal(stripDataUrlPrefix('data:image/jpeg;base64,ABC123=='), 'ABC123==');
  assert.equal(stripDataUrlPrefix('RAWBASE64=='), 'RAWBASE64==');

  // 500,000-character chunk splitting & exact reassembly integrity
  const sampleBase64 = makeFakeBase64(1_734_567); // 4 chunks: 500k, 500k, 500k, 234567
  const chunks = splitIntoChunks(sampleBase64);
  assert.equal(chunks.length, 4);
  assert.deepEqual(
    chunks.map((c) => c.length),
    [500_000, 500_000, 500_000, 234_567]
  );
  for (const chunk of chunks) {
    assert.ok(chunk.length > 0 && chunk.length <= 700_000);
  }
  assert.equal(reassembleChunks(chunks), sampleBase64);

  // Shuffled Firestore chunk doc reassembly
  const shuffledDocs = [
    { chunkIndex: 2, data: chunks[2] },
    { chunkIndex: 0, data: chunks[0] },
    { chunkIndex: 3, data: chunks[3] },
    { chunkIndex: 1, data: chunks[1] },
  ];
  assert.equal(reassembleChunks(shuffledDocs), sampleBase64);
  assert.equal(reassemblePhotoDataUrl(shuffledDocs), `data:image/jpeg;base64,${sampleBase64}`);

  // Exact boundary & custom size
  const exactTwo = splitIntoChunks(makeFakeBase64(1_000_000), 500_000);
  assert.equal(exactTwo.length, 2);
  assert.equal(exactTwo[0].length, 500_000);
  assert.equal(exactTwo[1].length, 500_000);
  assert.deepEqual(splitIntoChunks('abcdefg', 3), ['abc', 'def', 'g']);
  assert.equal(reassembleChunks(['abc', 'def', 'g']), 'abcdefg');

  // Empty & invalid input guards
  assert.deepEqual(splitIntoChunks(''), []);
  assert.equal(reassembleChunks([]), '');
  assert.throws(() => splitIntoChunks('abc', 0), /positive integer/i);
  assert.throws(
    () => reassembleChunks([{ chunkIndex: 0, data: 'a' }, { chunkIndex: 2, data: 'c' }]),
    /missing or out-of-sequence/i
  );
}

function testZeroStretchCylinderWrapMath() {
  const printableH = 140 - 2.5 - 5.03; // 132.47 mm
  approxEqual(getCylinderPrintableHeightMm(), printableH, 1e-6, 'default printable cylinder height');

  const expectedPortrait = (((1200 / 1500) * printableH) / (Math.PI * 90)) * 360;
  approxEqual(computeCylinderWrapDeg(1200, 1500), expectedPortrait, 1e-6, '4:5 full wrap');

  const expectedSquare = (((1500 / 1500) * printableH) / (Math.PI * 90)) * 360;
  approxEqual(computeCylinderWrapDeg(1500, 1500), expectedSquare, 1e-6, '1:1 full wrap');

  const slot = {
    naturalWidth: 2000,
    naturalHeight: 1500,
    crop: { x: 0.1, y: 0.2, w: 0.6, h: 0.8 },
  };
  const expectedCropped = ((((0.6 * 2000) / (0.8 * 1500)) * printableH) / (Math.PI * 90)) * 360;
  approxEqual(getSlotWrapDeg(slot), expectedCropped, 1e-6, 'getSlotWrapDeg sub-crop');

  for (const deg of [60, 108, 142.6, 180, 224.89, 275, 300, 360]) {
    const ratio = aspectRatioForWrapDeg(deg);
    assert.equal(wrapDegToAspect(deg), ratio, `wrapDegToAspect alias ${deg}°`);
    approxEqual(computeCylinderWrapDeg(ratio * 1000, 1000), deg, 1e-6, `round-trip ${deg}°`);
  }

  const ultraWide = clampCropToWrapRange({ x: 0, y: 0, w: 1, h: 1 }, 4000, 1000, LAMP1_MIN_ARC, LAMP1_MAX_ARC);
  const wideWrap = getSlotWrapDeg({ naturalWidth: 4000, naturalHeight: 1000, crop: ultraWide });
  assert.ok(
    wideWrap <= LAMP1_MAX_ARC && wideWrap >= LAMP1_MAX_ARC - 1,
    `Expected ultra-wide clamped to ~${LAMP1_MAX_ARC}°, got ${wideWrap}`
  );

  const ultraTall = clampCropToWrapRange({ x: 0, y: 0, w: 1, h: 1 }, 500, 3000, LAMP1_MIN_ARC, LAMP1_MAX_ARC);
  const tallWrap = getSlotWrapDeg({ naturalWidth: 500, naturalHeight: 3000, crop: ultraTall });
  assert.ok(
    tallWrap >= LAMP1_MIN_ARC && tallWrap <= LAMP1_MIN_ARC + 1,
    `Expected ultra-tall clamped to ~${LAMP1_MIN_ARC}°, got ${tallWrap}`
  );

  const frontSlots = [
    { naturalWidth: 1200, naturalHeight: 1500, angleDeg: -58, crop: { x: 0, y: 0, w: 1, h: 1 } },
    { naturalWidth: 1200, naturalHeight: 1500, angleDeg: 58, crop: { x: 0, y: 0, w: 1, h: 1 } },
  ];
  const [f0, f1] = enforceLamp2NonOverlapCrops(frontSlots, { mode: 'balanced' });
  assert.ok(getSlotWrapDeg(f0) >= 50 && getSlotWrapDeg(f0) <= 108.05);
  assert.ok(getSlotWrapDeg(f1) >= 50 && getSlotWrapDeg(f1) <= 108.05);
  const frontGaps = getLamp2GapDegrees(f0, f1);
  assert.ok(frontGaps.nearGapDeg >= 7.99);
  assert.ok(frontGaps.farGapDeg >= 7.99);

  const narrowW = (aspectRatioForWrapDeg(80) * 1500) / 1200;
  const asym = enforceLamp2NonOverlapCrops(
    [
      { naturalWidth: 1200, naturalHeight: 1500, angleDeg: -58, crop: { x: 0.2, y: 0, w: narrowW, h: 1 } },
      { naturalWidth: 2400, naturalHeight: 1500, angleDeg: 58, crop: { x: 0, y: 0, w: 1, h: 1 } },
    ],
    { mode: 'balanced' }
  );
  approxEqual(getSlotWrapDeg(asym[0]), 80, 0.2);
  approxEqual(getSlotWrapDeg(asym[1]), 136, 0.3);
  assert.ok(getLamp2GapDegrees(asym[0], asym[1]).nearGapDeg >= 7.99);

  const opp = enforceLamp2NonOverlapCrops([
    { naturalWidth: 3000, naturalHeight: 1500, angleDeg: 0, crop: { x: 0, y: 0, w: 1, h: 1 } },
    { naturalWidth: 3000, naturalHeight: 1500, angleDeg: 180, crop: { x: 0, y: 0, w: 1, h: 1 } },
  ]);
  assert.ok(getSlotWrapDeg(opp[0]) <= 155);
  assert.ok(getSlotWrapDeg(opp[1]) <= 155);
  assert.ok(getLamp2GapDegrees(opp[0], opp[1]).nearGapDeg >= 24.5);

  const bounds = getSlotWrapBounds('lamp-2', 0, [f0, f1]);
  assert.equal(bounds.minDeg, 50);
  assert.ok(bounds.maxDeg <= 108.5);

  const clampedFront = clampLamp2AngleDeg(0, 40, [f0, f1]);
  assert.ok(getLamp2GapDegrees({ ...f0, angleDeg: clampedFront }, f1).nearGapDeg >= 7.99);

  const rearPair = [
    { naturalWidth: 1200, naturalHeight: 1500, angleDeg: -140, crop: f0.crop },
    { naturalWidth: 1200, naturalHeight: 1500, angleDeg: 140, crop: f1.crop },
  ];
  const clampedSeam = clampLamp2AngleDeg(0, 178, rearPair);
  assert.ok(getLamp2GapDegrees({ ...rearPair[0], angleDeg: clampedSeam }, rearPair[1]).nearGapDeg >= 7.99);
}

function testLiveClarityGuardTiers() {
  const greatCyl = evaluateClarityForSlot({
    slot: { naturalWidth: 1200, naturalHeight: 1500, crop: { x: 0, y: 0, w: 1, h: 1 } },
    productId: 'lamp-1',
  });
  assert.equal(greatCyl.tier, 'great');
  assert.equal(greatCyl.color, '#2F7D57');
  assert.equal(greatCyl.message, 'Great clarity — this will look super crisp!');
  assert.equal(greatCyl.isWarning, false);

  const goodCyl = evaluateClarityForSlot({
    slot: { naturalWidth: 1200, naturalHeight: 1500, crop: { x: 0.2, y: 0.2, w: 0.55, h: 0.55 } },
    productId: 'lamp-1',
  });
  assert.equal(goodCyl.tier, 'good');
  assert.equal(goodCyl.color, '#D97706');
  assert.equal(goodCyl.message, 'Good clarity — ready to craft.');
  assert.equal(goodCyl.isWarning, false);

  const lowCyl = evaluateClarityForSlot({
    slot: { naturalWidth: 1200, naturalHeight: 1500, crop: { x: 0.3, y: 0.3, w: 0.35, h: 0.35 } },
    productId: 'lamp-2',
  });
  assert.equal(lowCyl.tier, 'low');
  assert.equal(lowCyl.color, '#D94F4F');
  assert.equal(lowCyl.message, 'Zoomed in a bit tight — zoom out slightly for sharper detail.');
  assert.equal(lowCyl.isWarning, true);

  assert.equal(
    evaluateLiveClarity(0, {
      productId: 'frame-1',
      orientation: 'portrait',
      slots: [{ naturalWidth: 766, naturalHeight: 1021, crop: { x: 0, y: 0, w: 1, h: 1 } }],
    }).tier,
    'great'
  );
  assert.equal(
    evaluateLiveClarity(0, {
      productId: 'frame-1',
      orientation: 'landscape',
      slots: [{ naturalWidth: 681, naturalHeight: 511, crop: { x: 0, y: 0, w: 1, h: 1 } }],
    }).tier,
    'good'
  );
  assert.equal(
    evaluateLiveClarity(0, {
      productId: 'frame-1',
      orientation: 'landscape',
      slots: [{ naturalWidth: 600, naturalHeight: 450, crop: { x: 0, y: 0, w: 1, h: 1 } }],
    }).tier,
    'low'
  );
}

function testMandatoryLamp2StageFlowAndRevisions() {
  const store = createIntakeStore('?style=lamp-2');
  assert.equal(store.getState().productId, 'lamp-2');
  assert.equal(store.getLamp2Stage(), 'A');
  assert.equal(store.hasAllRequiredPhotos(), false);
  assert.equal(store.getState().isRevision, false);

  assert.equal(store.setActiveStep(3), false);
  assert.equal(store.getState().activeStep, 2);
  assert.ok(store.getState().reminderMessage.length > 0);
  assert.equal(store.getState().pulseUploadToken, 1);

  store.setUploadedPhoto(0, {
    filename: 'banff-couple.jpg',
    naturalWidth: 2400,
    naturalHeight: 3000,
    objectUrl: 'blob:mock-1',
  });
  assert.equal(getLamp2Stage(store.getState()), 'B');
  assert.equal(hasAllRequiredPhotos(store.getState()), false);

  assert.equal(store.setActiveStep(3), false);
  assert.equal(store.getLamp2Stage(), 'C');
  assert.equal(store.getState().activeSlot, 1);

  store.setActiveSlot(0);
  assert.equal(store.getLamp2Stage(), 'B');
  store.proceedToPhoto2Prompt();
  assert.equal(store.getLamp2Stage(), 'C');

  // Escape hatch retains Photo 1
  store.setProduct('lamp-1', { openStep: 2 });
  assert.equal(store.getState().slots[0].isSample, false);
  assert.equal(store.getState().slots[0].filename, 'banff-couple.jpg');
  assert.equal(store.hasAllRequiredPhotos(), true);

  // Frame auto-detection + manual override
  store.setProduct('frame-1', { openStep: 2 });
  assert.equal(store.getState().orientation, 'portrait');
  assert.equal(store.getState().orientationAutoDetected, true);
  assert.equal(detectPhotoOrientation(3200, 1800), 'landscape');
  store.setUploadedPhoto(0, {
    filename: 'wide-rockies.jpg',
    naturalWidth: 3200,
    naturalHeight: 1800,
    objectUrl: 'blob:mock-wide',
  });
  assert.equal(store.getState().orientation, 'landscape');
  assert.equal(store.getState().orientationAutoDetected, true);
  store.setOrientation('portrait', true);
  assert.equal(store.getState().orientation, 'portrait');
  assert.equal(store.getState().orientationAutoDetected, false);

  // Return to lamp-2 and complete Photo 2 -> Stage D
  store.setProduct('lamp-2', { openStep: 2 });
  store.setUploadedPhoto(1, {
    filename: 'golden-pup.jpg',
    naturalWidth: 1800,
    naturalHeight: 2250,
    objectUrl: 'blob:mock-2',
  });
  assert.equal(store.getLamp2Stage(), 'D');
  assert.equal(store.hasAllRequiredPhotos(), true);
  assert.ok(getLamp2GapDegrees(store.getState().slots[0], store.getState().slots[1]).nearGapDeg >= 7.99);

  store.setCyl2Mode('opposite');
  assert.equal(store.getState().slots[0].angleDeg, -90);
  assert.equal(store.getState().slots[1].angleDeg, 90);
  store.setCyl2Mode('front');
  assert.equal(store.getState().slots[0].angleDeg, -58);
  assert.equal(store.getState().slots[1].angleDeg, 58);
  assert.ok(getLamp2GapDegrees(store.getState().slots[0], store.getState().slots[1]).nearGapDeg >= 7.99);

  store.setSlotAngle(0, 50);
  assert.equal(store.getState().cyl2Mode, 'custom');
  assert.ok(getLamp2GapDegrees(store.getState().slots[0], store.getState().slots[1]).nearGapDeg >= 7.99);

  // Cylinder lamps also require an intentional Back of Your Lamp choice before Step 3 unlocks
  assert.equal(store.getState().rearWallChoice, null);
  assert.equal(store.hasAllRequiredChoices(), false);
  assert.equal(store.getFirstMissingRequirement()?.kind, 'rear-wall');
  assert.equal(store.setActiveStep(3), false);
  assert.equal(store.setRearWallChoice('diffused'), true);
  assert.equal(store.hasAllRequiredChoices(), true);
  assert.equal(store.setActiveStep(3), true);

  // Edit Order revision flow keeps exact same orderRef and flips isRevision -> true
  const origRef = store.getState().orderRef;
  assert.equal(store.getState().isRevision, false);
  store.markSubmitted({ ok: true, submissionId: 'doc-first' });
  assert.equal(store.getState().submitted, true);
  assert.equal(store.getState().hasSubmittedOnce, true);

  store.editSubmittedOrder();
  assert.equal(store.getState().submitted, false);
  assert.equal(store.getState().isRevision, true);
  assert.equal(store.getState().orderRef, origRef);

  // Even replacing a photo after Edit Order preserves isRevision: true
  store.setUploadedPhoto(1, {
    filename: 'golden-pup-v2.jpg',
    naturalWidth: 1800,
    naturalHeight: 2250,
    objectUrl: 'blob:mock-2b',
  });
  assert.equal(store.getState().isRevision, true);
  assert.equal(store.getState().orderRef, origRef);

  // Starting another keepsake clears isRevision and issues a fresh KK-XXXX ref
  store.startAnotherKeepsake();
  assert.equal(store.getState().isRevision, false);
  assert.equal(store.getState().hasSubmittedOnce, false);
  assert.match(store.getState().orderRef, /^KK-[A-Z0-9]{4}$/);
}

function testDeepLinkParsingAndSellerUrls() {
  assert.equal(parseDeepLinkParams('?style=lamp').productId, 'lamp-1');
  const c2 = parseDeepLinkParams('?style=lamp-2&name=Sarah');
  assert.equal(c2.productId, 'lamp-2');
  assert.equal(c2.firstName, 'Sarah');
  assert.equal(c2.welcomeGreeting, 'Welcome, Sarah');

  const c3 = parseDeepLinkParams('?style=frame&name=Maya%20Lee&seller=1');
  assert.equal(c3.productId, 'frame-1');
  assert.equal(c3.firstName, 'Maya Lee');
  assert.equal(c3.isSeller, true);

  assert.equal(
    buildSellerShareUrl('lamp', '', 'https://krause-kreations.web.app'),
    'https://krause-kreations.web.app/?style=lamp'
  );
  assert.equal(
    buildSellerShareUrl('lamp-2', 'Sarah', 'https://krause-kreations.web.app/'),
    'https://krause-kreations.web.app/?style=lamp-2&name=Sarah'
  );
  assert.equal(
    buildSellerShareUrl('frame', 'Sarah Jo', 'https://krause-kreations.web.app'),
    'https://krause-kreations.web.app/?style=frame&name=Sarah%20Jo'
  );
}

async function testSubmissionServiceAndFirestoreRulesContract() {
  assert.equal(isFirebaseConfigured(firebaseConfig), true);
  assert.ok(firebaseApp !== null, 'Expected firebaseApp initialized when config is populated');
  assert.ok(exportedDb !== null, 'Expected Firestore Lite `db` exported from firebaseConfig.js');
  assert.equal(isFirebaseConfigured({}), false);
  assert.equal(
    isFirebaseConfigured({ apiKey: 'YOUR_KEY', authDomain: 'x', projectId: 'x', appId: 'x' }),
    false
  );
  assert.equal(isLiveCloudStagingActive(firebaseConfig), true);
  assert.equal(isLiveCloudStagingActive({}), false);
  assert.equal(getDefaultSubmissionAdapter(firebaseConfig), firebaseStagingAdapter);
  assert.equal(getDefaultSubmissionAdapter({}), localPreviewAdapter);

  const mockState = {
    orderRef: 'KK-8P4N',
    isRevision: false,
    productId: 'lamp-2',
    orientation: 'portrait',
    orientationAutoDetected: true,
    cyl2Mode: 'front',
    customer: {
      firstName: 'Sarah',
      contactChannel: 'messenger',
      contactValue: 'Sarah Thompson',
      notes: 'Anniversary gift for Friday',
    },
    slots: [
      {
        filename: 'banff.jpg',
        naturalWidth: 1200,
        naturalHeight: 1500,
        crop: { x: 0.1213, y: 0, w: 0.7574, h: 1 },
        angleDeg: -58,
      },
      {
        filename: 'retriever.jpg',
        naturalWidth: 1200,
        naturalHeight: 1500,
        crop: { x: 0.1213, y: 0.25, w: 0.4, h: 0.52 }, // amber/good clarity
        angleDeg: 58,
      },
    ],
  };

  // Local fallback adapter emits `{ percent, label }` progress & writes compact receipt
  const localStorageMock = createMemoryStorage();
  const localProgress = [];
  const localRes = await submitIntake(mockState, {
    config: {},
    stepDelayMs: 0,
    storage: localStorageMock,
    onProgress: (ev) => localProgress.push(ev),
  });
  assert.equal(localRes.ok, true);
  assert.equal(localRes.adapter, 'local-preview');
  assert.equal(localProgress[0].percent, 0);
  assert.equal(typeof localProgress[0].label, 'string');
  assert.equal(localProgress[localProgress.length - 1].percent, 100);
  assert.ok(localStorageMock.getItem(RECENT_SUBMISSIONS_STORAGE_KEY));

  // Pure payload check for plaque (`frame-1`, manual landscape override)
  const plaquePayload = buildSubmissionPayload({
    orderRef: 'KK-3B9C',
    isRevision: false,
    productId: 'frame-1',
    orientation: 'landscape',
    orientationAutoDetected: false,
    customer: { firstName: 'Alex', contactChannel: 'email', contactValue: 'alex@example.com', notes: '' },
    slots: [{ filename: 'lake.jpg', naturalWidth: 1600, naturalHeight: 1200, crop: { x: 0, y: 0, w: 1, h: 1 } }],
  });
  assert.equal(plaquePayload.orientation, 'landscape');
  assert.equal(plaquePayload.orientationAutoDetected, false);
  assert.equal(plaquePayload.cyl2Mode, null);
  assert.equal(plaquePayload.photoSpecs.length, 1);
  assert.equal(plaquePayload.photoSpecs[0].wrapDeg, null);
  assert.equal(plaquePayload.photoSpecs[0].clarityLevel, 'great');

  // Full live firebaseStagingAdapter test (chunks BEFORE parent + exact rule validation)
  const b0 = makeFakeBase64(1_050_000); // 3 chunks
  const b1 = makeFakeBase64(250_000); // 1 chunk
  const prepared = [
    {
      filename: 'banff.jpg',
      naturalWidth: 1200,
      naturalHeight: 1500,
      preparedWidth: 1200,
      preparedHeight: 1500,
      thumbnailDataUrl: 'data:image/jpeg;base64,/9j/4AAQSkZJRg==',
      chunks: splitIntoChunks(b0),
      chunkCount: 3,
    },
    {
      filename: 'retriever.jpg',
      naturalWidth: 1200,
      naturalHeight: 1500,
      preparedWidth: 1200,
      preparedHeight: 1500,
      thumbnailDataUrl: 'data:image/jpeg;base64,/9j/4AAQSkZJRg==',
      chunks: splitIntoChunks(b1),
      chunkCount: 1,
    },
  ];

  const writes = [];
  const cloudProgress = [];
  const TS = { _sentinel: 'serverTimestamp' };
  let idCounter = 0;
  const mockClient = {
    createDocId: () => `autoDocId000000000${++idCounter}`,
    writeDoc: async (segments, data) => writes.push({ path: segments.join('/'), segments, data }),
    serverTimestamp: () => TS,
  };

  const cloudStorage = createMemoryStorage();
  const firstRes = await firebaseStagingAdapter.submit(mockState, {
    storage: cloudStorage,
    preparePhoto: async (_slot, _pid, _ori, { slotIndex }) => prepared[slotIndex],
    firestoreClient: mockClient,
    onProgress: (ev) => cloudProgress.push(ev),
  });

  assert.equal(firstRes.ok, true);
  assert.equal(firstRes.adapter, 'firebase-staging');
  assert.equal(firstRes.submissionId, 'autoDocId0000000001');
  assert.equal(writes.length, 5, 'Expected 4 photo_chunks BEFORE 1 intake_submissions parent doc');

  // Validate every chunk doc against firestore.intake.rules
  for (let i = 0; i < 4; i += 1) {
    const w = writes[i];
    assert.equal(w.segments[0], INTAKE_COLLECTION);
    assert.equal(w.segments[1], firstRes.submissionId);
    assert.equal(w.segments[2], PHOTO_CHUNKS_SUBCOLLECTION);
    assertSatisfiesPhotoChunkRules(w.data, firstRes.submissionId, w.segments[3]);
  }
  assert.equal(
    reassembleChunks(writes.slice(0, 3).map((w) => w.data)),
    b0,
    'Slot 0 chunks failed reassembly integrity'
  );
  assert.equal(
    reassembleChunks([writes[3].data]),
    b1,
    'Slot 1 chunk failed reassembly integrity'
  );

  // Validate parent doc against EVERY constraint in firestore.intake.rules
  const parentWrite = writes[4];
  assert.equal(parentWrite.path, `${INTAKE_COLLECTION}/${firstRes.submissionId}`);
  assertSatisfiesIntakeSubmissionRules(parentWrite.data, firstRes.submissionId, TS);
  assert.equal(parentWrite.data.schemaVersion, SUBMISSION_SCHEMA_VERSION);
  assert.equal(parentWrite.data.status, SUBMISSION_STATUS_NEW);
  assert.equal(parentWrite.data.warmthTone, LOCKED_WARMTH_TONE);
  assert.equal(parentWrite.data.isRevision, false);
  assert.equal(parentWrite.data.orientationAutoDetected, true);
  assert.equal(parentWrite.data.photoSpecs[0].clarityLevel, 'great');
  assert.equal(parentWrite.data.photoSpecs[1].clarityLevel, 'good');
  const expectedSlot0Wrap = ((((0.7574 * 1200) / 1500) * 132.47) / (Math.PI * 90)) * 360;
  approxEqual(parentWrite.data.photoSpecs[0].wrapDeg, expectedSlot0Wrap, 0.05);

  // Verify monotonic `{ percent, label }` progress 0 -> 100 including "Sending securely (XX%)..."
  assert.equal(cloudProgress[0].percent, 0);
  assert.equal(cloudProgress[cloudProgress.length - 1].percent, 100);
  assert.ok(cloudProgress.some((e) => /Sending securely \(\d+%\)\.\.\./.test(e.label)));
  assert.ok(cloudProgress.some((e) => e.label === 'Wrapping up...'));
  for (let i = 1; i < cloudProgress.length; i += 1) {
    assert.ok(cloudProgress[i].percent >= cloudProgress[i - 1].percent);
  }

  // Verify compact local receipt strips base64 thumbnail
  const storedReceipt = getLastLocalSubmission(cloudStorage);
  assert.equal(storedReceipt.orderRef, 'KK-8P4N');
  assert.equal(storedReceipt.isRevision, false);
  assert.equal(storedReceipt.submissionId, firstRes.submissionId);
  assert.equal(storedReceipt.photoSpecs[0].thumbnailDataUrl, '[thumbnail omitted in local receipt]');

  // Resubmitting after Edit Order generates a NEW doc ID (`isRevision: true`, same `orderRef`)
  writes.length = 0;
  const revRes = await firebaseStagingAdapter.submit(
    { ...mockState, isRevision: true },
    {
      storage: cloudStorage,
      preparePhoto: async (_slot, _pid, _ori, { slotIndex }) => prepared[slotIndex],
      firestoreClient: mockClient,
    }
  );
  assert.notEqual(revRes.submissionId, firstRes.submissionId);
  assert.equal(revRes.payload.orderRef, 'KK-8P4N');
  assert.equal(revRes.payload.isRevision, true);
  assertSatisfiesIntakeSubmissionRules(writes[4].data, revRes.submissionId, TS);

  // Validate fallback generateSubmissionId format too
  assert.match(generateSubmissionId('KK-8P4N'), /^[A-Za-z0-9_-]{6,64}$/);

  // Friendly calm retry message on dropped network OR rejected Firestore write
  for (const code of ['unavailable', 'deadline-exceeded', 'permission-denied']) {
    await assert.rejects(
      () =>
        firebaseStagingAdapter.submit(mockState, {
          preparePhoto: async (_s, _p, _o, { slotIndex }) => prepared[slotIndex],
          firestoreClient: {
            createDocId: () => 'retryDocId123456',
            writeDoc: async () => {
              const err = new Error(code);
              err.code = code;
              throw err;
            },
            serverTimestamp: () => TS,
          },
        }),
      (err) => {
        assert.equal(err.message, RETRY_ERROR_MESSAGE);
        return true;
      }
    );
  }
}

function testPreservationRulesAndHostingSafety() {
  // Sample JPEGs exist and have valid JPEG magic bytes (FF D8 FF)
  for (const name of ['sample-1.jpg', 'sample-2.jpg']) {
    const p = join(ROOT_DIR, 'public', 'samples', name);
    assert.ok(existsSync(p), `Missing sample photo: ${p}`);
    const buf = readFileSync(p);
    assert.ok(buf.length > 10_000);
    assert.equal(buf[0], 0xff);
    assert.equal(buf[1], 0xd8);
    assert.equal(buf[2], 0xff);
  }
  assert.ok(existsSync(join(ROOT_DIR, 'public', 'samples', 'README.txt')));

  // Verify stage3D exposes applyStudioDisplayConfig, uses unlit toneMapped:false lithophane materials,
  // loads the GLTF Top Rim cleanly without destroying it on cylinder rebuilds,
  // and builds the dark matte self-standing lightbox frame with zero protruding tabletop feet
  const stageSrc = readFileSync(join(ROOT_DIR, 'src', 'engines', 'stage3D.js'), 'utf8');
  assert.ok(stageSrc.includes('applyStudioDisplayConfig'));
  assert.ok(stageSrc.includes('RoomEnvironment'));
  assert.ok(stageSrc.includes('toneMapped: false'));
  assert.ok(stageSrc.includes('GLTFLoader'), 'stage3D.js must import GLTFLoader');
  assert.ok(stageSrc.includes("'/models/top-rim.gltf'"), 'stage3D.js must load /models/top-rim.gltf');
  assert.ok(stageSrc.includes('THREE.DoubleSide'), 'GLTF Top Rim material must use THREE.DoubleSide');
  assert.ok(stageSrc.includes('cylTopRimGroup'), 'GLTF Top Rim must live in a dedicated sub-group preserved across rebuilds');
  assert.ok(stageSrc.includes('console.error'), 'GLTFLoader failure must log console.error');
  assert.equal(stageSrc.includes('frontCheek'), false, 'Protruding plaque feet must be removed');
  assert.equal(stageSrc.includes('ivoryOuterMat'), false, 'White stepped ivory frame must be removed');

  // Verify staged public/models/top-rim.gltf exists, is valid glTF 2.0 JSON with embedded buffer,
  // and scales cleanly to ~1.0256x the 90 mm cylinder diameter
  const topRimPath = join(ROOT_DIR, 'public', 'models', 'top-rim.gltf');
  assert.ok(existsSync(topRimPath), `Missing staged GLTF asset: ${topRimPath}`);
  const topRimJson = JSON.parse(readFileSync(topRimPath, 'utf8'));
  assert.equal(topRimJson.asset?.version, '2.0');
  assert.ok(Array.isArray(topRimJson.buffers) && topRimJson.buffers.length >= 1);
  for (const buf of topRimJson.buffers) {
    assert.ok(
      typeof buf.uri === 'string' && buf.uri.startsWith('data:'),
      'top-rim.gltf buffers must be embedded data URIs (no missing external .bin)'
    );
  }
  let rawMinX = Infinity;
  let rawMaxX = -Infinity;
  let rawMinZ = Infinity;
  let rawMaxZ = -Infinity;
  for (const prim of topRimJson.meshes?.[0]?.primitives || []) {
    const acc = topRimJson.accessors?.[prim.attributes?.POSITION];
    if (!acc?.min || !acc?.max) continue;
    rawMinX = Math.min(rawMinX, acc.min[0]);
    rawMaxX = Math.max(rawMaxX, acc.max[0]);
    rawMinZ = Math.min(rawMinZ, acc.min[2]);
    rawMaxZ = Math.max(rawMaxZ, acc.max[2]);
  }
  const rawDiaM = rawMaxX - rawMinX;
  const rawHeightM = rawMaxZ - rawMinZ;
  approxEqual(rawDiaM * 1000, 92.3, 0.2, 'top-rim.gltf outer diameter in mm');
  approxEqual(rawHeightM * 1000, 6.0, 0.2, 'top-rim.gltf height in mm');

  // Verify studioDisplayConfig cylinder.topRim* defaults & legacy cache compatibility
  assert.equal(defaultStudioDisplayConfig.cylinder.topRimEnabled, true);
  assert.equal(defaultStudioDisplayConfig.cylinder.topRimColorHex, '#22252B');
  assert.equal(defaultStudioDisplayConfig.cylinder.topRimRoughness, 0.58);
  assert.equal(defaultStudioDisplayConfig.cylinder.topRimMetalness, 0.06);
  assert.equal(defaultStudioDisplayConfig.cylinder.topRimSeatOffsetMm, -4);

  const legacyPreRimCache = resolveStudioDisplayConfig({
    schemaVersion: '1.0',
    cylinder: { diameterMm: 90, heightMm: 140, topRimColorHex: '#EBE8E3' },
  });
  assert.equal(legacyPreRimCache.cylinder.topRimEnabled, true, 'Legacy cache must never turn topRimEnabled off');
  assert.equal(legacyPreRimCache.cylinder.topRimColorHex, '#22252B', 'Legacy pre-GLTF cache upgrades to charcoal default');
  assert.equal(legacyPreRimCache.cylinder.topRimSeatOffsetMm, -4);

  const explicitRimOverride = resolveStudioDisplayConfig({
    schemaVersion: '1.0',
    cylinder: {
      topRimEnabled: false,
      topRimColorHex: '#333842',
      topRimRoughness: 0.44,
      topRimMetalness: 0.12,
      topRimSeatOffsetMm: -2.5,
    },
  });
  assert.equal(explicitRimOverride.cylinder.topRimEnabled, false);
  assert.equal(explicitRimOverride.cylinder.topRimColorHex, '#333842');
  assert.equal(explicitRimOverride.cylinder.topRimRoughness, 0.44);
  assert.equal(explicitRimOverride.cylinder.topRimMetalness, 0.12);
  assert.equal(explicitRimOverride.cylinder.topRimSeatOffsetMm, -2.5);

  // GEMINI.md concise (< 60 lines)
  const geminiSrc = readFileSync(join(ROOT_DIR, 'GEMINI.md'), 'utf8');
  assert.ok(geminiSrc.split(/\r?\n/).length < 60, 'GEMINI.md must stay under 60 lines');
  assert.ok(geminiSrc.includes('krause-kreations.web.app'));
  assert.ok(geminiSrc.includes('hosting:intake'));
  assert.ok(geminiSrc.includes('studio_display_config/active'));

  // Zero mouse-wheel zoom on 2D cropper
  const cropperSrc = readFileSync(join(ROOT_DIR, 'src', 'engines', 'cropper2D.js'), 'utf8');
  assert.equal(/addEventListener\s*\(\s*['"](mouse)?wheel['"]/i.test(cropperSrc), false);

  // Zero Firebase Auth anywhere in src/
  const firebaseCfgSrc = readFileSync(join(ROOT_DIR, 'src', 'config', 'firebaseConfig.js'), 'utf8');
  const firebaseClientSrc = readFileSync(join(ROOT_DIR, 'src', 'services', 'firebaseClient.js'), 'utf8');
  assert.equal(/firebase\/auth/i.test(firebaseCfgSrc + firebaseClientSrc), false);

  // Firebase multi-site hosting safety + immutable asset caching + NO firestore block
  const firebaserc = JSON.parse(readFileSync(join(ROOT_DIR, '.firebaserc'), 'utf8'));
  const firebaseJson = JSON.parse(readFileSync(join(ROOT_DIR, 'firebase.json'), 'utf8'));
  assert.equal(firebaserc.projects.default, 'lithophane-suite');
  assert.deepEqual(firebaserc.targets['lithophane-suite'].hosting[FIREBASE_HOSTING_TARGET], [
    FIREBASE_HOSTING_SITE_ID,
  ]);
  assert.notEqual(FIREBASE_HOSTING_SITE_ID, 'lithophane-suite');
  assert.equal(FIREBASE_HOSTING_URL, 'https://krause-kreations.web.app');
  assert.equal(firebaseJson.hosting.target, 'intake');
  assert.equal(firebaseJson.hosting.public, 'dist');
  assert.equal(firebaseJson.firestore, undefined, 'firebase.json must omit firestore block');
  assert.ok(
    firebaseJson.hosting.rewrites.some((r) => r.source === '**' && r.destination === '/index.html')
  );
  assert.ok(
    firebaseJson.hosting.headers.some(
      (h) =>
        h.source === '/assets/**' &&
        h.headers.some((kv) => kv.key === 'Cache-Control' && kv.value.includes('immutable'))
    ),
    'firebase.json must include immutable Cache-Control headers for /assets/**'
  );

  // Verify firestore.intake.rules contains all required blocks & exact guard expressions
  const rulesSrc = readFileSync(join(ROOT_DIR, 'firestore.intake.rules'), 'utf8');
  assert.ok(rulesSrc.includes("request.auth.token.email == 'andreaskrause1985@gmail.com'"));
  assert.ok(rulesSrc.includes('match /intake_submissions/{submissionId}'));
  assert.ok(rulesSrc.includes('match /photo_chunks/{chunkId}'));
  assert.ok(rulesSrc.includes('match /studio_display_config/{docId}'));
  assert.ok(rulesSrc.includes('allow read: if true;'));
  assert.ok(rulesSrc.includes('allow write: if isStudioOwner();'));
  assert.ok(rulesSrc.includes('allow read, update, delete: if isStudioOwner();'));
  assert.ok(rulesSrc.includes('data.orderRef.size() >= 6'));
  assert.ok(rulesSrc.includes('data.orderRef.size() <= 16'));
  assert.ok(rulesSrc.includes('specs.size() <= 2'));
  assert.ok(rulesSrc.includes('data.data.size() <= 700000'));
  assert.ok(rulesSrc.includes('data.slotIndex in [0, 1]'));
  assert.ok(rulesSrc.includes('data.chunkIndex < 40'));
  assert.ok(rulesSrc.includes("'isRevision'"));
  assert.ok(rulesSrc.includes("'orientationAutoDetected'"));
  assert.ok(rulesSrc.includes("'clarityLevel'"));
  assert.ok(rulesSrc.includes("'rearWallMode'"));
  assert.ok(rulesSrc.includes("'caption'"));
  assert.ok(rulesSrc.includes('isValidCaptionMap'));

  // Print-safe caption web fonts (all 9 curated bold fonts) loaded in index.html & font-ready texture refresh wired
  const indexHtml = readFileSync(join(ROOT_DIR, 'index.html'), 'utf8');
  for (const token of [
    'Playfair+Display:wght@700',
    'Cinzel:wght@700',
    'Lora:wght@700',
    'Inter:wght@400;500;600;700',
    'Montserrat:wght@700',
    'Nunito:wght@800',
    'Caveat:wght@700',
    'Dancing+Script:wght@700',
    'Pacifico',
    'Cormorant+Garamond:wght@500;600;700',
    'display=swap',
  ]) {
    assert.ok(indexHtml.includes(token), `index.html missing Google Font token: ${token}`);
  }
  const texSrc = readFileSync(join(ROOT_DIR, 'src', 'engines', 'litTextureEngine.js'), 'utf8');
  assert.ok(texSrc.includes('fonts'), 'litTextureEngine.js must watch document.fonts readiness');
  assert.ok(texSrc.includes('loadingdone'), 'litTextureEngine.js must listen for font loadingdone');

  // Customer-facing copy free of technical jargon (strip JS comments first)
  const customerFiles = [
    'src/config/brandConfig.js',
    'src/config/captionFonts.js',
    'src/config/productCatalog.js',
    'src/ui/headerBar.js',
    'src/ui/stepStyle.js',
    'src/ui/stepPhoto.js',
    'src/ui/rearWallCard.js',
    'src/ui/captionCard.js',
    'src/ui/spotlight.js',
    'src/ui/customLampDial.js',
    'src/ui/stepFinal.js',
  ];
  const forbidden = /\b(dpi|stl|beer-lambert|lithophane|mesh|extrud\w*)\b/i;
  for (const rel of customerFiles) {
    const raw = readFileSync(join(ROOT_DIR, rel), 'utf8');
    const stripped = raw
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .replace(/(^|\s)\/\/.*$/gm, '');
    const match = stripped.match(forbidden);
    assert.equal(match, null, `Technical jargon "${match?.[0]}" found in customer file ${rel}`);
  }
}

async function testFramingParitySpec() {
  mergeStudioDisplayConfig(null);
  const defCfg = getStudioDisplayConfig();

  // 1. Full uncropped 4:3 (2000x1500) lamp-1 wrap ≈ 225° (exact 224.89° at 132.47 mm printable height)
  const fullFourThreeSlot = {
    filename: 'family-portrait.jpg',
    naturalWidth: 2000,
    naturalHeight: 1500,
    crop: { x: 0, y: 0, w: 1, h: 1 },
  };
  const exactWrap = (((4 / 3) * 132.47) / (Math.PI * 90)) * 360;
  const nominalWrap1325 = (((4 / 3) * 132.5) / (Math.PI * 90)) * 360;
  const computedWrap = getSlotWrapDeg(fullFourThreeSlot, defCfg);
  approxEqual(computedWrap, exactWrap, 1e-6, '4:3 lamp-1 exact 132.47 mm wrapDeg');
  approxEqual(computedWrap, 224.89, 0.01, '4:3 lamp-1 matches Spec 224.89°');
  approxEqual(computedWrap, nominalWrap1325, 0.1, '4:3 lamp-1 within 0.1° of nominal 132.5 mm');
  const deadSpaceDeg = Math.min(
    defCfg.cylinder.maxDeadSpaceDeg,
    Math.max(defCfg.cylinder.minDeadSpaceDeg, Math.round(360 - computedWrap))
  );
  assert.equal(deadSpaceDeg, 135, '4:3 lamp-1 deadSpaceDeg matches Suite');
  assert.equal(360 - deadSpaceDeg, 225, '4:3 lamp-1 effectiveWrap rounds to 225°');

  const lamp1Bounds = getSlotWrapBounds('lamp-1', 0, [fullFourThreeSlot], defCfg);
  assert.equal(lamp1Bounds.minDeg, 360 - defCfg.cylinder.maxDeadSpaceDeg);
  assert.equal(lamp1Bounds.maxDeg, 360 - defCfg.cylinder.minDeadSpaceDeg);
  assert.ok(
    computedWrap >= lamp1Bounds.minDeg && computedWrap <= lamp1Bounds.maxDeg,
    `4:3 wrapDeg (${computedWrap}) must stay strictly inside [${lamp1Bounds.minDeg}, ${lamp1Bounds.maxDeg}]`
  );

  // 2. Live studio_display_config.cylinder overrides update printableHeightMm, wrapDeg, and dead-space bounds
  const customSuiteCfg = resolveStudioDisplayConfig({
    cylinder: {
      diameterMm: 90,
      heightMm: 140,
      topRimHeightMm: 2.5,
      bottomSkirtHeightMm: 5.0,
      bottomSkirtMm: 2.5, // bottomSkirtHeightMm must win over legacy bottomSkirtMm
      minDeadSpaceDeg: 60,
      maxDeadSpaceDeg: 300,
    },
    wrapLimits: {
      lamp1: { minDeg: 40, maxDeg: 350 }, // wider than Suite dead-space bounds -> must clamp to [60, 300]
    },
  });
  assert.equal(customSuiteCfg.cylinder.bottomSkirtHeightMm, 5.0);
  assert.equal(customSuiteCfg.cylinder.bottomSkirtMm, 5.0);
  assert.equal(customSuiteCfg.cylinder.printableHeightMm, 132.5);
  approxEqual(getSlotWrapDeg(fullFourThreeSlot, customSuiteCfg), nominalWrap1325, 1e-6);
  assert.equal(customSuiteCfg.wrapLimits.lamp1.minDeg, 60);
  assert.equal(customSuiteCfg.wrapLimits.lamp1.maxDeg, 300);

  // Legacy pre-parity cached defaults upgrade seamlessly to 2.5 / 5.03 / 132.47 mm and [60, 360]
  const legacyBandCfg = resolveStudioDisplayConfig({
    cylinder: { diameterMm: 90, heightMm: 140, topRimHeightMm: 3.6, bottomSkirtMm: 2.5 },
    wrapLimits: { lamp1: { minDeg: 55, maxDeg: 300 } },
  });
  assert.equal(legacyBandCfg.cylinder.topRimHeightMm, 2.5);
  assert.equal(legacyBandCfg.cylinder.bottomSkirtHeightMm, 5.03);
  assert.equal(legacyBandCfg.cylinder.printableHeightMm, 132.47);
  assert.equal(legacyBandCfg.wrapLimits.lamp1.minDeg, 60);
  assert.equal(legacyBandCfg.wrapLimits.lamp1.maxDeg, 360);

  // 3. Exact vertical UV band fractions match Spec (b)
  const band = getCylinderVerticalBandFractions(defCfg);
  approxEqual(band.topRimFrac, 2.5 / 140, 1e-6, 'topRimFrac');
  approxEqual(band.bottomSkirtFrac, 5.03 / 140, 1e-6, 'bottomSkirtFrac');
  approxEqual(band.activeBandFrac, 132.47 / 140, 1e-6, 'activeBandFrac');
  approxEqual(band.uvBottomFrac, 0.035929, 1e-5, 'bottom-up uvBottomFrac');
  approxEqual(band.uvTopFrac, 0.982143, 1e-5, 'bottom-up uvTopFrac');
  approxEqual(band.canvasTopFrac, 0.017857, 1e-5, 'top-down canvasTopFrac');
  approxEqual(band.canvasBottomFrac, 0.964071, 1e-5, 'top-down canvasBottomFrac');

  const customBand = getCylinderVerticalBandFractions({
    cylinder: { heightMm: 160, topRimHeightMm: 4, bottomSkirtHeightMm: 8 },
  });
  approxEqual(customBand.topRimFrac, 0.025, 1e-6, 'custom topRimFrac');
  approxEqual(customBand.bottomSkirtFrac, 0.05, 1e-6, 'custom bottomSkirtFrac');
  approxEqual(customBand.activeBandFrac, 0.925, 1e-6, 'custom activeBandFrac');

  // 4. Three.js CylinderGeometry horizontal wrap direction (rotation.y = Math.PI, camera on +Z, +Y up)
  const stageSrc = readFileSync(join(ROOT_DIR, 'src', 'engines', 'stage3D.js'), 'utf8');
  assert.ok(stageSrc.includes('outerShell.rotation.y = Math.PI'), 'stage3D outerShell must stay rotated by Math.PI');
  const geom = new THREE.CylinderGeometry(0.45, 0.45, 1.4, 32, 1, true);
  geom.rotateY(Math.PI);
  const posAttr = geom.attributes.position;
  const uvAttr = geom.attributes.uv;
  const findVertexAtU = (targetU) => {
    for (let i = 0; i < uvAttr.count; i += 1) {
      if (Math.abs(uvAttr.getX(i) - targetU) < 1e-6 && uvAttr.getY(i) === 1) {
        return { x: posAttr.getX(i), z: posAttr.getZ(i) };
      }
    }
    throw new Error(`No cylinder vertex found at u=${targetU}`);
  };
  const frontPt = findVertexAtU(angleDegToCylinderU(0));
  const leftPt = findVertexAtU(angleDegToCylinderU(-90));
  const rightPt = findVertexAtU(angleDegToCylinderU(90));
  const rearPt = findVertexAtU(angleDegToCylinderU(180));
  approxEqual(frontPt.x, 0, 1e-5, 'Front 0° x');
  approxEqual(frontPt.z, 0.45, 1e-5, 'Front 0° +z');
  approxEqual(leftPt.x, -0.45, 1e-5, 'Viewer LEFT -90° -x');
  approxEqual(leftPt.z, 0, 1e-5, 'Viewer LEFT -90° z');
  approxEqual(rightPt.x, 0.45, 1e-5, 'Viewer RIGHT +90° +x');
  approxEqual(rightPt.z, 0, 1e-5, 'Viewer RIGHT +90° z');
  approxEqual(rearPt.x, 0, 1e-5, 'Rear 180° x');
  approxEqual(rearPt.z, -0.45, 1e-5, 'Rear 180° -z');
  assert.ok(angleDegToCylinderU(-58) < 0.5, 'lamp-2 negative angleDeg (-58°) must sit on viewer LEFT (u < 0.5)');
  assert.ok(angleDegToCylinderU(58) > 0.5, 'lamp-2 positive angleDeg (+58°) must sit on viewer RIGHT (u > 0.5)');
  geom.dispose();

  // 5. Complete valid lamp-1 2000x1500 submission payload with strict finite numeric assertions
  const TS = { _sentinel: 'serverTimestamp' };
  const writes = [];
  const res = await firebaseStagingAdapter.submit(
    {
      orderRef: 'KK-4R3P',
      isRevision: false,
      productId: 'lamp-1',
      orientation: 'portrait',
      orientationAutoDetected: true,
      customer: {
        firstName: 'Jordan',
        contactChannel: 'email',
        contactValue: 'jordan@example.com',
        notes: '',
      },
      slots: [fullFourThreeSlot],
    },
    {
      storage: createMemoryStorage(),
      preparePhoto: async () => ({
        filename: 'family-portrait.jpg',
        naturalWidth: 2000,
        naturalHeight: 1500,
        preparedWidth: 2000,
        preparedHeight: 1500,
        thumbnailDataUrl: 'data:image/jpeg;base64,/9j/4AAQSkZJRg==',
        chunks: [makeFakeBase64(120_000)],
      }),
      firestoreClient: {
        createDocId: () => 'parityDocId000001',
        writeDoc: async (segments, data) => writes.push({ segments, data }),
        serverTimestamp: () => TS,
      },
    }
  );
  assert.equal(res.ok, true);
  assert.equal(writes.length, 2);
  const parentDoc = writes[1].data;
  assertSatisfiesIntakeSubmissionRules(parentDoc, res.submissionId, TS);
  const spec = parentDoc.photoSpecs[0];
  for (const field of ['slotIndex', 'naturalWidth', 'naturalHeight', 'preparedWidth', 'preparedHeight', 'wrapDeg', 'angleDeg', 'chunkCount']) {
    assert.equal(typeof spec[field], 'number', `photoSpecs[0].${field} must be a number`);
    assert.ok(Number.isFinite(spec[field]), `photoSpecs[0].${field} must be finite`);
  }
  for (const axis of ['x', 'y', 'w', 'h']) {
    assert.equal(typeof spec.crop[axis], 'number', `photoSpecs[0].crop.${axis} must be a number`);
    assert.ok(Number.isFinite(spec.crop[axis]), `photoSpecs[0].crop.${axis} must be finite`);
  }
  assert.equal(spec.slotIndex, 0);
  assert.equal(spec.filename, 'family-portrait.jpg');
  assert.equal(spec.naturalWidth, 2000);
  assert.equal(spec.naturalHeight, 1500);
  assert.equal(spec.preparedWidth, 2000);
  assert.equal(spec.preparedHeight, 1500);
  assert.deepEqual(spec.crop, { x: 0, y: 0, w: 1, h: 1 });
  approxEqual(spec.wrapDeg, 224.89, 0.01, 'submitted lamp-1 4:3 wrapDeg');
  assert.ok(spec.wrapDeg >= lamp1Bounds.minDeg && spec.wrapDeg <= lamp1Bounds.maxDeg);
  assert.equal(spec.angleDeg, 0);
  assert.equal(spec.clarityLevel, 'great');
  assert.ok(spec.thumbnailDataUrl.startsWith('data:image/jpeg;base64,'));
  assert.equal(spec.chunkCount, 1);

  // Edge-case payload resilience: preserve angleDeg=0, reject NaN inputs, prevent crop sum > 1
  const edgePayload = buildSubmissionPayload(
    {
      orderRef: 'KK-EDGE',
      productId: 'lamp-2',
      cyl2Mode: 'opposite',
      slots: [
        { filename: 'a.jpg', naturalWidth: 2000, naturalHeight: 1500, crop: { x: 0.12345, y: 0.12345, w: 0.87655, h: 0.87655 }, angleDeg: 0 },
        { filename: 'b.jpg', naturalWidth: 1600, naturalHeight: 2000, crop: { x: 0, y: 0, w: 1, h: 1 }, angleDeg: Number.NaN },
      ],
    },
    {
      preparedPhotos: [
        { naturalWidth: Number.NaN, naturalHeight: undefined, preparedWidth: 2000, preparedHeight: 1500, chunks: ['abc', 'def'] },
        { naturalWidth: 1600, naturalHeight: 2000, preparedWidth: 1600, preparedHeight: 2000, chunks: ['xyz'] },
      ],
    }
  );
  assert.equal(edgePayload.photoSpecs[0].angleDeg, 0, 'lamp-2 angleDeg=0 must be preserved');
  assert.equal(edgePayload.photoSpecs[1].angleDeg, 58, 'lamp-2 NaN angleDeg must fall back safely');
  assert.equal(edgePayload.photoSpecs[0].naturalWidth, 2000);
  assert.equal(edgePayload.photoSpecs[0].naturalHeight, 1500);
  assert.equal(edgePayload.photoSpecs[0].chunkCount, 2);
  assert.ok(edgePayload.photoSpecs[0].crop.x + edgePayload.photoSpecs[0].crop.w <= 1);
  assert.ok(edgePayload.photoSpecs[0].crop.y + edgePayload.photoSpecs[0].crop.h <= 1);
}

async function testRearWallGateAndCaptionParity() {
  mergeStudioDisplayConfig(null);
  const defCfg = getStudioDisplayConfig();

  // 1. Caption physical constants & helper flags
  assert.equal(FLAT_CAPTION_HEIGHT_MM, 15);
  assert.equal(CYL_CAPTION_HEIGHT_MM, 16);
  assert.equal(CAPTION_SPEC.FLAT_CAPTION_HEIGHT_MM, 15);
  assert.equal(CAPTION_SPEC.CYL_CAPTION_HEIGHT_MM, 16);
  assert.equal(CAPTION_SPEC.MAX_CHARS, 35);
  assert.equal(isCaptionReserved({ enabled: false, text: 'HI' }), false);
  assert.equal(isCaptionReserved({ enabled: true, text: '   ' }), true);
  assert.equal(isCaptionActive({ enabled: true, text: '   ' }), false);
  assert.equal(isCaptionActive({ enabled: true, text: 'BABY LEO · 2026' }), true);

  // 2. Effective cylinder config honors explicit rearWallChoice without mutating default singleton
  assert.equal(resolveEffectiveCylinderConfig(defCfg, null).cylinder.rearWallMode, 'diffused');
  const solidOverride = resolveEffectiveCylinderConfig(defCfg, 'solid');
  assert.equal(solidOverride.cylinder.rearWallMode, 'solid');
  assert.equal(defCfg.cylinder.rearWallMode, 'diffused');

  // 3. Required-step readiness gate on lamp-1
  const lamp1 = createIntakeStore('?style=lamp');
  const lamp1Events = [];
  lamp1.subscribe((_s, type, detail) => lamp1Events.push({ type, detail }));
  assert.equal(lamp1.getState().rearWallChoice, null);
  assert.equal(getEffectiveRearWallMode(lamp1.getState(), defCfg), 'diffused');
  assert.equal(lamp1.hasAllRequiredChoices(), false);
  assert.equal(lamp1.getFirstMissingRequirement().kind, 'photo-1');
  assert.equal(lamp1.setActiveStep(3), false);
  assert.equal(lamp1Events.at(-1).detail.target, 'photo-1');

  lamp1.setUploadedPhoto(0, { filename: 'sunset.jpg', naturalWidth: 2000, naturalHeight: 1500 });
  assert.equal(lamp1.hasAllRequiredPhotos(), true);
  assert.equal(lamp1.hasAllRequiredChoices(), false);
  assert.equal(lamp1.getFirstMissingRequirement().kind, 'rear-wall');
  assert.equal(lamp1.setActiveStep(3), false);
  assert.equal(lamp1Events.at(-1).detail.target, 'rear-wall');

  // Invalid rear-wall choices are ignored
  assert.equal(lamp1.setRearWallChoice('neon'), false);
  assert.equal(lamp1.hasAllRequiredChoices(), false);

  // Valid rear-wall choice unlocks Step 3 immediately & requests gentle camera orbit
  assert.equal(lamp1.setRearWallChoice('solid'), true);
  assert.equal(lamp1Events.at(-1).type, 'rear-wall');
  assert.equal(lamp1Events.at(-1).detail.swingCamera, true);
  assert.equal(hasAllRequiredChoices(lamp1.getState()), true);
  assert.equal(getFirstMissingRequirement(lamp1.getState()), null);
  assert.equal(lamp1.setActiveStep(3), true);

  // Toggling caption ON with empty/whitespace text never blocks checkout
  lamp1.setCaption({ enabled: true, text: '    ' });
  assert.equal(lamp1.hasAllRequiredChoices(), true);
  assert.equal(lamp1.setActiveStep(3), true);

  // Step 1 -> Step 2 with spotlightMissing flags photo-1 when still on sample
  const fresh = createIntakeStore('?style=lamp');
  let stepDetail = null;
  fresh.subscribe((_s, type, detail) => {
    if (type === 'step') stepDetail = detail;
  });
  fresh.setActiveStep(2, { spotlightMissing: true });
  assert.equal(stepDetail?.spotlightUpload1, true);

  // 4. Required-step gate on lamp-2: strict priority Photo 1 -> Photo 2 -> rear-wall
  const lamp2 = createIntakeStore('?style=lamp-2');
  assert.equal(lamp2.getFirstMissingRequirement().kind, 'photo-1');
  assert.equal(lamp2.setActiveStep(3), false);
  lamp2.setUploadedPhoto(0, { filename: 'p1.jpg', naturalWidth: 1600, naturalHeight: 2000 });
  assert.equal(lamp2.getFirstMissingRequirement().kind, 'photo-2');
  assert.equal(lamp2.setActiveStep(3), false);
  lamp2.setUploadedPhoto(1, { filename: 'p2.jpg', naturalWidth: 1600, naturalHeight: 2000 });
  assert.equal(lamp2.getFirstMissingRequirement().kind, 'rear-wall');
  assert.equal(lamp2.setActiveStep(3), false);
  lamp2.setRearWallChoice('diffused');
  assert.equal(lamp2.hasAllRequiredChoices(), true);
  assert.equal(lamp2.setActiveStep(3), true);

  // 5. frame-1 unlocks strictly on Photo 1 upload even while rearWallChoice is null
  const plaque = createIntakeStore('?style=frame');
  assert.equal(plaque.getState().rearWallChoice, null);
  assert.equal(plaque.setActiveStep(3), false);
  plaque.setUploadedPhoto(0, { filename: 'portrait.jpg', naturalWidth: 2000, naturalHeight: 3000 });
  assert.equal(plaque.hasAllRequiredChoices(), true);
  assert.equal(plaque.setActiveStep(3), true);

  // 6. Auto-shortened crop ratios for frame-1 Portrait (108/129) & Landscape (144/93)
  approxEqual(getPlaqueAspectRatio('portrait', defCfg, false), 108 / 144, 1e-6, 'plaque portrait OFF');
  approxEqual(getPlaqueAspectRatio('portrait', defCfg, true), 108 / 129, 1e-6, 'plaque portrait ON');
  approxEqual(getPlaqueAspectRatio('landscape', defCfg, false), 144 / 108, 1e-6, 'plaque landscape OFF');
  approxEqual(getPlaqueAspectRatio('landscape', defCfg, true), 144 / 93, 1e-6, 'plaque landscape ON');
  assert.equal(getPlaquePhotoDimensionsMm('portrait', defCfg, true).heightMm, 129);
  assert.equal(getPlaquePhotoDimensionsMm('landscape', defCfg, true).heightMm, 93);

  const portraitOffCrop = plaque.getState().slots[0].crop;
  approxEqual((portraitOffCrop.w * 2000) / (portraitOffCrop.h * 3000), 108 / 144, 0.002, 'store portrait OFF ratio');
  plaque.setCaption({ enabled: true, text: 'BABY LEO · 2026', fontId: 'serif', style: 'light-band' });
  const portraitOnCrop = plaque.getState().slots[0].crop;
  approxEqual((portraitOnCrop.w * 2000) / (portraitOnCrop.h * 3000), 108 / 129, 0.002, 'store portrait ON ratio');

  plaque.setOrientation('landscape', true);
  const landOnCrop = plaque.getState().slots[0].crop;
  approxEqual((landOnCrop.w * 2000) / (landOnCrop.h * 3000), 144 / 93, 0.002, 'store landscape ON ratio');
  plaque.setCaption({ enabled: false });
  const landOffCrop = plaque.getState().slots[0].crop;
  approxEqual((landOffCrop.w * 2000) / (landOffCrop.h * 3000), 144 / 108, 0.002, 'store landscape restored OFF ratio');

  // 7. Auto-shortened cylinder photo height (`printableHeightMm - 16`)
  approxEqual(getEffectiveCylinderPhotoHeightMm(defCfg, false), 132.47, 1e-6, 'cylinder OFF height');
  approxEqual(getEffectiveCylinderPhotoHeightMm(defCfg, true), 116.47, 1e-6, 'cylinder ON height (default 132.47 - 16)');
  const nominal1325Cfg = resolveStudioDisplayConfig({ cylinder: { bottomSkirtHeightMm: 5.0 } });
  approxEqual(getEffectiveCylinderPhotoHeightMm(nominal1325Cfg, true), 116.5, 1e-6, 'cylinder ON height (132.5 - 16)');
  const wrapOff = computeCylinderWrapDeg(2000, 1500, nominal1325Cfg, false);
  const wrapOn = computeCylinderWrapDeg(2000, 1500, nominal1325Cfg, true);
  approxEqual(wrapOff, (((4 / 3) * 132.5) / (Math.PI * 90)) * 360, 1e-6, 'lamp-1 wrap OFF');
  approxEqual(wrapOn, (((4 / 3) * 116.5) / (Math.PI * 90)) * 360, 1e-6, 'lamp-1 wrap ON (116.5 mm)');
  assert.ok(wrapOn < wrapOff, 'Shortening cylinder photo height for caption narrows horizontal wrap for zero stretch');

  // Live clarity uses shortened physical photo height when caption is enabled
  const baseClarity = evaluateLiveClarity(0, {
    productId: 'lamp-1',
    orientation: 'portrait',
    caption: { enabled: false, text: '' },
    slots: [{ naturalWidth: 720, naturalHeight: 900, crop: { x: 0, y: 0, w: 1, h: 1 } }],
  });
  const capClarity = evaluateLiveClarity(0, {
    productId: 'lamp-1',
    orientation: 'portrait',
    caption: { enabled: true, text: 'OUR HOME' },
    slots: [{ naturalWidth: 720, naturalHeight: 900, crop: { x: 0, y: 0, w: 1, h: 1 } }],
  });
  approxEqual(baseClarity.effectivePxPerIn, 900 / (132.47 / 25.4), 0.15, 'lamp-1 clarity OFF');
  approxEqual(capClarity.effectivePxPerIn, 900 / (116.47 / 25.4), 0.15, 'lamp-1 clarity ON');

  // 8. lamp-2 caption arc placement (`front` combined vs `opposite`/`custom` beneath Photo 1)
  const frontArc = getLamp2CaptionArc({ angleDeg: -58 }, { angleDeg: 58 }, 'front', 100, 100);
  assert.equal(frontArc.centerDeg, 0);
  assert.equal(frontArc.spanDeg, 216);
  const oppArc = getLamp2CaptionArc({ angleDeg: 0 }, { angleDeg: 180 }, 'opposite', 120, 130);
  assert.equal(oppArc.centerDeg, 0);
  assert.equal(oppArc.spanDeg, 120);
  const customArc = getLamp2CaptionArc({ angleDeg: -42 }, { angleDeg: 110 }, 'custom', 95, 105);
  assert.equal(customArc.centerDeg, -42);
  assert.equal(customArc.spanDeg, 95);

  // 9. drawCaptionStrip grayscale luminance, divider & auto-fit font sizing check
  const makeMockCtx = () => {
    const fills = [];
    const texts = [];
    let currentFontSize = 32;
    return {
      fills,
      texts,
      fillStyle: '',
      textAlign: '',
      textBaseline: '',
      set font(val) {
        this._font = val;
        const m = /(\d+(?:\.\d+)?)px/.exec(val);
        if (m) currentFontSize = Number(m[1]);
      },
      get font() {
        return this._font;
      },
      save() {},
      restore() {},
      beginPath() {},
      rect() {},
      clip() {},
      fillRect(x, y, w, h) {
        fills.push({ x, y, w, h, fillStyle: this.fillStyle });
      },
      measureText(str) {
        return { width: String(str).length * currentFontSize * 0.62 };
      },
      fillText(text, x, y, maxWidth) {
        texts.push({ text, x, y, maxWidth, fontSize: currentFontSize, fillStyle: this.fillStyle, font: this._font });
      },
    };
  };

  const lightCtx = makeMockCtx();
  drawCaptionStrip(lightCtx, { x: 0, y: 917, w: 768, h: 107 }, {
    enabled: true,
    text: '  BABY LEO · 2026  ',
    fontId: 'serif',
    style: 'light-band',
  });
  assert.equal(lightCtx.fills[0].fillStyle, '#F2F2F2');
  assert.equal(lightCtx.fills[1].fillStyle, '#B8B8B8');
  assert.ok(lightCtx.fills[1].h >= 1 && lightCtx.fills[1].h <= 3);
  assert.equal(lightCtx.texts[0].text, 'BABY LEO · 2026');
  assert.equal(lightCtx.texts[0].fillStyle, '#1E1E1E');
  assert.ok(lightCtx.texts[0].font.includes('Playfair Display'));

  const darkCtx = makeMockCtx();
  const longText = 'A'.repeat(50); // capped to 35
  drawCaptionStrip(darkCtx, { x: 0, y: 0, w: 420, h: 88 }, {
    enabled: true,
    text: longText,
    fontId: 'script',
    style: 'dark-band',
  });
  assert.equal(darkCtx.fills[0].fillStyle, '#242424');
  assert.equal(darkCtx.fills[1].fillStyle, '#5A5A5A');
  assert.equal(darkCtx.texts[0].text.length, 35);
  assert.equal(darkCtx.texts[0].fillStyle, '#F6F6F6');
  assert.ok(darkCtx.texts[0].font.includes('Caveat'));
  assert.ok(darkCtx.texts[0].fontSize < 88 * 0.72, 'Long 35-char caption must shrink to fit 1 line');

  // 9b. Single-source-of-truth 9-font registry, fallback safety, and rendering across all 9 fonts
  assert.equal(CAPTION_FONTS.length, 9, 'CAPTION_FONTS must contain all 9 curated print-safe fonts');
  assert.deepEqual(CAPTION_FONT_IDS, [
    'serif',
    'engraved',
    'editorial',
    'sans',
    'geometric',
    'rounded',
    'script',
    'romantic',
    'brush',
  ]);
  for (const font of CAPTION_FONTS) {
    assert.equal(typeof font.id, 'string');
    assert.equal(typeof font.label, 'string');
    assert.ok(['classic', 'modern', 'handwritten'].includes(font.category), `Invalid category for ${font.id}`);
    assert.ok(typeof font.family === 'string' && font.family.length > 0);
    assert.ok([400, 700, 800].includes(font.weight), `Invalid weight for ${font.id}: ${font.weight}`);
    assert.ok(Number.isFinite(font.scaleFactor) && font.scaleFactor >= 0.8 && font.scaleFactor <= 1.4);
    assert.ok(Number.isFinite(font.yOffsetRatio) && Math.abs(font.yOffsetRatio) <= 0.1);
    assert.ok(Number.isFinite(font.letterSpacingEm) && font.letterSpacingEm >= 0 && font.letterSpacingEm <= 0.15);
    assert.equal(getCaptionFontById(font.id), font, `getCaptionFontById must resolve ${font.id}`);

    // Render each font cleanly via drawCaptionStrip with letterSpacing support check
    const mockCtx = makeMockCtx();
    mockCtx.letterSpacing = '0px';
    drawCaptionStrip(mockCtx, { x: 0, y: 0, w: 768, h: 107 }, {
      enabled: true,
      text: 'BABY LEO · 2026',
      fontId: font.id,
      style: font.category === 'handwritten' ? 'dark-band' : 'light-band',
    });
    assert.equal(mockCtx.texts.length, 1, `drawCaptionStrip must draw text for ${font.id}`);
    assert.ok(mockCtx.texts[0].font.includes(`${font.weight} `), `Font weight mismatch for ${font.id}`);
    assert.ok(mockCtx.texts[0].font.includes(font.family), `Font family mismatch for ${font.id}`);
    assert.equal(mockCtx.letterSpacing, '0px', `drawCaptionStrip must reset letterSpacing for ${font.id}`);
  }
  assert.equal(getCaptionFontById('unknown-font-id').id, 'serif', 'Unknown fontId must fall back to serif');
  assert.equal(getCaptionFontById(null).id, 'serif', 'Null fontId must fall back to serif');
  assert.equal(getCaptionFontById('').id, 'serif', 'Empty fontId must fall back to serif');
  assert.equal(await ensureCaptionFontLoaded('engraved'), false, 'ensureCaptionFontLoaded resolves safely in Node');

  // Submission payload accepts newly added font IDs ("engraved", "romantic", "brush") cleanly
  const fontTs = { _sentinel: 'serverTimestamp-font' };
  for (const newFontId of ['engraved', 'romantic', 'brush']) {
    const fontPayload = buildSubmissionPayload(
      {
        orderRef: 'KK-FNT9',
        productId: 'lamp-1',
        rearWallChoice: 'diffused',
        caption: { enabled: true, text: 'BABY LEO · 2026', fontId: newFontId, style: 'light-band' },
        customer: { firstName: 'Mia', contactChannel: 'email', contactValue: 'mia@example.com' },
        slots: [{ filename: 'p.jpg', naturalWidth: 2000, naturalHeight: 1500, crop: { x: 0, y: 0, w: 1, h: 1 } }],
      },
      {
        createdAt: fontTs,
        preparedPhotos: [{ naturalWidth: 2000, naturalHeight: 1500, preparedWidth: 2000, preparedHeight: 1500, chunks: ['x'] }],
      }
    );
    assert.equal(fontPayload.caption.fontId, newFontId);
    assertSatisfiesIntakeSubmissionRules(fontPayload, `fontDoc_${newFontId}`, fontTs);
  }

  // 10. Submission payloads with rearWallMode & caption satisfy Firestore rules
  const TS = { _sentinel: 'serverTimestamp' };
  const lamp1Payload = buildSubmissionPayload(
    {
      orderRef: 'KK-CAP1',
      productId: 'lamp-1',
      rearWallChoice: 'solid',
      caption: { enabled: true, text: '  SUMMER 2026  ', fontId: 'sans', style: 'dark-band' },
      customer: { firstName: 'Mia', contactChannel: 'email', contactValue: 'mia@example.com' },
      slots: [{ filename: 'beach.jpg', naturalWidth: 2000, naturalHeight: 1500, crop: { x: 0, y: 0, w: 1, h: 1 } }],
    },
    {
      createdAt: TS,
      preparedPhotos: [{ naturalWidth: 2000, naturalHeight: 1500, preparedWidth: 2000, preparedHeight: 1500, chunks: ['x'] }],
    }
  );
  assertSatisfiesIntakeSubmissionRules(lamp1Payload, 'captionLamp1Doc01', TS);
  assert.equal(lamp1Payload.rearWallMode, 'solid');
  assert.deepEqual(lamp1Payload.caption, {
    enabled: true,
    text: 'SUMMER 2026',
    fontId: 'sans',
    style: 'dark-band',
    stripHeightMm: 16,
  });
  approxEqual(
    lamp1Payload.photoSpecs[0].wrapDeg,
    (((4 / 3) * 116.47) / (Math.PI * 90)) * 360,
    0.05,
    'submitted captioned lamp-1 wrapDeg'
  );

  const plaquePayload = buildSubmissionPayload(
    {
      orderRef: 'KK-CAP2',
      productId: 'frame-1',
      orientation: 'portrait',
      rearWallChoice: 'solid', // ignored -> frame-1 rearWallMode must always be null
      caption: { enabled: true, text: 'THE KRAUSE FAMILY', fontId: 'serif', style: 'light-band' },
      customer: { firstName: 'Mia', contactChannel: 'sms', contactValue: '403-555-0199' },
      slots: [{ filename: 'fam.jpg', naturalWidth: 1080, naturalHeight: 1290, crop: { x: 0, y: 0, w: 1, h: 1 } }],
    },
    {
      createdAt: TS,
      preparedPhotos: [{ naturalWidth: 1080, naturalHeight: 1290, preparedWidth: 1080, preparedHeight: 1290, chunks: ['x'] }],
    }
  );
  assertSatisfiesIntakeSubmissionRules(plaquePayload, 'captionFrameDoc02', TS);
  assert.equal(plaquePayload.rearWallMode, null);
  assert.deepEqual(plaquePayload.caption, {
    enabled: true,
    text: 'THE KRAUSE FAMILY',
    fontId: 'serif',
    style: 'light-band',
    stripHeightMm: 15,
  });

  // Enabled caption with empty text normalizes to enabled: false, stripHeightMm: 0 & refits frame-1 crop to 3:4
  const blankCapPlaque = buildSubmissionPayload(
    {
      orderRef: 'KK-CAP3',
      productId: 'frame-1',
      orientation: 'portrait',
      caption: { enabled: true, text: '   ', fontId: 'script', style: 'dark-band' },
      customer: { firstName: 'Mia', contactChannel: 'messenger', contactValue: 'Mia K' },
      slots: [{ filename: 'fam.jpg', naturalWidth: 1200, naturalHeight: 1600, crop: { x: 0, y: 0.05, w: 1, h: 0.8958 } }],
    },
    {
      createdAt: TS,
      preparedPhotos: [{ naturalWidth: 1200, naturalHeight: 1600, preparedWidth: 1200, preparedHeight: 1600, chunks: ['x'] }],
    }
  );
  assertSatisfiesIntakeSubmissionRules(blankCapPlaque, 'captionBlankDoc03', TS);
  assert.equal(blankCapPlaque.caption.enabled, false);
  assert.equal(blankCapPlaque.caption.text, '');
  assert.equal(blankCapPlaque.caption.stripHeightMm, 0);
  const bc = blankCapPlaque.photoSpecs[0].crop;
  approxEqual((bc.w * 1200) / (bc.h * 1600), 3 / 4, 0.005, 'blank-caption plaque crop refitted to 3:4');
}

/**
 * Software pixel-backed 2D canvas for exact mid-height rear wall RGBA pixel verification in Node.
 */
function createSoftwarePixelCanvas(width, height) {
  let w = Math.max(1, Math.round(width));
  let h = Math.max(1, Math.round(height));
  let pixels = new Uint8ClampedArray(w * h * 4);

  function parseColor(str) {
    if (typeof str !== 'string') return [0, 0, 0, 1];
    const s = str.trim();
    if (s.startsWith('#')) {
      const hex = s.slice(1);
      if (hex.length === 6) {
        return [
          parseInt(hex.slice(0, 2), 16),
          parseInt(hex.slice(2, 4), 16),
          parseInt(hex.slice(4, 6), 16),
          1,
        ];
      }
    }
    const m = /^rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)(?:\s*,\s*([\d.]+))?\s*\)$/i.exec(s);
    if (m) {
      return [
        Math.max(0, Math.min(255, Number(m[1]))),
        Math.max(0, Math.min(255, Number(m[2]))),
        Math.max(0, Math.min(255, Number(m[3]))),
        m[4] !== undefined ? Math.max(0, Math.min(1, Number(m[4]))) : 1,
      ];
    }
    return [0, 0, 0, 1];
  }

  function sampleGradient(grad, x, y) {
    const dx = grad.x1 - grad.x0;
    const dy = grad.y1 - grad.y0;
    const lenSq = dx * dx + dy * dy;
    const t = lenSq > 1e-6 ? Math.max(0, Math.min(1, ((x - grad.x0) * dx + (y - grad.y0) * dy) / lenSq)) : 0;
    const stops = grad.stops;
    if (stops.length === 0) return [0, 0, 0, 1];
    if (t <= stops[0].t) return stops[0].rgba;
    for (let i = 1; i < stops.length; i += 1) {
      if (t <= stops[i].t) {
        const a = stops[i - 1];
        const b = stops[i];
        const f = b.t > a.t ? (t - a.t) / (b.t - a.t) : 0;
        return [
          a.rgba[0] + (b.rgba[0] - a.rgba[0]) * f,
          a.rgba[1] + (b.rgba[1] - a.rgba[1]) * f,
          a.rgba[2] + (b.rgba[2] - a.rgba[2]) * f,
          a.rgba[3] + (b.rgba[3] - a.rgba[3]) * f,
        ];
      }
    }
    return stops[stops.length - 1].rgba;
  }

  function blendPixel(idx, r, g, b, a) {
    if (a <= 0) return;
    if (a >= 0.999) {
      pixels[idx] = Math.round(r);
      pixels[idx + 1] = Math.round(g);
      pixels[idx + 2] = Math.round(b);
      pixels[idx + 3] = 255;
      return;
    }
    const inv = 1 - a;
    pixels[idx] = Math.round(r * a + pixels[idx] * inv);
    pixels[idx + 1] = Math.round(g * a + pixels[idx + 1] * inv);
    pixels[idx + 2] = Math.round(b * a + pixels[idx + 2] * inv);
    pixels[idx + 3] = 255;
  }

  const ctx = {
    fillStyle: '#000000',
    strokeStyle: '#000000',
    lineWidth: 1,
    lineCap: 'butt',
    font: '',
    textAlign: 'left',
    textBaseline: 'alphabetic',
    shadowColor: '',
    shadowBlur: 0,
    imageSmoothingEnabled: true,
    imageSmoothingQuality: 'high',
    save() {},
    restore() {},
    beginPath() {},
    roundRect() {},
    rect() {},
    arc() {},
    moveTo() {},
    lineTo() {},
    clip() {},
    fill() {},
    stroke() {},
    setLineDash() {},
    strokeRect() {},
    fillText() {},
    measureText(str) {
      return { width: String(str || '').length * 14 };
    },
    createLinearGradient(x0, y0, x1, y1) {
      const grad = { _isGrad: true, x0, y0, x1, y1, stops: [] };
      grad.addColorStop = (t, color) => {
        grad.stops.push({ t: Math.max(0, Math.min(1, Number(t))), rgba: parseColor(color) });
        grad.stops.sort((a, b) => a.t - b.t);
      };
      return grad;
    },
    createRadialGradient(x0, y0, _r0, x1, y1) {
      return this.createLinearGradient(x0, y0, x1, y1);
    },
    fillRect(rx, ry, rw, rh) {
      const xStart = Math.max(0, Math.floor(rx));
      const yStart = Math.max(0, Math.floor(ry));
      const xEnd = Math.min(w, Math.ceil(rx + rw));
      const yEnd = Math.min(h, Math.ceil(ry + rh));
      if (xEnd <= xStart || yEnd <= yStart) return;
      const isGrad = Boolean(this.fillStyle && this.fillStyle._isGrad);
      const solid = isGrad ? null : parseColor(this.fillStyle);
      for (let py = yStart; py < yEnd; py += 1) {
        const rowOff = py * w * 4;
        for (let px = xStart; px < xEnd; px += 1) {
          const [r, g, b, a] = isGrad ? sampleGradient(this.fillStyle, px, py) : solid;
          blendPixel(rowOff + px * 4, r, g, b, a);
        }
      }
    },
    getImageData(sx, sy, sw, sh) {
      const outW = Math.max(1, Math.round(sw));
      const outH = Math.max(1, Math.round(sh));
      const data = new Uint8ClampedArray(outW * outH * 4);
      const bx = Math.round(sx);
      const by = Math.round(sy);
      for (let y = 0; y < outH; y += 1) {
        const syi = by + y;
        if (syi < 0 || syi >= h) continue;
        for (let x = 0; x < outW; x += 1) {
          const sxi = bx + x;
          if (sxi < 0 || sxi >= w) continue;
          const si = (syi * w + sxi) * 4;
          const di = (y * outW + x) * 4;
          data[di] = pixels[si];
          data[di + 1] = pixels[si + 1];
          data[di + 2] = pixels[si + 2];
          data[di + 3] = pixels[si + 3];
        }
      }
      return { width: outW, height: outH, data };
    },
    putImageData(imgData, dx, dy) {
      const bx = Math.round(dx);
      const by = Math.round(dy);
      const sw = imgData.width;
      const sh = imgData.height;
      const src = imgData.data;
      for (let y = 0; y < sh; y += 1) {
        const dyi = by + y;
        if (dyi < 0 || dyi >= h) continue;
        for (let x = 0; x < sw; x += 1) {
          const dxi = bx + x;
          if (dxi < 0 || dxi >= w) continue;
          const si = (y * sw + x) * 4;
          const di = (dyi * w + dxi) * 4;
          pixels[di] = src[si];
          pixels[di + 1] = src[si + 1];
          pixels[di + 2] = src[si + 2];
          pixels[di + 3] = src[si + 3];
        }
      }
    },
    drawImage(src, sx, sy, sw, sh, dx, dy, dw, dh) {
      const xStart = Math.max(0, Math.floor(dx));
      const yStart = Math.max(0, Math.floor(dy));
      const xEnd = Math.min(w, Math.ceil(dx + dw));
      const yEnd = Math.min(h, Math.ceil(dy + dh));
      if (xEnd <= xStart || yEnd <= yStart) return;
      const srcPixels = src?._getPixels?.();
      const srcW = src?.width || 1;
      const srcH = src?.height || 1;
      for (let py = yStart; py < yEnd; py += 1) {
        const v = (py - dy) / Math.max(1, dh);
        const syi = Math.max(0, Math.min(srcH - 1, Math.floor(sy + v * sh)));
        const rowOff = py * w * 4;
        for (let px = xStart; px < xEnd; px += 1) {
          const u = (px - dx) / Math.max(1, dw);
          const sxi = Math.max(0, Math.min(srcW - 1, Math.floor(sx + u * sw)));
          if (srcPixels) {
            const si = (syi * srcW + sxi) * 4;
            blendPixel(rowOff + px * 4, srcPixels[si], srcPixels[si + 1], srcPixels[si + 2], srcPixels[si + 3] / 255);
          } else {
            blendPixel(rowOff + px * 4, 160, 140, 120, 1);
          }
        }
      }
    },
  };

  return {
    get width() {
      return w;
    },
    set width(nextW) {
      const nw = Math.max(1, Math.round(nextW));
      if (nw !== w) {
        w = nw;
        pixels = new Uint8ClampedArray(w * h * 4);
      }
    },
    get height() {
      return h;
    },
    set height(nextH) {
      const nh = Math.max(1, Math.round(nextH));
      if (nh !== h) {
        h = nh;
        pixels = new Uint8ClampedArray(w * h * 4);
      }
    },
    getContext: () => ctx,
    _getPixels: () => pixels,
    samplePixel(x, y) {
      const cx = Math.max(0, Math.min(w - 1, Math.floor(x)));
      const cy = Math.max(0, Math.min(h - 1, Math.floor(y)));
      const i = (cy * w + cx) * 4;
      return { r: pixels[i], g: pixels[i + 1], b: pixels[i + 2], a: pixels[i + 3] };
    },
  };
}

function testMidHeightCylinderRearWallPixels() {
  mergeStudioDisplayConfig(null);
  const engine = createLitTextureEngine({ createCanvas: createSoftwarePixelCanvas });
  const fakePhoto = createSoftwarePixelCanvas(160, 120);
  const pCtx = fakePhoto.getContext('2d');
  pCtx.fillStyle = '#909090';
  pCtx.fillRect(0, 0, 160, 120);
  fakePhoto.naturalWidth = 2000;
  fakePhoto.naturalHeight = 1500;

  // Test BOTH local defaults (2.4 mm) AND Firestore-synced Suite solid config (3.8 mm!)
  const firestoreSolidCfg = resolveStudioDisplayConfig({
    cylinder: { rearWallMode: 'solid', rearWallThicknessMm: 3.8 },
  });

  for (const [label, baseCfg] of [
    ['default config', defaultStudioDisplayConfig],
    ['firestore solid (3.8 mm) override', firestoreSolidCfg],
  ]) {
    const baseState = {
      productId: 'lamp-1',
      orientation: 'portrait',
      caption: { enabled: false, text: '' },
      slots: [
        {
          image: fakePhoto,
          naturalWidth: 2000,
          naturalHeight: 1500,
          crop: { x: 0, y: 0, w: 1, h: 1 },
          angleDeg: 0,
          isSample: false,
        },
      ],
    };

    const diffCanvas = engine.updateCylinderTexture({ ...baseState, rearWallChoice: 'diffused' }, baseCfg);
    const W = diffCanvas.width;
    const H = diffCanvas.height;
    const midY = Math.floor(H * 0.5);
    const rearLeftX = Math.floor(W * 0.05);
    const rearRightX = Math.floor(W * 0.95);
    const diffLeft = diffCanvas.samplePixel(rearLeftX, midY);
    const diffRight = diffCanvas.samplePixel(rearRightX, midY);
    const diffSkirt = diffCanvas.samplePixel(rearLeftX, Math.floor(H * 0.985));

    for (const [side, px] of [
      ['left 5%', diffLeft],
      ['right 95%', diffRight],
    ]) {
      assert.ok(
        px.r >= 180 && px.g >= 165 && px.b >= 135,
        `${label} diffused mid-height (${side}) must glow warm ivory (>= 180/165/135), got RGB(${px.r}, ${px.g}, ${px.b})`
      );
      assert.ok(px.r >= px.g && px.g >= px.b, `${label} diffused (${side}) must keep warm 4000K tint`);
    }
    assert.ok(
      diffSkirt.r < diffLeft.r,
      `${label} 5 mm structural bottom skirt (${diffSkirt.r}) must never glow brighter than diffused rear wall (${diffLeft.r})`
    );

    const solidCanvas = engine.updateCylinderTexture({ ...baseState, rearWallChoice: 'solid' }, baseCfg);
    const solidLeft = solidCanvas.samplePixel(rearLeftX, midY);
    const solidRight = solidCanvas.samplePixel(rearRightX, midY);

    for (const [side, px] of [
      ['left 5%', solidLeft],
      ['right 95%', solidRight],
    ]) {
      assert.ok(
        px.r >= 100 && px.g >= 96 && px.b >= 90 && px.r <= 165 && px.g <= 162 && px.b <= 158,
        `${label} solid mid-height (${side}) must render as unlit matte white PLA (100..165, never near-black), got RGB(${px.r}, ${px.g}, ${px.b})`
      );
    }
    assert.ok(
      diffLeft.r - solidLeft.r >= 45 && diffRight.r - solidRight.r >= 45,
      `${label}: diffused.R - solid.R must be >= 45 (got ${diffLeft.r - solidLeft.r} / ${diffRight.r - solidRight.r})`
    );
  }

  // Verify lamp-2 mid-height rear wall, front 16° divider gap, and waiting Photo 2 placeholder
  // 0.74 * 1600 / 2000 = 0.592 aspect -> ~100° wrap at -58° / +58°, leaving a crisp 16° gap at 0°
  const lamp2State = {
    productId: 'lamp-2',
    cyl2Mode: 'front',
    orientation: 'portrait',
    caption: { enabled: false, text: '' },
    slots: [
      {
        image: fakePhoto,
        naturalWidth: 1600,
        naturalHeight: 2000,
        crop: { x: 0.13, y: 0, w: 0.74, h: 1 },
        angleDeg: -58,
        isSample: false,
      },
      {
        image: fakePhoto,
        naturalWidth: 1600,
        naturalHeight: 2000,
        crop: { x: 0.13, y: 0, w: 0.74, h: 1 },
        angleDeg: 58,
        isSample: true, // triggers "Photo 2 · Add Yours" placeholder
      },
    ],
  };
  const l2Diff = engine.updateCylinderTexture({ ...lamp2State, rearWallChoice: 'diffused' }, firestoreSolidCfg);
  const l2MidY = Math.floor(l2Diff.height * 0.5);
  const l2DiffRear = l2Diff.samplePixel(Math.floor(l2Diff.width * 0.05), l2MidY);
  const l2DiffGap = l2Diff.samplePixel(Math.floor(l2Diff.width * 0.5), l2MidY);
  assert.ok(l2DiffRear.r >= 180 && l2DiffRear.g >= 165 && l2DiffRear.b >= 135, 'lamp-2 diffused rear glows ivory');
  assert.ok(l2DiffGap.r >= 180 && l2DiffGap.g >= 165 && l2DiffGap.b >= 135, 'lamp-2 diffused front divider gap glows ivory');

  const l2Solid = engine.updateCylinderTexture({ ...lamp2State, rearWallChoice: 'solid' }, firestoreSolidCfg);
  const l2SolidRear = l2Solid.samplePixel(Math.floor(l2Solid.width * 0.05), l2MidY);
  const l2SolidGap = l2Solid.samplePixel(Math.floor(l2Solid.width * 0.5), l2MidY);
  assert.ok(
    l2SolidRear.r >= 100 && l2SolidRear.r <= 165 && l2SolidGap.r >= 100 && l2SolidGap.r <= 165,
    `lamp-2 solid rear (${l2SolidRear.r}) & front divider gap (${l2SolidGap.r}) render as unlit matte white PLA`
  );
  assert.ok(l2DiffRear.r - l2SolidRear.r >= 45, 'lamp-2 rear wall contrast >= 45');
  assert.ok(l2DiffGap.r - l2SolidGap.r >= 45, 'lamp-2 divider gap contrast >= 45');

  engine.dispose();
}

function testContactValidationAndChannelReset() {
  // Email validation: valid standard addresses pass; plain names, missing TLD, spaces, double dots fail
  assert.equal(validateContactValue('email', 'name@example.com').valid, true);
  assert.equal(validateContactValue('email', '  sarah.k+gift@sub.domain.ca  ').normalized, 'sarah.k+gift@sub.domain.ca');
  for (const badEmail of ['', '   ', 'Sarah', 'sarah@', 'sarah@gmail', 'sarah@gmail.c', 'sarah @gmail.com', 'a..b@example.com']) {
    const res = validateContactValue('email', badEmail);
    assert.equal(res.valid, false, `Expected invalid email to fail: "${badEmail}"`);
    assert.ok(res.message.includes('valid email'), `Friendly email error expected for "${badEmail}"`);
  }

  // Phone / Text (SMS) validation: standard 10-digit & leading-1 11-digit North American numbers pass
  for (const goodPhone of [
    '403-555-1234',
    '(403) 555-1234',
    '4035551234',
    '403.555.1234',
    '+1 403 555 1234',
    '1 (403) 555-1234',
  ]) {
    const res = validateContactValue('sms', goodPhone);
    assert.equal(res.valid, true, `Expected valid phone to pass: "${goodPhone}"`);
    assert.equal(res.normalized, goodPhone.trim());
  }
  for (const badPhone of [
    '',
    'Sarah',
    '555-1234', // 7 digits
    '403-555-123', // 9 digits
    '2-403-555-1234', // 11 digits not starting with 1
    '403-555-ABCD', // letters mixed with digits
    '403#555-1234', // invalid punctuation
    '403-555-123456', // 12 digits
  ]) {
    const res = validateContactValue('sms', badPhone);
    assert.equal(res.valid, false, `Expected invalid phone to fail: "${badPhone}"`);
    assert.ok(res.message.includes('10-digit phone'), `Friendly phone error expected for "${badPhone}"`);
  }

  // Facebook Messenger validation: requires >= 2 non-whitespace characters
  assert.equal(validateContactValue('messenger', 'Sarah Thompson').valid, true);
  assert.equal(validateContactValue('messenger', 'Jo').valid, true);
  assert.equal(validateContactValue('messenger', '').valid, false);
  assert.equal(validateContactValue('messenger', '   ').valid, false);
  assert.equal(validateContactValue('messenger', 'S').valid, false);

  // Store contactValue clears on channel switch, but preserves value when re-selecting active channel
  const store = createIntakeStore('');
  store.updateCustomer({ contactChannel: 'messenger', contactValue: 'Sarah Thompson' });
  assert.equal(store.getState().customer.contactValue, 'Sarah Thompson');
  // Clicking already-active channel must NOT clear
  store.updateCustomer({ contactChannel: 'messenger' });
  assert.equal(store.getState().customer.contactValue, 'Sarah Thompson');
  // Switching to email immediately resets contactValue to ""
  store.updateCustomer({ contactChannel: 'email' });
  assert.equal(store.getState().customer.contactChannel, 'email');
  assert.equal(store.getState().customer.contactValue, '');
  // Typing email, then switching to sms immediately resets contactValue to ""
  store.updateCustomer({ contactValue: 'sarah@example.com' });
  assert.equal(store.getState().customer.contactValue, 'sarah@example.com');
  store.updateCustomer({ contactChannel: 'sms' });
  assert.equal(store.getState().customer.contactChannel, 'sms');
  assert.equal(store.getState().customer.contactValue, '');
}

function testLamp2SideToSideWidestWrapAndCamera() {
  const store = createIntakeStore('?style=lamp-2');
  // Upload two wide photos that can reach the full 155° max wrap per slot
  store.setUploadedPhoto(0, {
    filename: 'left-wide.jpg',
    naturalWidth: 3200,
    naturalHeight: 1600,
    objectUrl: 'blob:wide-1',
  });
  store.setUploadedPhoto(1, {
    filename: 'right-wide.jpg',
    naturalWidth: 3200,
    naturalHeight: 1600,
    objectUrl: 'blob:wide-2',
  });

  store.setCyl2Mode('opposite');
  const st = store.getState();
  assert.equal(st.cyl2Mode, 'opposite', 'Internal serialized key stays backward-compatible ("opposite")');
  assert.equal(st.slots[0].angleDeg, -90, 'Photo 1 centered on viewer left (-90°)');
  assert.equal(st.slots[1].angleDeg, 90, 'Photo 2 centered on viewer right (+90°)');
  assert.equal(shortestAngularDistanceDeg(st.slots[0].angleDeg, st.slots[1].angleDeg), 180);

  // Verify widest wrap capacity (up to 155° each) is preserved without overlap
  const bounds0 = getSlotWrapBounds('lamp-2', 0, st.slots);
  const bounds1 = getSlotWrapBounds('lamp-2', 1, st.slots);
  assert.equal(bounds0.maxDeg, 155, 'Photo 1 retains full 155° max wrap capacity');
  assert.equal(bounds1.maxDeg, 155, 'Photo 2 retains full 155° max wrap capacity');
  store.setSlotCrop(0, { x: 0, y: 0, w: 1, h: 1 });
  store.setSlotCrop(1, { x: 0, y: 0, w: 1, h: 1 });
  const maxSt = store.getState();
  const w0 = getSlotWrapDeg(maxSt.slots[0]);
  const w1 = getSlotWrapDeg(maxSt.slots[1]);
  assert.ok(w0 >= 154 && w0 <= 155.1, `Expected Photo 1 near 155° max wrap, got ${w0}`);
  assert.ok(w1 >= 154 && w1 <= 155.1, `Expected Photo 2 near 155° max wrap, got ${w1}`);
  const gaps = getLamp2GapDegrees(maxSt.slots[0], maxSt.slots[1]);
  assert.ok(gaps.nearGapDeg >= 8 && gaps.farGapDeg >= 8, 'Both front & rear gaps stay >= 8° with zero overlap');

  // Verify rear-wall camera target swings past Photo 2 toward the exposed 180° back wall (~160°–180°, phi=70°)
  const camMax = getRearWallCameraAngle(maxSt);
  assert.equal(camMax.phiDeg, 70, 'Rear-wall camera keeps ~0.35 rad slight upward tilt (phiDeg=70)');
  assert.ok(
    camMax.thetaDeg >= 160 && camMax.thetaDeg <= 180,
    `Expected rear-wall camera theta in [160, 180] for max-wrap Side-to-Side, got ${camMax.thetaDeg}`
  );
  assert.ok(
    Math.abs(camMax.thetaDeg - 90) >= 70,
    `Rear-wall camera (${camMax.thetaDeg}°) must point toward exposed back seam, not straight at Photo 2 (90°)`
  );

  // Also test portrait photos (~108° wrap) in Side-to-Side mode
  store.setUploadedPhoto(1, {
    filename: 'right-portrait.jpg',
    naturalWidth: 1600,
    naturalHeight: 2000,
    objectUrl: 'blob:portrait-2',
  });
  const camPortrait = getRearWallCameraAngle(store.getState());
  assert.equal(camPortrait.phiDeg, 70);
  assert.ok(
    camPortrait.thetaDeg >= 160 && camPortrait.thetaDeg <= 180,
    `Expected rear-wall camera theta in [160, 180] for portrait Side-to-Side, got ${camPortrait.thetaDeg}`
  );

  // Switching from Side-to-Side into Custom preserves -90° / +90° positions for the 360° dial
  store.setCyl2Mode('custom');
  assert.equal(store.getState().cyl2Mode, 'custom');
  assert.equal(store.getState().slots[0].angleDeg, -90);
  assert.equal(store.getState().slots[1].angleDeg, 90);
}

function testCustomSpacingCircularDragMath() {
  mergeStudioDisplayConfig(null);
  // 1. wrapDeltaDeg wraps strictly into [-180, +180]
  assert.equal(wrapDeltaDeg(0), 0);
  assert.equal(wrapDeltaDeg(370), 10);
  assert.equal(wrapDeltaDeg(-370), -10);
  assert.equal(wrapDeltaDeg(355), -5);
  assert.equal(wrapDeltaDeg(-355), 5);

  // Two portrait slots (~108° wrap each) at -58° and +58°
  const baseSlots = enforceLamp2NonOverlapCrops([
    { naturalWidth: 1200, naturalHeight: 1500, angleDeg: -58, crop: { x: 0, y: 0, w: 1, h: 1 } },
    { naturalWidth: 1200, naturalHeight: 1500, angleDeg: 58, crop: { x: 0, y: 0, w: 1, h: 1 } },
  ]);
  const minSep = getLamp2MinCenterSeparationDeg(baseSlots[0], baseSlots[1]);
  assert.ok(minSep > 100 && minSep < 130, `Expected realistic minSep for ~108° photos, got ${minSep}`);

  // 2. Pushing Handle 1 past Handle 2's center (+58°) must clamp at the negative-side stop (NEVER flip across to +174°)
  const pushedAcross = clampLamp2AngleDeg(0, 68, baseSlots);
  assert.ok(
    pushedAcross < 0,
    `Pushing Handle 1 across Photo 2 center must stay clamped on Handle 1's side (< 0°), got ${pushedAcross}`
  );
  assert.ok(
    getLamp2GapDegrees({ ...baseSlots[0], angleDeg: pushedAcross }, baseSlots[1]).nearGapDeg >= 7.99
  );

  // 3. Continuous incremental drag of Handle 1 all the way across ±180° (Rear Cord) into the opposite stop,
  //    then all the way back across ±180° and firmly into the front stop, with zero teleports.
  let slots = baseSlots.map((s) => ({ ...s }));
  let rawRel = getLamp2RelativeOffsetDeg(slots[0].angleDeg, slots[1].angleDeg);
  let prevAngle = slots[0].angleDeg;
  let crossedRearSeam = false;
  for (let i = 0; i < 40; i += 1) {
    // Drag counter-clockwise in -5° increments (from -58° -> -180°/180° -> opposite stop)
    const res = stepLamp2AngleByDelta(0, rawRel, -5, slots);
    const jump = Math.abs(wrapDeltaDeg(res.angleDeg - prevAngle));
    assert.ok(jump <= 5.01, `Unexpected teleport during CCW drag: ${prevAngle}° -> ${res.angleDeg}°`);
    if (prevAngle < -170 && res.angleDeg > 170) crossedRearSeam = true;
    prevAngle = res.angleDeg;
    rawRel = res.rawRelDeg;
    slots[0] = { ...slots[0], angleDeg: res.angleDeg };
    const gaps = getLamp2GapDegrees(slots[0], slots[1]);
    assert.ok(gaps.nearGapDeg >= 7.99 && gaps.farGapDeg >= 7.99, `8° divider violated at ${res.angleDeg}°`);
  }
  assert.equal(crossedRearSeam, true, 'Expected Handle 1 to cross ±180° Rear Cord seam smoothly');
  assert.ok(prevAngle > 150, `Expected Handle 1 stopped firmly at rear-right stop (>150°), got ${prevAngle}`);

  // Now push 60° FURTHER past that stop — must remain parked right at the stop without flipping!
  const stopAngle = prevAngle;
  for (let i = 0; i < 12; i += 1) {
    const res = stepLamp2AngleByDelta(0, rawRel, -5, slots);
    assert.ok(
      Math.abs(wrapDeltaDeg(res.angleDeg - stopAngle)) < 0.01,
      `Handle 1 flipped off stop when pushed: expected ${stopAngle}°, got ${res.angleDeg}°`
    );
    rawRel = res.rawRelDeg;
  }

  // Reverse direction (+5° increments) and sweep smoothly across 0° (Front) into the front stop
  // First move Photo 2 to 180° (Rear) so Handle 1 can sweep directly across 0° (Front)!
  slots = [
    { ...baseSlots[0], angleDeg: -60 },
    { ...baseSlots[1], angleDeg: 180 },
  ];
  rawRel = getLamp2RelativeOffsetDeg(slots[0].angleDeg, slots[1].angleDeg);
  prevAngle = slots[0].angleDeg;
  let crossedFrontSeam = false;
  for (let i = 0; i < 30; i += 1) {
    const res = stepLamp2AngleByDelta(0, rawRel, 5, slots);
    const jump = Math.abs(wrapDeltaDeg(res.angleDeg - prevAngle));
    assert.ok(jump <= 5.01, `Unexpected teleport across 0° Front seam: ${prevAngle}° -> ${res.angleDeg}°`);
    if (prevAngle < 0 && res.angleDeg >= 0) crossedFrontSeam = true;
    prevAngle = res.angleDeg;
    rawRel = res.rawRelDeg;
    slots[0] = { ...slots[0], angleDeg: res.angleDeg };
    const gaps = getLamp2GapDegrees(slots[0], slots[1]);
    assert.ok(gaps.nearGapDeg >= 7.99 && gaps.farGapDeg >= 7.99);
  }
  assert.equal(crossedFrontSeam, true, 'Expected Handle 1 to cross 0° Front seam smoothly');

  // 4. Verify customLampDial.js never triggers setActiveSlot / DOM teardown during drag
  const dialSrc = readFileSync(join(ROOT_DIR, 'src', 'ui', 'customLampDial.js'), 'utf8');
  assert.equal(dialSrc.includes('onSelectSlot'), false, 'customLampDial.js must not call onSelectSlot (tears down Step 2 DOM)');
  assert.ok(dialSrc.includes('setPointerCapture'), 'customLampDial.js must capture pointer on drag');
  assert.ok(dialSrc.includes('stepLamp2AngleByDelta'), 'customLampDial.js must use continuous circular delta stepping');
}

async function main() {
  testStudioConfigAndBrand();
  await testLiveDisplayConfigHydration();
  await testBeerLambertOpticalLutAndCalibrationSync();
  testPhotoUploadPrepAndChunking();
  testZeroStretchCylinderWrapMath();
  testLiveClarityGuardTiers();
  testMandatoryLamp2StageFlowAndRevisions();
  testContactValidationAndChannelReset();
  testLamp2SideToSideWidestWrapAndCamera();
  testCustomSpacingCircularDragMath();
  testDeepLinkParsingAndSellerUrls();
  await testSubmissionServiceAndFirestoreRulesContract();
  await testFramingParitySpec();
  await testRearWallGateAndCaptionParity();
  testMidHeightCylinderRearWallPixels();
  testPreservationRulesAndHostingSafety();
  console.log('verifyConfigurator: ALL checks (Phase 1–3, rear-wall gate, caption physics & rules parity) passed cleanly!');
}

main().catch((err) => {
  console.error('verifyConfigurator FAILED:', err);
  process.exitCode = 1;
});
