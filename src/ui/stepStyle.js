import { getProductById, productCatalog } from '../config/productCatalog.js';

function escapeHtml(text) {
  return String(text ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function getKeepsakeSilhouetteSvg(productId, isSelected) {
  const glow = isSelected ? '#FDE9C4' : '#F4EBDC';
  const stroke = isSelected ? '#B45309' : '#7C746B';
  const accent = isSelected ? '#D97706' : '#9C9286';
  const base = '#2C2723';

  if (productId === 'lamp-1') {
    return `
      <svg class="style-svg" viewBox="0 0 56 64" fill="none" aria-hidden="true">
        <ellipse cx="28" cy="54" rx="18" ry="4" fill="#1F2421" fill-opacity="0.1"/>
        <rect x="14" y="10" width="28" height="37" rx="4" fill="${glow}" stroke="${stroke}" stroke-width="1.6"/>
        <ellipse cx="28" cy="10" rx="14" ry="3.2" fill="#FFF9ED" stroke="${stroke}" stroke-width="1.4"/>
        <path d="M17.5 34.5 23.5 26l4.5 5 3.5-4 7 7.5H17.5Z" fill="${accent}" fill-opacity="0.52"/>
        <circle cx="33.5" cy="20.5" r="2.3" fill="${accent}" fill-opacity="0.72"/>
        <rect x="11.5" y="45.5" width="33" height="7" rx="2.8" fill="${base}"/>
      </svg>
    `;
  }

  if (productId === 'lamp-2') {
    return `
      <svg class="style-svg" viewBox="0 0 56 64" fill="none" aria-hidden="true">
        <ellipse cx="28" cy="54" rx="18" ry="4" fill="#1F2421" fill-opacity="0.1"/>
        <rect x="14" y="10" width="28" height="37" rx="4" fill="${glow}" stroke="${stroke}" stroke-width="1.6"/>
        <ellipse cx="28" cy="10" rx="14" ry="3.2" fill="#FFF9ED" stroke="${stroke}" stroke-width="1.4"/>
        <rect x="16.5" y="16" width="10" height="25" rx="1.5" fill="${accent}" fill-opacity="0.34" stroke="${stroke}" stroke-width="1"/>
        <rect x="29.5" y="16" width="10" height="25" rx="1.5" fill="#2F7D57" fill-opacity="0.28" stroke="#2F7D57" stroke-width="1"/>
        <line x1="28" y1="14" x2="28" y2="43" stroke="#FFF9ED" stroke-width="1.8"/>
        <rect x="11.5" y="45.5" width="33" height="7" rx="2.8" fill="${base}"/>
      </svg>
    `;
  }

  // frame-1: Framed Light Plaque with stepped border + matte charcoal feet
  return `
    <svg class="style-svg" viewBox="0 0 56 64" fill="none" aria-hidden="true">
      <ellipse cx="28" cy="55" rx="20" ry="3.6" fill="#1F2421" fill-opacity="0.1"/>
      <rect x="11" y="9" width="34" height="41" rx="2.8" fill="#F2E7D5" stroke="${stroke}" stroke-width="1.6"/>
      <rect x="14.5" y="12.5" width="27" height="34" rx="1.5" fill="#FAF2E4" stroke="${stroke}" stroke-opacity="0.5" stroke-width="1"/>
      <rect x="17" y="15" width="22" height="29" rx="1" fill="${glow}"/>
      <path d="M18.5 38.5 24 29.5l4 4.8 3.2-3.6 6.3 7.8H18.5Z" fill="${accent}" fill-opacity="0.52"/>
      <circle cx="32.5" cy="22" r="2.2" fill="${accent}" fill-opacity="0.72"/>
      <rect x="16" y="49.5" width="6.5" height="4.2" rx="1.2" fill="${base}"/>
      <rect x="33.5" y="49.5" width="6.5" height="4.2" rx="1.2" fill="${base}"/>
    </svg>
  `;
}

/**
 * Step 1: Choose Your Keepsake (3 visual cards with inline SVG silhouettes).
 * Instant live 3D update, seamlessly carrying any uploaded Photo 1 across styles.
 *
 * @param {HTMLElement | null} container
 * @param {object} state
 * @param {{
 *   onToggleStep: () => void,
 *   onSelectProduct: (productId: string) => void,
 *   onContinue: () => void,
 * }} handlers
 */
export function renderStepStyle(container, state, handlers) {
  if (!container) return;
  const isOpen = state.activeStep === 1 && !state.submitted;
  const isComplete = state.maxReachedStep > 1 || state.submitted;
  const current = getProductById(state.productId);
  const carryNote = !state.slots[0].isSample;

  container.classList.toggle('is-open', isOpen);
  container.classList.toggle('is-complete', isComplete && !isOpen);
  container.classList.toggle('is-locked', false);

  const summaryChip =
    current.id === 'frame-1'
      ? `${current.shortName} · ${state.orientation === 'landscape' ? 'Landscape' : 'Portrait'}`
      : current.shortName;

  const greetingHtml = state.welcomeGreeting
    ? `
      <div class="welcome-banner" role="status">
        <span class="welcome-spark" aria-hidden="true">✦</span>
        <span><strong>${escapeHtml(state.welcomeGreeting)}</strong> — choose your favorite keepsake below and see it glow in 3D.</span>
      </div>
    `
    : '';

  const cardsHtml = productCatalog
    .map((item) => {
      const selected = item.id === state.productId;
      const badgeHtml = item.badge
        ? `<span class="style-req-badge">${escapeHtml(item.badge)}</span>`
        : '';
      return `
        <button
          type="button"
          class="style-option-card ${selected ? 'is-selected' : ''}"
          data-product-id="${escapeHtml(item.id)}"
          aria-pressed="${selected ? 'true' : 'false'}"
        >
          <div class="style-option-thumb">
            ${getKeepsakeSilhouetteSvg(item.id, selected)}
          </div>
          <div class="style-option-body">
            <div class="style-option-top">
              <span class="style-option-title">${escapeHtml(item.titleLine)}</span>
              <span class="style-option-dot" aria-hidden="true">·</span>
              <span class="style-option-subchip">${escapeHtml(item.subtitleChip)}</span>
            </div>
            <p class="style-option-desc">${escapeHtml(item.shortDesc)}</p>
            <div class="style-option-meta">
              <span class="style-option-size">${escapeHtml(item.sizeLabel)}</span>
              ${badgeHtml}
            </div>
          </div>
          <span class="style-radio-ring" aria-hidden="true">
            <span class="style-radio-dot"></span>
          </span>
        </button>
      `;
    })
    .join('');

  const continueLabel =
    state.productId === 'lamp-2' ? 'Continue to Your Photos →' : 'Continue to Your Photo →';

  container.innerHTML = `
    <button
      type="button"
      class="step-header-btn"
      data-step-toggle="1"
      aria-expanded="${isOpen ? 'true' : 'false'}"
    >
      <span class="step-num-badge ${isComplete && !isOpen ? 'is-done' : ''}" aria-hidden="true">
        ${isComplete && !isOpen ? '✓' : '1'}
      </span>
      <span class="step-header-copy">
        <span class="step-header-title">Choose Your Keepsake</span>
        ${!isOpen ? `<span class="step-summary-chip">${escapeHtml(summaryChip)}</span>` : ''}
      </span>
      ${!isOpen ? `<span class="step-edit-link">Edit</span>` : ''}
    </button>

    ${
      isOpen
        ? `
      <div class="step-body">
        ${greetingHtml}
        <p class="step-intro">Tap any style to preview it live in warm soft light.</p>
        <div class="style-cards-list" role="radiogroup" aria-label="Keepsake styles">
          ${cardsHtml}
        </div>
        ${
          carryNote
            ? `<p class="style-carry-note">Your uploaded Photo 1 stays attached automatically if you switch styles.</p>`
            : ''
        }
        <button type="button" class="btn btn-primary btn-full" data-step1-continue>
          ${escapeHtml(continueLabel)}
        </button>
      </div>
    `
        : ''
    }
  `;

  container.querySelector('[data-step-toggle="1"]')?.addEventListener('click', () => {
    handlers.onToggleStep();
  });

  container.querySelectorAll('[data-product-id]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const id = btn.getAttribute('data-product-id');
      if (id) handlers.onSelectProduct(id);
    });
  });

  container.querySelector('[data-step1-continue]')?.addEventListener('click', () => {
    handlers.onContinue();
  });
}
