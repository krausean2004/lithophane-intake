import { brandConfig } from '../config/brandConfig.js';
import { db as defaultDb, firebaseConfig, isFirebaseConfigured } from '../config/firebaseConfig.js';
import { getProductById } from '../config/productCatalog.js';
import { getStudioDisplayConfig } from '../config/studioDisplayConfig.js';
import {
  getCaptionDisplayText,
  getCaptionStripHeightMm,
  isCaptionActive,
  normalizeCaptionState,
} from '../engines/captionRenderer.js';
import {
  clamp,
  evaluateClarityForSlot,
  fitLockedAspectCrop,
  getPlaqueAspectRatio,
  getSlotWrapDeg,
  normalizeAngleDeg,
  sanitizeNormalizedCrop,
} from '../engines/cropPhysics.js';
import { preparePhotoForStaging } from '../engines/photoUploadPrep.js';
import { getFirestoreClient } from './firebaseClient.js';

export const SUBMISSION_SCHEMA_VERSION = '1.0';
export const SUBMISSION_STATUS_NEW = 'new';
export const LOCKED_WARMTH_TONE = '4000K';
export const INTAKE_COLLECTION = 'intake_submissions';
export const PHOTO_CHUNKS_SUBCOLLECTION = 'photo_chunks';
export const RECENT_SUBMISSIONS_STORAGE_KEY = 'krause_kreations_submissions_v1';
export const DEFAULT_WRITE_TIMEOUT_MS = 30_000;
export const RETRY_ERROR_MESSAGE =
  'Your connection hiccupped — your photo and framing are safe. Tap below to try sending again.';

const MAX_LOCAL_RECEIPTS = 10;
const ALLOWED_CHANNELS = ['messenger', 'email', 'sms'];
const ALLOWED_CYL2_MODES = ['front', 'opposite', 'custom'];
const ALLOWED_REAR_WALL_MODES = ['diffused', 'solid'];
const ID_CHARS = 'abcdefghjkmnpqrstuvwxyz23456789';

function boundString(value, maxLen) {
  return String(value ?? '').trim().slice(0, maxLen);
}

function roundTo(value, decimals = 4) {
  const num = Number(value);
  if (!Number.isFinite(num)) return 0;
  const factor = 10 ** decimals;
  const rounded = Math.round(num * factor) / factor;
  return Object.is(rounded, -0) ? 0 : rounded;
}

function pickInt(candidates, minValue = 0, fallback = 0) {
  for (const raw of candidates) {
    if (raw === undefined || raw === null || raw === '' || typeof raw === 'boolean') continue;
    const n = Math.round(Number(raw));
    if (Number.isFinite(n) && n >= minValue) return n;
  }
  return fallback;
}

function pickFiniteAngle(value, fallback) {
  if (value === undefined || value === null || value === '' || typeof value === 'boolean') {
    return fallback;
  }
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
}

/**
 * Fallback unique submission document ID generator for local preview receipts or
 * custom test mocks that don't expose `client.createDocId`.
 *
 * @param {string} orderRef
 */
export function generateSubmissionId(orderRef = 'KK-0000') {
  const safeRef =
    String(orderRef || 'KK-0000')
      .trim()
      .replace(/[^A-Za-z0-9-]/g, '')
      .slice(0, 16) || 'KK-0000';
  const stamp = Date.now().toString(36);
  let suffix = '';
  for (let i = 0; i < 6; i += 1) {
    suffix += ID_CHARS[Math.floor(Math.random() * ID_CHARS.length)];
  }
  return `${safeRef}-${stamp}-${suffix}`;
}

function normalizePhotoSpec(
  slot = {},
  index = 0,
  slotMeta = {},
  productId = 'lamp-1',
  orientation = 'portrait',
  prepared = null,
  displayConfig = getStudioDisplayConfig(),
  { captionActive = false, captionToggleOn = false } = {}
) {
  const slotIndex = Number.isInteger(index) && index >= 0 ? index : 0;
  const naturalWidth = pickInt([prepared?.naturalWidth, slot.naturalWidth, prepared?.preparedWidth], 1, 0);
  const naturalHeight = pickInt([prepared?.naturalHeight, slot.naturalHeight, prepared?.preparedHeight], 1, 0);
  const preparedWidth = pickInt([prepared?.preparedWidth, naturalWidth], 1, 0);
  const preparedHeight = pickInt([prepared?.preparedHeight, naturalHeight], 1, 0);
  let safeCrop = sanitizeNormalizedCrop(slot.crop || { x: 0, y: 0, w: 1, h: 1 });
  // If caption was toggled ON with blank text on a flat plaque, restore the full plaque crop ratio on submit
  if (productId === 'frame-1' && captionToggleOn && !captionActive && naturalWidth > 0 && naturalHeight > 0) {
    safeCrop = fitLockedAspectCrop(
      naturalWidth,
      naturalHeight,
      getPlaqueAspectRatio(orientation, displayConfig, false),
      safeCrop
    );
  }
  const cropX = clamp(roundTo(safeCrop.x, 4), 0, 1);
  const cropY = clamp(roundTo(safeCrop.y, 4), 0, 1);
  const crop = {
    x: cropX,
    y: cropY,
    w: clamp(roundTo(safeCrop.w, 4), 0.0001, Math.max(0.0001, roundTo(1 - cropX, 4))),
    h: clamp(roundTo(safeCrop.h, 4), 0.0001, Math.max(0.0001, roundTo(1 - cropY, 4))),
  };

  const isCylinder = productId === 'lamp-1' || productId === 'lamp-2';
  const wrapDeg = isCylinder
    ? clamp(roundTo(getSlotWrapDeg({ naturalWidth, naturalHeight, crop }, displayConfig, captionActive), 2), 0, 360)
    : null;
  const defaultAngle = slotIndex === 0 ? -58 : 58;
  const rawAngle = productId === 'lamp-1' ? 0 : pickFiniteAngle(slot.angleDeg, defaultAngle);
  const angleDeg = isCylinder ? roundTo(normalizeAngleDeg(rawAngle), 2) : 0;

  const clarity = evaluateClarityForSlot({
    slot: { naturalWidth, naturalHeight, crop },
    productId,
    orientation,
    config: displayConfig,
    captionActive,
  });

  const rawFilename =
    prepared?.filename || slot.file?.name || slot.filename || `photo-${slotIndex + 1}.jpg`;
  const rawThumb = prepared?.thumbnailDataUrl ?? slot.thumbnailDataUrl ?? '';
  const thumbnailDataUrl = typeof rawThumb === 'string' ? rawThumb : '';
  const chunkCount = pickInt(
    [Array.isArray(prepared?.chunks) ? prepared.chunks.length : undefined, prepared?.chunkCount, slot.chunkCount],
    0,
    0
  );

  return {
    slotIndex,
    slotLabel: boundString(slotMeta.label || `Photo ${slotIndex + 1}`, 60) || `Photo ${slotIndex + 1}`,
    filename: boundString(rawFilename, 160) || `photo-${slotIndex + 1}.jpg`,
    naturalWidth,
    naturalHeight,
    preparedWidth,
    preparedHeight,
    crop,
    wrapDeg,
    angleDeg,
    clarityLevel: clarity.tier,
    thumbnailDataUrl,
    chunkCount,
  };
}

/**
 * Build the standardized Lithophane Suite `schemaVersion: "1.0"` handoff payload.
 * Pure & DOM-free so it can be verified directly in Node or the browser.
 *
 * @param {object} state
 * @param {{ createdAt?: unknown, preparedPhotos?: Array<object | null> }} [options]
 */
export function buildSubmissionPayload(state, options = {}) {
  const productIdInput = state?.productId || state?.selectedProductId || 'lamp-1';
  const product = getProductById(productIdInput);
  const orientation = product.geometry.supportsOrientation
    ? state?.orientation === 'landscape'
      ? 'landscape'
      : 'portrait'
    : product.geometry.defaultOrientation || 'portrait';

  const orientationAutoDetected =
    state?.orientationAutoDetected !== undefined ? Boolean(state.orientationAutoDetected) : true;

  const cyl2Mode =
    product.id === 'lamp-2'
      ? ALLOWED_CYL2_MODES.includes(state?.cyl2Mode)
        ? state.cyl2Mode
        : 'front'
      : null;

  const rawCustomer = state?.customer || {};
  const contactChannel = ALLOWED_CHANNELS.includes(rawCustomer.contactChannel)
    ? rawCustomer.contactChannel
    : 'messenger';

  const rawNotes = rawCustomer.notes !== undefined ? rawCustomer.notes : state?.notes;
  const displayConfig = options.config || getStudioDisplayConfig();
  const isCylinder = product.id === 'lamp-1' || product.id === 'lamp-2';
  const rearWallMode = isCylinder
    ? ALLOWED_REAR_WALL_MODES.includes(state?.rearWallChoice)
      ? state.rearWallChoice
      : ALLOWED_REAR_WALL_MODES.includes(state?.rearWallMode)
        ? state.rearWallMode
        : displayConfig.cylinder?.rearWallMode === 'solid'
          ? 'solid'
          : 'diffused'
    : null;

  const normCaption = normalizeCaptionState(state?.caption);
  const captionActive = isCaptionActive(normCaption);
  const caption = {
    enabled: captionActive,
    text: captionActive ? getCaptionDisplayText(normCaption) : '',
    fontId: normCaption.fontId,
    style: normCaption.style,
    stripHeightMm: captionActive ? getCaptionStripHeightMm(product.id) : 0,
  };

  const slots = Array.isArray(state?.slots) ? state.slots : [];
  const preparedPhotos = Array.isArray(options.preparedPhotos) ? options.preparedPhotos : [];
  const photoSpecs = product.slots.map((slotMeta, idx) =>
    normalizePhotoSpec(
      slots[idx] || {},
      idx,
      slotMeta,
      product.id,
      orientation,
      preparedPhotos[idx] || null,
      displayConfig,
      { captionActive, captionToggleOn: Boolean(state?.caption?.enabled) }
    )
  );

  const warmthTone = displayConfig.lighting?.warmthToneCode || LOCKED_WARMTH_TONE;

  return {
    schemaVersion: SUBMISSION_SCHEMA_VERSION,
    status: SUBMISSION_STATUS_NEW,
    orderRef: boundString(state?.orderRef, 16) || 'KK-0000',
    isRevision: Boolean(state?.isRevision),
    createdAt: options.createdAt !== undefined ? options.createdAt : new Date().toISOString(),
    brand: brandConfig.studioName,
    productId: product.id,
    orientation,
    orientationAutoDetected,
    warmthTone,
    cyl2Mode,
    rearWallMode,
    caption,
    notes: boundString(rawNotes, 1000),
    customer: {
      firstName: boundString(rawCustomer.firstName, 80),
      contactChannel,
      contactValue: boundString(rawCustomer.contactValue, 160),
    },
    photoSpecs,
  };
}

function createCompactReceipt(payload, meta = {}) {
  return {
    ...payload,
    createdAt: typeof payload.createdAt === 'string' ? payload.createdAt : new Date().toISOString(),
    submissionId: meta.submissionId || null,
    adapter: meta.adapter || 'local-preview',
    photoSpecs: payload.photoSpecs.map((spec) =>
      spec.thumbnailDataUrl
        ? { ...spec, thumbnailDataUrl: '[thumbnail omitted in local receipt]' }
        : { ...spec }
    ),
  };
}

function getStorage(customStorage) {
  if (customStorage) return customStorage;
  if (typeof globalThis !== 'undefined' && typeof globalThis.localStorage !== 'undefined') {
    return globalThis.localStorage;
  }
  return null;
}

/** Read stored local submission receipts (newest first). */
export function getRecentLocalSubmissions(customStorage) {
  const storage = getStorage(customStorage);
  if (!storage) return [];
  try {
    const raw = storage.getItem(RECENT_SUBMISSIONS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

/** Return the most recent local submission receipt, or null if none exist. */
export function getLastLocalSubmission(customStorage) {
  return getRecentLocalSubmissions(customStorage)[0] || null;
}

function saveLocalReceipt(receipt, customStorage) {
  const storage = getStorage(customStorage);
  if (!storage) return false;
  try {
    const existing = getRecentLocalSubmissions(storage);
    const next = [receipt, ...existing].slice(0, MAX_LOCAL_RECEIPTS);
    storage.setItem(RECENT_SUBMISSIONS_STORAGE_KEY, JSON.stringify(next));
    return true;
  } catch {
    return false;
  }
}

function emitProgress(onProgress, percent, label) {
  if (typeof onProgress === 'function') {
    const clamped = Math.max(0, Math.min(100, Math.round(percent)));
    onProgress({ percent: clamped, label: String(label || '') });
  }
}

function waitMs(ms) {
  if (!ms || ms <= 0) return Promise.resolve();
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function withTimeout(promise, timeoutMs) {
  if (!timeoutMs || timeoutMs <= 0) return promise;
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      const err = new Error('Upload timed out due to slow or dropped connection.');
      err.code = 'deadline-exceeded';
      reject(err);
    }, timeoutMs);

    Promise.resolve(promise).then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (err) => {
        clearTimeout(timer);
        reject(err);
      }
    );
  });
}

/** Convert raw upload/Firestore errors into calm, plain-English retry copy. */
export function formatUploadError(err) {
  const msg = String(err?.message || '');
  if (/photo \d+ (is missing|could not be measured)/i.test(msg)) {
    return msg;
  }
  return RETRY_ERROR_MESSAGE;
}

/**
 * Fallback local preview adapter (used when Firebase config is absent or `?local=1` is set):
 * records a compact `schemaVersion: "1.0"` receipt in `localStorage`.
 */
export const localPreviewAdapter = {
  name: 'local-preview',
  async submit(state, { onProgress, stepDelayMs = 150, storage } = {}) {
    const steps = [
      [0, 'Preparing your photo...'],
      [35, 'Saving your crop & layout...'],
      [75, 'Wrapping up...'],
      [100, 'Preview request ready!'],
    ];
    for (const [percent, label] of steps) {
      emitProgress(onProgress, percent, label);
      await waitMs(stepDelayMs);
    }

    const payload = buildSubmissionPayload(state);
    const submissionId = generateSubmissionId(payload.orderRef);
    const receipt = createCompactReceipt(payload, { submissionId, adapter: 'local-preview' });
    const persisted = saveLocalReceipt(receipt, storage);

    return {
      ok: true,
      adapter: 'local-preview',
      submissionId,
      persisted,
      payload,
    };
  },
};

/**
 * Spark-safe Firestore chunked staging adapter (write-only, zero-login).
 * 1. Generates a unique client-side document ID in `intake_submissions` (no read permission needed).
 * 2. Prepares full uncropped 2400px JPEG (0.90) + cropped 360px preview thumbnail (0.75).
 * 3. Writes 500,000-char base64 chunks sequentially to `photo_chunks/{slotIndex}_{chunkIndex}`
 *    BEFORE creating `intake_submissions/{submissionId}` so dropped mobile connections never
 *    expose partial orders in Lithophane Suite's Inbox.
 */
export const firebaseStagingAdapter = {
  name: 'firebase-staging',
  async submit(state, options = {}) {
    const {
      onProgress,
      storage,
      config = firebaseConfig,
      db = config === firebaseConfig ? defaultDb : null,
      preparePhoto = preparePhotoForStaging,
      firestoreClient,
      submissionId: providedId,
      timeoutMs = DEFAULT_WRITE_TIMEOUT_MS,
    } = options;

    emitProgress(onProgress, 0, 'Preparing your photo...');

    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      const offlineErr = new Error(RETRY_ERROR_MESSAGE);
      offlineErr.code = 'unavailable';
      throw offlineErr;
    }

    try {
      const client = firestoreClient || (await getFirestoreClient(config, db));
      const product = getProductById(state?.productId || state?.selectedProductId);
      const orientation = product.geometry.supportsOrientation
        ? state?.orientation === 'landscape'
          ? 'landscape'
          : 'portrait'
        : product.geometry.defaultOrientation || 'portrait';
      const slots = Array.isArray(state?.slots) ? state.slots : [];
      const slotCount = product.slots.length;
      const preparedPhotos = [];

      // Phase A (5% -> 25%): Render full 2400px uncropped JPEGs & cropped 360px Inbox thumbnails.
      for (let i = 0; i < slotCount; i += 1) {
        const prepLabel =
          slotCount > 1
            ? `Preparing photo ${i + 1} of ${slotCount}...`
            : 'Preparing your photo...';
        emitProgress(onProgress, 5 + (i / Math.max(1, slotCount)) * 18, prepLabel);
        const prepared = await preparePhoto(slots[i], product.id, orientation, { slotIndex: i });
        if (!prepared || !Array.isArray(prepared.chunks) || prepared.chunks.length === 0) {
          throw new Error(`Photo ${i + 1} is missing. Please go back and add your photo.`);
        }
        preparedPhotos.push(prepared);
      }

      const orderRef = boundString(state?.orderRef, 16) || 'KK-0000';
      const submissionId =
        providedId ||
        (typeof client.createDocId === 'function'
          ? client.createDocId(INTAKE_COLLECTION)
          : generateSubmissionId(orderRef));

      const totalChunks = preparedPhotos.reduce((sum, p) => sum + p.chunks.length, 0);
      let uploadedChunks = 0;

      // Phase B (25% -> 90%): Write 500,000-char JPEG base64 chunks sequentially to subcollection.
      for (let slotIndex = 0; slotIndex < preparedPhotos.length; slotIndex += 1) {
        const { chunks } = preparedPhotos[slotIndex];
        for (let chunkIndex = 0; chunkIndex < chunks.length; chunkIndex += 1) {
          const startPct = Math.round(25 + (uploadedChunks / Math.max(1, totalChunks)) * 65);
          emitProgress(onProgress, startPct, `Sending securely (${startPct}%)...`);

          const chunkId = `${slotIndex}_${chunkIndex}`;
          await withTimeout(
            client.writeDoc(
              [INTAKE_COLLECTION, submissionId, PHOTO_CHUNKS_SUBCOLLECTION, chunkId],
              { slotIndex, chunkIndex, data: chunks[chunkIndex] }
            ),
            timeoutMs
          );

          uploadedChunks += 1;
          const endPct = Math.round(25 + (uploadedChunks / Math.max(1, totalChunks)) * 65);
          emitProgress(onProgress, endPct, `Sending securely (${endPct}%)...`);
        }
      }

      // Phase C (94% -> 100%): Commit the parent `intake_submissions/{submissionId}` document.
      emitProgress(onProgress, 94, 'Wrapping up...');
      const payload = buildSubmissionPayload(state, {
        createdAt: client.serverTimestamp(),
        preparedPhotos,
      });

      await withTimeout(client.writeDoc([INTAKE_COLLECTION, submissionId], payload), timeoutMs);

      const receipt = createCompactReceipt(payload, {
        submissionId,
        adapter: 'firebase-staging',
      });
      const persisted = saveLocalReceipt(receipt, storage);
      emitProgress(onProgress, 100, 'Preview request sent!');

      return {
        ok: true,
        adapter: 'firebase-staging',
        submissionId,
        persisted,
        payload,
      };
    } catch (err) {
      const friendly = new Error(formatUploadError(err));
      friendly.code = err?.code || 'upload-failed';
      friendly.cause = err;
      throw friendly;
    }
  },
};

function isLocalOverrideFlagSet() {
  if (typeof window === 'undefined' || !window.location) return false;
  const params = new URLSearchParams(window.location.search || '');
  return params.get('local') === '1';
}

/**
 * Returns `true` when live Firestore staging is active (Firebase config is valid
 * and `?local=1` override is not set).
 */
export function isLiveCloudStagingActive(config = firebaseConfig) {
  if (isLocalOverrideFlagSet()) return false;
  return isFirebaseConfigured(config);
}

/**
 * Select `firebaseStagingAdapter` automatically whenever `isFirebaseConfigured()` is true,
 * falling back cleanly to `localPreviewAdapter` when config is missing or `?local=1` is passed.
 */
export function getDefaultSubmissionAdapter(config = firebaseConfig, { useLiveFirebase } = {}) {
  if (useLiveFirebase === false) return localPreviewAdapter;
  if (useLiveFirebase === true) {
    return isFirebaseConfigured(config) ? firebaseStagingAdapter : localPreviewAdapter;
  }
  return isLiveCloudStagingActive(config) ? firebaseStagingAdapter : localPreviewAdapter;
}

/**
 * Submit an intake preview request via the active adapter.
 * @param {object} state
 * @param {object} [options]
 */
export async function submitIntake(state, options = {}) {
  const activeAdapter =
    options.adapter ||
    getDefaultSubmissionAdapter(options.config, { useLiveFirebase: options.useLiveFirebase });
  return activeAdapter.submit(state, options);
}
