/**
 * 端到端验证「任何 Yunzai 插件包原封不动搬过来就能用」。
 *
 * fixture 是完全按真实 Yunzai 写法编写的插件包：
 *  - `import plugin from '../../../lib/plugins/plugin.js'`（相对路径引框架）
 *  - `import common from '../../../lib/common/common.js'`
 *  - 入口 `export { apps }`
 *  - 一个文件里导出多个插件类
 *  - `apps/` 下还有子目录
 *  - 使用 `segment.image()` 与 `permission: 'master'`
 *
 * 它没有为本平台做任何适配。测试把它整个复制进云崽根目录的 plugins/，
 * 然后走真实的加载流程。
 */

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import fs from 'fs/promises';
import os from 'os';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const FIXTURE = path.join(__dirname, 'fixtures', 'yunzai-package');

let tmpRoot: string;

beforeAll(async () => {
  tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'qqbot-yunzai-'));
  // paths.ts 读的是 YUNZAI_ROOT，必须在 import 兼容层之前设置
  process.env.YUNZAI_ROOT = tmpRoot;
});

afterAll(async () => {
  await fs.rm(tmpRoot, { recursive: true, force: true }).catch(() => undefined);
  delete process.env.YUNZAI_ROOT;
});

describe('云崽运行时根目录', () => {
  it('ensureYunzaiRoot 物化出插件 import 所需的全部文件', async () => {
    const { ensureYunzaiRoot } = await import('../yunzai/bootstrap.js');
    const root = await ensureYunzaiRoot();
    expect(root).toBe(tmpRoot);

    // 这些正是真实插件会 import 的路径
    for (const relative of [
      'lib/plugins/plugin.js',
      'lib/plugins/runtime.js',
      'lib/common/common.js',
      'lib/config/config.js',
      'lib/puppeteer/puppeteer.js',
      'lib/index.js',
      'package.json',
    ]) {
      await expect(fs.access(path.join(root, relative))).resolves.toBeUndefined();
    }

    const pkg = JSON.parse(await fs.readFile(path.join(root, 'package.json'), 'utf-8'));
    expect(pkg.type).toBe('module');
    // 子路径映射，miao-plugin 一类插件依赖它
    expect(pkg.imports['#yunzai']).toBe('./lib/index.js');
    expect(pkg.imports['#miao']).toContain('miao-plugin');
  });

  it('默认配置只在首次写入，不覆盖用户改动', async () => {
    const { ensureYunzaiRoot } = await import('../yunzai/bootstrap.js');
    const groupCfg = path.join(tmpRoot, 'config', 'config', 'group.yaml');
    await fs.writeFile(groupCfg, '# 用户自定义\ndefault:\n  botAlias: [喵喵]\n', 'utf-8');

    await ensureYunzaiRoot();

    expect(await fs.readFile(groupCfg, 'utf-8')).toContain('用户自定义');
  });
});

describe('未经修改的 Yunzai 插件包', () => {
  it('相对路径 import ../../../lib/plugins/plugin.js 能够解析', async () => {
    const { ensureYunzaiRoot, publishYunzaiRuntime } = await import('../yunzai/bootstrap.js');
    await ensureYunzaiRoot();

    // 垫片读的是 globalThis.__yunzaiRuntime
    const { YunzaiPlugin } = await import('../yunzai/plugin.js');
    const { common } = await import('../yunzai/common.js');
    const { segment } = await import('../yunzai/segment.js');
    publishYunzaiRuntime({ plugin: YunzaiPlugin, common, segment });

    // 把 fixture 整个复制进 plugins/，模拟用户"原封不动搬过来"
    const target = path.join(tmpRoot, 'plugins', 'fixture-yunzai-package');
    await fs.cp(FIXTURE, target, { recursive: true });

    const entry = path.join(target, 'index.js');
    const module = await import(`${entry}?t=${Date.now()}`);

    // index.js 内部 import 了 apps/hello.js，后者 import 了 lib/plugins/plugin.js
    // 与 lib/common/common.js —— 能走到这里就说明相对路径解析成功
    expect(module.apps).toBeDefined();
    expect(Object.keys(module.apps).sort()).toEqual(['Echo', 'Hello']);
  });

  it('插件类正确继承了 plugin 基类并保留 rule 定义', async () => {
    const target = path.join(tmpRoot, 'plugins', 'fixture-yunzai-package');
    const module = await import(`${path.join(target, 'index.js')}?t=${Date.now()}`);

    const hello = new module.apps.Hello();
    expect(hello.name).toBe('打招呼');
    expect(hello.priority).toBe(100);
    expect(hello.rule).toHaveLength(3);
    // 主人权限必须被保留下来，后面 convertYunzaiPlugin 要读它
    expect(hello.rule[2].permission).toBe('master');
    // 基类方法可用
    expect(typeof hello.reply).toBe('function');
    expect(typeof hello.setContext).toBe('function');
    expect(typeof hello.renderImg).toBe('function');
  });
});

describe('convertYunzaiPlugin', () => {
  it('把 rule 转成命令时保留 permission，不再一律当 public', async () => {
    const { convertYunzaiPlugin } = await import('../yunzai/index.js');
    const target = path.join(tmpRoot, 'plugins', 'fixture-yunzai-package');
    const module = await import(`${path.join(target, 'index.js')}?t=${Date.now()}`);

    const converted = convertYunzaiPlugin(new module.apps.Hello(), {} as never);
    expect(converted.commands).toHaveLength(3);

    const restart = converted.commands.find((c) => c.name === 'restart');
    expect(restart?.permission).toBe('master');

    const hello = converted.commands.find((c) => c.name === 'hello');
    expect(hello?.permission).toBe('all');
  });

  it('describe 会被采用（旧实现因运算符优先级永远拿不到）', async () => {
    const { convertYunzaiPlugin } = await import('../yunzai/index.js');
    const { YunzaiPlugin } = await import('../yunzai/plugin.js');

    class WithDescribe extends YunzaiPlugin {
      constructor() {
        super({
          name: 't',
          rule: [{ reg: '^#x$', fnc: 'run', describe: '这是描述' }],
        });
      }
      async run() {
        return true;
      }
    }

    const converted = convertYunzaiPlugin(new WithDescribe() as never, {} as never);
    expect(converted.commands[0].description).toBe('这是描述');
  });

  it('单对象形式的 task 不再被丢弃', async () => {
    const { convertYunzaiPlugin } = await import('../yunzai/index.js');
    const { YunzaiPlugin } = await import('../yunzai/plugin.js');

    class WithTask extends YunzaiPlugin {
      constructor() {
        super({
          name: 't',
          rule: [{ reg: '^#x$', fnc: 'run' }],
          // 云崽允许 task 是单个对象
          task: { name: '每分钟', cron: '* * * * *', fnc: 'tick' },
        });
      }
      async run() {
        return true;
      }
      async tick() {
        return true;
      }
    }

    const converted = convertYunzaiPlugin(new WithTask() as never, {} as never);
    expect(converted.tasks).toHaveLength(1);
    expect(converted.tasks[0].cron).toBe('* * * * *');
  });

  it('handler 保留 key 与 priority，供 Handler 总线注册', async () => {
    const { convertYunzaiPlugin } = await import('../yunzai/index.js');
    const { YunzaiPlugin } = await import('../yunzai/plugin.js');

    class WithHandler extends YunzaiPlugin {
      constructor() {
        super({
          name: 't',
          rule: [{ reg: '^#x$', fnc: 'run' }],
          handler: [{ key: 'mys.req.err', fn: 'onErr' }],
          namespace: 'test-ns',
        });
      }
      async run() {
        return true;
      }
      async onErr() {
        return 'handled';
      }
    }

    const converted = convertYunzaiPlugin(new WithHandler() as never, {} as never);
    expect(converted.handlers).toHaveLength(1);
    expect(converted.handlers[0].key).toBe('mys.req.err');
    expect(typeof converted.handlers[0].priority).toBe('number');
  });
});
