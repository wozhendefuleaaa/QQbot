/**
 * redis 兼容层测试。
 *
 * 重点覆盖旧实现的两个静默 bug：
 *  1. node-redis v4 的 `{ EX: n }` 选项形式被丢弃 → TTL 永不生效
 *  2. `keys(pattern)` 不转义正则元字符 → 含 `.` `(` 的 pattern 匹配错误
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';
import { MemoryRedis, globToRegExp } from '../redis.js';

let redis: MemoryRedis;

beforeEach(() => {
  redis = new MemoryRedis();
});

describe('TTL', () => {
  it('支持 node-redis v4 的 { EX: n } 选项形式', async () => {
    await redis.set('k', 'v', { EX: 60 });
    expect(await redis.ttl('k')).toBeGreaterThan(0);
    expect(await redis.ttl('k')).toBeLessThanOrEqual(60);
  });

  it('支持 ioredis 的位置参数形式', async () => {
    await redis.set('k', 'v', 'EX', 60);
    expect(await redis.ttl('k')).toBeGreaterThan(0);
  });

  it('{ EX: n } 到期后键真的消失', async () => {
    vi.useFakeTimers();
    await redis.set('k', 'v', { EX: 1 });
    expect(await redis.get('k')).toBe('v');

    vi.advanceTimersByTime(1500);
    expect(await redis.get('k')).toBeNull();
    vi.useRealTimers();
  });

  it('未设置 TTL 的键 ttl 返回 -1，不存在的键返回 -2', async () => {
    await redis.set('a', '1');
    expect(await redis.ttl('a')).toBe(-1);
    expect(await redis.ttl('missing')).toBe(-2);
  });

  it('setEx / PX 也生效', async () => {
    await redis.setEx('a', 30, 'v');
    expect(await redis.ttl('a')).toBeGreaterThan(0);
    await redis.set('b', 'v', { PX: 5000 });
    expect(await redis.ttl('b')).toBeGreaterThan(0);
  });

  it('NX / XX 语义正确', async () => {
    expect(await redis.set('k', 'first', { NX: true })).toBe('OK');
    expect(await redis.set('k', 'second', { NX: true })).toBeNull();
    expect(await redis.get('k')).toBe('first');

    expect(await redis.set('missing', 'v', { XX: true })).toBeNull();
  });
});

describe('keys 的 glob 转正则', () => {
  it('转义正则元字符', () => {
    // 旧实现只把 * 换成 .*，`.` 会变成"任意字符"
    expect(globToRegExp('a.b').test('a.b')).toBe(true);
    expect(globToRegExp('a.b').test('axb')).toBe(false);
  });

  it('括号与方括号不会让 RegExp 抛异常', () => {
    expect(() => globToRegExp('key(1)[x]')).not.toThrow();
    expect(globToRegExp('key(1)[x]').test('key(1)[x]')).toBe(true);
  });

  it('* 通配仍然可用', async () => {
    await redis.set('Yz:user:1', 'a');
    await redis.set('Yz:user:2', 'b');
    await redis.set('Yz:group:1', 'c');
    expect((await redis.keys('Yz:user:*')).sort()).toEqual(['Yz:user:1', 'Yz:user:2']);
  });

  it('过期键不出现在 keys 结果里', async () => {
    vi.useFakeTimers();
    await redis.set('temp', 'v', { EX: 1 });
    vi.advanceTimersByTime(2000);
    expect(await redis.keys('*')).not.toContain('temp');
    vi.useRealTimers();
  });
});

describe('数据结构命令', () => {
  it('hash：驼峰与小写别名都可用', async () => {
    await redis.hSet('h', 'a', '1');
    await redis.hset('h', 'b', '2');
    expect(await redis.hGet('h', 'a')).toBe('1');
    expect(await redis.hgetall('h')).toEqual({ a: '1', b: '2' });
    expect(await redis.hIncrBy('h', 'a', 5)).toBe(6);
    expect(await redis.hDel('h', 'b')).toBe(1);
  });

  it('hash 不再靠 key 前缀模拟，不会与普通键冲突', async () => {
    // 旧实现把 hash 拍平成 `${key}:${field}`，hgetall 会误捞同前缀的普通键
    await redis.set('h:x', 'plain');
    await redis.hSet('h', 'x', 'hashed');
    expect(await redis.hGetAll('h')).toEqual({ x: 'hashed' });
  });

  it('list', async () => {
    await redis.rPush('l', 'a', 'b');
    await redis.lPush('l', 'z');
    expect(await redis.lRange('l', 0, -1)).toEqual(['z', 'a', 'b']);
    expect(await redis.lLen('l')).toBe(3);
  });

  it('set', async () => {
    expect(await redis.sAdd('s', 'a', 'b', 'a')).toBe(2);
    expect((await redis.sMembers('s')).sort()).toEqual(['a', 'b']);
    expect(await redis.sIsMember('s', 'a')).toBe(true);
    expect(await redis.sRem('s', 'a')).toBe(1);
  });

  it('zset', async () => {
    await redis.zAdd('z', [
      { score: 2, value: 'b' },
      { score: 1, value: 'a' },
    ]);
    expect(await redis.zRange('z', 0, -1)).toEqual(['a', 'b']);
    expect(await redis.zScore('z', 'b')).toBe(2);
    expect(await redis.zCard('z')).toBe(2);
  });

  it('incr / decr / incrBy', async () => {
    expect(await redis.incr('n')).toBe(1);
    expect(await redis.incrBy('n', 10)).toBe(11);
    expect(await redis.decr('n')).toBe(10);
  });

  it('type 正确区分数据结构', async () => {
    await redis.set('s1', 'v');
    await redis.hSet('h1', 'f', 'v');
    await redis.rPush('l1', 'v');
    expect(await redis.type('s1')).toBe('string');
    expect(await redis.type('h1')).toBe('hash');
    expect(await redis.type('l1')).toBe('list');
    expect(await redis.type('nope')).toBe('none');
  });
});
