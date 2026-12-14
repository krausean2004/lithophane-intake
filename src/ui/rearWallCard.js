/**
 * "Back of Your Lamp" required choice card shown for cylinder lamps (`lamp-1` & `lamp-2`).
 * Hidden completely on flat plaques (`frame-1`). Uses warm plain-English copy only.
 */

const REAR_WALL_OPTIONS = [
  {
    id: 'diffused',
    title: 'Soft Warm Glow',
    desc: 'Gentle light shines all around like a nightlight.',
    iconSrc: '/assets/icon-back-diffused.png',
  },
  {
    id: 'solid',
    title: 'Photo Spotlight',
    desc: 'Same white lamp, printed thicker in back to keep light focused on your photo.',
    iconSrc: '/assets/icon-back-solid.png',
  },
];

function buildOptionIconHtml(iconSrc) {
  return `<img class="rear-wall-icon-img" src="${iconSrc}" alt="" aria-hidden="true" draggable="false" />`;
}

/** Friendly customer-facing label for the selected back-wall option. */
export function formatRearWallLabel(mode, { includeHint = false } = {}) {
  if (mode === 'solid') {
    return includeHint ? 'Photo Spotlight (solid white back)' : 'Photo Spotlight';
  }
  if (mode === 'diffused') {
    return 'Soft Warm Glow';
  }
  return '';
}

/** Build the HTML markup for the "Back of Your Lamp" card (empty string for `frame-1`). */
export function buildRearWallCardHtml(state) {
  if (!state || state.productId === 'frame-1') return '';
  const choice = state.rearWallChoice;
  const isChosen = choice === 'diffused' || choice === 'solid';

  const optionsHtml = REAR_WALL_OPTIONS.map((opt) => {
    const selected = choice === opt.id;
    return `
      <button
        type="button"
        class="rear-wall-option ${selected ? 'is-selected' : ''}"
        data-rear-wall-choice="${opt.id}"
        aria-pressed="${selected ? 'true' : 'false'}"
      >
        <span class="rear-wall-icon-wrap">${buildOptionIconHtml(opt.iconSrc)}</span>
        <span class="rear-wall-opt-title">${opt.title}</span>
        <span class="rear-wall-opt-desc">${opt.desc}</span>
        <span class="rear-wall-check" aria-hidden="true">${selected ? '✓' : ''}</span>
      </button>
    `;
  }).join('');

  return `
    <div class="rear-wall-card ${isChosen ? 'is-chosen' : ''}" data-rear-wall-card>
      <div class="rear-wall-header">
        <span class="control-label">Back of Your Lamp</span>
        <span class="choice-status-pill ${isChosen ? 'is-selected' : 'is-required'}" data-rear-wall-pill>
          ${isChosen ? '✓ Selected' : 'Required'}
        </span>
      </div>
      <div class="rear-wall-grid" role="group" aria-label="Back of your lamp glow style">
        ${optionsHtml}
      </div>
    </div>
  `;
}

/** Update selected option highlight & status badge in place without remounting Step 2 widgets. */
export function syncRearWallCard(container, state) {
  const card = container?.querySelector('[data-rear-wall-card]');
  if (!card) return;
  const choice = state?.rearWallChoice;
  const isChosen = choice === 'diffused' || choice === 'solid';
  card.classList.toggle('is-chosen', isChosen);

  const pill = card.querySelector('[data-rear-wall-pill]');
  if (pill) {
    pill.className = `choice-status-pill ${isChosen ? 'is-selected' : 'is-required'}`;
    pill.textContent = isChosen ? '✓ Selected' : 'Required';
  }

  card.querySelectorAll('[data-rear-wall-choice]').forEach((btn) => {
    const selected = btn.getAttribute('data-rear-wall-choice') === choice;
    btn.classList.toggle('is-selected', selected);
    btn.setAttribute('aria-pressed', selected ? 'true' : 'false');
    const mark = btn.querySelector('.rear-wall-check');
    if (mark) mark.textContent = selected ? '✓' : '';
  });
}

/** Attach click handlers to the "Back of Your Lamp" choice buttons. */
export function bindRearWallCard(container, onSelectRearWall) {
  container?.querySelectorAll('[data-rear-wall-choice]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const mode = btn.getAttribute('data-rear-wall-choice');
      if (mode === 'diffused' || mode === 'solid') {
        onSelectRearWall(mode);
      }
    });
  });
}
