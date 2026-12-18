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
  GoogleAuthProvider,
  getRedirectResult,
  onAuthStateChanged,
  signInWithCredential,
  signInWithPopup,
  signInWithRedirect,
  signOut,
  type User as FirebaseUser,
} from 'firebase/auth';
import { auth, googleProvider, isFirebaseConfigured } from '../firebase';
import { ensureFirebaseUserDocs } from '../lib/firebaseSync';

export interface GoogleOAuthTokenPair {
  idToken: string | null;
  accessToken: string | null;
}

interface FirebaseContextValue {
  firebaseUser: FirebaseUser | null;
  authReady: boolean;
  userDocReady: boolean;
  signingIn: boolean;
  firebaseError: string | null;
  signInWithGoogle: () => Promise<FirebaseUser | null>;
  signInWithGoogleCredential: (
    googleIdToken?: string | null,
    googleAccessToken?: string | null
  ) => Promise<FirebaseUser | null>;
  getLastGoogleOAuthTokens: () => GoogleOAuthTokenPair;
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
    return 'Browser blocked third-party auth storage (Brave Shields). Turn off Brave Shields for this site or tap Continue with Google again.';
  }
  if (code === 'auth/popup-blocked') {
    return 'Popup was blocked by your browser. Allow popups for this site or tap Continue with Google again.';
  }
  return rawMessage;
}

export function FirebaseProvider({ children }: { children: ReactNode }) {
  const [firebaseUser, setFirebaseUser] = useState<FirebaseUser | null>(null);
  const [authReady, setAuthReady] = useState(!isFirebaseConfigured);
  const [userDocReady, setUserDocReady] = useState(false);
  const [signingIn, setSigningIn] = useState(false);
  const [firebaseError, setFirebaseError] = useState<string | null>(null);

  const readyUidRef = useRef<string | null>(null);
  const ensuringRef = useRef<{ uid: string; promise: Promise<void> } | null>(null);
  const lastGoogleTokensRef = useRef<GoogleOAuthTokenPair>({
    idToken: null,
    accessToken: null,
  });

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
    if (!isFirebaseConfigured || !auth) {
      setAuthReady(true);
      return;
    }
    const activeAuth = auth;
    let cancelled = false;

    let retryTimer: ReturnType<typeof setTimeout> | null = null;
    let retryAttempt = 0;
    const retryDelaysMs = [2_000, 5_000, 15_000, 30_000];

    const clearRetryTimer = () => {
      if (retryTimer !== null) {
        clearTimeout(retryTimer);
        retryTimer = null;
      }
    };

    const runEnsureWithRetry = (user: FirebaseUser) => {
      if (cancelled || readyUidRef.current === user.uid) return;
      void ensureUserDocsOnce(user)
        .then(() => {
          retryAttempt = 0;
          clearRetryTimer();
        })
        .catch((err) => {
          if (cancelled) return;
          setFirebaseError(
            err instanceof Error ? err.message : 'Failed to initialize Firebase user profile'
          );
          if (retryAttempt < retryDelaysMs.length && readyUidRef.current !== user.uid) {
            const delayMs = retryDelaysMs[retryAttempt];
            retryAttempt += 1;
            clearRetryTimer();
            retryTimer = setTimeout(() => {
              if (cancelled) return;
              const current = activeAuth.currentUser;
              if (current && current.uid === user.uid && readyUidRef.current !== current.uid) {
                runEnsureWithRetry(current);
              }
            }, delayMs);
          }
        });
    };

    // Complete any pending mobile redirect sign-in on startup
    void getRedirectResult(activeAuth)
      .then(async (result) => {
        if (cancelled || !result?.user) return;
        const cred = GoogleAuthProvider.credentialFromResult(result);
        if (cred?.idToken || cred?.accessToken) {
          lastGoogleTokensRef.current = {
            idToken: cred.idToken ?? null,
            accessToken: cred.accessToken ?? null,
          };
        }
        setFirebaseUser(result.user);
        setAuthReady(true);
        runEnsureWithRetry(result.user);
      })
      .catch((err) => {
        if (cancelled) return;
        const code = (err as { code?: string })?.code;
        if (code === 'auth/no-auth-event' || code === 'auth/cancelled-popup-request') return;
        setFirebaseError(formatGoogleAuthError(err));
      });

    const handleConnectivityWake = () => {
      if (cancelled) return;
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      const current = activeAuth.currentUser;
      if (current && readyUidRef.current !== current.uid) {
        retryAttempt = 0;
        clearRetryTimer();
        runEnsureWithRetry(current);
      }
    };
    window.addEventListener('online', handleConnectivityWake);
    window.addEventListener('focus', handleConnectivityWake);
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', handleConnectivityWake);
    }

    const unsubscribe = onAuthStateChanged(activeAuth, (nextUser) => {
      if (cancelled) return;
      setFirebaseUser((prev) => (prev?.uid === nextUser?.uid && prev === nextUser ? prev : nextUser));
      setAuthReady(true);
      if (!nextUser) {
        clearRetryTimer();
        retryAttempt = 0;
        readyUidRef.current = null;
        ensuringRef.current = null;
        setUserDocReady(false);
        return;
      }
      if (readyUidRef.current === nextUser.uid) {
        clearRetryTimer();
        setUserDocReady(true);
        return;
      }
      retryAttempt = 0;
      clearRetryTimer();
      runEnsureWithRetry(nextUser);
    });

    return () => {
      cancelled = true;
      clearRetryTimer();
      window.removeEventListener('online', handleConnectivityWake);
      window.removeEventListener('focus', handleConnectivityWake);
      if (typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', handleConnectivityWake);
      }
      unsubscribe();
    };
  }, [ensureUserDocsOnce]);

  const signInWithGoogle = useCallback(async (): Promise<FirebaseUser | null> => {
    if (!isFirebaseConfigured || !auth || !googleProvider) {
      const message =
        'Firebase authentication is not configured in this deployment. Set VITE_FIREBASE_* environment variables to enable Google Sign-In.';
      setFirebaseError(message);
      throw new Error(message);
    }

    setSigningIn(true);
    setFirebaseError(null);

    try {
      const result = await signInWithPopup(auth, googleProvider);
      const cred = GoogleAuthProvider.credentialFromResult(result);
      if (cred?.idToken || cred?.accessToken) {
        lastGoogleTokensRef.current = {
          idToken: cred.idToken ?? null,
          accessToken: cred.accessToken ?? null,
        };
      }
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

  const signInWithGoogleCredential = useCallback(
    async (
      googleIdToken?: string | null,
      googleAccessToken?: string | null
    ): Promise<FirebaseUser | null> => {
      if (!isFirebaseConfigured || !auth) return null;
      if (!googleIdToken && !googleAccessToken) return null;
      try {
        const credential = GoogleAuthProvider.credential(
          googleIdToken ?? null,
          googleAccessToken ?? null
        );
        const result = await signInWithCredential(auth, credential);
        if (result.user) {
          await ensureUserDocsOnce(result.user);
        }
        return result.user ?? null;
      } catch {
        return null;
      }
    },
    [ensureUserDocsOnce]
  );

  const getLastGoogleOAuthTokens = useCallback((): GoogleOAuthTokenPair => {
    return lastGoogleTokensRef.current;
  }, []);

  const signOutFirebase = useCallback(async (): Promise<void> => {
    readyUidRef.current = null;
    ensuringRef.current = null;
    lastGoogleTokensRef.current = { idToken: null, accessToken: null };
    setUserDocReady(false);
    if (auth) {
      await signOut(auth);
    }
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
      signInWithGoogleCredential,
      getLastGoogleOAuthTokens,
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
      signInWithGoogleCredential,
      getLastGoogleOAuthTokens,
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
