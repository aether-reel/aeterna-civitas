/**
 * Firebase client for cloud save games (project: aether-reel).
 * Loaded lazily via dynamic import so the game boots without waiting for the SDK.
 */
import { initializeApp } from 'firebase/app';
import {
  GoogleAuthProvider,
  getAuth,
  onAuthStateChanged,
  signInWithPopup,
  signOut,
  User,
} from 'firebase/auth';
import {
  collection,
  doc,
  getDoc,
  getDocs,
  getFirestore,
  serverTimestamp,
  Timestamp,
  writeBatch,
} from 'firebase/firestore';

// Public web config (not a secret); access is enforced by Firestore Security Rules.
const firebaseConfig = {
  projectId: 'aether-reel',
  appId: '1:118183977039:web:b025ac0e510e7918550a3a',
  storageBucket: 'aether-reel.firebasestorage.app',
  apiKey: 'AIzaSyCY6_rVnYOTp2Ko0k5FDJhY-RSmepulph8',
  authDomain: 'aether-reel.firebaseapp.com',
  messagingSenderId: '118183977039',
};

const app = initializeApp(firebaseConfig, 'aeterna');
const auth = getAuth(app);
const db = getFirestore(app);
const provider = new GoogleAuthProvider();
provider.setCustomParameters({ prompt: 'select_account' });

export interface CloudUser {
  uid: string;
  displayName: string;
}

export interface CloudSlotDoc {
  slotId: string;
  label: string;
  seed: number;
  epoch: number;
  yearText: string;
  population: number;
  simTime: number;
  payloadBytes: number;
  updatedAt: Date | null;
}

const toCloudUser = (u: User | null): CloudUser | null =>
  u ? { uid: u.uid, displayName: u.displayName || u.email || 'Google-Konto' } : null;

export function watchAuth(cb: (user: CloudUser | null) => void): void {
  onAuthStateChanged(auth, (u) => cb(toCloudUser(u)));
}

export async function signInGoogle(): Promise<void> {
  await signInWithPopup(auth, provider);
}

export async function signOutCloud(): Promise<void> {
  await signOut(auth);
}

export async function listCloudSlots(uid: string): Promise<CloudSlotDoc[]> {
  const snap = await getDocs(collection(db, 'aeternaSaves', uid, 'slots'));
  return snap.docs.map((d) => {
    const v = d.data();
    return {
      slotId: d.id,
      label: v.label,
      seed: v.seed,
      epoch: v.epoch,
      yearText: v.yearText,
      population: v.population,
      simTime: v.simTime,
      payloadBytes: v.payloadBytes,
      updatedAt: v.updatedAt instanceof Timestamp ? v.updatedAt.toDate() : null,
    };
  });
}

export async function writeCloudSlot(
  uid: string,
  meta: Omit<CloudSlotDoc, 'updatedAt'>,
  schemaVersion: number,
  encoding: string,
  data: string
): Promise<void> {
  const batch = writeBatch(db);
  batch.set(doc(db, 'aeternaSaves', uid, 'slots', meta.slotId), {
    schemaVersion,
    slotId: meta.slotId,
    label: meta.label,
    seed: meta.seed,
    epoch: meta.epoch,
    yearText: meta.yearText,
    population: meta.population,
    simTime: meta.simTime,
    payloadBytes: meta.payloadBytes,
    updatedAt: serverTimestamp(),
  });
  batch.set(doc(db, 'aeternaSaves', uid, 'payloads', meta.slotId), {
    schemaVersion,
    encoding,
    data,
    updatedAt: serverTimestamp(),
  });
  await batch.commit();
}

export async function readCloudPayload(
  uid: string,
  slotId: string
): Promise<{ encoding: string; data: string } | null> {
  const snap = await getDoc(doc(db, 'aeternaSaves', uid, 'payloads', slotId));
  if (!snap.exists()) return null;
  const v = snap.data();
  return { encoding: v.encoding, data: v.data };
}
