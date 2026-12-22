import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseRecordLine } from '../src/trace-line.ts';

const base = { v: 1, sessionId: 's', at: '2026-10-02T10:00:00.000Z', tool: 'bash', durationMs: 100, argChars: 1, resultChars: 1, isError: false };
const line = (over: Record<string, unknown> = {}): string => JSON.stringify({ ...base, ...over });

test('parseRecordLine accepts a v1 record with an optional finite turn', () => {
  assert.equal(parseRecordLine(line())!.tool, 'bash');
  assert.equal(parseRecordLine(line({ turn: 2 }))!.turn, 2);
});

test('parseRecordLine rejects negative or non-finite character counts and turns', () => {
  assert.equal(parseRecordLine(line({ argChars: -1 })), null);
  assert.equal(parseRecordLine(line({ resultChars: -1 })), null);
  assert.equal(parseRecordLine(line({ turn: -1 })), null);
  assert.equal(parseRecordLine(line({ turn: null })), null);
  assert.equal(parseRecordLine(line().replace('"argChars":1', '"argChars":1e999')), null);
});
