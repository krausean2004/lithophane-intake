import { getProductById, productCatalog } from '../config/productCatalog.js';

function escapeHtml(text) {
  return String(text ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

const PRODUCT_ICON_SRC = {
  'lamp-1': '/assets/icon-lamp-1.png',
  'lamp-2': '/assets/icon-lamp-2.png',
  'frame-1': '/assets/icon-frame-1.png',
};

function getKeepsakeIconHtml(productId) {
  const src = PRODUCT_ICON_SRC[productId] || PRODUCT_ICON_SRC['lamp-1'];
  return `<img class="style-icon-img" src="${src}" alt="" aria-hidden="true" draggable="false" />`;
}

/**
 * Step 1: Choose Your Keepsake (3 visual cards with illuminated hardware icons).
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
            ${getKeepsakeIconHtml(item.id)}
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
    state.productId === 'lamp-2' ? 'Next: Add Your Photos →' : 'Next: Add Your Photo →';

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
