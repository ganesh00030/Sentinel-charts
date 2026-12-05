/// <reference types="vite/client" />

declare module 'virtual:firebase-applet-config' {
  export interface VirtualFirebaseAppletConfig {
    projectId?: string;
    appId?: string;
    apiKey?: string;
    authDomain?: string;
    firestoreDatabaseId?: string;
    storageBucket?: string;
    messagingSenderId?: string;
    measurementId?: string;
    oAuthClientId?: string;
    recaptchaSiteKey?: string;
  }

  const firebaseAppletConfig: VirtualFirebaseAppletConfig;
  export default firebaseAppletConfig;
}
