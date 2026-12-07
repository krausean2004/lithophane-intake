import { db } from '../config/firebaseConfig.js';
import {
  getStudioDisplayConfig,
  getStudioDisplaySyncMeta,
  hydrateStudioDisplayConfig,
} from '../config/studioDisplayConfig.js';
import {
  getLastLocalSubmission,
  isLiveCloudStagingActive,
} from '../services/submissionService.js';

const MARKETPLACE_PRESETS = [
  { label: 'Copy 1-Photo Lamp', style: 'lamp' },
  { label: 'Copy 2-Photo Lamp', style: 'lamp-2' },
  { label: 'Copy Light Plaque', style: 'frame' },
];

const uiState = {
  isOpen: false,
  customerName: '',
  isRefreshingCalibration: false,
  refreshFeedback: '',
  refreshFeedbackTimer: 0,
};

function escapeHtml(text) {
  return String(text ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function isSellerMode() {
  if (typeof window === 'undefined' || !window.location) return false;
  const params = new URLSearchParams(window.location.search || '');
  return params.get('seller') === '1';
}

function formatMm(value) {
  const num = Number(value);
  if (!Number.isFinite(num)) return '0';
  return Number(num.toFixed(2)).toString();
}

function formatCalibrationTimestamp(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  if (!Number.isFinite(d.getTime())) return '';
  try {
    return d.toLocaleString(undefined, {
      month: 'short',
      day: 'numeric',
      hour: 'numeric',
      minute: '2-digit',
    });
  } catch {
    return d.toISOString().slice(0, 16).replace('T', ' ');
  }
}

/**
 * Format the compact seller-bar calibration sync badge string.
 * @param {{ source?: string, publishedAt?: string | null, syncedAt?: string | null, cachedAt?: string | null }} meta
 */
export function formatCalibrationStatusLabel(meta = getStudioDisplaySyncMeta()) {
  const source = meta?.source || 'default';
  if (source === 'live') {
    const ts = formatCalibrationTimestamp(meta?.publishedAt || meta?.syncedAt);
    return ts ? `Calibration: Live Synced · ${ts}` : 'Calibration: Live Synced';
  }
  if (source === 'cache') {
    const ts = formatCalibrationTimestamp(meta?.publishedAt || meta?.cachedAt);
    return ts ? `Calibration: Cached · ${ts}` : 'Calibration: Cached';
  }
  return 'Calibration: Local Defaults';
}

/**
 * Format the compact thickness range & rear-wall mode readout for the seller bar.
 * @param {object} [config]
 */
export function formatCalibrationReadout(config = getStudioDisplayConfig()) {
  const minT = formatMm(config?.optics?.minThicknessMm ?? 0.8);
  const maxT = formatMm(config?.optics?.maxThicknessMm ?? 3.2);
  const mode = config?.cylinder?.rearWallMode === 'solid' ? 'solid' : 'diffused';
  const rearText =
    mode === 'solid'
      ? 'Solid rear wall'
      : `Diffused rear wall (${formatMm(config?.cylinder?.rearWallThicknessMm ?? 1.2)} mm)`;
  return `${minT}–${maxT} mm · ${rearText}`;
}

/**
 * Build a clean Marketplace share link anchored to `window.location.origin`
 * with optional personalized `&name=...` parameter for Facebook Messenger replies.
 *
 * @param {string} style
 * @param {string} [customerName]
 * @param {string} [originOverride]
 */
export function buildSellerShareUrl(style, customerName = '', originOverride) {
  const rawOrigin =
    originOverride ??
    (typeof window !== 'undefined' && window.location?.origin ? window.location.origin : '');
  const origin = String(rawOrigin).replace(/\/+$/, '');
  const parts = [];
  if (style) {
    parts.push(`style=${encodeURIComponent(String(style).trim())}`);
  }
  const cleanName = String(customerName || '').trim().slice(0, 40);
  if (cleanName) {
    parts.push(`name=${encodeURIComponent(cleanName)}`);
  }
  const query = parts.length > 0 ? `?${parts.join('&')}` : '';
  return `${origin}/${query}`;
}

async function copyText(text) {
  if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // Fallback below
    }
  }
  const ta = document.createElement('textarea');
  ta.value = text;
  ta.setAttribute('readonly', '');
  ta.style.position = 'fixed';
  ta.style.opacity = '0';
  document.body.appendChild(ta);
  ta.select();
  const ok = document.execCommand('copy');
  document.body.removeChild(ta);
  return ok;
}

/**
 * Discreet collapsible seller quick-link bar — visible ONLY when `?seller=1` is in the URL.
 * Shows live staging status pill (`Live Cloud Staging` vs `Local Preview Mode`), 1-tap copy
 * Marketplace links (`?style=lamp`, `?style=lamp-2`, `?style=frame`) with optional buyer
 * First Name (`&name=...`), live calibration sync status + refresh button, and the last
 * submitted handoff JSON summary.
 *
 * @param {HTMLElement | null} container
 * @param {{ onCalibrationUpdated?: (config: object) => void }} [options]
 */
export function renderSellerQuickLinks(container, options = {}) {
  if (!container) return;
  if (!isSellerMode()) {
    container.innerHTML = '';
    container.hidden = true;
    return;
  }

  const { onCalibrationUpdated } = options;
  container.hidden = false;
  const isLiveCloud = isLiveCloudStagingActive();
  const statusLabel = isLiveCloud ? 'Live Cloud Staging' : 'Local Preview Mode';
  const statusClass = isLiveCloud ? 'is-live' : 'is-local';

  const activeCalibration = getStudioDisplayConfig();
  const calMeta = getStudioDisplaySyncMeta();
  const calBadgeText = formatCalibrationStatusLabel(calMeta);
  const calBadgeClass = calMeta.source === 'live' ? 'is-live' : 'is-local';
  const calReadout = formatCalibrationReadout(activeCalibration);
  const refreshBtnLabel = uiState.isRefreshingCalibration
    ? 'Refreshing…'
    : uiState.refreshFeedback || 'Refresh Calibration';

  const lastSubmission = getLastLocalSubmission();
  const payloadJson = lastSubmission ? JSON.stringify(lastSubmission, null, 2) : '';
  const payloadPreview = payloadJson || 'No submission receipt recorded on this device yet.';
  const previewUrl = buildSellerShareUrl('lamp-2', uiState.customerName);

  const linkButtonsHtml = MARKETPLACE_PRESETS.map(
    (preset) => `
      <button
        type="button"
        class="btn btn-secondary btn-compact"
        data-seller-style="${escapeHtml(preset.style)}"
      >
        ${escapeHtml(preset.label)}
      </button>
    `
  ).join('');

  container.innerHTML = `
    <details class="seller-bar" ${uiState.isOpen ? 'open' : ''}>
      <summary class="seller-summary">
        <span class="seller-summary-left">
          <span>Seller Quick Links</span>
          <span class="seller-status-pill ${statusClass}" data-seller-status>
            <span class="seller-status-dot" aria-hidden="true"></span>
            ${escapeHtml(statusLabel)}
          </span>
        </span>
      </summary>
      <div class="seller-body">
        <div class="seller-calibration-row" data-seller-calibration>
          <div class="seller-calibration-info">
            <span class="seller-status-pill ${calBadgeClass}" data-calibration-status>
              <span class="seller-status-dot" aria-hidden="true"></span>
              ${escapeHtml(calBadgeText)}
            </span>
            <span class="seller-calibration-meta" data-calibration-meta>${escapeHtml(calReadout)}</span>
          </div>
          <button
            type="button"
            class="btn-tool seller-cal-refresh-btn"
            data-refresh-calibration
            ${uiState.isRefreshingCalibration ? 'disabled' : ''}
          >
            ${escapeHtml(refreshBtnLabel)}
          </button>
        </div>

        <div class="seller-name-field">
          <label class="control-label" for="seller-customer-name">
            Buyer First Name <span class="optional-tag">(optional — adds &amp;name=...)</span>
          </label>
          <input
            id="seller-customer-name"
            type="text"
            class="text-input"
            maxlength="40"
            placeholder="e.g., Sarah"
            value="${escapeHtml(uiState.customerName)}"
          />
          <p class="seller-url-preview" data-seller-preview>
            Preview: <code>${escapeHtml(previewUrl)}</code>
          </p>
        </div>

        <div class="seller-links-row">
          ${linkButtonsHtml}
        </div>

        <div class="seller-payload-block">
          <div class="seller-payload-head">
            <span class="seller-payload-label">Last Handoff Summary (Local Receipt)</span>
            ${
              payloadJson
                ? `<button type="button" class="btn-tool" data-copy-json>Copy JSON</button>`
                : ''
            }
          </div>
          <pre class="seller-payload-pre">${escapeHtml(payloadPreview)}</pre>
        </div>
      </div>
    </details>
  `;

  const detailsEl = container.querySelector('.seller-bar');
  detailsEl?.addEventListener('toggle', () => {
    uiState.isOpen = Boolean(detailsEl.open);
  });

  const refreshBtn = container.querySelector('[data-refresh-calibration]');
  refreshBtn?.addEventListener('click', async () => {
    if (uiState.isRefreshingCalibration) return;
    if (uiState.refreshFeedbackTimer) {
      clearTimeout(uiState.refreshFeedbackTimer);
      uiState.refreshFeedbackTimer = 0;
    }
    uiState.isRefreshingCalibration = true;
    uiState.refreshFeedback = '';
    refreshBtn.disabled = true;
    refreshBtn.textContent = 'Refreshing…';

    try {
      const res = await hydrateStudioDisplayConfig(
        db,
        (updatedCfg) => {
          if (typeof onCalibrationUpdated === 'function') {
            onCalibrationUpdated(updatedCfg);
          }
        },
        { force: true }
      );
      uiState.isRefreshingCalibration = false;
      uiState.refreshFeedback = res.updated
        ? '✓ Synced'
        : getStudioDisplaySyncMeta().source === 'default'
          ? 'Local defaults'
          : 'Unchanged';
    } catch {
      uiState.isRefreshingCalibration = false;
      uiState.refreshFeedback = 'Check failed';
    }

    renderSellerQuickLinks(container, options);
    uiState.refreshFeedbackTimer = setTimeout(() => {
      uiState.refreshFeedback = '';
      uiState.refreshFeedbackTimer = 0;
      const liveBtn = container.querySelector('[data-refresh-calibration]');
      if (liveBtn && !uiState.isRefreshingCalibration) {
        liveBtn.textContent = 'Refresh Calibration';
      }
    }, 1800);
  });

  const nameInput = container.querySelector('#seller-customer-name');
  const previewEl = container.querySelector('[data-seller-preview]');

  nameInput?.addEventListener('input', () => {
    uiState.customerName = nameInput.value;
    if (previewEl) {
      const next = buildSellerShareUrl('lamp-2', uiState.customerName);
      previewEl.innerHTML = `Preview: <code>${escapeHtml(next)}</code>`;
    }
  });

  container.querySelectorAll('[data-seller-style]').forEach((btn) => {
    const baseText = btn.textContent.trim();
    btn.addEventListener('click', async () => {
      const style = btn.getAttribute('data-seller-style') || '';
      const url = buildSellerShareUrl(style, uiState.customerName);
      const ok = await copyText(url);
      if (ok) {
        btn.textContent = '✓ Copied!';
        if (previewEl) {
          previewEl.innerHTML = `Copied: <code>${escapeHtml(url)}</code>`;
        }
        setTimeout(() => {
          btn.textContent = baseText;
        }, 1800);
      }
    });
  });

  const copyJsonBtn = container.querySelector('[data-copy-json]');
  copyJsonBtn?.addEventListener('click', async () => {
    if (!payloadJson) return;
    const ok = await copyText(payloadJson);
    if (ok) {
      copyJsonBtn.textContent = '✓ Copied';
      setTimeout(() => {
        copyJsonBtn.textContent = 'Copy JSON';
      }, 1800);
    }
  });
}
