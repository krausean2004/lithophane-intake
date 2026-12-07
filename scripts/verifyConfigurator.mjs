import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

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
  applyACESFilmic,
  computeBeerLambertLinear,
  computeBeerLambertRgb,
  computeCavityGlowRgb,
  computeRearWallRgb,
  get4000KLut,
  rebuildOpticalLut,
} from '../src/engines/litTextureEngine.js';
import {
  aspectRatioForWrapDeg,
  clampCropToWrapRange,
  clampLamp2AngleDeg,
  computeCylinderWrapDeg,
  detectPhotoOrientation,
  enforceLamp2NonOverlapCrops,
  evaluateClarityForSlot,
  evaluateLiveClarity,
  getLamp2GapDegrees,
  getSlotWrapBounds,
  getSlotWrapDeg,
} from '../src/engines/cropPhysics.js';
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
  getLamp2Stage,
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
    'Hi! I just sent my photo for a preview — Ref #KK-7M2Q'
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
  assert.equal(cfg.wrapLimits.lamp1.minDeg, 55);
  assert.equal(cfg.wrapLimits.lamp1.maxDeg, 300);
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
  const expectedPortrait = (((1200 / 1500) * 140) / (Math.PI * 90)) * 360;
  approxEqual(computeCylinderWrapDeg(1200, 1500), expectedPortrait, 1e-6, '4:5 full wrap');

  const expectedSquare = (((1500 / 1500) * 140) / (Math.PI * 90)) * 360;
  approxEqual(computeCylinderWrapDeg(1500, 1500), expectedSquare, 1e-6, '1:1 full wrap');

  const slot = {
    naturalWidth: 2000,
    naturalHeight: 1500,
    crop: { x: 0.1, y: 0.2, w: 0.6, h: 0.8 },
  };
  const expectedCropped = ((((0.6 * 2000) / (0.8 * 1500)) * 140) / (Math.PI * 90)) * 360;
  approxEqual(getSlotWrapDeg(slot), expectedCropped, 1e-6, 'getSlotWrapDeg sub-crop');

  for (const deg of [55, 108, 142.6, 180, 275, 300]) {
    const ratio = aspectRatioForWrapDeg(deg);
    approxEqual(computeCylinderWrapDeg(ratio * 1000, 1000), deg, 1e-6, `round-trip ${deg}°`);
  }

  const ultraWide = clampCropToWrapRange({ x: 0, y: 0, w: 1, h: 1 }, 4000, 1000, 55, 300);
  const wideWrap = getSlotWrapDeg({ naturalWidth: 4000, naturalHeight: 1000, crop: ultraWide });
  assert.ok(wideWrap <= 300 && wideWrap >= 299, `Expected ultra-wide clamped to ~300°, got ${wideWrap}`);

  const ultraTall = clampCropToWrapRange({ x: 0, y: 0, w: 1, h: 1 }, 500, 3000, 55, 300);
  const tallWrap = getSlotWrapDeg({ naturalWidth: 500, naturalHeight: 3000, crop: ultraTall });
  assert.ok(tallWrap >= 55 && tallWrap <= 56, `Expected ultra-tall clamped to ~55°, got ${tallWrap}`);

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
  assert.equal(store.getState().slots[0].angleDeg, 0);
  assert.equal(store.getState().slots[1].angleDeg, 180);
  store.setCyl2Mode('front');
  assert.equal(store.getState().slots[0].angleDeg, -58);
  assert.equal(store.getState().slots[1].angleDeg, 58);
  assert.ok(getLamp2GapDegrees(store.getState().slots[0], store.getState().slots[1]).nearGapDeg >= 7.99);

  store.setSlotAngle(0, 50);
  assert.equal(store.getState().cyl2Mode, 'custom');
  assert.ok(getLamp2GapDegrees(store.getState().slots[0], store.getState().slots[1]).nearGapDeg >= 7.99);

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
  approxEqual(parentWrite.data.photoSpecs[0].wrapDeg, 108, 0.2);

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
  // and builds the dark matte self-standing lightbox frame with zero protruding tabletop feet
  const stageSrc = readFileSync(join(ROOT_DIR, 'src', 'engines', 'stage3D.js'), 'utf8');
  assert.ok(stageSrc.includes('applyStudioDisplayConfig'));
  assert.ok(stageSrc.includes('RoomEnvironment'));
  assert.ok(stageSrc.includes('toneMapped: false'));
  assert.equal(stageSrc.includes('frontCheek'), false, 'Protruding plaque feet must be removed');
  assert.equal(stageSrc.includes('ivoryOuterMat'), false, 'White stepped ivory frame must be removed');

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

  // Customer-facing copy free of technical jargon (strip JS comments first)
  const customerFiles = [
    'src/config/brandConfig.js',
    'src/config/productCatalog.js',
    'src/ui/headerBar.js',
    'src/ui/stepStyle.js',
    'src/ui/stepPhoto.js',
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

async function main() {
  testStudioConfigAndBrand();
  await testLiveDisplayConfigHydration();
  await testBeerLambertOpticalLutAndCalibrationSync();
  testPhotoUploadPrepAndChunking();
  testZeroStretchCylinderWrapMath();
  testLiveClarityGuardTiers();
  testMandatoryLamp2StageFlowAndRevisions();
  testDeepLinkParsingAndSellerUrls();
  await testSubmissionServiceAndFirestoreRulesContract();
  testPreservationRulesAndHostingSafety();
  console.log('verifyConfigurator: ALL Phase 1 + Phase 2 + Phase 3 calibration checks passed cleanly!');
}

main().catch((err) => {
  console.error('verifyConfigurator FAILED:', err);
  process.exitCode = 1;
});
