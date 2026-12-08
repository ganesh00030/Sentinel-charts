import test from 'node:test';
import assert from 'node:assert/strict';
import {
  extractJsonPayload,
  formatGeminiErrorResponse,
  parseGeminiErrorDetails,
  resolveGeminiModelChain,
  runWithModelFallbackAndRetry,
} from '../routes/aiRoutes.ts';

test('parseGeminiErrorDetails extracts structured code, status, and message from JSON SDK errors', () => {
  const err = new Error(
    '{"error":{"code":400,"message":"User location is not supported for the API use.","status":"FAILED_PRECONDITION"}}'
  );
  const parsed = parseGeminiErrorDetails(err);
  assert.equal(parsed.httpCode, 400);
  assert.equal(parsed.status, 'FAILED_PRECONDITION');
  assert.equal(parsed.message, 'User location is not supported for the API use.');
});

test('formatGeminiErrorResponse maps location-unsupported and high-demand errors cleanly', () => {
  const locErr = formatGeminiErrorResponse(
    new Error(
      '{"error":{"code":400,"message":"User location is not supported for the API use.","status":"FAILED_PRECONDITION"}}'
    )
  );
  assert.equal(locErr.httpStatus, 400);
  assert.equal(locErr.code, 'LOCATION_NOT_SUPPORTED');
  assert.equal(locErr.retryable, false);
  assert.ok(!locErr.error.includes('{"error"'));
  assert.ok(locErr.error.includes('GEMINI_API_BASE_URL'));

  const busyErr = formatGeminiErrorResponse(
    new Error(
      '{"error":{"code":503,"message":"This model is currently experiencing high demand.","status":"UNAVAILABLE"}}'
    )
  );
  assert.equal(busyErr.httpStatus, 503);
  assert.equal(busyErr.code, 'MODEL_UNAVAILABLE');
  assert.equal(busyErr.retryable, true);
});

test('resolveGeminiModelChain rejects deprecated models and falls back to gemini-3.1-flash-lite', () => {
  assert.deepEqual(resolveGeminiModelChain(), ['gemini-4-hydrogen', 'gemini-3.1-flash-lite']);
  assert.deepEqual(resolveGeminiModelChain('gemini-1.5-flash'), [
    'gemini-4-hydrogen',
    'gemini-3.1-flash-lite',
  ]);
  assert.deepEqual(resolveGeminiModelChain('gemini-2.0-flash'), [
    'gemini-4-hydrogen',
    'gemini-3.1-flash-lite',
  ]);
});

test('runWithModelFallbackAndRetry retries transient 503 and falls back to secondary model cleanly', async () => {
  const calls: string[] = [];
  const res = await runWithModelFallbackAndRetry(
    ['gemini-4-hydrogen', 'gemini-3.1-flash-lite'],
    async (model) => {
      calls.push(model);
      if (model === 'gemini-4-hydrogen') {
        throw new Error(
          '{"error":{"code":503,"message":"This model is currently experiencing high demand.","status":"UNAVAILABLE"}}'
        );
      }
      return { ok: true };
    },
    { maxRetriesPerModel: 1, baseDelayMs: 1, sleepFn: async () => {} }
  );

  assert.equal(res.model, 'gemini-3.1-flash-lite');
  assert.deepEqual(res.data, { ok: true });
  // Retried gemini-4-hydrogen once, then fell back to gemini-3.1-flash-lite
  assert.deepEqual(calls, ['gemini-4-hydrogen', 'gemini-4-hydrogen', 'gemini-3.1-flash-lite']);
});

test('runWithModelFallbackAndRetry falls back on FAILED_PRECONDITION without pointless retries', async () => {
  const calls: string[] = [];
  const res = await runWithModelFallbackAndRetry(
    ['gemini-4-hydrogen', 'gemini-3.1-flash-lite'],
    async (model) => {
      calls.push(model);
      if (model === 'gemini-4-hydrogen') {
        throw new Error(
          '{"error":{"code":400,"message":"User location is not supported for the API use.","status":"FAILED_PRECONDITION"}}'
        );
      }
      return { analysis: 'ok' };
    },
    { maxRetriesPerModel: 2, baseDelayMs: 1, sleepFn: async () => {} }
  );

  assert.equal(res.model, 'gemini-3.1-flash-lite');
  assert.deepEqual(calls, ['gemini-4-hydrogen', 'gemini-3.1-flash-lite']);
});

test('extractJsonPayload strips markdown json fences safely', () => {
  assert.equal(extractJsonPayload('```json\n{"analysis":"bullish"}\n```'), '{"analysis":"bullish"}');
  assert.equal(extractJsonPayload('  {"bias":"Neutral"}  '), '{"bias":"Neutral"}');
});
