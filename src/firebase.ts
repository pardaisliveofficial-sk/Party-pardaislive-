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
  onAuthStateChanged,
  signOut as firebaseSignOut,
  setPersistence,
  browserLocalPersistence,
  browserSessionPersistence,
  signInWithPopup,
  signInWithRedirect,
  getRedirectResult,
  type Auth,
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
  const settings = {
    // Force HTTP long-polling to prevent 10s WebChannel streaming timeouts in embedded iframes, mobile carrier NATs, and proxies
    experimentalForceLongPolling: true,
    experimentalLongPollingOptions: { timeoutSeconds: 15 },
  };
  try {
    return normalizedDbId
      ? initializeFirestore(app, settings, normalizedDbId)
      : initializeFirestore(app, settings);
  } catch {
    return normalizedDbId ? getFirestore(app, normalizedDbId) : getFirestore(app);
  }
}

let activeDatabaseId = resolveClientDatabaseId();

const rawAuth = getAuth(app);
let serverSessionToken = '';
let serverSessionUser: User | null = null;
const unifiedAuthListeners = new Set<(user: User | null) => void>();

function createServerSessionUser(info: {
  uid: string;
  email: string;
  displayName?: string;
  photoURL?: string;
}): User {
  const uid = String(info.uid || '').trim();
  const email = String(info.email || '').trim().toLowerCase();
  const displayName = String(info.displayName || (email ? email.split('@')[0] : 'Pardais Member')).trim();
  const photoURL = String(info.photoURL || '').trim();
  return {
    uid,
    email,
    displayName,
    photoURL,
    emailVerified: true,
    isAnonymous: false,
    tenantId: null,
    phoneNumber: null,
    providerId: 'password',
    providerData: [
      {
        providerId: 'password',
        uid: email || uid,
        displayName,
        email,
        phoneNumber: null,
        photoURL: photoURL || null,
      },
    ],
    metadata: {},
    refreshToken: '',
    getIdToken: async () => serverSessionToken,
    getIdTokenResult: async () => ({
      token: serverSessionToken,
      authTime: new Date().toISOString(),
      issuedAtTime: new Date().toISOString(),
      expirationTime: new Date(Date.now() + 86400_000).toISOString(),
      signInProvider: 'password',
      signInSecondFactor: null,
      claims: { uid, email, email_verified: true },
    }),
    reload: async () => undefined,
    delete: async () => undefined,
    toJSON: () => ({ uid, email, displayName, photoURL }),
  } as unknown as User;
}

function getEffectiveCurrentUser(): User | null {
  return rawAuth.currentUser || serverSessionUser;
}

function notifyUnifiedAuthListeners() {
  const current = getEffectiveCurrentUser();
  unifiedAuthListeners.forEach((listener) => {
    try {
      listener(current);
    } catch {
      // ignore subscriber errors
    }
  });
}

export function setInMemoryServerSession(params: {
  sessionToken: string;
  uid: string;
  email: string;
  displayName?: string;
  photoURL?: string;
}): User {
  serverSessionToken = String(params.sessionToken || '').trim();
  serverSessionUser = createServerSessionUser(params);
  notifyUnifiedAuthListeners();
  return serverSessionUser;
}

export function clearInMemoryServerSession(): void {
  serverSessionToken = '';
  serverSessionUser = null;
  notifyUnifiedAuthListeners();
}

export function isUsingServerEmailSession(): boolean {
  return Boolean(!rawAuth.currentUser && serverSessionUser && serverSessionToken);
}

// Transparent proxy so every existing component reading auth.currentUser sees both Firebase Auth
// and verified server-signed Email/Recovery sessions seamlessly.
export const auth: Auth = new Proxy(rawAuth, {
  get(target, prop, receiver) {
    if (prop === 'currentUser') {
      return getEffectiveCurrentUser();
    }
    const value = Reflect.get(target, prop, target);
    return typeof value === 'function' ? value.bind(target) : value;
  },
}) as Auth;

export let db = getFirestoreInstance(activeDatabaseId);

export function subscribeUnifiedAuthState(callback: (user: User | null) => void): () => void {
  unifiedAuthListeners.add(callback);
  let firebaseInitialized = false;
  let restoredChecked = false;
  let alive = true;

  const maybeEmit = () => {
    if (!alive) return;
    const current = getEffectiveCurrentUser();
    if (current || (firebaseInitialized && restoredChecked)) {
      callback(current);
    }
  };

  const unsubFirebase = onAuthStateChanged(rawAuth, (fbUser) => {
    firebaseInitialized = true;
    if (fbUser) {
      // Firebase session takes precedence; clear any stale fallback email token
      serverSessionToken = '';
      serverSessionUser = null;
      callback(fbUser);
      return;
    }
    maybeEmit();
  });

  // Restore server-signed HttpOnly session cookie cleanly on page/app reload (token never touches localStorage)
  void api
    .get<{
      authenticated?: boolean;
      sessionToken?: string;
      user?: { uid: string; email: string; displayName?: string; photoURL?: string };
    }>('/api/auth/session')
    .then((res) => {
      restoredChecked = true;
      if (!alive) return;
      if (!rawAuth.currentUser && res.data?.authenticated && res.data?.sessionToken && res.data?.user?.uid) {
        serverSessionToken = String(res.data.sessionToken);
        serverSessionUser = createServerSessionUser(res.data.user);
      }
      maybeEmit();
    })
    .catch(() => {
      restoredChecked = true;
      maybeEmit();
    });

  return () => {
    alive = false;
    unifiedAuthListeners.delete(callback);
    unsubFirebase();
  };
}

export async function signOutUnified(): Promise<void> {
  serverSessionToken = '';
  serverSessionUser = null;
  await Promise.allSettled([
    firebaseSignOut(rawAuth),
    api.post('/api/auth/logout', {}),
  ]);
  notifyUnifiedAuthListeners();
}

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
    await setPersistence(rawAuth, preferred);
  } catch {
    // Fallback for strict iOS Private Browsing / restricted web storage contexts
    await setPersistence(rawAuth, browserSessionPersistence).catch(() => undefined);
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
    const result = await getRedirectResult(rawAuth);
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

function isUnimplementedPluginError(err: any): boolean {
  const code = String(err?.code || '').toUpperCase();
  const msg = String(err?.message || '').toLowerCase();
  return (
    code === 'UNIMPLEMENTED' ||
    msg.includes('is not implemented on android') ||
    msg.includes('is not implemented on ios') ||
    msg.includes('plugin is not implemented')
  );
}

function isUserCancelledGoogleError(err: any): boolean {
  const code = String(err?.code || '').toLowerCase();
  const msg = String(err?.message || '').toLowerCase();
  return (
    code === 'auth/popup-closed-by-user' ||
    code === 'auth/cancelled-popup-request' ||
    msg.includes('cancel') ||
    msg.includes('12501')
  );
}

export async function signInWithGoogle() {
  await applyResilientPersistence(true);

  // Android / iOS native Capacitor (works across Debug APK, Release APK, and Play Store AAB)
  if (Capacitor.isNativePlatform()) {
    const pluginAvailable =
      typeof Capacitor.isPluginAvailable === 'function'
        ? Capacitor.isPluginAvailable('FirebaseAuthentication')
        : true;

    if (!pluginAvailable) {
      const err = new Error(
        'Native Google Sign-In plugin is not bundled in this installed APK version. Please install the latest Pardais Party v1.0.8 APK/Play Store update, OR tap "Recover / Sign in with Email" below to access your exact same Google account immediately.'
      ) as Error & { code?: string };
      err.code = 'auth/android-plugin-missing';
      throw err;
    }

    let nativeResult: Awaited<ReturnType<typeof FirebaseAuthentication.signInWithGoogle>> | null = null;
    try {
      // Primary: Android Credential Manager (modern Android 13–16 standard)
      nativeResult = await FirebaseAuthentication.signInWithGoogle({
        skipNativeAuth: true,
        useCredentialManager: true,
      });
    } catch (primaryErr: any) {
      if (isUnimplementedPluginError(primaryErr)) {
        const err = new Error(
          'Native Google Sign-In plugin is not active in this older APK build. Please install the latest Pardais Party v1.0.8 APK/Play Store update, OR tap "Recover / Sign in with Email" below to access your exact same Google account immediately.'
        ) as Error & { code?: string };
        err.code = 'auth/android-plugin-missing';
        throw err;
      }
      if (isUserCancelledGoogleError(primaryErr)) {
        const cancelErr = new Error('Google sign-in was cancelled. Please try again.') as Error & { code?: string };
        cancelErr.code = 'auth/popup-closed-by-user';
        throw cancelErr;
      }
      // Automatic fallback: classic Google Play Services account picker (works on older Android / devices without Credential Manager)
      try {
        nativeResult = await FirebaseAuthentication.signInWithGoogle({
          skipNativeAuth: true,
          useCredentialManager: false,
        });
      } catch (fallbackErr: any) {
        if (isUnimplementedPluginError(fallbackErr)) {
          const err = new Error(
            'Native Google Sign-In plugin is not active in this older APK build. Please install the latest Pardais Party v1.0.8 APK/Play Store update, OR tap "Recover / Sign in with Email" below to access your exact same Google account immediately.'
          ) as Error & { code?: string };
          err.code = 'auth/android-plugin-missing';
          throw err;
        }
        if (isUserCancelledGoogleError(fallbackErr)) {
          const cancelErr = new Error('Google sign-in was cancelled. Please try again.') as Error & { code?: string };
          cancelErr.code = 'auth/popup-closed-by-user';
          throw cancelErr;
        }
        throw fallbackErr;
      }
    }

    const idToken = nativeResult?.credential?.idToken;
    const accessToken = nativeResult?.credential?.accessToken;

    if (!idToken) {
      throw new Error('Google sign-in did not return an ID token. Check Firebase Android SHA-1 fingerprints and Google provider settings.');
    }

    const credential = GoogleAuthProvider.credential(idToken, accessToken ?? undefined);
    const signedIn = await signInWithCredential(rawAuth, credential);
    // Clear any stale server email session now that Firebase Google session is active
    serverSessionToken = '';
    serverSessionUser = null;
    return signedIn;
  }

  // Web, iOS Safari, and iOS Standalone PWA:
  // Try popup first; automatically fall back to redirect when Safari / standalone iOS blocks popups.
  try {
    const res = await signInWithPopup(rawAuth, googleProvider);
    serverSessionToken = '';
    serverSessionUser = null;
    return res;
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
      await signInWithRedirect(rawAuth, googleProvider);
      return null;
    }

    throw err;
  }
}

export async function completeEmailAuthSession(params: {
  customToken?: string;
  sessionToken?: string;
  uid?: string;
  email: string;
  password: string;
  displayName?: string;
  photoURL?: string;
  rememberMe?: boolean;
  isNewSignup?: boolean;
}) {
  await applyResilientPersistence(params.rememberMe !== false);

  if (params.customToken) {
    try {
      const cred = await signInWithCustomToken(rawAuth, params.customToken);
      if (params.displayName && !cred.user.displayName) {
        await updateProfile(cred.user, { displayName: params.displayName }).catch(() => undefined);
      }
      serverSessionToken = '';
      serverSessionUser = null;
      return cred;
    } catch (tokenErr: any) {
      const code = String(tokenErr?.code || '');
      const msg = String(tokenErr?.message || '').toLowerCase();
      const isCrossProjectMismatch =
        code === 'auth/custom-token-mismatch' ||
        code === 'auth/invalid-custom-token' ||
        msg.includes('custom-token-mismatch') ||
        msg.includes('different firebase project');
      if (!isCrossProjectMismatch && !params.sessionToken) {
        throw tokenErr;
      }
    }
  }

  // Try native Firebase Email/Password session when available
  try {
    if (params.isNewSignup) {
      try {
        const cred = await createUserWithEmailAndPassword(rawAuth, params.email, params.password);
        if (params.displayName) {
          await updateProfile(cred.user, { displayName: params.displayName }).catch(() => undefined);
        }
        serverSessionToken = '';
        serverSessionUser = null;
        return cred;
      } catch (err: any) {
        if (err?.code === 'auth/email-already-in-use') {
          const cred = await signInWithEmailAndPassword(rawAuth, params.email, params.password);
          serverSessionToken = '';
          serverSessionUser = null;
          return cred;
        }
        throw err;
      }
    }
    const cred = await signInWithEmailAndPassword(rawAuth, params.email, params.password);
    serverSessionToken = '';
    serverSessionUser = null;
    return cred;
  } catch (fbErr: any) {
    // Seamless recovery bridge: when a Google-created account recovers/sets a password via Email OTP
    // (or Firebase Email/Password provider isn't synced yet), use the backend-verified HMAC session token
    // pointing to the EXACT SAME canonical UID, coins, level, profile & Reels!
    if (params.sessionToken && params.uid) {
      const user = setInMemoryServerSession({
        sessionToken: params.sessionToken,
        uid: params.uid,
        email: params.email,
        displayName: params.displayName,
        photoURL: params.photoURL,
      });
      return { user } as any;
    }
    throw fbErr;
  }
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
  if (!uid || isUsingServerEmailSession()) return result;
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

  const usingServerSession = isUsingServerEmailSession();

  // 1) Bootstrap authoritatively via backend API first (returns complete durable profile + wallet + level).
  let bootstrapResult: Record<string, any> | null = null;
  let clientTimezone = '';
  let clientLocale = '';
  let clientLanguage = '';
  try {
    clientTimezone = Intl.DateTimeFormat().resolvedOptions().timeZone || '';
  } catch {
    clientTimezone = '';
  }
  try {
    clientLocale = navigator.language || '';
  } catch {
    clientLocale = '';
  }
  try {
    clientLanguage = localStorage.getItem('pp_app_language') || '';
  } catch {
    clientLanguage = '';
  }
  for (let attempt = 1; attempt <= 2; attempt++) {
    try {
      const token = await user.getIdToken(attempt === 2);
      const res = await api.post(
        '/api/auth/bootstrap',
        {
          firebaseToken: token,
          clientTimezone,
          clientLocale,
          clientLanguage,
        },
        { Authorization: `Bearer ${token}` }
      );
      if (res.data?.profile) {
        bootstrapResult = {
          ...res.data.profile,
          levelProgress: res.data.levelProgress || null,
          isSuperAdmin: Boolean(res.data.isSuperAdmin),
          __firestoreMode: String(res.data.firestoreMode || 'cloud_firestore'),
        };
        break;
      }
    } catch (err) {
      if (attempt === 2) {
        console.warn('Bootstrap API fallback to direct Firestore profile read:', err);
      } else {
        await new Promise((r) => window.setTimeout(r, 400));
      }
    }
  }

  // 2) Only query direct client Firestore when needed (backend unavailable, local fallback, new user, or broken/missing custom media).
  const bootstrapPhoto = String(bootstrapResult?.photoURL || '').trim();
  const bootstrapCover = String(bootstrapResult?.coverURL || '').trim();
  const needsFirestoreProfileRead =
    !usingServerSession &&
    (!bootstrapResult ||
      bootstrapResult.__firestoreMode === 'local_fallback' ||
      Boolean(bootstrapResult.isNewUser));
  const needsFirestoreMediaRead =
    !usingServerSession &&
    (needsFirestoreProfileRead ||
      !bootstrapPhoto ||
      isBrokenLegacyR2Url(bootstrapPhoto) ||
      isBrokenLegacyR2Url(bootstrapCover));

  const [firestoreProfileSnap, firestoreMedia] = await Promise.all([
    needsFirestoreProfileRead ? withSoftTimeout(getDoc(doc(db, 'ppUsers', user.uid)), 4500, null) : Promise.resolve(null),
    needsFirestoreMediaRead ? withSoftTimeout(loadProfileMediaFromFirestore(user.uid), 4500, emptyMedia) : Promise.resolve(emptyMedia),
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
    displayName?: string;
    username?: string;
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
    countryCode?: string;
    countryName?: string;
    language?: string;
  }
) {
  let clientTimezone = '';
  let clientLocale = '';
  try {
    clientTimezone = Intl.DateTimeFormat().resolvedOptions().timeZone || '';
  } catch {
    clientTimezone = '';
  }
  try {
    clientLocale = navigator.language || '';
  } catch {
    clientLocale = '';
  }

  const payload: Record<string, any> = {
    ...(changes.displayName !== undefined
      ? { displayName: String(changes.displayName || '').trim().slice(0, 120) || 'Pardais Member' }
      : {}),
    ...(changes.username !== undefined
      ? { username: sanitizeUsername(changes.username, user.uid) }
      : {}),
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
    ...(changes.countryCode !== undefined ? { countryCode: String(changes.countryCode).trim().toUpperCase().slice(0, 8) } : {}),
    ...(changes.countryName !== undefined ? { countryName: String(changes.countryName).trim().slice(0, 80) } : {}),
    ...(changes.language !== undefined ? { language: String(changes.language).trim().slice(0, 16) } : {}),
  };

  const path = `ppUsers/${user.uid}`;
  const profileRef = doc(db, 'ppUsers', user.uid);
  const usingServerSession = isUsingServerEmailSession();

  try {
    const token = await user.getIdToken();
    const res = await api.post('/api/profile/update', {
      firebaseToken: token,
      ...payload,
      ...(changes.countryCode === 'AUTO' ? { clientTimezone, clientLocale } : {}),
    });
    if (res.data?.updated) {
      // Mirror non-privileged display edits to client Firestore in background (non-blocking)
      if (!usingServerSession) {
        const mirrorPayload: Record<string, any> = { ...payload };
        if (mirrorPayload.countryCode === 'AUTO') {
          mirrorPayload.countryCode = String(res.data.profile?.countryCode || '');
          mirrorPayload.countryName = String(res.data.profile?.countryName || '');
        }
        void updateDoc(profileRef, {
          ...mirrorPayload,
          updatedAt: serverTimestamp(),
        }).catch(() => undefined);
      }
      return res.data.profile;
    }
  } catch (serverErr) {
    if (usingServerSession) {
      throw serverErr;
    }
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
