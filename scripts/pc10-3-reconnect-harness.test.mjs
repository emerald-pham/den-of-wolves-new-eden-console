// 0.6.4 (#530, 0.6.3 lane 2 F10): the reconnect harness stamped each callable response after reading
// its body, so a slow body (a reload leaving an older resume in flight) was recorded later than it
// arrived, and a check that orders replies by time could take an older reply for a newer one. Each
// response is stamped when it is received.
import assert from 'node:assert/strict';
import test from 'node:test';
import { callableResponseRecorder } from './pc10-3-reconnect-harness.mjs';

const response = ({ url, status = 200, body, request }) => {
  let deliver;
  const bodyRead = new Promise(resolve => { deliver = resolve; });
  return { url: () => url, status: () => status, request: () => request, json: () => bodyRead.then(() => body), deliver };
};

test('a callable response is stamped when it arrives, not when its body has been read', async () => {
  let clock = 1_000;
  const request = {};
  const recorder = callableResponseRecorder({ backendPorts: new Set(['5001']), requestSentAt: new WeakMap([[request, 900]]),
    now: () => clock });
  const older = response({ url: 'http://127.0.0.1:5001/demo/us-central1/resumeSession', status: 429, request,
    body: { error: { status: 'RESOURCE_EXHAUSTED', message: 'Too many resumes' } } });
  const recording = recorder.onResponse(older);
  clock = 4_000; // the body is read three seconds later
  older.deliver();
  await recording;
  assert.deepEqual(recorder.responses, [{ name: 'resumeSession', at: 1_000, httpStatus: 429,
    error: { status: 'RESOURCE_EXHAUSTED', message: 'Too many resumes' }, sentAt: 900 }]);
});

test('responses from hosts other than the backend are not recorded', async () => {
  const recorder = callableResponseRecorder({ backendPorts: new Set(['5001']), requestSentAt: new WeakMap(), now: () => 1 });
  const other = response({ url: 'http://127.0.0.1:5173/src/main.tsx', request: {} });
  other.deliver();
  await recorder.onResponse(other);
  assert.deepEqual(recorder.responses, []);
});
