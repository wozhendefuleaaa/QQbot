/**
 * `globalThis.redis` 实现。
 *
 * 旧实现是一个 Map 假货，有两个致命问题：
 *  1. **node-redis v4 的 `{ EX: n }` 选项形式被静默丢弃** —— 只解析位置参数
 *     `'EX', n`。真实 Yunzai 与生态插件用的是选项对象形式，于是所有 TTL
 *     都失效，键永不过期。这是移植插件最隐蔽的数据 bug。
 *  2. `keys(pattern)` 把 `*` 换成 `.*` 就直接 new RegExp，没有转义正则元字符，
 *     含 `.` `(` `[` 的 pattern 要么匹配错要么抛异常。
 *
 * 这里提供：
 *  - `REDIS_URL` 存在时用 ioredis 接真实 Redis
 *  - 否则用带 TTL 的内存实现，并支持 set/zset/hash 等常用命令
 */

import { addSystemLog } from '../store.js';

type Entry = { value: string; expireAt: number | null };

/** node-redis v4 的选项对象 */
type SetOptions = { EX?: number; PX?: number; NX?: boolean; XX?: boolean; KEEPTTL?: boolean };

function parseSetArgs(args: unknown[]): { ttlMs: number | null; nx: boolean; xx: boolean } {
  let ttlMs: number | null = null;
  let nx = false;
  let xx = false;

  if (args.length === 1 && args[0] && typeof args[0] === 'object') {
    // node-redis v4 形式：redis.set(key, val, { EX: 3600 })
    const opts = args[0] as SetOptions;
    if (typeof opts.EX === 'number') ttlMs = opts.EX * 1000;
    else if (typeof opts.PX === 'number') ttlMs = opts.PX;
    nx = !!opts.NX;
    xx = !!opts.XX;
    return { ttlMs, nx, xx };
  }

  // ioredis / redis-cli 形式：redis.set(key, val, 'EX', 3600)
  for (let i = 0; i < args.length; i++) {
    const flag = String(args[i]).toUpperCase();
    if (flag === 'EX') ttlMs = Number(args[++i]) * 1000;
    else if (flag === 'PX') ttlMs = Number(args[++i]);
    else if (flag === 'NX') nx = true;
    else if (flag === 'XX') xx = true;
  }
  return { ttlMs, nx, xx };
}

/** 把 glob 转成正则，转义除 `*` `?` 以外的所有元字符 */
export function globToRegExp(pattern: string): RegExp {
  const escaped = pattern
    .replace(/[.+^${}()|[\]\\]/g, '\\$&')
    .replace(/\*/g, '.*')
    .replace(/\?/g, '.');
  return new RegExp(`^${escaped}$`);
}

export class MemoryRedis {
  private store = new Map<string, Entry>();
  private hashes = new Map<string, Map<string, string>>();
  private lists = new Map<string, string[]>();
  private sets = new Map<string, Set<string>>();
  private zsets = new Map<string, Map<string, number>>();

  private alive(key: string): boolean {
    const entry = this.store.get(key);
    if (!entry) return false;
    if (entry.expireAt !== null && entry.expireAt <= Date.now()) {
      this.store.delete(key);
      return false;
    }
    return true;
  }

  async get(key: string): Promise<string | null> {
    return this.alive(key) ? (this.store.get(key)?.value ?? null) : null;
  }

  async set(key: string, value: unknown, ...args: unknown[]): Promise<string | null> {
    const { ttlMs, nx, xx } = parseSetArgs(args);
    const exists = this.alive(key);
    if (nx && exists) return null;
    if (xx && !exists) return null;
    this.store.set(key, {
      value: String(value),
      expireAt: ttlMs !== null ? Date.now() + ttlMs : null,
    });
    return 'OK';
  }

  async setEx(key: string, seconds: number, value: unknown): Promise<string> {
    this.store.set(key, { value: String(value), expireAt: Date.now() + seconds * 1000 });
    return 'OK';
  }

  /** ioredis 的驼峰别名 */
  async setex(key: string, seconds: number, value: unknown): Promise<string> {
    return this.setEx(key, seconds, value);
  }

  async del(...keys: string[]): Promise<number> {
    const flat = keys.flat() as string[];
    let count = 0;
    for (const key of flat) {
      if (this.store.delete(key)) count++;
      this.hashes.delete(key);
      this.lists.delete(key);
      this.sets.delete(key);
      this.zsets.delete(key);
    }
    return count;
  }

  async exists(...keys: string[]): Promise<number> {
    return keys.flat().filter((k) => this.alive(k) || this.hashes.has(k) || this.sets.has(k))
      .length;
  }

  async expire(key: string, seconds: number): Promise<number> {
    const entry = this.store.get(key);
    if (!entry) return 0;
    entry.expireAt = Date.now() + seconds * 1000;
    return 1;
  }

  async ttl(key: string): Promise<number> {
    if (!this.alive(key)) return -2;
    const entry = this.store.get(key)!;
    if (entry.expireAt === null) return -1;
    return Math.max(0, Math.ceil((entry.expireAt - Date.now()) / 1000));
  }

  async type(key: string): Promise<string> {
    if (this.alive(key)) return 'string';
    if (this.hashes.has(key)) return 'hash';
    if (this.lists.has(key)) return 'list';
    if (this.sets.has(key)) return 'set';
    if (this.zsets.has(key)) return 'zset';
    return 'none';
  }

  async keys(pattern = '*'): Promise<string[]> {
    const re = globToRegExp(pattern);
    const all = new Set<string>([
      ...Array.from(this.store.keys()).filter((k) => this.alive(k)),
      ...this.hashes.keys(),
      ...this.lists.keys(),
      ...this.sets.keys(),
      ...this.zsets.keys(),
    ]);
    return Array.from(all).filter((k) => re.test(k));
  }

  async scan(cursor: number | string, ...args: unknown[]): Promise<[string, string[]]> {
    // 内存实现无需分页，一次性返回全部
    const matchIdx = args.findIndex((a) => String(a).toUpperCase() === 'MATCH');
    const pattern = matchIdx >= 0 ? String(args[matchIdx + 1]) : '*';
    void cursor;
    return ['0', await this.keys(pattern)];
  }

  async incr(key: string): Promise<number> {
    return this.incrBy(key, 1);
  }

  async decr(key: string): Promise<number> {
    return this.incrBy(key, -1);
  }

  async incrBy(key: string, delta: number): Promise<number> {
    const current = Number((await this.get(key)) ?? 0);
    const next = current + delta;
    const entry = this.store.get(key);
    this.store.set(key, { value: String(next), expireAt: entry?.expireAt ?? null });
    return next;
  }

  async mGet(keys: string[]): Promise<(string | null)[]> {
    return Promise.all(keys.map((k) => this.get(k)));
  }

  async mSet(pairs: Record<string, unknown> | unknown[]): Promise<string> {
    if (Array.isArray(pairs)) {
      for (let i = 0; i < pairs.length; i += 2) await this.set(String(pairs[i]), pairs[i + 1]);
    } else {
      for (const [k, v] of Object.entries(pairs)) await this.set(k, v);
    }
    return 'OK';
  }

  // ---- hash ----
  private hash(key: string): Map<string, string> {
    if (!this.hashes.has(key)) this.hashes.set(key, new Map());
    return this.hashes.get(key)!;
  }

  async hSet(
    key: string,
    field: string | Record<string, unknown>,
    value?: unknown,
  ): Promise<number> {
    const h = this.hash(key);
    if (typeof field === 'object') {
      for (const [f, v] of Object.entries(field)) h.set(f, String(v));
      return Object.keys(field).length;
    }
    const isNew = !h.has(field);
    h.set(field, String(value));
    return isNew ? 1 : 0;
  }
  async hset(key: string, field: string | Record<string, unknown>, value?: unknown) {
    return this.hSet(key, field, value);
  }

  async hGet(key: string, field: string): Promise<string | null> {
    return this.hashes.get(key)?.get(field) ?? null;
  }
  async hget(key: string, field: string) {
    return this.hGet(key, field);
  }

  async hGetAll(key: string): Promise<Record<string, string>> {
    return Object.fromEntries(this.hashes.get(key) ?? []);
  }
  async hgetall(key: string) {
    return this.hGetAll(key);
  }

  async hDel(key: string, ...fields: string[]): Promise<number> {
    const h = this.hashes.get(key);
    if (!h) return 0;
    return fields.flat().filter((f) => h.delete(f)).length;
  }
  async hdel(key: string, ...fields: string[]) {
    return this.hDel(key, ...fields);
  }

  async hIncrBy(key: string, field: string, delta: number): Promise<number> {
    const h = this.hash(key);
    const next = Number(h.get(field) ?? 0) + delta;
    h.set(field, String(next));
    return next;
  }

  async hKeys(key: string): Promise<string[]> {
    return Array.from(this.hashes.get(key)?.keys() ?? []);
  }

  async hLen(key: string): Promise<number> {
    return this.hashes.get(key)?.size ?? 0;
  }

  // ---- list ----
  private list(key: string): string[] {
    if (!this.lists.has(key)) this.lists.set(key, []);
    return this.lists.get(key)!;
  }

  async lPush(key: string, ...values: unknown[]): Promise<number> {
    const l = this.list(key);
    l.unshift(...values.flat().map(String));
    return l.length;
  }
  async lpush(key: string, ...values: unknown[]) {
    return this.lPush(key, ...values);
  }

  async rPush(key: string, ...values: unknown[]): Promise<number> {
    const l = this.list(key);
    l.push(...values.flat().map(String));
    return l.length;
  }
  async rpush(key: string, ...values: unknown[]) {
    return this.rPush(key, ...values);
  }

  async lRange(key: string, start: number, stop: number): Promise<string[]> {
    const l = this.lists.get(key) ?? [];
    return l.slice(start, stop === -1 ? undefined : stop + 1);
  }
  async lrange(key: string, start: number, stop: number) {
    return this.lRange(key, start, stop);
  }

  async lLen(key: string): Promise<number> {
    return this.lists.get(key)?.length ?? 0;
  }
  async llen(key: string) {
    return this.lLen(key);
  }

  // ---- set ----
  private set_(key: string): Set<string> {
    if (!this.sets.has(key)) this.sets.set(key, new Set());
    return this.sets.get(key)!;
  }

  async sAdd(key: string, ...members: unknown[]): Promise<number> {
    const s = this.set_(key);
    let added = 0;
    for (const m of members.flat()) {
      if (!s.has(String(m))) {
        s.add(String(m));
        added++;
      }
    }
    return added;
  }
  async sadd(key: string, ...members: unknown[]) {
    return this.sAdd(key, ...members);
  }

  async sMembers(key: string): Promise<string[]> {
    return Array.from(this.sets.get(key) ?? []);
  }
  async smembers(key: string) {
    return this.sMembers(key);
  }

  async sRem(key: string, ...members: unknown[]): Promise<number> {
    const s = this.sets.get(key);
    if (!s) return 0;
    return members.flat().filter((m) => s.delete(String(m))).length;
  }
  async srem(key: string, ...members: unknown[]) {
    return this.sRem(key, ...members);
  }

  async sIsMember(key: string, member: unknown): Promise<boolean> {
    return this.sets.get(key)?.has(String(member)) ?? false;
  }

  async sCard(key: string): Promise<number> {
    return this.sets.get(key)?.size ?? 0;
  }

  // ---- zset ----
  private zset(key: string): Map<string, number> {
    if (!this.zsets.has(key)) this.zsets.set(key, new Map());
    return this.zsets.get(key)!;
  }

  async zAdd(
    key: string,
    entries: { score: number; value: string } | Array<{ score: number; value: string }>,
  ): Promise<number> {
    const z = this.zset(key);
    const list = Array.isArray(entries) ? entries : [entries];
    let added = 0;
    for (const { score, value } of list) {
      if (!z.has(value)) added++;
      z.set(value, score);
    }
    return added;
  }

  async zRange(key: string, start: number, stop: number): Promise<string[]> {
    const sorted = Array.from(this.zset(key).entries())
      .sort((a, b) => a[1] - b[1])
      .map(([v]) => v);
    return sorted.slice(start, stop === -1 ? undefined : stop + 1);
  }

  async zScore(key: string, member: string): Promise<number | null> {
    return this.zsets.get(key)?.get(member) ?? null;
  }

  async zRem(key: string, ...members: string[]): Promise<number> {
    const z = this.zsets.get(key);
    if (!z) return 0;
    return members.flat().filter((m) => z.delete(m)).length;
  }

  async zCard(key: string): Promise<number> {
    return this.zsets.get(key)?.size ?? 0;
  }

  // ---- 其它 ----
  async flushDB(): Promise<string> {
    this.store.clear();
    this.hashes.clear();
    this.lists.clear();
    this.sets.clear();
    this.zsets.clear();
    return 'OK';
  }
  async flushdb() {
    return this.flushDB();
  }

  async ping(): Promise<string> {
    return 'PONG';
  }
}

let redisClient: unknown = null;

/**
 * 创建 redis 客户端。
 * `REDIS_URL` 存在时接真实 Redis（ioredis 已是依赖），否则用内存实现。
 */
export async function createRedisClient(): Promise<unknown> {
  if (redisClient) return redisClient;

  if (process.env.REDIS_URL) {
    try {
      const ioredis = await import('ioredis');
      // ioredis 的 CJS/ESM 互操作：default 上才是构造函数
      const Redis = (ioredis.default ?? ioredis) as unknown as new (
        url: string,
        opts?: Record<string, unknown>,
      ) => import('ioredis').Redis;
      const client = new Redis(process.env.REDIS_URL, {
        lazyConnect: false,
        maxRetriesPerRequest: 2,
      });
      client.on('error', (error: Error) => {
        addSystemLog('WARN', 'plugin', `[云崽] Redis 连接异常: ${error.message}`);
      });
      // ioredis 只有小写方法名，补上 node-redis v4 的驼峰别名，
      // 这样两种写法的插件都能跑
      const withAliases = client as unknown as Record<string, unknown>;
      const aliases: Record<string, string> = {
        setEx: 'setex',
        hSet: 'hset',
        hGet: 'hget',
        hGetAll: 'hgetall',
        hDel: 'hdel',
        hIncrBy: 'hincrby',
        hKeys: 'hkeys',
        hLen: 'hlen',
        lPush: 'lpush',
        rPush: 'rpush',
        lRange: 'lrange',
        lLen: 'llen',
        sAdd: 'sadd',
        sMembers: 'smembers',
        sRem: 'srem',
        sIsMember: 'sismember',
        sCard: 'scard',
        zRange: 'zrange',
        zScore: 'zscore',
        zRem: 'zrem',
        zCard: 'zcard',
        mGet: 'mget',
        mSet: 'mset',
        incrBy: 'incrby',
        flushDB: 'flushdb',
      };
      for (const [camel, lower] of Object.entries(aliases)) {
        if (typeof withAliases[camel] !== 'function' && typeof withAliases[lower] === 'function') {
          withAliases[camel] = (withAliases[lower] as (...a: unknown[]) => unknown).bind(client);
        }
      }
      // ioredis 的 set 不认 { EX: n }，包一层
      const originalSet = client.set.bind(client);
      withAliases.set = async (key: string, value: unknown, ...args: unknown[]) => {
        if (args.length === 1 && args[0] && typeof args[0] === 'object') {
          const opts = args[0] as SetOptions;
          const flat: unknown[] = [];
          if (typeof opts.EX === 'number') flat.push('EX', opts.EX);
          else if (typeof opts.PX === 'number') flat.push('PX', opts.PX);
          if (opts.NX) flat.push('NX');
          if (opts.XX) flat.push('XX');
          return (originalSet as (...a: unknown[]) => unknown)(key, String(value), ...flat);
        }
        return (originalSet as (...a: unknown[]) => unknown)(key, String(value), ...args);
      };

      redisClient = client;
      addSystemLog('INFO', 'plugin', '[云崽] 已连接真实 Redis');
      return redisClient;
    } catch (error) {
      addSystemLog(
        'WARN',
        'plugin',
        `[云崽] Redis 连接失败，回退到内存实现: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }

  redisClient = new MemoryRedis();
  return redisClient;
}

/** 测试用 */
export function resetRedisClient(): void {
  redisClient = null;
}
