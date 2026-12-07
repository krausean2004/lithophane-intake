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
 * First Name (`&name=...`), and the last submitted handoff JSON summary.
 *
 * @param {HTMLElement | null} container
 */
export function renderSellerQuickLinks(container) {
  if (!container) return;
  if (!isSellerMode()) {
    container.innerHTML = '';
    container.hidden = true;
    return;
  }

  container.hidden = false;
  const isLiveCloud = isLiveCloudStagingActive();
  const statusLabel = isLiveCloud ? 'Live Cloud Staging' : 'Local Preview Mode';
  const statusClass = isLiveCloud ? 'is-live' : 'is-local';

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
