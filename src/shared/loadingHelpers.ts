export const SPINNER_DELAY_THRESHOLD_MS = 300;
export const DEFAULT_REQUEST_TIMEOUT_MS = 30000;
export const CAMS_PDF_TIMEOUT_MS = 180000;
export const CAMS_TEXT_TIMEOUT_MS = 90000;

export interface LoadingStageDef {
  id: string;
  label: string;
  detail: string;
  minElapsedMs: number;
  targetPercent: number;
}

export const CAMS_EXTRACTION_STAGES: LoadingStageDef[] = [
  {
    id: 'prepare',
    label: 'Reading CAS document',
    detail: 'Validating PDF / text payload and unlocking password-protected sections',
    minElapsedMs: 0,
    targetPercent: 18,
  },
  {
    id: 'folios',
    label: 'Parsing folios & schemes',
    detail: 'Identifying AMCs, folio numbers, ISINs, and Equity/Debt categories',
    minElapsedMs: 1800,
    targetPercent: 45,
  },
  {
    id: 'transactions',
    label: 'Extracting ledger transactions',
    detail: 'Structuring purchases, redemptions, units, NAVs, and duplicate fingerprints',
    minElapsedMs: 6500,
    targetPercent: 74,
  },
  {
    id: 'verify',
    label: 'Verifying holdings & failover readiness',
    detail: 'Reconciling closing balances against statement summary',
    minElapsedMs: 15000,
    targetPercent: 92,
  },
];

export type RequestErrorKind = 'CANCELLED' | 'TIMEOUT' | 'NETWORK' | 'SERVER';

export interface ClassifiedRequestError {
  kind: RequestErrorKind;
  message: string;
  retryable: boolean;
}

/**
 * Combines multiple optional AbortSignals so either user cancellation or request timeout
 * aborts the fetch immediately, and returns a cleanup callback to detach listeners.
 */
export function combineAbortSignals(
  ...signals: Array<AbortSignal | undefined | null>
): { signal?: AbortSignal; cleanup: () => void } {
  const active = signals.filter((s): s is AbortSignal => Boolean(s));
  if (active.length === 0) return { signal: undefined, cleanup: () => {} };
  if (active.length === 1) return { signal: active[0], cleanup: () => {} };

  const controller = new AbortController();
  const listeners: Array<{ src: AbortSignal; fn: () => void }> = [];

  const cleanup = () => {
    for (const { src, fn } of listeners) {
      src.removeEventListener('abort', fn);
    }
    listeners.length = 0;
  };

  for (const src of active) {
    if (src.aborted) {
      controller.abort(src.reason);
      cleanup();
      return { signal: controller.signal, cleanup };
    }
    const onAbort = () => {
      controller.abort(src.reason);
      cleanup();
    };
    src.addEventListener('abort', onAbort, { once: true });
    listeners.push({ src, fn: onAbort });
  }

  return { signal: controller.signal, cleanup };
}

/**
 * Computes active stage index and smooth determinate progress percentage (0-100)
 * from elapsed duration and ordered stage milestones.
 */
export function computeStageProgress(
  stages: LoadingStageDef[],
  elapsedMs: number,
  completed = false
): { activeIndex: number; activeStage: LoadingStageDef; percent: number } {
  if (completed) {
    const last = stages[stages.length - 1];
    return { activeIndex: Math.max(0, stages.length - 1), activeStage: last, percent: 100 };
  }

  let activeIndex = 0;
  for (let i = 0; i < stages.length; i++) {
    if (elapsedMs >= stages[i].minElapsedMs) {
      activeIndex = i;
    }
  }

  const current = stages[activeIndex];
  const next = stages[activeIndex + 1];
  const prevTarget = activeIndex === 0 ? 5 : stages[activeIndex - 1].targetPercent;
  let percent = current.targetPercent;

  if (next) {
    const span = Math.max(1, next.minElapsedMs - current.minElapsedMs);
    const ratio = Math.max(0, Math.min(1, (elapsedMs - current.minElapsedMs) / span));
    percent = Math.round(prevTarget + (current.targetPercent - prevTarget) * (0.4 + 0.6 * ratio));
  } else {
    // Creep smoothly from previous milestone up to 92% ceiling while awaiting final response
    const extraRatio = Math.max(0, Math.min(1, (elapsedMs - current.minElapsedMs) / 25000));
    percent = Math.min(92, Math.round(prevTarget + (92 - prevTarget) * extraRatio));
  }

  return { activeIndex, activeStage: current, percent };
}

/**
 * Distinguishes manual user cancel, request timeout, network offline errors, and API failures
 * so UI surfaces recovery actions (Retry / Switch Model) instead of cryptic AbortError text.
 */
export function classifyRequestError(
  err: unknown,
  options?: { userCancelled?: boolean; timeoutLabel?: string }
): ClassifiedRequestError {
  if (options?.userCancelled) {
    return {
      kind: 'CANCELLED',
      message: 'Operation cancelled.',
      retryable: true,
    };
  }

  const name = err instanceof Error ? err.name : '';
  const msg = err instanceof Error ? err.message : String(err || 'Request failed');

  if (name === 'TimeoutError' || name === 'AbortError' || /timeout|aborted/i.test(msg)) {
    return {
      kind: 'TIMEOUT',
      message:
        options?.timeoutLabel ??
        'Request timed out waiting for the server. Please retry.',
      retryable: true,
    };
  }

  if (err instanceof TypeError && /fetch|network|failed/i.test(msg)) {
    return {
      kind: 'NETWORK',
      message: 'Network connection error — check your internet connection and retry.',
      retryable: true,
    };
  }

  return {
    kind: 'SERVER',
    message: msg || 'Unexpected request error',
    retryable: true,
  };
}
