import {
  CAPTION_FONTS,
  CAPTION_FONT_CATEGORIES,
  ensureAllCaptionFontsLoaded,
  ensureCaptionFontLoaded,
  getCaptionFontById,
} from '../config/captionFonts.js';
import {
  CAPTION_SPEC,
  CAPTION_STYLES,
  CAPTION_STYLE_IDS,
  getCaptionDisplayText,
  normalizeCaptionState,
} from '../engines/captionRenderer.js';

const CAPTION_BAND_ICON_SRC = {
  'light-band': '/assets/icon-caption-light-band.png',
  'dark-band': '/assets/icon-caption-dark-band.png',
};

const DEFAULT_PREVIEW_TEXT = 'Baby Leo · 2026';

// Local UI state for the inline visual font shelf (preserved across caption updates)
const shelfUiState = {
  open: false,
  category: 'all',
};

function escapeHtml(text) {
  return String(text ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function getPreviewSampleText(caption) {
  const typed = getCaptionDisplayText(caption);
  return typed.length > 0 ? typed : DEFAULT_PREVIEW_TEXT;
}

function buildInlineFontStyleAttr(font, baseRem = 0.94) {
  const sizeRem = (baseRem * (Number(font.scaleFactor) || 1)).toFixed(3);
  const tracking = Number(font.letterSpacingEm) || 0;
  return `font-family: ${font.family}; font-weight: ${font.weight}; font-size: ${sizeRem}rem; letter-spacing: ${tracking}em;`;
}

/**
 * Build the collapsible optional "Add a Glowing Caption" card for Step 2, featuring an inline
 * Live-Text Visual Font Shelf (9 print-safe bold fonts with category tabs, zero modal popups).
 */
export function buildCaptionCardHtml(state) {
  const caption = normalizeCaptionState(state?.caption);
  const isOpen = caption.enabled;
  if (!isOpen) {
    shelfUiState.open = false;
  }
  const isShelfOpen = isOpen && shelfUiState.open;
  const activeCategory = shelfUiState.category;
  const activeFont = getCaptionFontById(caption.fontId);
  const previewText = getPreviewSampleText(caption);
  const charCount = caption.text.length;

  const categoryTabsHtml = CAPTION_FONT_CATEGORIES.map((cat) => {
    const active = activeCategory === cat.id;
    return `
      <button
        type="button"
        class="font-cat-tab ${active ? 'is-active' : ''}"
        role="tab"
        aria-selected="${active ? 'true' : 'false'}"
        data-font-category="${cat.id}"
        tabindex="${isShelfOpen ? '0' : '-1'}"
      >
        ${escapeHtml(cat.label)}
      </button>
    `;
  }).join('');

  const fontTilesHtml = CAPTION_FONTS.map((font) => {
    const active = caption.fontId === font.id;
    const isHidden = activeCategory !== 'all' && font.category !== activeCategory;
    return `
      <button
        type="button"
        class="caption-font-tile ${active ? 'is-active' : ''}"
        data-caption-font="${font.id}"
        data-font-tile-category="${font.category}"
        aria-pressed="${active ? 'true' : 'false'}"
        tabindex="${isShelfOpen && !isHidden ? '0' : '-1'}"
        ${isHidden ? 'hidden' : ''}
      >
        <span class="font-tile-check" aria-hidden="true">${active ? '✓' : ''}</span>
        <span
          class="font-tile-preview"
          data-font-tile-preview
          style="${escapeHtml(buildInlineFontStyleAttr(font, 0.96))}"
        >${escapeHtml(previewText)}</span>
        <span class="font-tile-name">${escapeHtml(font.label)}</span>
      </button>
    `;
  }).join('');

  const stylePillsHtml = CAPTION_STYLE_IDS.map((id) => {
    const spec = CAPTION_STYLES[id];
    const active = caption.style === id;
    const iconSrc = CAPTION_BAND_ICON_SRC[id] || CAPTION_BAND_ICON_SRC['light-band'];
    return `
      <button
        type="button"
        class="caption-style-pill ${active ? 'is-active' : ''}"
        data-caption-style="${id}"
        aria-pressed="${active ? 'true' : 'false'}"
        tabindex="${isOpen ? '0' : '-1'}"
      >
        <span class="caption-band-icon-wrap" aria-hidden="true">
          <img class="caption-band-icon-img" src="${iconSrc}" alt="" draggable="false" />
        </span>
        <span class="caption-style-label">${escapeHtml(spec.label)}</span>
      </button>
    `;
  }).join('');

  return `
    <div class="caption-card ${isOpen ? 'is-open' : ''}" data-caption-card>
      <button
        type="button"
        class="caption-toggle-header"
        data-caption-toggle
        role="switch"
        aria-checked="${isOpen ? 'true' : 'false'}"
        aria-controls="caption-card-panel"
      >
        <span class="caption-header-left">
          <span class="caption-icon-badge" aria-hidden="true">
            <img class="caption-badge-img" src="/assets/icon-caption-light-band.png" alt="" draggable="false" />
          </span>
          <span class="caption-header-copy">
            <span class="caption-header-title">Add a Glowing Caption</span>
            <span class="caption-header-sub">Include a short date or dedication</span>
          </span>
        </span>
        <span class="caption-header-right">
          <span class="caption-optional-pill">Optional</span>
          <span class="toggle-switch-track ${isOpen ? 'is-on' : ''}" aria-hidden="true">
            <span class="toggle-switch-thumb"></span>
          </span>
        </span>
      </button>

      <div id="caption-card-panel" class="caption-drawer" aria-hidden="${isOpen ? 'false' : 'true'}">
        <div class="caption-drawer-inner">
          <div class="caption-drawer-body">
            <div class="caption-input-group">
              <div class="caption-input-head">
                <label class="caption-sub-label" for="caption-text-input">Caption Text</label>
                <span class="caption-char-counter" data-caption-count>${charCount} / ${CAPTION_SPEC.MAX_CHARS}</span>
              </div>
              <input
                id="caption-text-input"
                type="text"
                class="text-input caption-text-input"
                maxlength="${CAPTION_SPEC.MAX_CHARS}"
                autocomplete="off"
                spellcheck="true"
                placeholder="e.g., BABY LEO · 2026"
                value="${escapeHtml(caption.text)}"
                tabindex="${isOpen ? '0' : '-1'}"
                data-caption-input
              />
            </div>

            <div class="caption-control-block">
              <span class="caption-sub-label">Font Style</span>
              <button
                type="button"
                class="caption-font-trigger ${isShelfOpen ? 'is-open' : ''}"
                data-font-shelf-toggle
                aria-expanded="${isShelfOpen ? 'true' : 'false'}"
                aria-controls="caption-font-shelf"
                tabindex="${isOpen ? '0' : '-1'}"
              >
                <span
                  class="font-trigger-sample"
                  data-font-trigger-label
                  style="${escapeHtml(buildInlineFontStyleAttr(activeFont, 0.96))}"
                >${escapeHtml(activeFont.label)}</span>
                <span class="font-trigger-right">
                  <span class="font-count-badge">${CAPTION_FONTS.length} styles</span>
                  <span class="font-trigger-chevron" aria-hidden="true">▾</span>
                </span>
              </button>

              <div
                id="caption-font-shelf"
                class="caption-font-shelf ${isShelfOpen ? 'is-open' : ''}"
                data-font-shelf
                aria-hidden="${isShelfOpen ? 'false' : 'true'}"
              >
                <div class="caption-font-shelf-inner">
                  <div class="caption-font-shelf-body">
                    <div class="font-cat-tabs" role="tablist" aria-label="Filter font styles">
                      ${categoryTabsHtml}
                    </div>
                    <div class="caption-font-grid" role="group" aria-label="Choose caption font">
                      ${fontTilesHtml}
                    </div>
                  </div>
                </div>
              </div>
            </div>

            <div class="caption-control-block">
              <span class="caption-sub-label">Band Finish</span>
              <div class="caption-style-row" role="group" aria-label="Caption band finish">
                ${stylePillsHtml}
              </div>
            </div>

            <p class="caption-microcopy">Sits neatly below your photo — never covers faces.</p>
          </div>
        </div>
      </div>
    </div>
  `;
}

function applyShelfDomState(card, isCaptionOpen) {
  const isShelfOpen = isCaptionOpen && shelfUiState.open;
  const triggerBtn = card.querySelector('[data-font-shelf-toggle]');
  if (triggerBtn) {
    triggerBtn.classList.toggle('is-open', isShelfOpen);
    triggerBtn.setAttribute('aria-expanded', isShelfOpen ? 'true' : 'false');
    triggerBtn.tabIndex = isCaptionOpen ? 0 : -1;
  }

  const shelf = card.querySelector('[data-font-shelf]');
  if (shelf) {
    shelf.classList.toggle('is-open', isShelfOpen);
    shelf.setAttribute('aria-hidden', isShelfOpen ? 'false' : 'true');
  }

  card.querySelectorAll('[data-font-category]').forEach((tab) => {
    const active = tab.getAttribute('data-font-category') === shelfUiState.category;
    tab.classList.toggle('is-active', active);
    tab.setAttribute('aria-selected', active ? 'true' : 'false');
    tab.tabIndex = isShelfOpen ? 0 : -1;
  });

  card.querySelectorAll('[data-caption-font]').forEach((tile) => {
    const cat = tile.getAttribute('data-font-tile-category');
    const isHidden = shelfUiState.category !== 'all' && cat !== shelfUiState.category;
    tile.hidden = isHidden;
    tile.tabIndex = isShelfOpen && !isHidden ? 0 : -1;
  });
}

/** Update caption card toggle drawer, live font previews, counter, and pills without stealing input focus. */
export function syncCaptionCard(container, state, { focusInput = false } = {}) {
  const card = container?.querySelector('[data-caption-card]');
  if (!card) return;
  const caption = normalizeCaptionState(state?.caption);
  const isOpen = caption.enabled;
  if (!isOpen) {
    shelfUiState.open = false;
  }

  const activeFont = getCaptionFontById(caption.fontId);
  const previewText = getPreviewSampleText(caption);

  card.classList.toggle('is-open', isOpen);
  const toggleBtn = card.querySelector('[data-caption-toggle]');
  if (toggleBtn) {
    toggleBtn.setAttribute('aria-checked', isOpen ? 'true' : 'false');
    const track = toggleBtn.querySelector('.toggle-switch-track');
    track?.classList.toggle('is-on', isOpen);
  }

  const drawer = card.querySelector('#caption-card-panel');
  if (drawer) {
    drawer.setAttribute('aria-hidden', isOpen ? 'false' : 'true');
  }

  const inputEl = card.querySelector('[data-caption-input]');
  if (inputEl) {
    inputEl.tabIndex = isOpen ? 0 : -1;
    if (document.activeElement !== inputEl && inputEl.value !== caption.text) {
      inputEl.value = caption.text;
    }
    if (focusInput && isOpen) {
      requestAnimationFrame(() => inputEl.focus());
    }
  }

  const countEl = card.querySelector('[data-caption-count]');
  if (countEl) {
    countEl.textContent = `${caption.text.length} / ${CAPTION_SPEC.MAX_CHARS}`;
  }

  const triggerLabel = card.querySelector('[data-font-trigger-label]');
  if (triggerLabel) {
    triggerLabel.textContent = activeFont.label;
    triggerLabel.setAttribute('style', buildInlineFontStyleAttr(activeFont, 0.96));
  }

  card.querySelectorAll('[data-caption-font]').forEach((tile) => {
    const active = tile.getAttribute('data-caption-font') === caption.fontId;
    tile.classList.toggle('is-active', active);
    tile.setAttribute('aria-pressed', active ? 'true' : 'false');
    const check = tile.querySelector('.font-tile-check');
    if (check) check.textContent = active ? '✓' : '';
    const sample = tile.querySelector('[data-font-tile-preview]');
    if (sample && sample.textContent !== previewText) {
      sample.textContent = previewText;
    }
  });

  applyShelfDomState(card, isOpen);

  card.querySelectorAll('[data-caption-style]').forEach((btn) => {
    const active = btn.getAttribute('data-caption-style') === caption.style;
    btn.classList.toggle('is-active', active);
    btn.setAttribute('aria-pressed', active ? 'true' : 'false');
    btn.tabIndex = isOpen ? 0 : -1;
  });
}

/** Bind interactive toggle, input, inline font shelf, category tabs, font tiles, and band-style pills. */
export function bindCaptionCard(container, getState, onUpdateCaption, onFontLoaded) {
  const card = container?.querySelector('[data-caption-card]');
  if (!card) return;

  card.querySelector('[data-caption-toggle]')?.addEventListener('click', () => {
    const curState = getState();
    const nextEnabled = !Boolean(curState?.caption?.enabled);
    if (!nextEnabled) {
      shelfUiState.open = false;
    } else {
      ensureCaptionFontLoaded(curState?.caption?.fontId || CAPTION_SPEC.DEFAULT_FONT_ID).then((loaded) => {
        if (loaded) onFontLoaded?.();
      });
    }
    onUpdateCaption({ enabled: nextEnabled });
  });

  const inputEl = card.querySelector('[data-caption-input]');
  inputEl?.addEventListener('input', () => {
    const cleaned = inputEl.value.replace(/[\r\n]+/g, ' ').slice(0, CAPTION_SPEC.MAX_CHARS);
    if (cleaned !== inputEl.value) {
      inputEl.value = cleaned;
    }
    const fontId = getState()?.caption?.fontId || CAPTION_SPEC.DEFAULT_FONT_ID;
    ensureCaptionFontLoaded(fontId).then((loaded) => {
      if (loaded) onFontLoaded?.();
    });
    onUpdateCaption({ text: cleaned });
  });

  card.querySelector('[data-font-shelf-toggle]')?.addEventListener('click', () => {
    const isCaptionOpen = Boolean(getState()?.caption?.enabled);
    if (!isCaptionOpen) return;
    shelfUiState.open = !shelfUiState.open;
    applyShelfDomState(card, isCaptionOpen);
    if (shelfUiState.open) {
      ensureAllCaptionFontsLoaded().then((loaded) => {
        if (loaded) onFontLoaded?.();
      });
    }
  });

  card.querySelectorAll('[data-font-category]').forEach((tab) => {
    tab.addEventListener('click', () => {
      const cat = tab.getAttribute('data-font-category');
      if (!cat) return;
      shelfUiState.category = cat;
      applyShelfDomState(card, Boolean(getState()?.caption?.enabled));
    });
  });

  card.querySelectorAll('[data-caption-font]').forEach((tile) => {
    tile.addEventListener('click', () => {
      const fontId = tile.getAttribute('data-caption-font');
      if (!fontId) return;
      onUpdateCaption({ fontId });
      ensureCaptionFontLoaded(fontId).then((loaded) => {
        if (loaded) onFontLoaded?.(fontId);
      });
    });
  });

  card.querySelectorAll('[data-caption-style]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const style = btn.getAttribute('data-caption-style');
      if (style) onUpdateCaption({ style });
    });
  });
}
