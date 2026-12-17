import assert from 'node:assert/strict';
import test from 'node:test';
import {
  CAMS_EXTRACTION_STAGES,
  classifyRequestError,
  combineAbortSignals,
  computeStageProgress,
  SPINNER_DELAY_THRESHOLD_MS,
} from './loadingHelpers.ts';

test('spinner delay threshold is enforced at 300ms to prevent flash on fast actions', () => {
  assert.equal(SPINNER_DELAY_THRESHOLD_MS, 300);
});

test('combineAbortSignals aborts cleanly when user cancels or timeout fires and cleans listeners', () => {
  const userCtrl = new AbortController();
  const timeoutCtrl = new AbortController();
  const { signal, cleanup } = combineAbortSignals(userCtrl.signal, timeoutCtrl.signal);
  assert.ok(signal);
  assert.equal(signal.aborted, false);

  userCtrl.abort(new DOMException('User cancelled', 'AbortError'));
  assert.equal(signal.aborted, true);
  cleanup();

  // Already-aborted input immediately returns aborted signal
  const preAborted = new AbortController();
  preAborted.abort();
  const second = combineAbortSignals(preAborted.signal, new AbortController().signal);
  assert.equal(second.signal?.aborted, true);
  second.cleanup();
});

test('computeStageProgress advances deterministically through multi-step extraction stages', () => {
  const s1 = computeStageProgress(CAMS_EXTRACTION_STAGES, 100);
  assert.equal(s1.activeIndex, 0);
  assert.ok(s1.percent > 0 && s1.percent <= 25);

  const s2 = computeStageProgress(CAMS_EXTRACTION_STAGES, 3000);
  assert.equal(s2.activeIndex, 1);

  const s3 = computeStageProgress(CAMS_EXTRACTION_STAGES, 8000);
  assert.equal(s3.activeIndex, 2);

  const s4 = computeStageProgress(CAMS_EXTRACTION_STAGES, 20000);
  assert.equal(s4.activeIndex, 3);
  assert.ok(s4.percent <= 92);

  const done = computeStageProgress(CAMS_EXTRACTION_STAGES, 22000, true);
  assert.equal(done.percent, 100);
});

test('classifyRequestError distinguishes user cancel, timeout, network, and server errors', () => {
  const cancelRes = classifyRequestError(new DOMException('Aborted', 'AbortError'), {
    userCancelled: true,
  });
  assert.equal(cancelRes.kind, 'CANCELLED');
  assert.match(cancelRes.message, /cancelled/i);

  const timeoutRes = classifyRequestError(new DOMException('This operation was aborted', 'AbortError'), {
    userCancelled: false,
    timeoutLabel: 'Extraction timed out.',
  });
  assert.equal(timeoutRes.kind, 'TIMEOUT');
  assert.equal(timeoutRes.message, 'Extraction timed out.');
  assert.equal(timeoutRes.retryable, true);

  const netRes = classifyRequestError(new TypeError('Failed to fetch'));
  assert.equal(netRes.kind, 'NETWORK');
  assert.equal(netRes.retryable, true);

  const serverRes = classifyRequestError(new Error('Invalid PDF password'));
  assert.equal(serverRes.kind, 'SERVER');
  assert.equal(serverRes.message, 'Invalid PDF password');
});
