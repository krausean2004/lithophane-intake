/**
 * Studio-wide branding, promises, and warm plain-English customer copy.
 */
export const brandConfig = {
  studioName: 'Krause Kreations',
  subtitle: 'Custom Handcrafted Photo Keepsakes · Calgary, AB',
  locationLabel: 'Custom Handcrafted Photo Keepsakes · Calgary, AB',
  city: 'Calgary, AB',
  tagline: 'Custom Handcrafted Photo Keepsakes · Calgary, AB',
  orderPrefix: 'KK-',
  trustPillText: 'No payment needed now · Private & secure',
  trustPillShort: 'No payment now · Private',
  turnaroundHours: 24,
  turnaroundPromise:
    "I'll carefully prepare your photo and send you a free preview within 24 hours.",
  privacyPromise:
    'Your photos stay completely private, are used only to craft your keepsake, and are never shared or posted without your permission.',
  paymentPromise:
    'No payment needed now — you only pay after you see and love your free preview.',
  localPreviewNote:
    'Photos stay right on your device while you preview them — nothing is uploaded until you send your request.',
};

/**
 * Format the 1-tap Facebook Messenger follow-up message with order reference.
 * @param {string} orderRef
 * @returns {string}
 */
export function buildMessengerFollowUp(orderRef) {
  const safeRef = String(orderRef || 'KK-0000').trim() || 'KK-0000';
  return `Hi! I just sent my photo for a preview — Ref #${safeRef}`;
}
