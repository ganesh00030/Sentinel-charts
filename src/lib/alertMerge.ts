import type { AlertLogRecord, AlertRuleRecord } from '../../shared/types';

export function isDisarmedOnceAlert(rule: Pick<AlertRuleRecord, 'active' | 'frequency' | 'triggeredCount' | 'lastTriggeredAt'>): boolean {
  return (
    !rule.active &&
    rule.frequency === 'once' &&
    (rule.triggeredCount > 0 || Boolean(rule.lastTriggeredAt))
  );
}

/**
 * Applies an incoming `alert_triggered` log (from live WebSocket or REST catch-up poll)
 * to the local alert rules list. Guarantees one-time (`frequency === 'once'`) rules disarm
 * immediately even if the payload omitted `disarmed` (e.g. legacy REST log).
 */
export function applyAlertTriggeredToRules(
  prev: readonly AlertRuleRecord[],
  log: Pick<AlertLogRecord, 'alertId' | 'triggeredAt' | 'message' | 'disarmed'>
): {
  next: AlertRuleRecord[];
  changed: boolean;
  disarmedAlertIds: string[];
} {
  const isTest = typeof log.message === 'string' && log.message.startsWith('[TEST]');
  let changed = false;
  const disarmedAlertIds: string[] = [];

  const next = prev.map((rule) => {
    if (rule.id !== log.alertId) return rule;
    const shouldDisarm = !isTest && (Boolean(log.disarmed) || rule.frequency === 'once');
    const nextActive = shouldDisarm ? false : rule.active;
    const nextTriggeredCount =
      rule.lastTriggeredAt === log.triggeredAt
        ? Math.max(rule.triggeredCount, 1)
        : rule.triggeredCount + 1;

    if (shouldDisarm) {
      disarmedAlertIds.push(rule.id);
    }

    if (
      rule.active === nextActive &&
      rule.triggeredCount === nextTriggeredCount &&
      rule.lastTriggeredAt === log.triggeredAt
    ) {
      return rule;
    }

    changed = true;
    return {
      ...rule,
      triggeredCount: nextTriggeredCount,
      lastTriggeredAt: log.triggeredAt,
      active: nextActive,
    };
  });

  if (!isTest && log.disarmed && !disarmedAlertIds.includes(log.alertId)) {
    disarmedAlertIds.push(log.alertId);
  }

  return {
    next: changed ? next : (prev as AlertRuleRecord[]),
    changed,
    disarmedAlertIds,
  };
}

/**
 * Merges a real-time Firestore `users/{uid}/alerts` snapshot into local state without allowing
 * stale Firestore `active: true` documents to resurrect one-time alerts already disarmed by the
 * 24/7 backend AlertWorker. Returns `staleActiveCloudIds` so the caller can immediately repair
 * those Firestore documents back to `active: false`.
 */
export function mergeFirebaseAlertsSnapshot(
  prev: readonly AlertRuleRecord[],
  cloudAlerts: readonly AlertRuleRecord[],
  backendAlertIds: ReadonlySet<string>,
  disarmedOnceIds: ReadonlySet<string>
): {
  next: AlertRuleRecord[];
  staleActiveCloudIds: string[];
} {
  const prevById = new Map(prev.map((a) => [a.id, a]));
  const cloudIds = new Set(cloudAlerts.map((ca) => ca.id));
  const staleActiveCloudIds: string[] = [];

  const mergedCloud = cloudAlerts.map((ca) => {
    const existing = prevById.get(ca.id);
    const knownDisarmed =
      disarmedOnceIds.has(ca.id) || (existing ? isDisarmedOnceAlert(existing) : false);

    if (knownDisarmed && ca.active) {
      staleActiveCloudIds.push(ca.id);
    }

    if (!existing) {
      return knownDisarmed ? { ...ca, active: false } : ca;
    }

    return {
      ...ca,
      active: knownDisarmed ? false : ca.active,
      note: ca.note ?? existing.note ?? null,
      channelsJson: existing.channelsJson || ca.channelsJson,
      triggeredCount: Math.max(existing.triggeredCount, ca.triggeredCount),
      lastTriggeredAt: existing.lastTriggeredAt ?? ca.lastTriggeredAt,
    };
  });

  const backendOnly = prev.filter(
    (a) => !cloudIds.has(a.id) && backendAlertIds.has(a.id)
  );

  const next = [...mergedCloud, ...backendOnly].sort((a, b) =>
    b.createdAt.localeCompare(a.createdAt)
  );

  return { next, staleActiveCloudIds };
}

/**
 * Merges authoritative backend SQLite alerts into local state and identifies any one-time alerts
 * that were disarmed server-side while still marked active in Firestore/local state.
 */
export function mergeBackendAlertsSnapshot(
  prev: readonly AlertRuleRecord[],
  backendAlerts: readonly AlertRuleRecord[],
  includeFirestoreOnly: boolean
): {
  next: AlertRuleRecord[];
  disarmedOnceIds: string[];
  staleActiveCloudIds: string[];
} {
  const prevById = new Map(prev.map((a) => [a.id, a]));
  const backendById = new Map(backendAlerts.map((a) => [a.id, a]));
  const disarmedOnceIds: string[] = [];
  const staleActiveCloudIds: string[] = [];

  for (const rule of backendAlerts) {
    if (isDisarmedOnceAlert(rule)) {
      disarmedOnceIds.push(rule.id);
      const prevRule = prevById.get(rule.id);
      if (!prevRule || prevRule.active) {
        staleActiveCloudIds.push(rule.id);
      }
    }
  }

  const firestoreOnly = includeFirestoreOnly
    ? prev.filter((a) => !backendById.has(a.id))
    : [];

  const next = [...backendAlerts, ...firestoreOnly].sort((a, b) =>
    b.createdAt.localeCompare(a.createdAt)
  );

  return { next, disarmedOnceIds, staleActiveCloudIds };
}
