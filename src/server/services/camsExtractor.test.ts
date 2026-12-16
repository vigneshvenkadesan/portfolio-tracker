import assert from 'node:assert/strict';
import test from 'node:test';
import {
  callWithModelFailover,
  formatGeminiError,
  isAbortOrTimeoutError,
} from './camsExtractor.ts';

test('isAbortOrTimeoutError detects DOMException AbortError whose message lacks "AbortError"', () => {
  const domAbort = new DOMException('This operation was aborted', 'AbortError');
  assert.equal(isAbortOrTimeoutError(domAbort), true);

  const errAbort = Object.assign(new Error('This operation was aborted'), {
    name: 'AbortError',
    code: 20,
  });
  assert.equal(isAbortOrTimeoutError(errAbort), true);
  assert.equal(isAbortOrTimeoutError(new Error('Invalid schema JSON')), false);

  const formatted = formatGeminiError(domAbort);
  assert.match(formatted.message, /timed out/i);
});

test('callWithModelFailover fails over to gemini-3.5-flash-lite when primary throws AbortError', async () => {
  const triedModels: string[] = [];

  const out = await callWithModelFailover(
    'gemini-4-hydrogen',
    async (activeModel) => {
      triedModels.push(activeModel);
      if (activeModel === 'gemini-4-hydrogen') {
        throw Object.assign(new Error('This operation was aborted'), {
          name: 'AbortError',
          code: 20,
        });
      }
      return { ok: true };
    },
    5000
  );

  assert.deepEqual(triedModels, ['gemini-4-hydrogen', 'gemini-3.5-flash-lite']);
  assert.equal(out.modelUsed, 'gemini-3.5-flash-lite');
  assert.deepEqual(out.result, { ok: true });
});
