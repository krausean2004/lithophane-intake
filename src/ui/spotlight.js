/**
 * Inline guided spotlight helper for the scrolling options column.
 * Scrolls smoothly inside `#options-scroll` (never shifting the locked 100dvh viewport)
 * and plays a warm amber highlight pulse instead of showing blocking modal popups.
 */

const activeTimers = new WeakMap();
const HIGHLIGHT_CLASS = 'gate-highlight';
const BANNER_CLASS = 'gate-inline-banner';
const HIGHLIGHT_DURATION_MS = 1800;

function scrollInsideOptionsPane(element) {
  const pane = document.getElementById('options-scroll');
  if (!pane || typeof pane.scrollTo !== 'function' || !pane.contains(element)) {
    if (typeof element.scrollIntoView === 'function') {
      element.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
    return;
  }

  const paneRect = pane.getBoundingClientRect();
  const elRect = element.getBoundingClientRect();
  const desiredOffset = (paneRect.height - elRect.height) / 2;
  const rawTop = pane.scrollTop + (elRect.top - paneRect.top) - Math.max(24, desiredOffset);
  const maxTop = Math.max(0, pane.scrollHeight - pane.clientHeight);
  const clampedTop = Math.max(0, Math.min(maxTop, rawTop));
  pane.scrollTo({ top: clampedTop, behavior: 'smooth' });
}

/** Remove any active inline gate reminder callouts within `scope`. */
export function clearSpotlightBanners(scope = typeof document !== 'undefined' ? document : null) {
  if (!scope || typeof scope.querySelectorAll !== 'function') return;
  scope.querySelectorAll(`.${BANNER_CLASS}`).forEach((node) => node.remove());
}

/**
 * Smoothly scroll the options column to `element`, trigger the warm amber `.gate-highlight`
 * border/pulse animation, and optionally mount a crisp inline amber reminder banner above it.
 *
 * @param {HTMLElement | null | undefined} element
 * @param {string} [reminderText]
 * @returns {boolean} True when a target element was spotlighted
 */
export function spotlightCard(element, reminderText = '') {
  if (!element) return false;

  const pane = document.getElementById('options-scroll') || document;
  clearSpotlightBanners(pane);

  const cleanText = String(reminderText || '').trim();
  let scrollTarget = element;

  if (cleanText && element.parentElement) {
    const banner = document.createElement('div');
    banner.className = BANNER_CLASS;
    banner.setAttribute('role', 'alert');

    const icon = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    icon.setAttribute('width', '16');
    icon.setAttribute('height', '16');
    icon.setAttribute('viewBox', '0 0 24 24');
    icon.setAttribute('fill', 'none');
    icon.setAttribute('stroke', 'currentColor');
    icon.setAttribute('stroke-width', '2.2');
    icon.setAttribute('stroke-linecap', 'round');
    icon.setAttribute('stroke-linejoin', 'round');
    icon.setAttribute('aria-hidden', 'true');
    icon.innerHTML =
      '<circle cx="12" cy="12" r="10"/><line x1="12" y1="8" x2="12" y2="12"/><line x1="12" y1="16" x2="12.01" y2="16"/>';

    const copy = document.createElement('span');
    copy.textContent = cleanText;

    const closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'gate-inline-close';
    closeBtn.setAttribute('aria-label', 'Dismiss message');
    closeBtn.textContent = '×';
    closeBtn.addEventListener('click', () => banner.remove());

    banner.append(icon, copy, closeBtn);
    element.parentElement.insertBefore(banner, element);
    scrollTarget = element;
  }

  const prevTimer = activeTimers.get(element);
  if (prevTimer) {
    clearTimeout(prevTimer);
  }

  element.classList.remove(HIGHLIGHT_CLASS);
  // Trigger layout reflow so consecutive taps replay the pulse animation cleanly
  void element.offsetWidth;
  element.classList.add(HIGHLIGHT_CLASS);

  scrollInsideOptionsPane(scrollTarget);

  const timer = setTimeout(() => {
    element.classList.remove(HIGHLIGHT_CLASS);
    activeTimers.delete(element);
  }, HIGHLIGHT_DURATION_MS);
  activeTimers.set(element, timer);
  return true;
}
