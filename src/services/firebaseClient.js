import { getApps, initializeApp } from 'firebase/app';
import {
  collection,
  doc,
  getDoc,
  getFirestore,
  serverTimestamp,
  setDoc,
} from 'firebase/firestore/lite';
import { db as defaultDb, firebaseConfig, isFirebaseConfigured } from '../config/firebaseConfig.js';

/**
 * Wrap a Firestore Lite `db` instance with small, testable write/read/id helpers.
 * Zero-login: Firebase Auth is never loaded or invoked.
 *
 * @param {Partial<typeof firebaseConfig>} [config]
 * @param {import('firebase/firestore/lite').Firestore | null} [dbOverride]
 */
export async function getFirestoreClient(config = firebaseConfig, dbOverride = null) {
  let firestore = dbOverride;

  if (!firestore) {
    if (!isFirebaseConfigured(config)) {
      throw new Error('Firebase configuration is missing or incomplete.');
    }
    if (config === firebaseConfig && defaultDb) {
      firestore = defaultDb;
    } else {
      const existing = getApps();
      const app = existing.length > 0 ? existing[0] : initializeApp(config);
      firestore = getFirestore(app);
    }
  }

  return {
    db: firestore,
    createDocId: (collectionName) => doc(collection(firestore, collectionName)).id,
    writeDoc: async (pathSegments, data) => {
      const ref = doc(firestore, ...pathSegments);
      await setDoc(ref, data);
    },
    readDoc: async (pathSegments) => {
      const ref = doc(firestore, ...pathSegments);
      const snap = await getDoc(ref);
      return snap.exists() ? snap.data() : null;
    },
    serverTimestamp: () => serverTimestamp(),
  };
}
