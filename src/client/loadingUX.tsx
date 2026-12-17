'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Check, Loader2, RefreshCw, X } from 'lucide-react';
import {
  computeStageProgress,
  SPINNER_DELAY_THRESHOLD_MS,
  type LoadingStageDef,
} from '../shared/loadingHelpers.ts';

/**
 * Returns true only once `isLoading` has stayed true for at least `delayMs` (default 300ms).
 * Keeps button locks active immediately at 0ms while preventing jarring spinner flashes on fast ops.
 */
export function useDelayedLoading(
  isLoading: boolean,
  delayMs: number = SPINNER_DELAY_THRESHOLD_MS
): boolean {
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    if (!isLoading) {
      setVisible(false);
      return;
    }
    const timer = window.setTimeout(() => setVisible(true), delayMs);
    return () => window.clearTimeout(timer);
  }, [isLoading, delayMs]);

  return visible;
}

/**
 * Prevents duplicate form submissions synchronously via a mutable ref alongside React state,
 * eliminating race conditions between rapid double-clicks before the next render frame.
 */
export function useSubmitLock() {
  const inFlightRef = useRef(false);
  const [isLocked, setIsLocked] = useState(false);

  const runLocked = useCallback(async <T,>(fn: () => Promise<T>): Promise<T | undefined> => {
    if (inFlightRef.current) return undefined;
    inFlightRef.current = true;
    setIsLocked(true);
    try {
      return await fn();
    } finally {
      inFlightRef.current = false;
      setIsLocked(false);
    }
  }, []);

  return { isLocked, runLocked };
}

interface ActionButtonContentProps {
  busy: boolean;
  idleLabel: React.ReactNode;
  busyLabel: string;
  idleIcon?: React.ReactNode;
  delayMs?: number;
}

/**
 * Renders the button's idle label below 300ms and switches cleanly to a spinner + busy copy
 * only if the async action actually exceeds the 300ms threshold.
 */
export function ActionButtonContent({
  busy,
  idleLabel,
  busyLabel,
  idleIcon,
  delayMs = SPINNER_DELAY_THRESHOLD_MS,
}: ActionButtonContentProps) {
  const showSpinner = useDelayedLoading(busy, delayMs);

  if (busy && showSpinner) {
    return (
      <>
        <Loader2 className="w-4 h-4 animate-spin shrink-0" />
        <span>{busyLabel}</span>
      </>
    );
  }

  return (
    <>
      {idleIcon}
      <span>{idleLabel}</span>
    </>
  );
}

interface WorkspaceSkeletonProps {
  slowNotice: boolean;
  onRetry: () => void;
}

/**
 * Initial workspace skeleton matching GlidePath's poster bands, rendered only after 300ms.
 */
export function WorkspaceSkeleton({ slowNotice, onRetry }: WorkspaceSkeletonProps) {
  return (
    <div className="w-full" aria-busy="true" aria-label="Loading workspace">
      {slowNotice && (
        <div className="px-4 sm:px-8 py-3 bg-[var(--yellow)] border-b-[3px] border-[var(--ink)] flex flex-wrap items-center justify-between gap-3 font-mono text-xs uppercase">
          <span className="font-bold">
            STILL CONNECTING TO PORTFOLIO DATABASE — THIS IS TAKING LONGER THAN USUAL…
          </span>
          <button
            type="button"
            onClick={onRetry}
            className="poster-btn-primary inline-flex items-center gap-1.5 px-3 py-1 text-xs uppercase"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            RETRY NOW
          </button>
        </div>
      )}

      <div className="poster-band bg-[var(--vermilion)]">
        <div className="animate-pulse space-y-5">
          <div className="h-4 w-44 bg-[var(--ink)]/20" />
          <div className="h-20 sm:h-24 w-2/3 bg-[var(--ink)]/20" />
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-6 pt-3">
            {[0, 1, 2, 3].map((k) => (
              <div key={k} className="border-t-[3px] border-[var(--ink)]/40 pt-3">
                <div className="h-8 w-28 bg-[var(--ink)]/20" />
              </div>
            ))}
          </div>
        </div>
      </div>

      <div className="poster-band bg-[var(--ink)]">
        <div className="animate-pulse space-y-4">
          <div className="h-6 w-48 bg-[var(--paper)]/15" />
          <div className="h-60 w-full bg-[var(--paper)]/10" />
        </div>
      </div>

      <div className="poster-band bg-[var(--mint)]">
        <div className="animate-pulse grid grid-cols-1 md:grid-cols-2 gap-4">
          <div className="h-36 bg-[var(--ink)]/10 border-2 border-[var(--ink)]/20" />
          <div className="h-36 bg-[var(--ink)]/10 border-2 border-[var(--ink)]/20" />
        </div>
      </div>
    </div>
  );
}

interface MultiStepProgressPanelProps {
  title: string;
  stages: LoadingStageDef[];
  elapsedMs: number;
  onCancel?: () => void;
}

/**
 * Multi-step status panel + determinate-style stage bar + explicit Cancel action
 * for long-running >3s server workflows such as CAS statement extraction.
 */
export function MultiStepProgressPanel({
  title,
  stages,
  elapsedMs,
  onCancel,
}: MultiStepProgressPanelProps) {
  const { activeIndex, activeStage, percent } = computeStageProgress(stages, elapsedMs, false);
  const elapsedSec = Math.max(1, Math.floor(elapsedMs / 1000));

  return (
    <div
      role="status"
      aria-live="polite"
      className="mt-4 p-4 sm:p-5 border-[3px] border-[var(--ink)] bg-[var(--paper)] space-y-3"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 font-mono text-xs font-extrabold uppercase">
          <Loader2 className="w-4 h-4 animate-spin shrink-0" />
          <span>
            {title} · STEP {activeIndex + 1}/{stages.length}
          </span>
          <span className="px-2 py-0.5 bg-[var(--yellow)] border border-[var(--ink)] tabular-nums">
            {elapsedSec}S ELAPSED
          </span>
        </div>

        <div className="flex items-center gap-3">
          <span className="font-mono text-xs font-extrabold tabular-nums">{percent}%</span>
          {onCancel && (
            <button
              type="button"
              onClick={onCancel}
              className="px-3 py-1 border-2 border-[var(--ink)] bg-[var(--paper)] hover:bg-[var(--vermilion)] font-mono text-xs font-extrabold uppercase inline-flex items-center gap-1 transition-colors"
            >
              <X className="w-3.5 h-3.5" />
              CANCEL
            </button>
          )}
        </div>
      </div>

      {/* Progress Track */}
      <div className="w-full h-3.5 border-2 border-[var(--ink)] bg-[var(--mint)]/40 overflow-hidden">
        <div
          className="h-full bg-[var(--ink)] transition-all duration-300"
          style={{ width: `${percent}%` }}
        />
      </div>

      <p className="font-mono text-xs font-medium">{activeStage.detail}</p>

      {/* Stage Step Pills */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2 pt-1">
        {stages.map((st, idx) => {
          const isDone = idx < activeIndex;
          const isCurrent = idx === activeIndex;
          return (
            <div
              key={st.id}
              className={`px-2.5 py-2 border-2 border-[var(--ink)] font-mono text-[11px] flex items-center gap-1.5 ${
                isDone
                  ? 'bg-[var(--lime)] text-[var(--ink)]'
                  : isCurrent
                    ? 'bg-[var(--yellow)] text-[var(--ink)] font-extrabold'
                    : 'bg-[var(--paper)] text-[var(--ink)]/55'
              }`}
            >
              {isDone ? (
                <Check className="w-3.5 h-3.5 shrink-0 stroke-[3]" />
              ) : isCurrent ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
              ) : (
                <span className="w-3.5 h-3.5 inline-flex items-center justify-center shrink-0">
                  ○
                </span>
              )}
              <span className="truncate uppercase">{st.label}</span>
            </div>
          );
        })}
      </div>
    </div>
  );
}
