import Mudfish, {
  type BestServerOptions,
  type MudfishOptions,
  type ProxyAgents,
  type Server,
  type ServerFilter,
  type ServerQueryOptions,
} from '../src/index.js';
import type { HttpProxyAgent } from 'http-proxy-agent';
import type { HttpsProxyAgent } from 'https-proxy-agent';
import type { SocksProxyAgent } from 'socks-proxy-agent';

const options: MudfishOptions = { username: 'user', password: 'pass', fetch, timeoutMs: 1000 };
const mudfish = new Mudfish(options);
const filter: ServerFilter = { congestion: 'asc', traffic: 'desc' };
const query: ServerQueryOptions = { country: ['KR', 'JP'] as const, filter, limit: 5 };
const best: BestServerOptions = { ...query, weights: { congestion: 3 } };
const servers: Promise<Server[]> = mudfish.getServers(query);
const server: Promise<Server | null> = mudfish.getServer(10);
const bestServer: Promise<Server | null> = mudfish.getBestServer(best);
const comparatorQuery: ServerQueryOptions = { sortBy: (a, b) => a.sid - b.sid };

const destination = { hostname: 'node.example.com' };
const httpAgent: HttpProxyAgent<string> = mudfish.createHttpProxyAgent(destination, {
  protocol: 'https', agentOptions: { keepAlive: true, servername: 'node.example.com' },
});
const httpsAgent: HttpsProxyAgent<string> = mudfish.createHttpsProxyAgent(destination, {
  agentOptions: { headers: { 'X-Proxy': 'example' } },
});
const socksAgent: SocksProxyAgent = mudfish.createSocksProxyAgent(destination, { protocol: 'socks5h' });
const agents: ProxyAgents = mudfish.createProxyAgents(destination, { protocol: 'socks5h' });
const disableAxiosProxy: false = agents.proxy;
const proxyUrl: string | null = mudfish.proxyUrl;

// @ts-expect-error filter accepts a direction object, not a callback
mudfish.getServers({ filter: () => true });
// @ts-expect-error unknown fields cannot be used for ranking
mudfish.getServers({ filter: { latency: 'asc' } });
// @ts-expect-error directions must be asc or desc
mudfish.getBestServer({ filter: { congestion: 'up' } });
// @ts-expect-error unknown metrics cannot be weighted
mudfish.getBestServer({ weights: { latency: 1 } });
// @ts-expect-error HTTP factories do not accept SOCKS protocols
mudfish.createHttpProxyAgent(destination, { protocol: 'socks5' });
// @ts-expect-error SOCKS4 is not supported
mudfish.createSocksProxyAgent(destination, { protocol: 'socks4' });
// @ts-expect-error credentials must be strings
new Mudfish({ username: 123 });
// @ts-expect-error a server ID must be a number
mudfish.getServer('10');
// @ts-expect-error callers must handle missing servers
const requiredServer: Promise<Server> = mudfish.getBestServer();
// @ts-expect-error proxyUrl is read-only
mudfish.proxyUrl = 'http://replacement';
