import { load } from 'cheerio';

const METRICS = ['congestion', 'steal', 'wait', 'nic', 'traffic'] as const;
export type Metric = typeof METRICS[number];
export type SortField = 'sid' | 'name' | 'country' | Metric;
export type SortDirection = 'asc' | 'desc';
export type ServerFilter = Partial<Record<SortField, SortDirection>>;
export type ServerWeights = Partial<Record<Metric, number>>;
export type ServerComparator = (a: Server, b: Server) => number;

export interface ServerStatus {
  sid: number;
  name: string;
  country: string | null;
  steal: number | null;
  wait: number | null;
  nic: number | null;
  traffic: number | null;
  congestion: number | null;
}

export interface Server extends ServerStatus {
  ip: string | null;
  hostname: string | null;
  privateIp: string | null;
  commercial: boolean | null;
  premium: boolean | null;
}

export interface RequestOptions {
  signal?: AbortSignal;
}

export interface ServerQueryOptions extends RequestOptions {
  country?: string | readonly string[];
  search?: string;
  filter?: ServerFilter;
  sortBy?: SortField | ServerComparator;
  order?: SortDirection;
  limit?: number;
}

export interface BestServerOptions extends Pick<ServerQueryOptions, 'country' | 'search' | 'filter' | 'signal'> {
  weights?: ServerWeights;
}

type FilterEntry = [SortField, SortDirection];
const SORT_FIELDS: ReadonlySet<string> = new Set(['sid', 'name', 'country', ...METRICS]);
const DEFAULT_WEIGHTS: Record<Metric, number> = { congestion: 1, steal: 1, wait: 1, nic: 1, traffic: 0 };

function number(text: unknown): number | null {
  const value = String(text).trim().replaceAll(',', '');
  if (!/^\d+(?:\.\d+)?$/.test(value)) return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

export function parseStatus(html: string): ServerStatus[] {
  const $ = load(html);
  const table = $('#staticnodes_table');
  if (table.length !== 1) throw new Error('Invalid Mudfish status page: server table is missing');
  return table.find('tbody tr').toArray().map((row) => {
    const cells = $(row).children('td');
    const link = cells.first().find('a[href*="/serverstatus/"]').first();
    const sid = number(link.attr('data-sid') ?? link.attr('href')?.match(/\/serverstatus\/(\d+)\/?$/)?.[1]);
    const label = link.clone();
    label.find('.node-details-icon').remove();
    const name = ($(row).attr('data-name') ?? label.text()).replace(/\s+/g, ' ').trim();
    if (sid === null || !Number.isInteger(sid) || sid <= 0 || !name || cells.length < 4) {
      throw new Error('Invalid Mudfish status page: malformed server row');
    }
    const metric = (index: number): string => {
      const cell = cells.eq(index).clone();
      cell.find('.node-mobile-label').remove();
      return (cell.find('.node-value').length ? cell.find('.node-value').text() : cell.text()).trim();
    };
    const parts = metric(1).split('/');
    const [steal = null, wait = null, nic = null] = parts.length === 3 ? parts.map(number) : [null, null, null];
    return {
      sid, name, country: name.match(/^([A-Z]{2})\s/)?.[1] ?? null,
      steal, wait, nic, traffic: number(metric(2)), congestion: number(metric(3)),
    };
  });
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object';
}

export function mergeServers(status: readonly ServerStatus[], payload: unknown): Server[] {
  if (!isRecord(payload) || payload.status !== 200 || !Array.isArray(payload.staticnodes)) {
    throw new Error('Invalid Mudfish nodes response: expected status 200 and staticnodes array');
  }
  const nodes = new Map<number, Record<string, unknown>>();
  for (const node of payload.staticnodes) {
    if (!isRecord(node) || typeof node.sid !== 'number' || !Number.isInteger(node.sid) || node.sid <= 0 || nodes.has(node.sid)) {
      throw new Error('Invalid Mudfish nodes response: invalid or duplicate sid');
    }
    nodes.set(node.sid, node);
  }
  const stringOrNull = (value: unknown): string | null => typeof value === 'string' && value.trim() ? value.trim() : null;
  const flagOrNull = (value: unknown): boolean | null => value === 1 ? true : value === 0 ? false : null;
  return status.map((server) => {
    const node = nodes.get(server.sid);
    return {
      ...server,
      ip: stringOrNull(node?.ip),
      hostname: stringOrNull(node?.hostname),
      privateIp: stringOrNull(node?.private_ip),
      commercial: flagOrNull(node?.commercial_node),
      premium: flagOrNull(node?.commercial_node_premium_enabled),
    };
  });
}

function compare(a: string | number, b: string | number): number {
  return typeof a === 'string' ? a.localeCompare(b as string, 'en') : a - (b as number);
}

function filterEntries(filter: ServerFilter | undefined): FilterEntry[] {
  if (filter === undefined) return [];
  if (filter === null || typeof filter !== 'object' ||
      ![Object.prototype, null].includes(Object.getPrototypeOf(filter))) {
    throw new TypeError('filter must be an object of fields mapped to asc or desc');
  }
  const entries = Object.entries(filter);
  for (const [field, direction] of entries) {
    if (!SORT_FIELDS.has(field)) throw new TypeError('Unknown filter field');
    if (direction !== 'asc' && direction !== 'desc') throw new TypeError('filter directions must be asc or desc');
  }
  return entries as FilterEntry[];
}

function compareFields(a: Server, b: Server, entries: readonly FilterEntry[]): number {
  for (const [field, direction] of entries) {
    // Unknown values always sort last, including descending order.
    const left = a[field];
    const right = b[field];
    const compared = left == null || right == null
      ? Number(left == null) - Number(right == null)
      : (direction === 'asc' ? 1 : -1) * compare(left, right);
    if (compared !== 0) return compared;
  }
  return 0;
}

export function queryServers(servers: readonly Server[], {
  country, search, filter, sortBy = 'name', order = 'asc', limit,
}: ServerQueryOptions = {}): Server[] {
  const countries: readonly string[] | undefined = country === undefined ? undefined : Array.isArray(country) ? country : [country as string];
  if (countries?.some((value) => typeof value !== 'string' || !/^[a-z]{2}$/i.test(value))) {
    throw new TypeError('country must be a two-letter code or an array of codes');
  }
  if (search !== undefined && typeof search !== 'string') throw new TypeError('search must be a string');
  const entries = filterEntries(filter);
  if (typeof sortBy !== 'function' && !SORT_FIELDS.has(sortBy)) throw new TypeError('Unknown sortBy field');
  if (order !== 'asc' && order !== 'desc') throw new TypeError('order must be asc or desc');
  if (limit !== undefined && (!Number.isInteger(limit) || limit < 0)) throw new TypeError('limit must be a non-negative integer');
  const codes = countries?.map((value) => value.toUpperCase());
  const needle = search?.toLowerCase();
  const result = servers.filter((server) =>
    (!codes || (server.country !== null && codes.includes(server.country))) &&
    (!needle || server.name.toLowerCase().includes(needle)),
  );
  result.sort((a, b) => {
    if (entries.length) return compareFields(a, b, entries) || a.sid - b.sid;
    if (typeof sortBy === 'function') return (order === 'asc' ? 1 : -1) * sortBy(a, b);
    return compareFields(a, b, [[sortBy, order]]) || a.sid - b.sid;
  });
  return limit === undefined ? result : result.slice(0, limit);
}

export function chooseBestServer(servers: readonly Server[], overrides: ServerWeights = {}, filter?: ServerFilter): Server | null {
  const entries = filterEntries(filter);
  if (!overrides || typeof overrides !== 'object' || Array.isArray(overrides)) {
    throw new TypeError('weights must be an object');
  }
  for (const [key, value] of Object.entries(overrides)) {
    if (!METRICS.includes(key as Metric) || !Number.isFinite(value) || value < 0) {
      throw new TypeError('weights must contain known metrics with finite, non-negative values');
    }
  }
  const weights = { ...DEFAULT_WEIGHTS, ...overrides };
  const active = (Object.entries(weights) as [Metric, number][]).filter(([, weight]) => weight > 0);
  if (!active.length) throw new TypeError('At least one weight must be positive');
  let best: Server | null = null;
  let bestScore = Infinity;
  for (const server of servers) {
    if ((!server.ip && !server.hostname) || active.some(([key]) => server[key] === null)) continue;
    const score = active.reduce((total, [key, weight]) => total + server[key]! * weight, 0);
    const priority = best === null ? -1 : compareFields(server, best, entries);
    if (best === null || priority < 0 || (priority === 0 &&
        (score < bestScore || (score === bestScore && server.sid < best.sid)))) {
      best = server;
      bestScore = score;
    }
  }
  return best;
}
