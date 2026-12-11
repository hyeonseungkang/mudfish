import Mudfish, {
  type BestServerOptions,
  type MudfishOptions,
  type Server,
  type ServerFilter,
  type ServerQueryOptions,
} from '../src/index.js';

const options: MudfishOptions = { fetch, timeoutMs: 1000 };
const mudfish = new Mudfish(options);
const filter: ServerFilter = { congestion: 'asc', traffic: 'desc' };
const query: ServerQueryOptions = { country: ['KR', 'JP'] as const, filter, limit: 5 };
const best: BestServerOptions = { ...query, weights: { congestion: 3 } };
const servers: Promise<Server[]> = mudfish.getServers(query);
const server: Promise<Server | null> = mudfish.getServer(10);
const bestServer: Promise<Server | null> = mudfish.getBestServer(best);
const comparatorQuery: ServerQueryOptions = { sortBy: (a, b) => a.sid - b.sid };

// @ts-expect-error filter accepts a direction object, not a callback
mudfish.getServers({ filter: () => true });
// @ts-expect-error unknown fields cannot be used for ranking
mudfish.getServers({ filter: { latency: 'asc' } });
// @ts-expect-error directions must be asc or desc
mudfish.getBestServer({ filter: { congestion: 'up' } });
// @ts-expect-error unknown metrics cannot be weighted
mudfish.getBestServer({ weights: { latency: 1 } });
// @ts-expect-error a server ID must be a number
mudfish.getServer('10');
// @ts-expect-error callers must handle missing servers
const requiredServer: Promise<Server> = mudfish.getBestServer();
