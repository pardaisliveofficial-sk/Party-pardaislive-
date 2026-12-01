import { getApp, getApps, initializeApp } from 'firebase/app';
import { Capacitor } from '@capacitor/core';
import { FirebaseAuthentication } from '@capacitor-firebase/authentication';
import {
  GoogleAuthProvider,
  signInWithCredential,
  getAuth,
  setPersistence,
  browserLocalPersistence,
  signInWithPopup,
  type User,
} from 'firebase/auth';
import {
  doc,
  getDoc,
  getDocFromServer,
  getFirestore,
  serverTimestamp,
  setDoc,
  updateDoc,
} from 'firebase/firestore';
import firebaseConfig from '../firebase-applet-config.json';

const app = getApps().length ? getApp() : initializeApp(firebaseConfig);

export const auth = getAuth(app);
export const db = getFirestore(app, firebaseConfig.firestoreDatabaseId);

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null
): never {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo:
        auth.currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

async function testConnection() {
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
  } catch (error) {
    if (error instanceof Error && error.message.includes('the client is offline')) {
      console.error('Please check your Firebase configuration.');
    }
  }
}
void testConnection();

const googleProvider = new GoogleAuthProvider();
googleProvider.setCustomParameters({ prompt: 'select_account' });

export async function signInWithGoogle() {
  await setPersistence(auth, browserLocalPersistence);

  // Android/iOS: use the native Google account picker instead of WebView
  // redirect/popup, then exchange the returned Google tokens with the
  // Firebase JavaScript SDK used by the app's Firestore/profile code.
  if (Capacitor.isNativePlatform()) {
    const nativeResult = await FirebaseAuthentication.signInWithGoogle({
      skipNativeAuth: true,
    });
    const idToken = nativeResult.credential?.idToken;
    const accessToken = nativeResult.credential?.accessToken;

    if (!idToken) {
      throw new Error('Google sign-in did not return an ID token. Check Firebase Android OAuth fingerprints and Google provider settings.');
    }

    const credential = GoogleAuthProvider.credential(idToken, accessToken ?? undefined);
    return signInWithCredential(auth, credential);
  }

  // Browser: retain the existing web popup flow.
  return signInWithPopup(auth, googleProvider);
}

function sanitizeUsername(raw: string, fallbackUid: string): string {
  const cleaned = String(raw || '')
    .trim()
    .replace(/[^a-zA-Z0-9_.-]/g, '')
    .slice(0, 60);
  return cleaned || 'pardais' + fallbackUid.slice(-6).toLowerCase();
}

export async function ensureUserProfile(user: User) {
  const path = `ppUsers/${user.uid}`;
  const profileRef = doc(db, 'ppUsers', user.uid);
  let existing;
  try {
    existing = await getDoc(profileRef);
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, path);
  }

  const suggestedUsername = sanitizeUsername('', user.uid);

  if (!existing.exists()) {
    try {
      await setDoc(profileRef, {
        uid: user.uid,
        email: String(user.email ?? '').slice(0, 256),
        displayName: String(user.displayName ?? 'Pardais Member').trim().slice(0, 120) || 'Pardais Member',
        photoURL: String(user.photoURL ?? '').slice(0, 2048),
        username: suggestedUsername,
        accountStatus: 'active',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      const created = await getDoc(profileRef);
      return created.data() ?? {};
    } catch (error) {
      handleFirestoreError(error, OperationType.CREATE, path);
    }
  }

  const data = existing.data();
  if (!String(data.username ?? '').trim()) {
    try {
      await updateDoc(profileRef, {
        username: suggestedUsername,
        updatedAt: serverTimestamp(),
      });
      return { ...data, username: suggestedUsername };
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, path);
    }
  }

  return data;
}

export async function updateUserProfile(
  user: User,
  changes: {
    displayName: string;
    username: string;
    photoURL?: string;
    photoKey?: string;
    coverURL?: string;
    coverKey?: string;
    bio?: string;
    dateOfBirth?: string;
  }
) {
  const path = `ppUsers/${user.uid}`;
  const profileRef = doc(db, 'ppUsers', user.uid);
  const safeDisplayName = String(changes.displayName || '').trim().slice(0, 120) || 'Pardais Member';
  const safeUsername = sanitizeUsername(changes.username, user.uid);

  try {
    await updateDoc(profileRef, {
      displayName: safeDisplayName,
      username: safeUsername,
      ...(changes.photoURL !== undefined ? { photoURL: String(changes.photoURL).slice(0, 2048) } : {}),
      ...(changes.photoKey !== undefined ? { photoKey: String(changes.photoKey).slice(0, 512) } : {}),
      ...(changes.coverURL !== undefined ? { coverURL: String(changes.coverURL).slice(0, 2048) } : {}),
      ...(changes.coverKey !== undefined ? { coverKey: String(changes.coverKey).slice(0, 512) } : {}),
      ...(changes.bio !== undefined ? { bio: String(changes.bio).slice(0, 500) } : {}),
      ...(changes.dateOfBirth !== undefined ? { dateOfBirth: String(changes.dateOfBirth).slice(0, 32) } : {}),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}
