import localAppletConfig from 'virtual:firebase-applet-config';
import {
  isFirebasePublicConfigComplete,
  resolveFirebaseConfigFromSources,
  type ResolvedFirebaseConfig,
} from '../../shared/firebasePublicConfig';

export type { ResolvedFirebaseConfig };

export function resolveFirebaseConfig(
  baseConfig: ResolvedFirebaseConfig = {},
  env: Record<string, unknown> = {},
  runtimeConfig: ResolvedFirebaseConfig = {}
): ResolvedFirebaseConfig {
  return resolveFirebaseConfigFromSources(baseConfig, env, runtimeConfig);
}

const viteEnv =
  ((import.meta as ImportMeta & { env?: Record<string, unknown> }).env ?? {}) as Record<
    string,
    unknown
  >;

const runtimeWindowConfig: ResolvedFirebaseConfig =
  typeof window !== 'undefined' &&
  window.__SENTINEL_FIREBASE_CONFIG__ &&
  typeof window.__SENTINEL_FIREBASE_CONFIG__ === 'object'
    ? window.__SENTINEL_FIREBASE_CONFIG__
    : {};

export const resolvedFirebaseConfig: ResolvedFirebaseConfig = resolveFirebaseConfig(
  localAppletConfig,
  viteEnv,
  runtimeWindowConfig
);

export const isFirebaseConfigured: boolean = isFirebasePublicConfigComplete(resolvedFirebaseConfig);
