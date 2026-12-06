import { getApp, getApps, initializeApp } from 'firebase/app';
import { Capacitor } from '@capacitor/core';
import { FirebaseAuthentication } from '@capacitor-firebase/authentication';
import {
  GoogleAuthProvider,
  signInWithCredential,
  signInWithCustomToken,
  signInWithEmailAndPassword,
  createUserWithEmailAndPassword,
  updateProfile,
  getAuth,
  setPersistence,
  browserLocalPersistence,
  browserSessionPersistence,
  signInWithPopup,
  signInWithRedirect,
  getRedirectResult,
  type User,
} from 'firebase/auth';
import {
  doc,
  getDoc,
  getFirestore,
  initializeFirestore,
  serverTimestamp,
  setDoc,
  updateDoc,
  type Firestore,
} from 'firebase/firestore';
import firebaseConfig from '../firebase-applet-config.json';
import { api } from './lib/apiClient';

const app = getApps().length ? getApp() : initializeApp(firebaseConfig);

function resolveClientDatabaseId(): string {
  const explicit = String(import.meta.env?.VITE_FIREBASE_DATABASE_ID || '').trim();
  if (explicit) return explicit;
  return String(firebaseConfig.firestoreDatabaseId || '').trim();
}

function getFirestoreInstance(databaseId: string): Firestore {
  const normalizedDbId = !databaseId || databaseId === '(default)' ? undefined : databaseId;
  try {
    // Auto-detect long-polling prevents 10s WebChannel timeouts on mobile carrier NATs, proxies, and embedded iframes
    return normalizedDbId
      ? initializeFirestore(app, { experimentalAutoDetectLongPolling: true }, normalizedDbId)
      : initializeFirestore(app, { experimentalAutoDetectLongPolling: true });
  } catch {
    return normalizedDbId ? getFirestore(app, normalizedDbId) : getFirestore(app);
  }
}

let activeDatabaseId = resolveClientDatabaseId();

export const auth = getAuth(app);
export let db = getFirestoreInstance(activeDatabaseId);

export function getActiveFirestoreDatabaseId(): string {
  return activeDatabaseId;
}

// Keep client Firestore DB ID synchronized when frontend and backend share the exact same Firebase project
if (typeof window !== 'undefined') {
  void api
    .get<{ databaseId?: string; projectId?: string }>('/api/public/runtime-config')
    .then((res) => {
      const serverDbId = String(res.data?.databaseId || '').trim();
      const serverProjectId = String(res.data?.projectId || '').trim();
      if (
        serverDbId &&
        serverDbId !== activeDatabaseId &&
        serverProjectId &&
        serverProjectId === firebaseConfig.projectId
      ) {
        activeDatabaseId = serverDbId;
        db = getFirestoreInstance(serverDbId);
      }
    })
    .catch(() => undefined);
}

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

// Client Firestore connectivity is validated lazily on authenticated user reads (ensureUserProfile / ppUserMedia)
// instead of forcing an unauthenticated cold-start getDocFromServer probe that stalls on mobile networks.

const googleProvider = new GoogleAuthProvider();
googleProvider.setCustomParameters({ prompt: 'select_account' });

const GOOGLE_REDIRECT_PENDING_KEY = 'pp_google_redirect_pending';

async function applyResilientPersistence(rememberMe = true) {
  const preferred = rememberMe ? browserLocalPersistence : browserSessionPersistence;
  try {
    await setPersistence(auth, preferred);
  } catch {
    // Fallback for strict iOS Private Browsing / restricted web storage contexts
    await setPersistence(auth, browserSessionPersistence).catch(() => undefined);
  }
}

if (typeof window !== 'undefined' && !Capacitor.isNativePlatform()) {
  void applyResilientPersistence(true);
}

export function hasPendingGoogleRedirect(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    return window.sessionStorage.getItem(GOOGLE_REDIRECT_PENDING_KEY) === '1';
  } catch {
    return false;
  }
}

export async function consumeGoogleRedirectResult(): Promise<{
  user: User | null;
  error: unknown | null;
}> {
  if (typeof window === 'undefined' || Capacitor.isNativePlatform()) {
    return { user: null, error: null };
  }
  try {
    const result = await getRedirectResult(auth);
    try {
      window.sessionStorage.removeItem(GOOGLE_REDIRECT_PENDING_KEY);
    } catch {
      // Ignore storage access errors
    }
    return { user: result?.user ?? null, error: null };
  } catch (error) {
    try {
      window.sessionStorage.removeItem(GOOGLE_REDIRECT_PENDING_KEY);
    } catch {
      // Ignore storage access errors
    }
    return { user: null, error };
  }
}

export async function signInWithGoogle() {
  await applyResilientPersistence(true);

  // Android/iOS native Capacitor: keep existing native Google account picker untouched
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

  // Web, iOS Safari, and iOS Standalone PWA:
  // Try popup first (works on desktop, Android Chrome, and modern iOS 16+ SFSafariViewController);
  // automatically fall back to redirect when Safari / standalone iOS blocks popups.
  try {
    return await signInWithPopup(auth, googleProvider);
  } catch (err: any) {
    const code = String(err?.code || '');
    const msg = String(err?.message || '').toLowerCase();
    const shouldFallbackToRedirect =
      code === 'auth/popup-blocked' ||
      code === 'auth/operation-not-supported-in-this-environment' ||
      code === 'auth/web-storage-unsupported' ||
      msg.includes('popup blocked') ||
      msg.includes('unable to establish a connection with the popup');

    if (shouldFallbackToRedirect) {
      try {
        window.sessionStorage.setItem(GOOGLE_REDIRECT_PENDING_KEY, '1');
      } catch {
        // Ignore storage restrictions
      }
      await signInWithRedirect(auth, googleProvider);
      return null;
    }

    throw err;
  }
}

export async function completeEmailAuthSession(params: {
  customToken?: string;
  email: string;
  password: string;
  displayName?: string;
  rememberMe?: boolean;
  isNewSignup?: boolean;
}) {
  await applyResilientPersistence(params.rememberMe !== false);

  if (params.customToken) {
    try {
      const cred = await signInWithCustomToken(auth, params.customToken);
      if (params.displayName && !cred.user.displayName) {
        await updateProfile(cred.user, { displayName: params.displayName }).catch(() => undefined);
      }
      return cred;
    } catch (tokenErr: any) {
      const code = String(tokenErr?.code || '');
      const msg = String(tokenErr?.message || '').toLowerCase();
      const isCrossProjectMismatch =
        code === 'auth/custom-token-mismatch' ||
        code === 'auth/invalid-custom-token' ||
        msg.includes('custom-token-mismatch') ||
        msg.includes('different firebase project');
      if (!isCrossProjectMismatch) {
        throw tokenErr;
      }
    }
  }

  // Fallback for local preview environments without Firebase Admin service account
  if (params.isNewSignup) {
    try {
      const cred = await createUserWithEmailAndPassword(auth, params.email, params.password);
      if (params.displayName) {
        await updateProfile(cred.user, { displayName: params.displayName }).catch(() => undefined);
      }
      return cred;
    } catch (err: any) {
      if (err?.code === 'auth/email-already-in-use') {
        return signInWithEmailAndPassword(auth, params.email, params.password);
      }
      throw err;
    }
  }

  return signInWithEmailAndPassword(auth, params.email, params.password);
}

function sanitizeUsername(raw: string, fallbackUid: string): string {
  const cleaned = String(raw || '')
    .trim()
    .replace(/[^a-zA-Z0-9_.-]/g, '')
    .slice(0, 60);
  return cleaned || 'pardais' + fallbackUid.slice(-6).toLowerCase();
}

export interface LoadedProfileMedia {
  avatarDataUrl: string;
  avatarVersion: string;
  coverDataUrl: string;
  coverVersion: string;
}

export async function loadProfileMediaFromFirestore(uid: string): Promise<LoadedProfileMedia> {
  const result: LoadedProfileMedia = {
    avatarDataUrl: '',
    avatarVersion: '',
    coverDataUrl: '',
    coverVersion: '',
  };
  if (!uid) return result;
  try {
    const [avatarSnap, coverSnap] = await Promise.all([
      getDoc(doc(db, 'ppUserMedia', `${uid}_avatar`)).catch(() => null),
      getDoc(doc(db, 'ppUserMedia', `${uid}_cover`)).catch(() => null),
    ]);
    if (avatarSnap?.exists()) {
      const d = avatarSnap.data() || {};
      const dataUrl = String(d.dataUrl || '').trim();
      if (dataUrl.startsWith('data:image/')) {
        result.avatarDataUrl = dataUrl;
        result.avatarVersion = String(d.version || '').trim();
      }
    }
    if (coverSnap?.exists()) {
      const d = coverSnap.data() || {};
      const dataUrl = String(d.dataUrl || '').trim();
      if (dataUrl.startsWith('data:image/')) {
        result.coverDataUrl = dataUrl;
        result.coverVersion = String(d.version || '').trim();
      }
    }
  } catch (err) {
    console.warn('Could not read Firestore profile media:', err);
  }
  return result;
}

export async function saveProfileMediaToFirestore(
  user: User,
  kind: 'avatar' | 'cover',
  contentType: 'image/jpeg' | 'image/png' | 'image/webp',
  dataBase64: string,
  version: string,
  byteLength: number,
  mediaUrl: string,
): Promise<{ saved: boolean; dataUrl: string; version: string; mediaUrl: string }> {
  const cleanBase64 = String(dataBase64 || '').replace(/^data:image\/[a-zA-Z0-9.+-]+;base64,/, '').trim();
  const dataUrl = `data:${contentType};base64,${cleanBase64}`;
  const mediaId = `${user.uid}_${kind}`;
  const mediaPath = `ppUserMedia/${mediaId}`;
  const mediaRef = doc(db, 'ppUserMedia', mediaId);

  try {
    await setDoc(mediaRef, {
      uid: user.uid,
      kind,
      contentType,
      dataUrl,
      version,
      byteLength,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, mediaPath);
  }

  // Also ensure ppUsers/{uid} metadata points permanently to the new Firestore-backed media URL
  const userRef = doc(db, 'ppUsers', user.uid);
  try {
    const existing = await getDoc(userRef);
    const metaPatch =
      kind === 'avatar'
        ? {
            photoURL: String(mediaUrl).slice(0, 2048),
            photoKey: '',
            photoVersion: version,
            photoStorage: 'firestore',
            updatedAt: serverTimestamp(),
          }
        : {
            coverURL: String(mediaUrl).slice(0, 2048),
            coverKey: '',
            coverVersion: version,
            coverStorage: 'firestore',
            updatedAt: serverTimestamp(),
          };
    if (existing.exists()) {
      await updateDoc(userRef, metaPatch);
    } else {
      await setDoc(userRef, {
        uid: user.uid,
        email: String(user.email ?? '').slice(0, 256),
        displayName: String(user.displayName ?? 'Pardais Member').trim().slice(0, 120) || 'Pardais Member',
        username: sanitizeUsername('', user.uid),
        photoURL: kind === 'avatar' ? String(mediaUrl).slice(0, 2048) : String(user.photoURL ?? '').slice(0, 2048),
        accountStatus: 'active',
        createdAt: serverTimestamp(),
        ...metaPatch,
      });
    }
  } catch (err) {
    console.warn('Direct ppUsers metadata sync warning (ppUserMedia already saved):', err);
  }

  return { saved: true, dataUrl, version, mediaUrl };
}

function isBrokenLegacyR2Url(url: string): boolean {
  const clean = String(url || '').trim();
  return Boolean(clean && (clean.includes('r2.cloudflarestorage.com') || clean.includes('.r2.dev/')));
}

function withSoftTimeout<T>(promise: Promise<T>, timeoutMs: number, fallback: T): Promise<T> {
  return new Promise<T>((resolve) => {
    let settled = false;
    const timer =
      typeof window !== 'undefined'
        ? window.setTimeout(() => {
            if (!settled) {
              settled = true;
              resolve(fallback);
            }
          }, timeoutMs)
        : null;
    promise
      .then((value) => {
        if (!settled) {
          settled = true;
          if (timer !== null) window.clearTimeout(timer);
          resolve(value);
        }
      })
      .catch(() => {
        if (!settled) {
          settled = true;
          if (timer !== null) window.clearTimeout(timer);
          resolve(fallback);
        }
      });
  });
}

export async function ensureUserProfile(user: User): Promise<Record<string, any>> {
  const emptyMedia: LoadedProfileMedia = {
    avatarDataUrl: '',
    avatarVersion: '',
    coverDataUrl: '',
    coverVersion: '',
  };

  // Run backend bootstrap and client Firestore profile/media reads in parallel with a soft timeout
  // so login is instant even when Firestore WebChannel/long-polling is slow on mobile networks.
  const [bootstrapResult, firestoreProfileSnap, firestoreMedia] = await Promise.all([
    (async () => {
      for (let attempt = 1; attempt <= 2; attempt++) {
        try {
          const token = await user.getIdToken(attempt === 2);
          const res = await api.post(
            '/api/auth/bootstrap',
            { firebaseToken: token },
            { Authorization: `Bearer ${token}` }
          );
          if (res.data?.profile) {
            return {
              ...res.data.profile,
              levelProgress: res.data.levelProgress || null,
              isSuperAdmin: Boolean(res.data.isSuperAdmin),
              __firestoreMode: String(res.data.firestoreMode || 'cloud_firestore'),
            };
          }
        } catch (err) {
          if (attempt === 2) {
            console.warn('Bootstrap API fallback to direct Firestore profile read:', err);
          } else {
            await new Promise((r) => window.setTimeout(r, 400));
          }
        }
      }
      return null;
    })(),
    withSoftTimeout(getDoc(doc(db, 'ppUsers', user.uid)), 3500, null),
    withSoftTimeout(loadProfileMediaFromFirestore(user.uid), 3500, emptyMedia),
  ]);

  const path = `ppUsers/${user.uid}`;
  const profileRef = doc(db, 'ppUsers', user.uid);
  const firestoreResponded = firestoreProfileSnap !== null;
  let directData: Record<string, any> | null = firestoreProfileSnap?.exists()
    ? (firestoreProfileSnap.data() as Record<string, any>)
    : null;

  // If client Firestore had saved display details (name/username/bio/cover) and the backend doc is fresh,
  // sync only non-privileged display metadata in the background (never coins/levels/history).
  if (directData && bootstrapResult?.isNewUser) {
    const clientProfileHint = {
      displayName: String(directData.displayName || '').trim(),
      username: String(directData.username || '').trim(),
      bio: String(directData.bio || '').trim(),
      dateOfBirth: String(directData.dateOfBirth || '').trim(),
      photoURL: isBrokenLegacyR2Url(String(directData.photoURL || '')) ? '' : String(directData.photoURL || '').trim(),
      coverURL: isBrokenLegacyR2Url(String(directData.coverURL || '')) ? '' : String(directData.coverURL || '').trim(),
    };
    void user
      .getIdToken()
      .then((token) =>
        api.post(
          '/api/auth/bootstrap',
          { firebaseToken: token, clientProfile: clientProfileHint },
          { Authorization: `Bearer ${token}` }
        )
      )
      .catch(() => undefined);
  }

  const suggestedUsername = sanitizeUsername('', user.uid);

  if (!directData && firestoreResponded) {
    // Only create ppUsers doc when Firestore confirmed it genuinely does not exist yet.
    const initialPhoto =
      firestoreMedia.avatarDataUrl
        ? `/api/profile/media/${encodeURIComponent(user.uid)}/avatar?v=${encodeURIComponent(firestoreMedia.avatarVersion || '1')}`
        : String(bootstrapResult?.photoURL || user.photoURL || '').slice(0, 2048);
    try {
      await setDoc(profileRef, {
        uid: user.uid,
        email: String(user.email ?? '').slice(0, 256),
        displayName: String(bootstrapResult?.displayName || user.displayName || 'Pardais Member').trim().slice(0, 120) || 'Pardais Member',
        photoURL: initialPhoto,
        ...(firestoreMedia.avatarDataUrl ? { photoVersion: firestoreMedia.avatarVersion || '1', photoStorage: 'firestore' } : {}),
        ...(firestoreMedia.coverDataUrl
          ? {
              coverURL: `/api/profile/media/${encodeURIComponent(user.uid)}/cover?v=${encodeURIComponent(firestoreMedia.coverVersion || '1')}`,
              coverVersion: firestoreMedia.coverVersion || '1',
              coverStorage: 'firestore',
            }
          : {}),
        username: sanitizeUsername(String(bootstrapResult?.username || ''), user.uid),
        accountStatus: 'active',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      const created = await withSoftTimeout(getDoc(profileRef), 2500, null);
      directData = (created?.data() as Record<string, any>) ?? {};
    } catch (error) {
      if (!bootstrapResult) {
        handleFirestoreError(error, OperationType.CREATE, path);
      }
    }
  } else if (directData && !String(directData.username ?? '').trim()) {
    try {
      await updateDoc(profileRef, {
        username: suggestedUsername,
        updatedAt: serverTimestamp(),
      });
      directData = { ...directData, username: suggestedUsername };
    } catch (error) {
      console.warn('Could not backfill username via client Firestore:', error);
    }
  }

  const isFallbackBootstrap = bootstrapResult?.__firestoreMode === 'local_fallback';
  const merged: Record<string, any> = isFallbackBootstrap && directData
    ? {
        ...(bootstrapResult || {}),
        ...directData,
        isSuperAdmin: Boolean(bootstrapResult?.isSuperAdmin || directData.isSuperAdmin),
        levelProgress: bootstrapResult?.levelProgress || null,
      }
    : {
        ...(directData || {}),
        ...(bootstrapResult || {}),
      };
  delete merged.__firestoreMode;

  // Preserve custom profile text fields from real Firestore if bootstrap came from an empty local fallback
  if (directData) {
    if (!merged.bio && directData.bio) merged.bio = directData.bio;
    if (!merged.dateOfBirth && directData.dateOfBirth) merged.dateOfBirth = directData.dateOfBirth;
    if (directData.displayName && (!bootstrapResult || bootstrapResult.isNewUser || isFallbackBootstrap)) {
      merged.displayName = directData.displayName;
    }
    if (directData.username && (!bootstrapResult || bootstrapResult.isNewUser || isFallbackBootstrap)) {
      merged.username = directData.username;
    }
  }

  // Permanent photo priority:
  // 1) Firestore ppUserMedia/{uid}_avatar (user-uploaded permanent image — NEVER overwritten!)
  // 2) Saved non-broken ppUsers photoURL
  // 3) Google default photo ONLY if the user has never uploaded a custom photo
  const candidatePhoto = String(merged.photoURL || directData?.photoURL || '').trim();
  const safeCandidatePhoto = isBrokenLegacyR2Url(candidatePhoto) ? '' : candidatePhoto;
  const resolvedPhoto =
    firestoreMedia.avatarDataUrl ||
    safeCandidatePhoto ||
    String(user.photoURL || '');

  const candidateCover = String(merged.coverURL || directData?.coverURL || '').trim();
  const safeCandidateCover = isBrokenLegacyR2Url(candidateCover) ? '' : candidateCover;
  const resolvedCover = firestoreMedia.coverDataUrl || safeCandidateCover || '';

  return {
    ...merged,
    photoURL: resolvedPhoto,
    photoVersion: firestoreMedia.avatarVersion || String(merged.photoVersion || directData?.photoVersion || ''),
    photoStorage: firestoreMedia.avatarDataUrl ? 'firestore' : String(merged.photoStorage || directData?.photoStorage || ''),
    coverURL: resolvedCover,
    coverVersion: firestoreMedia.coverVersion || String(merged.coverVersion || directData?.coverVersion || ''),
    coverStorage: firestoreMedia.coverDataUrl ? 'firestore' : String(merged.coverStorage || directData?.coverStorage || ''),
  };
}

export async function updateUserProfile(
  user: User,
  changes: {
    displayName: string;
    username: string;
    photoURL?: string;
    photoKey?: string;
    photoVersion?: string;
    photoStorage?: string;
    coverURL?: string;
    coverKey?: string;
    coverVersion?: string;
    coverStorage?: string;
    bio?: string;
    dateOfBirth?: string;
  }
) {
  const safeDisplayName = String(changes.displayName || '').trim().slice(0, 120) || 'Pardais Member';
  const safeUsername = sanitizeUsername(changes.username, user.uid);
  const payload = {
    displayName: safeDisplayName,
    username: safeUsername,
    ...(changes.photoURL !== undefined ? { photoURL: String(changes.photoURL).slice(0, 2048) } : {}),
    ...(changes.photoKey !== undefined ? { photoKey: String(changes.photoKey).slice(0, 512) } : {}),
    ...(changes.photoVersion !== undefined ? { photoVersion: String(changes.photoVersion).slice(0, 64) } : {}),
    ...(changes.photoStorage !== undefined ? { photoStorage: String(changes.photoStorage).slice(0, 32) } : {}),
    ...(changes.coverURL !== undefined ? { coverURL: String(changes.coverURL).slice(0, 2048) } : {}),
    ...(changes.coverKey !== undefined ? { coverKey: String(changes.coverKey).slice(0, 512) } : {}),
    ...(changes.coverVersion !== undefined ? { coverVersion: String(changes.coverVersion).slice(0, 64) } : {}),
    ...(changes.coverStorage !== undefined ? { coverStorage: String(changes.coverStorage).slice(0, 32) } : {}),
    ...(changes.bio !== undefined ? { bio: String(changes.bio).slice(0, 500) } : {}),
    ...(changes.dateOfBirth !== undefined ? { dateOfBirth: String(changes.dateOfBirth).slice(0, 32) } : {}),
  };

  // Always write editable fields to Firestore directly AND via backend API so changes stay permanent everywhere
  const path = `ppUsers/${user.uid}`;
  const profileRef = doc(db, 'ppUsers', user.uid);
  const clientWritePromise = updateDoc(profileRef, {
    ...payload,
    updatedAt: serverTimestamp(),
  }).catch(() => undefined);

  try {
    const token = await user.getIdToken();
    const res = await api.post('/api/profile/update', {
      firebaseToken: token,
      ...payload,
    });
    await clientWritePromise;
    if (res.data?.updated) {
      return res.data.profile;
    }
  } catch (serverErr) {
    console.warn('Server profile update failed, using direct Firestore update:', serverErr);
  }

  try {
    await updateDoc(profileRef, {
      ...payload,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}
