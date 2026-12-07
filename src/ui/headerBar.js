import { brandConfig } from '../config/brandConfig.js';

function escapeHtml(text) {
  return String(text ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/**
 * Render the slim, warm gallery studio header:
 * - Cormorant Garamond wordmark (`Krause Kreations`)
 * - Calgary subtitle
 * - Compact sage trust pill (`No payment needed now · Private & secure`)
 *
 * @param {HTMLElement | null} container
 */
export function renderHeaderBar(container) {
  if (!container) return;
  container.innerHTML = `
    <div class="header-inner">
      <div class="header-brand">
        <span class="brand-mark" aria-hidden="true">
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none">
            <rect x="6" y="4" width="12" height="14" rx="2.5" fill="#FDE68A" fill-opacity="0.45" stroke="#B45309" stroke-width="1.6"/>
            <path d="M5 19.5h14" stroke="#1F2421" stroke-width="2" stroke-linecap="round"/>
            <circle cx="12" cy="10.5" r="2.2" fill="#D97706"/>
          </svg>
        </span>
        <div class="brand-copy">
          <h1 class="brand-wordmark">${escapeHtml(brandConfig.studioName)}</h1>
          <p class="brand-subtitle">${escapeHtml(brandConfig.subtitle)}</p>
        </div>
      </div>

      <div class="trust-pill" role="note" aria-label="${escapeHtml(brandConfig.trustPillText)}">
        <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
          <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/>
          <path d="m9 12 2 2 4-4"/>
        </svg>
        <span class="trust-pill-full">${escapeHtml(brandConfig.trustPillText)}</span>
        <span class="trust-pill-short">${escapeHtml(brandConfig.trustPillShort)}</span>
      </div>
    </div>
  `;
}
