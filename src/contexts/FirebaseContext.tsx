import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';
import {
  onAuthStateChanged,
  signInWithPopup,
  signOut,
  type User as FirebaseUser,
} from 'firebase/auth';
import { auth, googleProvider } from '../firebase';
import { ensureFirebaseUserDocs } from '../lib/firebaseSync';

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

export function FirebaseProvider({ children }: { children: ReactNode }) {
  const [firebaseUser, setFirebaseUser] = useState<FirebaseUser | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [userDocReady, setUserDocReady] = useState(false);
  const [signingIn, setSigningIn] = useState(false);
  const [firebaseError, setFirebaseError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    const unsubscribe = onAuthStateChanged(auth, (nextUser) => {
      if (cancelled) return;
      setFirebaseUser(nextUser);
      setAuthReady(true);
      if (!nextUser) {
        setUserDocReady(false);
        return;
      }
      setUserDocReady(false);
      void ensureFirebaseUserDocs(nextUser)
        .then(() => {
          if (!cancelled) {
            setUserDocReady(true);
            setFirebaseError(null);
          }
        })
        .catch((err) => {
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
  }, []);

  const signInWithGoogle = useCallback(async (): Promise<FirebaseUser | null> => {
    setSigningIn(true);
    setFirebaseError(null);
    try {
      const result = await signInWithPopup(auth, googleProvider);
      if (result.user) {
        await ensureFirebaseUserDocs(result.user);
        setUserDocReady(true);
      }
      return result.user ?? null;
    } catch (err) {
      const code = (err as { code?: string })?.code;
      if (code === 'auth/popup-closed-by-user' || code === 'auth/cancelled-popup-request') {
        return null;
      }
      const message = err instanceof Error ? err.message : 'Google Sign-In failed';
      setFirebaseError(message);
      throw err;
    } finally {
      setSigningIn(false);
    }
  }, []);

  const signOutFirebase = useCallback(async (): Promise<void> => {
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
