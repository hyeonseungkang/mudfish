import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { setTimeout as delay } from 'node:timers/promises';
import test from 'node:test';
import Mudfish, { Mudfish as NamedMudfish, STATUS_URL, NODES_URL } from '../dist/index.js';

const html = await readFile(new URL('./fixtures/status.html', import.meta.url), 'utf8');
const nodes = JSON.parse(await readFile(new URL('./fixtures/nodes.json', import.meta.url), 'utf8'));

function client(overrides = {}) {
  return new Mudfish({
    fetch: async (url) => new Response(url === STATUS_URL ? html : JSON.stringify(nodes)),
    ...overrides,
  });
}

test('public named and default exports agree', () => assert.equal(Mudfish, NamedMudfish));

test('reads status HTML and joins addresses by sid rather than array order', async () => {
  const calls = [];
  const mudfish = client({ fetch: async (url, options) => {
    calls.push({ url, options });
    return new Response(url === STATUS_URL ? html : JSON.stringify(nodes));
  } });
  const servers = await mudfish.getServers();
  assert.equal(servers.length, 5);
  assert.deepEqual(servers.find((s) => s.sid === 20), {
    sid: 20, name: 'KR Asia (Seoul - Alpha & Co)', country: 'KR',
    steal: 1, wait: 2, nic: 0, traffic: 1234.5, congestion: 2,
    ip: '192.0.2.20', hostname: 'kr-00020.example.com', privateIp: '10.0.20.1',
    commercial: true, premium: true,
  });
  assert.equal(servers.find((s) => s.sid === 10).commercial, false);
  assert.equal(servers.find((s) => s.sid === 50).ip, null);
  assert.equal(servers.find((s) => s.sid === 40).congestion, null);
  assert.deepEqual(calls.map((call) => call.url).sort(), [STATUS_URL, NODES_URL].sort());
  assert.ok(calls.every((call) => Object.keys(call.options).join() === 'signal'));
});

test('combines country, name search and object priorities before limiting', async () => {
  const mudfish = client();
  assert.deepEqual((await mudfish.getServers({
    country: ['kr', 'JP'], search: 'ASIA', filter: { congestion: 'desc' }, limit: 2,
  })).map((s) => s.sid), [10, 30]);
  assert.deepEqual((await mudfish.getServers({ country: 'kr', search: 'seoul', filter: { congestion: 'asc' } })).map((s) => s.sid), [50, 20]);
  assert.deepEqual(await mudfish.getServers({ country: 'DE' }), []);
  assert.deepEqual(await mudfish.getServers({ limit: 0 }), []);
});

test('applies each filter direction in insertion order and resolves full ties by sid', async () => {
  const mudfish = client();
  const filter = { steal: 'asc', congestion: 'desc' };
  assert.deepEqual((await mudfish.getServers({ filter })).map((s) => s.sid), [10, 30, 50, 20, 40]);
  assert.deepEqual((await mudfish.getServers({ filter: { congestion: 'desc', steal: 'asc' } })).map((s) => s.sid), [10, 30, 20, 50, 40]);
  assert.deepEqual((await mudfish.getServers({ filter: { steal: 'asc', wait: 'asc' } })).map((s) => s.sid), [10, 30, 50, 20, 40]);
  assert.deepEqual(filter, { steal: 'asc', congestion: 'desc' });
});

test('object filters keep unknown values last and take precedence over legacy sort options', async () => {
  const mudfish = client();
  assert.deepEqual((await mudfish.getServers({ filter: { congestion: 'asc' } })).map((s) => s.sid), [50, 20, 30, 10, 40]);
  assert.deepEqual((await mudfish.getServers({ filter: { congestion: 'desc' }, sortBy: 'sid', order: 'asc' })).map((s) => s.sid), [10, 30, 20, 50, 40]);
  assert.deepEqual((await mudfish.getServers({ filter: { name: 'desc' } })).map((s) => s.name),
    (await mudfish.getServers({ sortBy: 'name', order: 'desc' })).map((s) => s.name));
  assert.deepEqual(await mudfish.getServers({ filter: {} }), await mudfish.getServers());
});

test('sorts numerically, keeps unknown values last in both directions, supports comparator', async () => {
  const mudfish = client();
  assert.deepEqual((await mudfish.getServers({ sortBy: 'congestion' })).map((s) => s.sid), [50, 20, 30, 10, 40]);
  assert.deepEqual((await mudfish.getServers({ sortBy: 'congestion', order: 'desc' })).map((s) => s.sid), [10, 30, 20, 50, 40]);
  assert.deepEqual((await mudfish.getServers({ sortBy: (a, b) => b.sid - a.sid })).map((s) => s.sid), [50, 40, 30, 20, 10]);
});

test('finds a single server or returns null', async () => {
  assert.equal((await client().getServer(10)).ip, '192.0.2.10');
  assert.equal(await client().getServer(999), null);
  await assert.rejects(client().getServer('10'), /sid/);
});

test('best server combines filters and weights, excluding missing metrics and addresses', async () => {
  const mudfish = client();
  assert.equal((await mudfish.getBestServer()).sid, 30);
  assert.equal((await mudfish.getBestServer({ country: 'KR' })).sid, 30);
  assert.equal((await mudfish.getBestServer({ weights: { congestion: 10 } })).sid, 20);
  assert.equal((await mudfish.getBestServer({ weights: { congestion: 0, traffic: 1 } })).sid, 10);
  assert.equal((await mudfish.getBestServer({ search: 'Tokyo' })).sid, 10);
  assert.equal(await mudfish.getBestServer({ country: 'US' }), null);
  assert.equal(await mudfish.getBestServer({ search: 'Unmatched' }), null);
  assert.equal(await mudfish.getBestServer({ country: 'DE' }), null);
});

test('best server honors object priorities before weights and excludes ineligible servers', async () => {
  const mudfish = client();
  assert.equal((await mudfish.getBestServer({ filter: { congestion: 'asc' } })).sid, 20);
  assert.equal((await mudfish.getBestServer({ filter: { congestion: 'desc' } })).sid, 10);
  assert.equal((await mudfish.getBestServer({ country: 'KR', filter: { congestion: 'desc' } })).sid, 30);
  assert.equal((await mudfish.getBestServer({ filter: { steal: 'asc', traffic: 'desc' } })).sid, 30);
  assert.equal((await mudfish.getBestServer({ filter: { steal: 'asc' } })).sid, 30);
  assert.equal((await mudfish.getBestServer({ filter: {}, weights: { congestion: 10 } })).sid, 20);
});

test('breaks best-score ties by sid, regardless of name sorting', async () => {
  const mudfish = client({ fetch: async (url) => new Response(url === STATUS_URL
    ? html.replace('<td>4</td>', '<td>3</td>') : JSON.stringify(nodes)) });
  assert.equal((await mudfish.getBestServer()).sid, 10);
});

test('re-fetches each snapshot and isolates returned objects', async () => {
  const mudfish = client();
  const first = await mudfish.getServers();
  first[0].name = 'changed';
  assert.notEqual((await mudfish.getServers())[0].name, 'changed');
});

test('validates filter and sort options', async () => {
  for (const options of [
    { country: 'Korea' }, { country: null }, { search: 5 }, { filter: true },
    { filter: () => true }, { filter: null }, { filter: [] }, { filter: new Date() },
    { filter: { congestion: 'up' } }, { filter: { traffic: 'ASC' } },
    { filter: { congestion: 1 } }, { filter: { unknown: 'asc' } },
    { sortBy: 'unknown' }, { order: 'down' }, { limit: -1 }, { limit: 1.5 },
  ]) await assert.rejects(client().getServers(options), TypeError);
});

test('best server rejects callback filters and invalid object entries', async () => {
  for (const filter of [() => true, null, [], { unknown: 'asc' }, { traffic: 'down' }]) {
    await assert.rejects(client().getBestServer({ filter }), TypeError);
  }
});

test('rejects unknown, negative, non-finite, and all-zero weights', async () => {
  for (const weights of [
    { latency: 1 }, { congestion: -1 }, { congestion: NaN }, { congestion: Infinity },
    { congestion: '1' }, [], null, { congestion: 0, steal: 0, wait: 0, nic: 0, traffic: 0 },
  ]) await assert.rejects(client().getBestServer({ weights }), TypeError);
});

test('rejects HTTP errors and cancels the sibling request', async () => {
  let signal;
  const mudfish = client({ fetch: async (url, options) => {
    signal = options.signal;
    return url === STATUS_URL ? new Response('unavailable', { status: 503 }) : new Response(JSON.stringify(nodes));
  } });
  await assert.rejects(mudfish.getServers(), /HTTP 503/);
  assert.equal(signal.aborted, true);
});

test('propagates network failures', async () => {
  await assert.rejects(client({ fetch: async () => { throw new Error('offline'); } }).getServers(), /offline/);
});

test('rejects unexpected HTML and invalid API data instead of silently returning an empty list', async () => {
  for (const [statusHtml, payload, pattern] of [
    ['<html>Login</html>', nodes, /server table/],
    [html.replace('data-sid="20"', 'data-sid="bad"'), nodes, /malformed server row/],
    [html, { status: 403, staticnodes: [] }, /nodes response/],
    [html, { status: 200 }, /nodes response/],
    [html, { status: 200, staticnodes: [null] }, /invalid or duplicate sid/],
    [html, { status: 200, staticnodes: [{ sid: 1 }, { sid: 1 }] }, /duplicate sid/],
  ]) {
    const mudfish = client({ fetch: async (url) => new Response(url === STATUS_URL ? statusHtml : JSON.stringify(payload)) });
    await assert.rejects(mudfish.getServers(), pattern);
  }
  const empty = client({ fetch: async (url) => new Response(url === STATUS_URL
    ? '<table id="staticnodes_table"><tbody></tbody></table>' : JSON.stringify(nodes)) });
  assert.deepEqual(await empty.getServers(), []);
});

test('propagates malformed JSON', async () => {
  await assert.rejects(client({ fetch: async (url) => new Response(url === STATUS_URL ? html : '{') }).getServers(), SyntaxError);
});

test('honors pre-aborted signals without making any requests', async () => {
  let calls = 0;
  const mudfish = client({ fetch: async () => { calls++; } });
  await assert.rejects(mudfish.getServers({ signal: AbortSignal.abort() }), { name: 'AbortError' });
  assert.equal(calls, 0);
});

test('supports cancellation and timeouts while a response body is pending', async () => {
  const hangingFetch = async (_, { signal }) => ({
    ok: true,
    text: () => new Promise((_, reject) => {
      signal.throwIfAborted();
      signal.addEventListener('abort', () => reject(signal.reason), { once: true });
    }),
    json: () => new Promise((_, reject) => {
      signal.throwIfAborted();
      signal.addEventListener('abort', () => reject(signal.reason), { once: true });
    }),
  });
  const controller = new AbortController();
  const pending = client({ fetch: hangingFetch }).getServers({ signal: controller.signal });
  controller.abort();
  await assert.rejects(pending, { name: 'AbortError' });
  // Keep the test event loop alive: AbortSignal.timeout intentionally uses an unref'ed timer.
  await Promise.all([
    assert.rejects(client({ fetch: hangingFetch, timeoutMs: 10 }).getServers(), { name: 'TimeoutError' }),
    delay(30),
  ]);
});

test('validates constructor options', () => {
  for (const options of [{ fetch: null }, { timeoutMs: 0 }, { timeoutMs: -1 }, { timeoutMs: 1.5 }, { timeoutMs: Infinity }]) {
    assert.throws(() => client(options), TypeError);
  }
});
