import { brandConfig, buildMessengerFollowUp } from '../config/brandConfig.js';
import { getProductById } from '../config/productCatalog.js';
import { getSlotWrapDeg } from '../engines/cropPhysics.js';
import { drawSlotCropThumbnail } from '../engines/litTextureEngine.js';
import { getUploadedPhotoCount, hasAllRequiredPhotos } from '../state/intakeStore.js';

const CHANNEL_META = {
  messenger: {
    pillLabel: 'Facebook Messenger',
    inputLabel: 'Your Name on Facebook',
    placeholder: 'e.g., Sarah Thompson',
    type: 'text',
    autocomplete: 'name',
    hint: 'So I can match your preview right to our Facebook chat.',
  },
  email: {
    pillLabel: 'Email',
    inputLabel: 'Email Address',
    placeholder: 'e.g., sarah@example.com',
    type: 'email',
    autocomplete: 'email',
    hint: 'I’ll email your free preview — never any spam.',
  },
  sms: {
    pillLabel: 'Text / SMS',
    inputLabel: 'Mobile Number',
    placeholder: 'e.g., (403) 555-0148',
    type: 'tel',
    autocomplete: 'tel',
    hint: 'I’ll text your free preview straight to your phone.',
  },
};

function escapeHtml(text) {
  return String(text ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

async function copyToClipboard(text) {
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

function getLockPillLabel(state) {
  if (state.productId === 'lamp-2') {
    const count = getUploadedPhotoCount(state);
    return count === 0 ? '2 photos req.' : 'Add Photo 2';
  }
  return 'Add photo';
}

function buildOrderSummaryDetail(state) {
  const product = getProductById(state.productId);
  if (product.id === 'frame-1') {
    const ori = state.orientation === 'landscape' ? 'Landscape (wide)' : 'Portrait (tall)';
    return `${ori} · 1 photo`;
  }
  if (product.id === 'lamp-2') {
    const w0 = Math.round(getSlotWrapDeg(state.slots[0]));
    const w1 = Math.round(getSlotWrapDeg(state.slots[1]));
    const mode =
      state.cyl2Mode === 'opposite'
        ? 'Opposite sides'
        : state.cyl2Mode === 'custom'
          ? 'Custom spacing'
          : 'Side-by-side front';
    return `${mode} · ${w0}° & ${w1}° wrap`;
  }
  const w0 = Math.round(getSlotWrapDeg(state.slots[0]));
  return `1 photo · ${w0}° wrap around lamp`;
}

function validateCustomer(customer) {
  const firstName = String(customer?.firstName || '').trim();
  const channel = customer?.contactChannel || 'messenger';
  const contactValue = String(customer?.contactValue || '').trim();

  if (!firstName) {
    return { valid: false, field: 'firstName', message: 'Please enter your first name.' };
  }
  if (!contactValue) {
    if (channel === 'email') {
      return { valid: false, field: 'contactValue', message: 'Please enter your email address.' };
    }
    if (channel === 'sms') {
      return { valid: false, field: 'contactValue', message: 'Please enter your mobile number.' };
    }
    return {
      valid: false,
      field: 'contactValue',
      message: 'Please enter your name on Facebook so I can reply with your preview.',
    };
  }
  if (channel === 'email' && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(contactValue)) {
    return { valid: false, field: 'contactValue', message: 'Please double-check your email address.' };
  }
  if (channel === 'sms' && contactValue.replace(/\D/g, '').length < 7) {
    return { valid: false, field: 'contactValue', message: 'Please enter a valid phone number.' };
  }
  return { valid: true, field: null, message: '' };
}

/**
 * Step 3: Final Details & Inline Confirmation View.
 * Locked cleanly until `hasAllRequiredPhotos(state)` is true.
 * While showing confirmation, the glowing 3D keepsake remains interactive on the left/top stage!
 *
 * @param {HTMLElement | null} container
 * @param {object} state
 * @param {{
 *   onToggleStep: () => void,
 *   onAdjustPhotos: () => void,
 *   onUpdateCustomer: (patch: object) => void,
 *   onSubmit: () => void,
 *   onEditOrder: () => void,
 *   onStartAnother: () => void,
 * }} handlers
 */
export function renderStepFinal(container, state, handlers) {
  if (!container) return;

  const unlocked = hasAllRequiredPhotos(state);
  const isSubmitted = Boolean(state.submitted);
  const isOpen = (state.activeStep === 3 && unlocked) || isSubmitted;
  const product = getProductById(state.productId);
  const isTwo = state.productId === 'lamp-2';

  container.classList.toggle('is-open', isOpen);
  container.classList.toggle('is-complete', isSubmitted);
  container.classList.toggle('is-locked', !unlocked && !isSubmitted);

  if (isSubmitted) {
    const firstName = String(state.customer?.firstName || '').trim();
    const heading = firstName ? `You’re all set, ${firstName}!` : 'You’re all set!';
    const ref = state.orderRef;
    const msgText = buildMessengerFollowUp(ref);
    const channelLabel = CHANNEL_META[state.customer?.contactChannel]?.pillLabel || 'Facebook Messenger';

    const eyebrow = state.isRevision
      ? 'Updated Preview Request Received'
      : 'Preview Request Received';

    container.innerHTML = `
      <div class="confirmation-card" role="status" aria-live="polite">
        <div class="confirm-badge-row">
          <span class="confirm-check-circle" aria-hidden="true">✓</span>
          <div>
            <p class="confirm-eyebrow">${escapeHtml(eyebrow)}</p>
            <h2 class="confirm-heading">${escapeHtml(heading)}</h2>
          </div>
        </div>

        <div class="confirm-ref-box">
          <span class="confirm-ref-label">Your Reference Number</span>
          <span class="confirm-ref-code">${escapeHtml(ref)}</span>
          <span class="confirm-ref-sub">${escapeHtml(product.shortName)} · ${escapeHtml(buildOrderSummaryDetail(state))}</span>
        </div>

        <p class="confirm-turnaround">
          ${escapeHtml(brandConfig.turnaroundPromise)} I’ll follow up via <strong>${escapeHtml(channelLabel)}</strong>
          (${escapeHtml(state.customer?.contactValue || '')}).
        </p>

        <div class="confirm-messenger-box">
          <p class="confirm-msg-preview">“${escapeHtml(msgText)}”</p>
          <button type="button" class="btn btn-primary btn-full" data-copy-messenger>
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
              <rect x="9" y="9" width="13" height="13" rx="2" ry="2"/>
              <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/>
            </svg>
            <span data-copy-label>Copy Message for Facebook Messenger</span>
          </button>
        </div>

        <p class="confirm-3d-tip">Feel free to keep spinning your glowing preview while you wait.</p>

        <div class="confirm-actions-row">
          <button type="button" class="btn btn-secondary" data-edit-order>Edit Order</button>
          <button type="button" class="btn btn-ghost" data-start-another>Start Another Keepsake</button>
        </div>
      </div>
    `;

    const copyBtn = container.querySelector('[data-copy-messenger]');
    const copyLabel = container.querySelector('[data-copy-label]');
    copyBtn?.addEventListener('click', async () => {
      const ok = await copyToClipboard(msgText);
      if (ok && copyLabel) {
        copyLabel.textContent = '✓ Copied! Paste in Messenger';
        copyBtn.classList.add('is-copied');
        setTimeout(() => {
          copyLabel.textContent = 'Copy Message for Facebook Messenger';
          copyBtn.classList.remove('is-copied');
        }, 2200);
      }
    });

    container.querySelector('[data-edit-order]')?.addEventListener('click', () => {
      handlers.onEditOrder();
    });
    container.querySelector('[data-start-another]')?.addEventListener('click', () => {
      handlers.onStartAnother();
    });
    return;
  }

  const channel = CHANNEL_META[state.customer?.contactChannel]
    ? state.customer.contactChannel
    : 'messenger';
  const chMeta = CHANNEL_META[channel];
  const lockPill = !unlocked
    ? `
      <span class="step-lock-pill">
        <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
          <rect x="3" y="11" width="18" height="11" rx="2" ry="2"/>
          <path d="M7 11V7a5 5 0 0 1 10 0v4"/>
        </svg>
        ${escapeHtml(getLockPillLabel(state))}
      </span>
    `
    : `<span class="step-edit-link">Open</span>`;

  const channelPillsHtml = Object.entries(CHANNEL_META)
    .map(([key, meta]) => {
      const active = key === channel;
      return `
        <button
          type="button"
          class="channel-pill ${active ? 'is-active' : ''}"
          data-channel="${key}"
          aria-pressed="${active ? 'true' : 'false'}"
        >
          ${escapeHtml(meta.pillLabel)}
        </button>
      `;
    })
    .join('');

  const submitBtnText = state.isRevision
    ? 'Send Updated Preview Request'
    : isTwo
      ? 'Send Photos for Free Preview'
      : 'Send Photo for Free Preview';

  const revisionNoteHtml = state.isRevision
    ? `
      <div class="revision-notice-pill" role="note">
        Editing <strong>Ref #${escapeHtml(state.orderRef)}</strong> — submitting sends a fresh updated copy without losing your original reference.
      </div>
    `
    : '';

  container.innerHTML = `
    <button
      type="button"
      class="step-header-btn ${!unlocked ? 'is-locked-btn' : ''}"
      data-step-toggle="3"
      aria-expanded="${isOpen ? 'true' : 'false'}"
    >
      <span class="step-num-badge ${!unlocked ? 'is-locked' : ''}" aria-hidden="true">3</span>
      <span class="step-header-copy">
        <span class="step-header-title">Send for Free Preview</span>
        ${!isOpen && unlocked ? `<span class="step-summary-chip is-ready">Ready to send</span>` : ''}
      </span>
      ${!isOpen ? lockPill : ''}
    </button>

    ${
      isOpen
        ? `
      <div class="step-body">
        ${revisionNoteHtml}
        <div class="final-summary-strip">
          <div class="final-thumbs">
            <canvas class="final-thumb" data-final-thumb="0" width="84" height="84" aria-hidden="true"></canvas>
            ${
              isTwo
                ? `<canvas class="final-thumb" data-final-thumb="1" width="84" height="84" aria-hidden="true"></canvas>`
                : ''
            }
          </div>
          <div class="final-summary-copy">
            <div class="final-summary-title">${escapeHtml(product.shortName)}</div>
            <div class="final-summary-sub">${escapeHtml(buildOrderSummaryDetail(state))}</div>
          </div>
          <button type="button" class="btn-link-edit" data-adjust-photos ${state.submitting ? 'disabled' : ''}>Adjust</button>
        </div>

        <form class="final-form" data-final-form novalidate>
          <div class="field-group">
            <label class="control-label" for="customer-notes">
              Notes or Special Requests <span class="optional-tag">(optional)</span>
            </label>
            <textarea
              id="customer-notes"
              class="text-input text-area"
              rows="2"
              maxlength="1000"
              placeholder="e.g., Needed for an anniversary gift, or brighten faces slightly"
            >${escapeHtml(state.customer?.notes || '')}</textarea>
          </div>

          <div class="field-group">
            <label class="control-label" for="customer-first-name">Your First Name</label>
            <input
              id="customer-first-name"
              type="text"
              class="text-input"
              maxlength="80"
              autocomplete="given-name"
              required
              placeholder="e.g., Sarah"
              value="${escapeHtml(state.customer?.firstName || '')}"
            />
          </div>

          <div class="field-group">
            <span class="control-label">Where should I send your free preview?</span>
            <div class="channel-pills-row" role="group" aria-label="Preferred contact method">
              ${channelPillsHtml}
            </div>
          </div>

          <div class="field-group">
            <label class="control-label" for="customer-contact-value">${escapeHtml(chMeta.inputLabel)}</label>
            <input
              id="customer-contact-value"
              type="${chMeta.type}"
              class="text-input"
              maxlength="160"
              autocomplete="${chMeta.autocomplete}"
              required
              placeholder="${escapeHtml(chMeta.placeholder)}"
              value="${escapeHtml(state.customer?.contactValue || '')}"
            />
            <p class="field-hint">${escapeHtml(chMeta.hint)}</p>
          </div>

          <p class="form-error-msg" data-form-error role="alert" ${state.submitError ? '' : 'hidden'}>
            ${escapeHtml(state.submitError || '')}
          </p>

          <div class="promise-box">
            <div class="promise-title">
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/>
                <path d="m9 12 2 2 4-4"/>
              </svg>
              <span>Privacy &amp; No-Payment Promise</span>
            </div>
            <ul class="promise-list">
              <li>${escapeHtml(brandConfig.paymentPromise)}</li>
              <li>${escapeHtml(brandConfig.turnaroundPromise)}</li>
              <li>${escapeHtml(brandConfig.privacyPromise)}</li>
            </ul>
          </div>

          <div class="submit-progress-wrap" data-submit-progress ${state.submitting ? '' : 'hidden'} aria-live="polite">
            <div
              class="submit-progress-track"
              role="progressbar"
              aria-label="Upload progress"
              aria-valuemin="0"
              aria-valuemax="100"
              aria-valuenow="${Math.round(state.submitProgress || 0)}"
            >
              <div class="submit-progress-fill" style="width: ${Math.round(state.submitProgress || 0)}%"></div>
            </div>
            <p class="submit-progress-text">${escapeHtml(state.submitStatusMessage || 'Preparing your photo...')}</p>
          </div>

          <button
            type="submit"
            class="btn btn-primary btn-submit btn-full"
            data-submit-btn
            ${state.submitting ? 'disabled aria-busy="true"' : ''}
          >
            ${escapeHtml(state.submitting ? state.submitStatusMessage || 'Sending Preview Request…' : state.submitError ? 'Try Sending Again' : submitBtnText)}
          </button>
        </form>
      </div>
    `
        : ''
    }
  `;

  container.querySelector('[data-step-toggle="3"]')?.addEventListener('click', () => {
    handlers.onToggleStep();
  });

  if (!isOpen) return;

  // Draw live cropped miniature thumbnails
  container.querySelectorAll('[data-final-thumb]').forEach((el) => {
    const idx = Number(el.getAttribute('data-final-thumb')) === 1 ? 1 : 0;
    const slot = state.slots[idx];
    if (slot && !slot.isSample && slot.image) {
      drawSlotCropThumbnail(el, slot);
    }
  });

  container.querySelector('[data-adjust-photos]')?.addEventListener('click', () => {
    handlers.onAdjustPhotos();
  });

  const notesEl = container.querySelector('#customer-notes');
  const firstNameEl = container.querySelector('#customer-first-name');
  const contactEl = container.querySelector('#customer-contact-value');
  const errorEl = container.querySelector('[data-form-error]');

  notesEl?.addEventListener('input', () => {
    handlers.onUpdateCustomer({ notes: notesEl.value });
  });
  firstNameEl?.addEventListener('input', () => {
    if (errorEl) errorEl.hidden = true;
    handlers.onUpdateCustomer({ firstName: firstNameEl.value });
  });
  contactEl?.addEventListener('input', () => {
    if (errorEl) errorEl.hidden = true;
    handlers.onUpdateCustomer({ contactValue: contactEl.value });
  });

  container.querySelectorAll('[data-channel]').forEach((btn) => {
    btn.addEventListener('click', () => {
      if (state.submitting) return;
      const nextCh = btn.getAttribute('data-channel');
      if (nextCh && nextCh !== channel) {
        handlers.onUpdateCustomer({ contactChannel: nextCh });
      }
    });
  });

  container.querySelector('[data-final-form]')?.addEventListener('submit', (e) => {
    e.preventDefault();
    if (state.submitting) return;
    const check = validateCustomer({
      firstName: firstNameEl?.value,
      contactChannel: channel,
      contactValue: contactEl?.value,
    });
    if (!check.valid) {
      if (errorEl) {
        errorEl.textContent = check.message;
        errorEl.hidden = false;
      }
      if (check.field === 'firstName') firstNameEl?.focus();
      else contactEl?.focus();
      return;
    }
    handlers.onSubmit();
  });
}

/** Update only the submit progress bar in place so form inputs don't flicker while uploading. */
export function updateStepFinalProgress(container, state) {
  if (!container) return;
  const wrap = container.querySelector('[data-submit-progress]');
  const track = container.querySelector('.submit-progress-track');
  const fill = container.querySelector('.submit-progress-fill');
  const text = container.querySelector('.submit-progress-text');
  const btn = container.querySelector('[data-submit-btn]');
  const adjustBtn = container.querySelector('[data-adjust-photos]');
  const pct = Math.max(0, Math.min(100, Math.round(state.submitProgress || 0)));
  const label = state.submitStatusMessage || 'Preparing your photo...';
  if (wrap) wrap.hidden = !state.submitting;
  if (track) track.setAttribute('aria-valuenow', String(pct));
  if (fill) fill.style.width = `${pct}%`;
  if (text) text.textContent = label;
  if (adjustBtn) adjustBtn.disabled = Boolean(state.submitting);
  if (btn) {
    btn.disabled = Boolean(state.submitting);
    btn.setAttribute('aria-busy', state.submitting ? 'true' : 'false');
    if (state.submitting) {
      btn.textContent = label;
    }
  }
}
