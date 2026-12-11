import { isIP } from 'node:net';
import { HttpProxyAgent, type HttpProxyAgentOptions } from 'http-proxy-agent';
import { HttpsProxyAgent, type HttpsProxyAgentOptions } from 'https-proxy-agent';
import { SocksProxyAgent, type SocksProxyAgentOptions } from 'socks-proxy-agent';

export type HttpProxyProtocol = 'http' | 'https';
export type SocksProxyProtocol = 'socks5' | 'socks5h';
export type ProxyProtocol = HttpProxyProtocol | SocksProxyProtocol;

export interface ProxyServer {
  hostname?: string | null;
  ip?: string | null;
}

export interface HttpProxyOptions {
  protocol?: HttpProxyProtocol;
  port?: number;
  agentOptions?: HttpProxyAgentOptions<string>;
}

export interface HttpsProxyOptions extends Omit<HttpProxyOptions, 'agentOptions'> {
  agentOptions?: HttpsProxyAgentOptions<string>;
}

export interface SocksProxyOptions {
  protocol?: SocksProxyProtocol;
  port?: number;
  agentOptions?: SocksProxyAgentOptions;
}

export type ProxyOptions = HttpProxyOptions | (SocksProxyOptions & { protocol: SocksProxyProtocol });

export interface ProxyAgents {
  httpAgent: HttpProxyAgent<string> | SocksProxyAgent;
  httpsAgent: HttpsProxyAgent<string> | SocksProxyAgent;
  proxy: false;
}

export interface Credentials {
  username: string | undefined;
  password: string | undefined;
}

export interface AgentByKind {
  http: HttpProxyAgent<string>;
  https: HttpsProxyAgent<string>;
  socks: SocksProxyAgent;
}

export interface OptionsByKind {
  http: HttpProxyOptions;
  https: HttpsProxyOptions;
  socks: SocksProxyOptions;
}

export type AgentKind = keyof AgentByKind;

function proxyUrl(server: ProxyServer, { username, password }: Credentials, protocol: ProxyProtocol, port: number): URL {
  if (typeof username !== 'string' || !username || typeof password !== 'string' || !password) {
    throw new Error('Mudfish credentials are required: set username/password or MUDFISH_USERNAME/MUDFISH_PASSWORD');
  }
  const host = server?.hostname || server?.ip;
  if (typeof host !== 'string' || (!isIP(host) && !/^(?=.{1,253}$)[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?$/i.test(host))) {
    throw new TypeError('server must contain a valid hostname or ip');
  }
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new TypeError('port must be an integer from 1 to 65535');
  const url = new URL(`${protocol}://${isIP(host) === 6 ? `[${host}]` : host}:${port}`);
  // URL setters encode reserved characters without allowing URL injection.
  url.username = encodeURIComponent(username);
  url.password = encodeURIComponent(password);
  return url;
}

export function createAgent<Kind extends AgentKind>(kind: Kind, server: ProxyServer, credentials: Credentials, {
  protocol = kind === 'socks' ? 'socks5h' : 'http', port, agentOptions,
}: OptionsByKind[Kind] = {}): { agent: AgentByKind[Kind]; proxyUrl: string } {
  const protocols: readonly string[] = kind === 'socks' ? ['socks5', 'socks5h'] : ['http', 'https'];
  if (!protocols.includes(protocol)) throw new TypeError(`protocol must be ${protocols.join(' or ')}`);
  const defaultPort = protocol === 'http' ? 18080 : protocol === 'https' ? 18082 : 18081;
  const proxyPort = port ?? defaultPort;
  const url = proxyUrl(server, credentials, protocol, proxyPort);
  const agent = kind === 'socks'
    ? new SocksProxyAgent(url, agentOptions as SocksProxyAgentOptions | undefined)
    : kind === 'http'
      ? new HttpProxyAgent<string>(url, agentOptions as HttpProxyAgentOptions<string> | undefined)
      : new HttpsProxyAgent<string>(url, agentOptions as HttpsProxyAgentOptions<string> | undefined);
  return {
    agent: agent as AgentByKind[Kind],
    // Keep the explicit port, even when URL normalizes a scheme's default port.
    proxyUrl: `${url.protocol}//${url.username}:${url.password}@${url.hostname}:${proxyPort}`,
  };
}

export function createAgents(server: ProxyServer, credentials: Credentials, options: ProxyOptions = {}): { agents: ProxyAgents; proxyUrl: string } {
  if (options.protocol === 'socks5' || options.protocol === 'socks5h') {
    const { agent, proxyUrl } = createAgent('socks', server, credentials, options);
    return { agents: { httpAgent: agent, httpsAgent: agent, proxy: false }, proxyUrl };
  }
  const httpOptions = options as HttpProxyOptions;
  const { agent: httpAgent, proxyUrl } = createAgent('http', server, credentials, httpOptions);
  try {
    return {
      agents: {
        httpAgent,
        httpsAgent: createAgent('https', server, credentials, httpOptions).agent,
        proxy: false,
      },
      proxyUrl,
    };
  } catch (error) {
    httpAgent.destroy();
    throw error;
  }
}
