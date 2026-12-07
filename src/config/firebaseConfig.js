import { getApps, initializeApp } from 'firebase/app';
import { getFirestore } from 'firebase/firestore/lite';

/**
 * Public Firebase web configuration for the shared `lithophane-suite` project.
 * Hosting deploys from this repo target ONLY the dedicated `krause-kreations` site (`target: "intake"`).
 * Zero-login UX: Firebase Auth is intentionally NOT imported or initialized.
 */
export const FIREBASE_HOSTING_TARGET = 'intake';
export const FIREBASE_HOSTING_SITE_ID = 'krause-kreations';
export const FIREBASE_HOSTING_URL = 'https://krause-kreations.web.app';

export const firebaseConfig = {
  apiKey: 'AIzaSyDEu-teuZe7podjeeL2qUm0-vmzpFa_ZjA',
  authDomain: 'lithophane-suite.firebaseapp.com',
  projectId: 'lithophane-suite',
  storageBucket: 'lithophane-suite.firebasestorage.app',
  messagingSenderId: '239112055290',
  appId: '1:239112055290:web:adbfe15c7a3eceaab89c43',
  measurementId: 'G-FHDET45QFR',
};

const REQUIRED_KEYS = ['apiKey', 'authDomain', 'projectId', 'appId'];

/**
 * Returns true when all required public Firebase config fields are populated
 * with real (non-placeholder) values.
 *
 * @param {Partial<typeof firebaseConfig> | null | undefined} [config]
 */
export function isFirebaseConfigured(config = firebaseConfig) {
  if (!config || typeof config !== 'object') return false;
  return REQUIRED_KEYS.every((key) => {
    const val = String(config[key] || '').trim();
    if (!val) return false;
    return !/^(YOUR_|REPLACE_|TODO|PLACEHOLDER|<)/i.test(val);
  });
}

function initFirebaseApp(config) {
  if (!isFirebaseConfigured(config)) return null;
  try {
    const existing = getApps();
    return existing.length > 0 ? existing[0] : initializeApp(config);
  } catch {
    return null;
  }
}

/** Initialized Firebase Web App instance (or `null` when config is missing/placeholder). */
export const firebaseApp = initFirebaseApp(firebaseConfig);

/**
 * Stateless Firestore Lite instance (`null` when Firebase config is missing/placeholder).
 * Uses REST transport with zero persistent sockets and zero login requirements.
 */
export const db = firebaseApp ? getFirestore(firebaseApp) : null;
