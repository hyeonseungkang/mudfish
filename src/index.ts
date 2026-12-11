import { parseStatus, mergeServers, queryServers, chooseBestServer } from './servers.js';
import { createAgent, createAgents } from './proxies.js';
import type { BestServerOptions, RequestOptions, Server, ServerQueryOptions } from './servers.js';
import type {
  AgentByKind, AgentKind, Credentials, HttpProxyOptions, HttpsProxyOptions,
  OptionsByKind, ProxyAgents, ProxyOptions, ProxyServer, SocksProxyOptions,
} from './proxies.js';

export type {
  BestServerOptions, Metric, RequestOptions, Server, ServerComparator, ServerFilter,
  ServerQueryOptions, ServerStatus, ServerWeights, SortDirection, SortField,
} from './servers.js';
export type {
  HttpProxyOptions, HttpProxyProtocol, HttpsProxyOptions, ProxyAgents, ProxyOptions,
  ProxyProtocol, ProxyServer, SocksProxyOptions, SocksProxyProtocol,
} from './proxies.js';

export interface MudfishOptions {
  username?: string;
  password?: string;
  fetch?: typeof globalThis.fetch;
  timeoutMs?: number;
}

export const STATUS_URL = 'https://mudfish.net/server/status';
export const NODES_URL = 'https://mudfish.net/api/staticnodes';

/** Discover Mudfish servers and create Node.js proxy agents. */
export class Mudfish {
  #username: string | undefined;
  #password: string | undefined;
  #fetch: typeof globalThis.fetch;
  #timeoutMs: number;
  #proxyUrl: string | null = null;

  constructor({
    username = process.env.MUDFISH_USERNAME,
    password = process.env.MUDFISH_PASSWORD,
    fetch: fetchImpl = globalThis.fetch,
    timeoutMs = 15_000,
  }: MudfishOptions = {}) {
    if (typeof fetchImpl !== 'function') throw new TypeError('fetch must be a function');
    if (!Number.isInteger(timeoutMs) || timeoutMs <= 0 || timeoutMs > 2_147_483_647) {
      throw new TypeError('timeoutMs must be a positive 32-bit integer');
    }
    this.#username = username;
    this.#password = password;
    this.#fetch = fetchImpl;
    this.#timeoutMs = timeoutMs;
  }

  /** Fetch a fresh snapshot, then filter, sort, and optionally limit it. */
  async getServers(options: ServerQueryOptions = {}): Promise<Server[]> {
    const controller = new AbortController();
    const signals = [controller.signal, AbortSignal.timeout(this.#timeoutMs)];
    if (options.signal !== undefined) signals.push(options.signal);
    const signal = AbortSignal.any(signals);
    signal.throwIfAborted();
    const read = async (url: string, format: 'status' | 'nodes'): Promise<Response> => {
      const response = await this.#fetch(url, { signal });
      if (!response.ok) throw new Error(`Mudfish ${format} request failed (HTTP ${response.status})`);
      return response;
    };
    try {
      const [html, nodes] = await Promise.all([
        read(STATUS_URL, 'status').then((response) => response.text()),
        read(NODES_URL, 'nodes').then((response) => response.json() as Promise<unknown>),
      ]);
      return queryServers(mergeServers(parseStatus(html), nodes), options);
    } finally {
      // Also cancel an outstanding sibling request when one request fails.
      controller.abort();
    }
  }

  /** Find one server by numeric sid; return null when it is absent. */
  async getServer(sid: number, { signal }: RequestOptions = {}): Promise<Server | null> {
    if (!Number.isInteger(sid) || sid <= 0) throw new TypeError('sid must be a positive integer');
    return (await this.getServers({ signal })).find((server) => server.sid === sid) ?? null;
  }

  /** Rank addressable servers by filter priorities, then weighted score. */
  async getBestServer({ country, search, filter, weights, signal }: BestServerOptions = {}): Promise<Server | null> {
    return chooseBestServer(await this.getServers({ country, search, filter, signal }), weights, filter);
  }

  /** For HTTP destinations, via an HTTP or TLS-encrypted HTTP proxy. */
  createHttpProxyAgent(server: ProxyServer, options: HttpProxyOptions = {}): AgentByKind['http'] {
    return this.#createProxyAgent('http', server, options);
  }

  /** For HTTPS destinations (CONNECT), via an HTTP or TLS-encrypted HTTP proxy. */
  createHttpsProxyAgent(server: ProxyServer, options: HttpsProxyOptions = {}): AgentByKind['https'] {
    return this.#createProxyAgent('https', server, options);
  }

  /** SOCKS5 with proxy-side DNS; supports both HTTP and HTTPS destinations. */
  createSocksProxyAgent(server: ProxyServer, options: SocksProxyOptions = {}): AgentByKind['socks'] {
    return this.#createProxyAgent('socks', server, options);
  }

  /** Return { httpAgent, httpsAgent, proxy: false }, suitable for Axios. */
  createProxyAgents(server: ProxyServer, options: ProxyOptions = {}): ProxyAgents {
    const { agents, proxyUrl } = createAgents(server, this.#credentials(), options);
    this.#proxyUrl = proxyUrl;
    return agents;
  }

  /** URL of the last successfully created proxy, or null before creation. */
  get proxyUrl(): string | null {
    return this.#proxyUrl;
  }

  #createProxyAgent<Kind extends AgentKind>(kind: Kind, server: ProxyServer, options: OptionsByKind[Kind]): AgentByKind[Kind] {
    const { agent, proxyUrl } = createAgent(kind, server, this.#credentials(), options);
    this.#proxyUrl = proxyUrl;
    return agent;
  }

  #credentials(): Credentials {
    return { username: this.#username, password: this.#password };
  }
}

export default Mudfish;
