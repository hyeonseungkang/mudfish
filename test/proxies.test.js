import assert from 'node:assert/strict';
import http from 'node:http';
import https from 'node:https';
import net from 'node:net';
import { once } from 'node:events';
import test from 'node:test';
import { HttpProxyAgent } from 'http-proxy-agent';
import { HttpsProxyAgent } from 'https-proxy-agent';
import { SocksProxyAgent } from 'socks-proxy-agent';
import Mudfish from '../dist/index.js';

const credentials = { username: 'user@한글/%', password: 'p:@ss/%?#' };
const server = { ip: '192.0.2.1', hostname: 'node.example.com' };
const client = () => new Mudfish(credentials);

async function listen(t, proxy) {
  const sockets = new Set();
  proxy.on('connection', (socket) => {
    sockets.add(socket);
    socket.on('close', () => sockets.delete(socket));
  });
  proxy.listen(0, '127.0.0.1');
  await once(proxy, 'listening');
  t.after(() => new Promise((resolve) => {
    for (const socket of sockets) socket.destroy();
    proxy.close(resolve);
  }));
  return proxy.address().port;
}

function request(transport, url, agent) {
  return new Promise((resolve, reject) => {
    const req = transport.get(url, { agent }, (res) => {
      let body = '';
      res.setEncoding('utf8');
      res.on('data', (chunk) => { body += chunk; });
      res.on('error', reject);
      res.on('end', () => resolve({ status: res.statusCode, body }));
    });
    req.on('error', reject);
    req.setTimeout(2000, () => req.destroy(new Error('Test request timeout')));
  });
}

test('constructs the three agent classes using public ports and encoded credentials', () => {
  const mudfish = client();
  const httpAgent = mudfish.createHttpProxyAgent(server);
  const httpsAgent = mudfish.createHttpsProxyAgent(server);
  const socksAgent = mudfish.createSocksProxyAgent(server);
  try {
    assert.ok(httpAgent instanceof HttpProxyAgent);
    assert.ok(httpsAgent instanceof HttpsProxyAgent);
    assert.ok(socksAgent instanceof SocksProxyAgent);
    for (const agent of [httpAgent, httpsAgent]) {
      assert.equal(agent.proxy.hostname, server.hostname);
      assert.equal(agent.proxy.protocol, 'http:');
      assert.equal(agent.proxy.port, '18080');
      assert.equal(decodeURIComponent(agent.proxy.username), credentials.username);
      assert.equal(decodeURIComponent(agent.proxy.password), credentials.password);
    }
    assert.equal(socksAgent.proxy.port, 18081);
    assert.equal(socksAgent.proxy.type, 5);
    assert.equal(socksAgent.shouldLookup, false);
    assert.equal(socksAgent.proxy.userId, credentials.username);
    assert.equal(socksAgent.proxy.password, credentials.password);
  } finally {
    for (const agent of [httpAgent, httpsAgent, socksAgent]) agent.destroy();
  }
});

test('supports TLS proxy transport, custom port and underlying agent options', () => {
  const pair = client().createProxyAgents(server, { protocol: 'https', agentOptions: { keepAlive: true } });
  try {
    for (const agent of [pair.httpAgent, pair.httpsAgent]) {
      assert.equal(agent.proxy.protocol, 'https:');
      assert.equal(agent.proxy.port, '18082');
      assert.equal(agent.keepAlive, true);
    }
    assert.equal(pair.proxy, false);
  } finally { pair.httpAgent.destroy(); pair.httpsAgent.destroy(); }
  const socks = client().createSocksProxyAgent({ ip: '127.0.0.1' }, { protocol: 'socks5', port: 5555 });
  assert.equal(socks.proxy.host, '127.0.0.1');
  assert.equal(socks.proxy.port, 5555);
  assert.equal(socks.shouldLookup, true);
  socks.destroy();
});

test('Axios SOCKS options share one agent and disable Axios proxy discovery', () => {
  const pair = client().createProxyAgents(server, { protocol: 'socks5h' });
  assert.ok(pair.httpAgent instanceof SocksProxyAgent);
  assert.equal(pair.httpAgent, pair.httpsAgent);
  assert.equal(pair.proxy, false);
  pair.httpAgent.destroy();
});

test('proxyUrl starts null, is read-only, and stays out of instance serialization', () => {
  const mudfish = client();
  assert.equal(mudfish.proxyUrl, null);
  const agent = mudfish.createHttpProxyAgent(server);
  try {
    assert.throws(() => { mudfish.proxyUrl = 'replacement'; }, TypeError);
    assert.deepEqual(JSON.parse(JSON.stringify(mudfish)), {});
  } finally { agent.destroy(); }
});

test('proxyUrl follows each single-agent factory with encoded credentials and explicit port', () => {
  const mudfish = client();
  const auth = `${encodeURIComponent(credentials.username)}:${encodeURIComponent(credentials.password)}`;
  for (const [method, options, expected] of [
    ['createHttpProxyAgent', {}, `http://${auth}@node.example.com:18080`],
    ['createHttpsProxyAgent', {}, `http://${auth}@node.example.com:18080`],
    ['createHttpsProxyAgent', { protocol: 'https' }, `https://${auth}@node.example.com:18082`],
    ['createSocksProxyAgent', {}, `socks5h://${auth}@node.example.com:18081`],
    ['createSocksProxyAgent', { protocol: 'socks5', port: 5555 }, `socks5://${auth}@node.example.com:5555`],
    ['createHttpProxyAgent', { port: 80 }, `http://${auth}@node.example.com:80`],
    ['createHttpsProxyAgent', { protocol: 'https', port: 443 }, `https://${auth}@node.example.com:443`],
  ]) {
    const agent = mudfish[method](server, options);
    try { assert.equal(mudfish.proxyUrl, expected); } finally { agent.destroy(); }
  }
});

test('proxyUrl updates for HTTP and SOCKS agent pairs without changing their return shape', () => {
  const mudfish = new Mudfish({ username: 'user', password: 'pass' });
  for (const [protocol, port] of [['http', 18080], ['https', 18082], ['socks5', 18081], ['socks5h', 18081]]) {
    const pair = mudfish.createProxyAgents({ ip: '192.0.2.1' }, { protocol });
    try {
      assert.equal(mudfish.proxyUrl, `${protocol}://user:pass@192.0.2.1:${port}`);
      assert.deepEqual(Object.keys(pair), ['httpAgent', 'httpsAgent', 'proxy']);
    } finally {
      for (const agent of new Set([pair.httpAgent, pair.httpsAgent])) agent.destroy();
    }
  }
});

test('proxyUrl preserves the previous successful value on failure and brackets IPv6 addresses', () => {
  const mudfish = new Mudfish({ username: 'user', password: 'pass' });
  assert.throws(() => mudfish.createHttpProxyAgent(null), /hostname or ip/);
  assert.equal(mudfish.proxyUrl, null);
  const agent = mudfish.createHttpProxyAgent({ ip: '::1' }, { port: 8080 });
  try {
    assert.equal(mudfish.proxyUrl, 'http://user:pass@[::1]:8080');
    for (const method of ['createHttpProxyAgent', 'createHttpsProxyAgent', 'createSocksProxyAgent', 'createProxyAgents']) {
      assert.throws(() => mudfish[method](server, { port: -1 }), /port/);
      assert.equal(mudfish.proxyUrl, 'http://user:pass@[::1]:8080');
    }
  } finally { agent.destroy(); }
});

test('environment credentials work and explicit constructor values take precedence', (t) => {
  const previous = { username: process.env.MUDFISH_USERNAME, password: process.env.MUDFISH_PASSWORD };
  t.after(() => {
    for (const [key, value] of Object.entries({ MUDFISH_USERNAME: previous.username, MUDFISH_PASSWORD: previous.password })) {
      if (value === undefined) delete process.env[key]; else process.env[key] = value;
    }
  });
  process.env.MUDFISH_USERNAME = 'environment-user';
  process.env.MUDFISH_PASSWORD = 'environment-password';
  const envClient = new Mudfish();
  const envAgent = envClient.createHttpProxyAgent(server);
  const explicitAgent = client().createHttpProxyAgent(server);
  assert.equal(envAgent.proxy.username, 'environment-user');
  assert.equal(envClient.proxyUrl, 'http://environment-user:environment-password@node.example.com:18080');
  assert.equal(decodeURIComponent(explicitAgent.proxy.username), credentials.username);
  envAgent.destroy(); explicitAgent.destroy();
});

test('credentials are only required for agent creation, with values absent from errors and client inspection', async () => {
  const mudfish = new Mudfish({ username: null, password: null });
  assert.deepEqual(JSON.parse(JSON.stringify(client())), {});
  for (const method of ['createHttpProxyAgent', 'createHttpsProxyAgent', 'createSocksProxyAgent', 'createProxyAgents']) {
    assert.throws(() => mudfish[method](server), /credentials are required/);
  }
});

test('rejects invalid destinations, ports and unsupported proxy protocols', () => {
  const mudfish = client();
  for (const host of [null, {}, { ip: 'evil.com/path' }, { hostname: 'user@evil.com' }, { ip: 'host:8080' }]) {
    assert.throws(() => mudfish.createHttpProxyAgent(host), /hostname or ip/);
  }
  for (const port of [0, -1, 65536, '8080', 1.5]) {
    assert.throws(() => mudfish.createHttpProxyAgent(server, { port }), /port/);
  }
  assert.throws(() => mudfish.createHttpProxyAgent(server, { protocol: 'socks5' }), /protocol/);
  assert.throws(() => mudfish.createSocksProxyAgent(server, { protocol: 'socks4' }), /protocol/);
  assert.throws(() => mudfish.createProxyAgents(server, { protocol: 'ftp' }), /protocol/);
});

test('supports IPv6 addresses in HTTP proxy URLs', () => {
  const agent = client().createHttpProxyAgent({ ip: '::1' });
  assert.equal(agent.proxy.hostname, '[::1]');
  assert.equal(agent.proxy.port, '18080');
  agent.destroy();
});

test('HTTP agent sends absolute request targets and correctly decoded Basic proxy authentication', async (t) => {
  const proxy = http.createServer((req, res) => res.end(JSON.stringify({ url: req.url, auth: req.headers['proxy-authorization'] })));
  const port = await listen(t, proxy);
  const agent = client().createHttpProxyAgent({ ip: '127.0.0.1' }, { port });
  t.after(() => agent.destroy());
  const result = await request(http, 'http://target.example/path?foo=bar', agent);
  assert.equal(result.status, 200);
  assert.deepEqual(JSON.parse(result.body), {
    url: 'http://target.example/path?foo=bar',
    auth: `Basic ${Buffer.from(`${credentials.username}:${credentials.password}`).toString('base64')}`,
  });
});

test('HTTPS agent uses CONNECT and carries proxy authentication on the CONNECT request', async (t) => {
  let observed;
  const proxy = http.createServer();
  proxy.on('connect', (req, socket) => {
    observed = { url: req.url, auth: req.headers['proxy-authorization'] };
    socket.end('HTTP/1.1 407 Proxy Authentication Required\r\nContent-Length: 0\r\n\r\n');
  });
  const port = await listen(t, proxy);
  const agent = client().createHttpsProxyAgent({ ip: '127.0.0.1' }, { port });
  t.after(() => agent.destroy());
  const result = await request(https, 'https://target.example/path', agent);
  assert.equal(result.status, 407);
  assert.deepEqual(observed, {
    url: 'target.example:443',
    auth: `Basic ${Buffer.from(`${credentials.username}:${credentials.password}`).toString('base64')}`,
  });
});

test('SOCKS5 agent authenticates and sends destination DNS to the proxy on the wire', async (t) => {
  const observed = {};
  const proxy = net.createServer((socket) => {
    let pending = Buffer.alloc(0);
    let stage = 0;
    socket.on('data', (data) => {
      pending = Buffer.concat([pending, data]);
      while (true) {
        if (stage === 0) {
          if (pending.length < 2 || pending.length < pending[1] + 2) return;
          observed.version = pending[0];
          observed.methods = [...pending.subarray(2, 2 + pending[1])];
          pending = pending.subarray(2 + pending[1]);
          socket.write(Buffer.from([5, 2]));
          stage = 1;
        } else if (stage === 1) {
          if (pending.length < 2 || pending.length < 3 + pending[1]) return;
          const userLength = pending[1];
          const passLength = pending[2 + userLength];
          const length = 3 + userLength + passLength;
          if (pending.length < length) return;
          observed.username = pending.subarray(2, 2 + userLength).toString();
          observed.password = pending.subarray(3 + userLength, length).toString();
          pending = pending.subarray(length);
          socket.write(Buffer.from([1, 0]));
          stage = 2;
        } else if (stage === 2) {
          if (pending.length < 5 || pending.length < 7 + pending[4]) return;
          observed.addressType = pending[3];
          observed.host = pending.subarray(5, 5 + pending[4]).toString();
          observed.port = pending.readUInt16BE(5 + pending[4]);
          pending = pending.subarray(7 + pending[4]);
          socket.write(Buffer.from([5, 0, 0, 1, 127, 0, 0, 1, 0, 80]));
          stage = 3;
        } else {
          if (!pending.includes('\r\n\r\n')) return;
          observed.request = pending.toString();
          socket.end('HTTP/1.1 200 OK\r\nContent-Length: 2\r\nConnection: close\r\n\r\nOK');
          return;
        }
      }
    });
  });
  const port = await listen(t, proxy);
  const agent = client().createSocksProxyAgent({ ip: '127.0.0.1' }, { port });
  t.after(() => agent.destroy());
  assert.deepEqual(await request(http, 'http://target.example/path', agent), { status: 200, body: 'OK' });
  assert.equal(observed.version, 5);
  assert.ok(observed.methods.includes(2));
  assert.equal(observed.username, credentials.username);
  assert.equal(observed.password, credentials.password);
  assert.equal(observed.addressType, 3);
  assert.equal(observed.host, 'target.example');
  assert.equal(observed.port, 80);
  assert.match(observed.request, /^GET \/path HTTP\/1.1/);
});
