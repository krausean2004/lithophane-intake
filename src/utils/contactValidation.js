/**
 * Pure, DOM-free customer contact validation for Step 3 delivery channels
 * (`email`, `sms`, and `messenger`).
 */

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[A-Za-z]{2,}$/;
const PHONE_ALLOWED_CHARS = /^\+?[\d\s().-]+$/;

export const CONTACT_ERROR_MESSAGES = Object.freeze({
  email: 'Please enter a valid email address (for example, name@example.com).',
  sms: 'Please enter a valid 10-digit phone number (for example, 403-555-1234).',
  messenger: 'Please enter your Facebook name so I can send your preview.',
});

/**
 * Validate and normalize a customer contact value for the chosen delivery channel.
 *
 * @param {'email' | 'sms' | 'messenger' | string} channel
 * @param {string} rawValue
 * @returns {{ valid: boolean, normalized: string, message: string }}
 */
export function validateContactValue(channel, rawValue) {
  const trimmed = String(rawValue ?? '').trim();

  if (channel === 'email') {
    if (!trimmed || trimmed.includes('..') || !EMAIL_PATTERN.test(trimmed)) {
      return {
        valid: false,
        normalized: trimmed,
        message: CONTACT_ERROR_MESSAGES.email,
      };
    }
    return {
      valid: true,
      normalized: trimmed,
      message: '',
    };
  }

  if (channel === 'sms') {
    if (!trimmed || !PHONE_ALLOWED_CHARS.test(trimmed)) {
      return {
        valid: false,
        normalized: trimmed,
        message: CONTACT_ERROR_MESSAGES.sms,
      };
    }
    const digits = trimmed.replace(/\D/g, '');
    const isValidNorthAmerican =
      digits.length === 10 || (digits.length === 11 && digits.startsWith('1'));
    if (!isValidNorthAmerican) {
      return {
        valid: false,
        normalized: trimmed,
        message: CONTACT_ERROR_MESSAGES.sms,
      };
    }
    return {
      valid: true,
      normalized: trimmed,
      message: '',
    };
  }

  // Default: Facebook Messenger
  if (trimmed.length < 2) {
    return {
      valid: false,
      normalized: trimmed,
      message: CONTACT_ERROR_MESSAGES.messenger,
    };
  }
  return {
    valid: true,
    normalized: trimmed,
    message: '',
  };
}
