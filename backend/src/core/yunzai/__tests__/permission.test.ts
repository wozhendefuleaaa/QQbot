/**
 * 云崽 rule.permission 的安全回归测试。
 *
 * 此前 `convertYunzaiPlugin` 根本不读 `rule.permission`，产出的命令没有
 * permission 字段，router 判定为 public —— **任何用户都能执行主人命令**。
 */

import { beforeEach, describe, expect, it } from 'vitest';
import { convertYunzaiPlugin } from '../index.js';
import { YunzaiPlugin } from '../plugin.js';
import { setPermissionConfig, isMaster, isAdmin } from '../config.js';

class Guarded extends YunzaiPlugin {
  constructor() {
    super({
      name: '权限测试',
      rule: [
        { reg: '^#公开$', fnc: 'pub' },
        { reg: '^#主人$', fnc: 'master', permission: 'master' },
        { reg: '^#群主$', fnc: 'owner', permission: 'owner' },
        { reg: '^#管理$', fnc: 'admin', permission: 'admin' },
        { reg: '^#显式全部$', fnc: 'all', permission: 'all' },
      ],
    });
  }
  async pub() {
    return true;
  }
  async master() {
    return true;
  }
  async owner() {
    return true;
  }
  async admin() {
    return true;
  }
  async all() {
    return true;
  }
}

beforeEach(() => {
  setPermissionConfig({ masterIds: ['MASTER_1'], adminIds: ['ADMIN_1'] });
});

describe('convertYunzaiPlugin 的权限映射', () => {
  it('每条 rule 的 permission 都被带到命令定义上', () => {
    const commands = convertYunzaiPlugin(new Guarded() as never, {} as never).commands;
    const byName = Object.fromEntries(commands.map((c) => [c.name, c.permission]));

    expect(byName.pub).toBe('all');
    expect(byName.master).toBe('master');
    expect(byName.owner).toBe('owner');
    expect(byName.admin).toBe('admin');
    expect(byName.all).toBe('all');
  });

  it('未声明 permission 的规则默认为 all', () => {
    const commands = convertYunzaiPlugin(new Guarded() as never, {} as never).commands;
    expect(commands.find((c) => c.name === 'pub')?.permission).toBe('all');
  });

  it('正则不再被降级成字符串 —— flags 得以保留', () => {
    class WithFlags extends YunzaiPlugin {
      constructor() {
        super({ name: 'f', rule: [{ reg: /^#hello$/i, fnc: 'run' }] });
      }
      async run() {
        return true;
      }
    }

    const commands = convertYunzaiPlugin(new WithFlags() as never, {} as never).commands;
    const pattern = commands[0].pattern;
    expect(pattern instanceof RegExp).toBe(true);
    expect((pattern as RegExp).flags).toContain('i');
  });
});

describe('主人 / 管理员判定', () => {
  it('isMaster 只认配置里的主人', () => {
    expect(isMaster('MASTER_1')).toBe(true);
    expect(isMaster('SOMEONE_ELSE')).toBe(false);
  });

  it('isAdmin 认管理员', () => {
    expect(isAdmin('ADMIN_1')).toBe(true);
    expect(isAdmin('SOMEONE_ELSE')).toBe(false);
  });

  it('主人列表变更立刻生效', () => {
    expect(isMaster('NEW_MASTER')).toBe(false);
    setPermissionConfig({ masterIds: ['NEW_MASTER'], adminIds: [] });
    expect(isMaster('NEW_MASTER')).toBe(true);
    expect(isMaster('MASTER_1')).toBe(false);
  });
});
