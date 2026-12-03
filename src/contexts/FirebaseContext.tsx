import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import {
  getRedirectResult,
  onAuthStateChanged,
  signInWithPopup,
  signInWithRedirect,
  signOut,
  type User as FirebaseUser,
} from 'firebase/auth';
import { auth, googleProvider } from '../firebase';
import { ensureFirebaseUserDocs } from '../lib/firebaseSync';
import { isNativeAndroid } from '../lib/nativeBridge';

interface FirebaseContextValue {
  firebaseUser: FirebaseUser | null;
  authReady: boolean;
  userDocReady: boolean;
  signingIn: boolean;
  firebaseError: string | null;
  signInWithGoogle: () => Promise<FirebaseUser | null>;
  signOutFirebase: () => Promise<void>;
  clearFirebaseError: () => void;
}

const FirebaseContext = createContext<FirebaseContextValue | null>(null);

function isEmbeddedIframe(): boolean {
  try {
    return typeof window !== 'undefined' && window.self !== window.top;
  } catch {
    return true;
  }
}

function formatGoogleAuthError(err: unknown): string {
  const code = (err as { code?: string })?.code ?? '';
  const rawMessage = err instanceof Error ? err.message : 'Google Sign-In failed';

  if (code === 'auth/unauthorized-domain') {
    const host = typeof window !== 'undefined' ? window.location.hostname : 'this domain';
    return `Domain "${host}" is not authorized in Firebase Console → Authentication → Settings → Authorized domains.`;
  }
  if (
    code === 'auth/missing-initial-state' ||
    rawMessage.toLowerCase().includes('missing initial state')
  ) {
    return 'Browser blocked third-party auth storage (common in Brave Shields or external mobile popups). Turn off Brave Shields for this site, use Chrome, or sign in with your Terminal Account below.';
  }
  if (code === 'auth/popup-blocked') {
    return 'Popup was blocked by your mobile browser. Allow popups for this site or try again.';
  }
  return rawMessage;
}

export function FirebaseProvider({ children }: { children: ReactNode }) {
  const [firebaseUser, setFirebaseUser] = useState<FirebaseUser | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [userDocReady, setUserDocReady] = useState(false);
  const [signingIn, setSigningIn] = useState(false);
  const [firebaseError, setFirebaseError] = useState<string | null>(null);

  const readyUidRef = useRef<string | null>(null);
  const ensuringRef = useRef<{ uid: string; promise: Promise<void> } | null>(null);

  const ensureUserDocsOnce = useCallback(async (user: FirebaseUser): Promise<void> => {
    const uid = user.uid;
    if (readyUidRef.current === uid) {
      setUserDocReady(true);
      return;
    }
    if (ensuringRef.current && ensuringRef.current.uid === uid) {
      await ensuringRef.current.promise;
      return;
    }
    setUserDocReady(false);
    const promise = ensureFirebaseUserDocs(user)
      .then(() => {
        readyUidRef.current = uid;
        setUserDocReady(true);
        setFirebaseError(null);
      })
      .finally(() => {
        if (ensuringRef.current?.uid === uid) {
          ensuringRef.current = null;
        }
      });
    ensuringRef.current = { uid, promise };
    await promise;
  }, []);

  useEffect(() => {
    let cancelled = false;

    // Complete any pending mobile redirect sign-in on startup
    void getRedirectResult(auth)
      .then(async (result) => {
        if (cancelled || !result?.user) return;
        setFirebaseUser(result.user);
        setAuthReady(true);
        await ensureUserDocsOnce(result.user);
      })
      .catch((err) => {
        if (cancelled) return;
        const code = (err as { code?: string })?.code;
        if (code === 'auth/no-auth-event' || code === 'auth/cancelled-popup-request') return;
        setFirebaseError(formatGoogleAuthError(err));
      });

    const unsubscribe = onAuthStateChanged(auth, (nextUser) => {
      if (cancelled) return;
      setFirebaseUser((prev) => (prev?.uid === nextUser?.uid && prev === nextUser ? prev : nextUser));
      setAuthReady(true);
      if (!nextUser) {
        readyUidRef.current = null;
        ensuringRef.current = null;
        setUserDocReady(false);
        return;
      }
      if (readyUidRef.current === nextUser.uid) {
        setUserDocReady(true);
        return;
      }
      void ensureUserDocsOnce(nextUser).catch((err) => {
        if (!cancelled) {
          setFirebaseError(
            err instanceof Error ? err.message : 'Failed to initialize Firebase user profile'
          );
        }
      });
    });

    return () => {
      cancelled = true;
      unsubscribe();
    };
  }, [ensureUserDocsOnce]);

  const signInWithGoogle = useCallback(async (): Promise<FirebaseUser | null> => {
    setSigningIn(true);
    setFirebaseError(null);

    // Capacitor Android APK WebView launches cross-origin Google OAuth popups in an external
    // browser (like Brave), which severs window.opener & sessionStorage ("missing initial state").
    if (isNativeAndroid()) {
      const msg =
        'Google Sign-In popup cannot return from an external browser into the Android APK WebView. Sign in with your Terminal Account (Email & Password) below, or open the web app directly in Chrome.';
      setFirebaseError(msg);
      setSigningIn(false);
      throw new Error(msg);
    }

    try {
      const result = await signInWithPopup(auth, googleProvider);
      if (result.user) {
        await ensureUserDocsOnce(result.user);
      }
      return result.user ?? null;
    } catch (err) {
      const code = (err as { code?: string })?.code;
      if (code === 'auth/popup-closed-by-user' || code === 'auth/cancelled-popup-request') {
        return null;
      }
      // On mobile standalone/web browsers (not iframes) where popups are blocked, fall back to redirect
      if (
        (code === 'auth/popup-blocked' || code === 'auth/operation-not-supported-in-this-environment') &&
        !isEmbeddedIframe()
      ) {
        try {
          await signInWithRedirect(auth, googleProvider);
          return null;
        } catch (redirectErr) {
          const formatted = formatGoogleAuthError(redirectErr);
          setFirebaseError(formatted);
          throw new Error(formatted);
        }
      }
      const formatted = formatGoogleAuthError(err);
      setFirebaseError(formatted);
      throw new Error(formatted);
    } finally {
      setSigningIn(false);
    }
  }, [ensureUserDocsOnce]);

  const signOutFirebase = useCallback(async (): Promise<void> => {
    readyUidRef.current = null;
    ensuringRef.current = null;
    setUserDocReady(false);
    await signOut(auth);
  }, []);

  const clearFirebaseError = useCallback(() => setFirebaseError(null), []);

  const value = useMemo<FirebaseContextValue>(
    () => ({
      firebaseUser,
      authReady,
      userDocReady,
      signingIn,
      firebaseError,
      signInWithGoogle,
      signOutFirebase,
      clearFirebaseError,
    }),
    [
      firebaseUser,
      authReady,
      userDocReady,
      signingIn,
      firebaseError,
      signInWithGoogle,
      signOutFirebase,
      clearFirebaseError,
    ]
  );

  return <FirebaseContext.Provider value={value}>{children}</FirebaseContext.Provider>;
}

export function useFirebase(): FirebaseContextValue {
  const ctx = useContext(FirebaseContext);
  if (!ctx) {
    throw new Error('useFirebase must be used inside FirebaseProvider');
  }
  return ctx;
}
