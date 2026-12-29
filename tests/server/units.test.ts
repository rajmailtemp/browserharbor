import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { loadConfig } from '../../src/server/config.ts';
import { InputQueue } from '../../src/server/providers/local/inputQueue.ts';
import { isAllowedLocation, normalizeUrl } from '../../src/server/providers/local/urlPolicy.ts';
import { applyEvent, emptyState, HISTORY_LIMIT, type NetworkEntry } from '../../src/shared/protocol.ts';
import { until } from '../helpers.ts';

test('addresses are completed the way people type them', () => {
  const cases: Record<string, string | null> = {
    'example.com': 'https://example.com/', 'localhost:3000/a': 'http://localhost:3000/a', '127.0.0.1:80': 'http://127.0.0.1/',
    'http://a.test': 'http://a.test/', ' HTTPS://A.test ': 'https://a.test/', '': 'about:blank', 'about:blank': 'about:blank', 'example.com:8080/x': 'https://example.com:8080/x',
  };
  for (const [input, expected] of Object.entries(cases)) assert.equal(normalizeUrl(input), expected, input);
});

test('addresses that could read this computer are refused', () => {
  for (const input of ['file:///etc/passwd', 'FILE:///c:/', ' file:/etc', 'chrome://settings', 'about:config', 'data:text/html,x', 'javascript:alert(1)', 'view-source:file:///etc', 'blob:http://a/b', 'ftp://a.test', 'resource://gre/', 'edge://version']) assert.equal(normalizeUrl(input), null, input);
  for (const url of ['file:///etc/passwd', 'chrome://version', 'data:text/html,x', 'about:config', 'blob:null/1', 'view-source:http://a']) assert.equal(isAllowedLocation(url), false, url);
  for (const url of ['http://a/', 'https://a/', 'about:blank', '', 'chrome-error://chromewebdata/']) assert.equal(isAllowedLocation(url), true, url);
});

test('input runs in order, newest move wins, and a stuck step does not block for ever', async () => {
  const done: string[] = [];
  let dropped = 0;
  const queue = new InputQueue(() => dropped++, 4, 50);
  const step = (name: string) => async () => { done.push(name); };
  queue.push(() => new Promise(() => done.push('stuck')));
  queue.push(step('move 1'), 'move');
  queue.push(step('move 2'), 'move');
  queue.push(step('click'));
  queue.push(async () => { done.push('fails'); throw new Error('page closed'); });
  queue.push(step('move 3'), 'move');
  queue.push(step('too many'));
  await until('the queue to finish', () => done.length === 5);
  assert.deepEqual(done, ['stuck', 'move 2', 'click', 'fails', 'move 3']);
  assert.equal(dropped, 1);
});

test('history replaces entries with the same number and stays limited', () => {
  let state = emptyState();
  const entry = (id: number, status: number | null): NetworkEntry => ({ id, status, method: 'GET', url: 'http://a/', kind: 'fetch', state: status ? 'done' : 'pending', durationMs: null, time: 0 });
  state = applyEvent(state, { type: 'network', entry: entry(1, null) });
  state = applyEvent(state, { type: 'network', entry: entry(1, 200) });
  assert.deepEqual(state.network.map((item) => item.status), [200]);
  for (let id = 2; id <= HISTORY_LIMIT + 50; id++) state = applyEvent(state, { type: 'network', entry: entry(id, 200) });
  assert.equal(state.network.length, HISTORY_LIMIT);
  assert.equal(state.network.at(-1)?.id, HISTORY_LIMIT + 50);
});

test('wrong settings stop the start with a clear message', () => {
  const home = mkdtempSync(path.join(tmpdir(), 'bh-config-'));
  assert.equal(loadConfig({ BROWSERHARBOR_HOME: home }).maxSessions, 4);
  writeFileSync(path.join(home, 'config.json'), '{"maxSessions": 0}');
  assert.throws(() => loadConfig({ BROWSERHARBOR_HOME: home }), /config\.json has a wrong setting[\s\S]*maxSessions/);
  writeFileSync(path.join(home, 'config.json'), '{"host": "0.0.0.0"}');
  assert.throws(() => loadConfig({ BROWSERHARBOR_HOME: home }), /host/);
  writeFileSync(path.join(home, 'config.json'), '{');
  assert.throws(() => loadConfig({ BROWSERHARBOR_HOME: home }), /not valid JSON/);
});
