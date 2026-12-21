# mudfish

English | [한국어](https://github.com/hyeonseungkang/mudfish/blob/main/README_ko.md)

**This is an unofficial package, not the official Mudfish npm package.**

An ESM package for discovering Mudfish relay servers, selecting a server that meets
your criteria, and creating authenticated proxy agents for Node.js. Requires
Node.js 20.18.1 or later. TypeScript declarations are included, so no separate type
package is needed.

**이 패키지는 Mudfish(미꾸라지)의 공식 npm 패키지가 아닌 비공식 패키지입니다.**

미꾸라지 중계 서버를 조회하고, 조건에 맞는 서버를 선택하여 Node.js용 인증
프록시 Agent를 만드는 ESM 패키지입니다. Node.js 20.18.1 이상을 지원하며
TypeScript 타입 선언을 포함합니다. 전체 사용법은 [한국어 문서](https://github.com/hyeonseungkang/mudfish/blob/main/README_ko.md)를 참고하세요.

```sh
pnpm add mudfish
```

## Usage

Pass `username` and `password` as constructor parameters to set credentials.
Server discovery does not require authentication; credentials are checked only
when creating an agent.

```js
import Mudfish from 'mudfish';

const mudfish = new Mudfish({
  username: 'your-id',
  password: 'your-password',
});

const servers = await mudfish.getServers({
  country: ['KR', 'JP'],
  filter: { congestion: 'asc', traffic: 'desc' },
  limit: 5,
});

const best = await mudfish.getBestServer({
  country: 'KR',
  filter: { congestion: 'asc', steal: 'asc' },
  weights: { congestion: 3, steal: 1, wait: 1 },
});
if (!best) throw new Error('No matching server found.');

const agent = mudfish.createHttpsProxyAgent(best);
// Pass to Node.js https.get(url, { agent }), then call agent.destroy() when done
```

Alternatively, set the `MUDFISH_USERNAME` and `MUDFISH_PASSWORD` environment
variables and use `new Mudfish()`. Constructor values take precedence over
environment variables. See `.env.example` for an example. This package does not
load `.env` files automatically.

### Axios

Install Axios in your application. `createProxyAgents()` returns `httpAgent`,
`httpsAgent`, and `proxy: false`, which you can spread into request options.
`proxy: false` prevents Axios from applying its automatic proxy configuration
alongside the agents.

```js
import axios from 'axios';
import Mudfish from 'mudfish';

const mudfish = new Mudfish({
  username: 'your-id',
  password: 'your-password',
});
const server = await mudfish.getBestServer({ country: 'JP' });
if (!server) throw new Error('No matching server found.');

const agents = mudfish.createProxyAgents(server, { protocol: 'socks5h' });
try {
  const response = await axios.get('https://myip.mudfish.net', {
    ...agents,
    timeout: 15_000,
  });
  console.log(response.data);
} finally {
  // SOCKS returns the same agent for both properties; destroy it only once
  for (const agent of new Set([agents.httpAgent, agents.httpsAgent])) agent.destroy();
}
```

### Server discovery API

`Mudfish` is available as both a default and a named export. The constructor accepts
`{ username, password, timeoutMs = 15000, fetch = globalThis.fetch }`.
You can replace `fetch` for testing or custom request handling.

TypeScript users can also import types such as `Server`, `ServerQueryOptions`,
`BestServerOptions`, `ServerFilter`, and `ProxyOptions`.

```ts
import Mudfish, { type ServerQueryOptions } from 'mudfish';

const options: ServerQueryOptions = {
  country: 'KR',
  filter: { congestion: 'asc', traffic: 'desc' },
};
const servers = await new Mudfish().getServers(options);
```

Each query joins metrics from the [server status page](https://mudfish.net/server/status)
with addresses from the [official server API](https://mudfish.net/api/staticnodes)
by `sid`. Responses are not cached. `timeoutMs` covers both requests through
receipt of their response bodies. HTTP errors, JSON errors, and unexpected
response structures are thrown as exceptions.

| Method | Returns |
| --- | --- |
| `getServers(options?)` | An array of matching servers |
| `getServer(sid, { signal }?)` | The server with the numeric ID, or `null` |
| `getBestServer(options?)` | A server selected by sort priorities and weighted score, or `null` |

`getServers()` accepts the following options. Filtering is applied first, followed
by sorting and then the result limit.

| Option | Description |
| --- | --- |
| `country` | A country code or array of codes, such as `'KR'` or `['kr', 'JP']`. Case-insensitive |
| `search` | A substring of the server name. Case-insensitive |
| `filter` | An object specifying sort directions for individual fields, such as `{ congestion: 'asc', traffic: 'desc' }` |
| `sortBy` | `name` (default), `sid`, `country`, `congestion`, `steal`, `wait`, `nic`, `traffic`, or an `(a, b) => number` comparator |
| `order` | `asc` (default) or `desc`. Also applies to comparators |
| `limit` | Maximum number of results. A nonnegative integer |
| `signal` | An `AbortSignal` for cancelling requests |

`filter` accepts `sid`, `name`, `country`, `congestion`, `steal`, `wait`, `nic`, and
`traffic` as keys, with `'asc'` or `'desc'` as values. Key order determines sort
priority: the next field is compared only when the preceding fields tie. For
example, `{ congestion: 'asc', traffic: 'desc' }` sorts by increasing congestion,
then by decreasing traffic when congestion is equal. Functions are not accepted.
A nonempty `filter` takes precedence over `sortBy`/`order`. If it is omitted or
empty, `sortBy`/`order` applies. Use `country` and `search` to narrow the server list.

When sorting by fields, ties across all fields are resolved by the smaller `sid`.
Unknown values (`null`) are placed last regardless of sort direction. Queries with
no matches return an empty array.

Server objects contain these fields:

| Field | Meaning |
| --- | --- |
| `sid`, `name`, `country` | Server ID, display name, and two-letter country code |
| `ip`, `hostname`, `privateIp` | Public IP, hostname, and internal VPN IP |
| `steal`, `wait`, `nic` | CPU steal %, I/O wait %, and NIC error count |
| `traffic`, `congestion` | Traffic over the last five minutes (MB) and congestion |
| `commercial`, `premium` | Paid/premium server classification (`boolean` or `null`) |

Values missing from public responses are `null`. Servers present only in the
address API are excluded. Servers present only on the status page have `null`
addresses.

### Selecting the best server

`getBestServer()` accepts `country`, `search`, `filter`, `signal`, and `weights`.
A nonempty `filter` determines sort priority, with the weighted score used when
all specified fields tie. If `filter` is omitted or empty, selection uses the
weighted score. The score is the **sum of each metric's raw value × its weight**;
lower scores take priority. Default weights are shown below. Only the keys you
provide are overridden.

```js
{ congestion: 1, steal: 1, wait: 1, nic: 1, traffic: 0 }
```

For example, to consider only congestion, pass
`{ congestion: 1, steal: 0, wait: 0, nic: 0, traffic: 0 }`.
Weights must be finite, nonnegative numbers, with at least one positive weight.
Servers without an address or a metric required by a positive weight are excluded.
If sort priorities and scores tie, the smaller `sid` wins. If no candidates remain,
the method returns `null`. Selection compares public load metrics; it does not
measure latency between you and the server.

### Proxy agents

| Method | Target requests | Default proxy |
| --- | --- | --- |
| `createHttpProxyAgent(server, options?)` | HTTP | HTTP, 18080 |
| `createHttpsProxyAgent(server, options?)` | HTTPS (CONNECT) | HTTP, 18080 |
| `createSocksProxyAgent(server, options?)` | HTTP/HTTPS | SOCKS5, 18081, DNS resolved by the proxy |
| `createProxyAgents(server, options?)` | Agent pair for Axios | HTTP, 18080 |

After calling `create*ProxyAgent()` or `createProxyAgents()`, the instance's
read-only `proxyUrl` property contains the URL from the most recent successful
agent creation. Its format is `scheme://username:password@host:port`. Special
characters in credentials are percent-encoded, and IPv6 addresses are enclosed in
brackets. The property is `null` before any agent is created and retains its
previous value if creation fails. This value includes the password.

```js
const mudfish = new Mudfish({ username: 'my-id', password: 'my-password' });
const agent = mudfish.createSocksProxyAgent({ hostname: 'node.example.com' });
const proxyUrl = mudfish.proxyUrl;
// socks5h://my-id:my-password@node.example.com:18081
agent.destroy();
```

Agent creation is synchronous; network connections are opened when requests are
made. Pass a discovered server object or `{ hostname }` / `{ ip }` as `server`.
The hostname takes precedence when available.

Options are `{ protocol, port, agentOptions }`. `agentOptions` is passed directly
to the corresponding `http-proxy-agent`, `https-proxy-agent`, or
`socks-proxy-agent` constructor.

- HTTP agents support `protocol: 'http'` (default) or `'https'`.
  `'https'` encrypts the **connection to the proxy** with TLS and defaults to port
  18082. The name `createHttpsProxyAgent` refers to an HTTPS **request destination**.
- SOCKS supports `'socks5h'` (default, DNS resolved by the proxy) or `'socks5'`
  (local DNS resolution).
- `createProxyAgents()` supports all four protocols above.
- Use `port` to override the default port. This package connects to public
  addresses by default.
- Node.js's built-in `fetch` does not accept a Node.js `Agent`. Use Node.js
  `http`/`https` or a client that supports agents, such as Axios.

Ports and authentication follow the official Mudfish
[HTTP Proxy documentation](https://docs.mudfish.net/v3/ko/docs/mudfish-service/mudfish-proxy/http/)
and [SOCKS Proxy documentation](https://docs.mudfish.net/v3/ko/docs/mudfish-service/mudfish-proxy/socks-proxy/).

## License

This package is licensed under the GNU Affero General Public License v3.0 or later
(`AGPL-3.0-or-later`). See [LICENSE](./LICENSE) for the full text.
