/**
 * tsc 只编译 .ts，src/plugins 下的 .js / .mjs / .py / 资源文件不会进 dist。
 * 生产环境（node dist/index.js）用的是 dist/plugins，缺了这些文件就加载不到插件。
 */
import { cp, mkdir } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const src = path.join(root, 'src', 'plugins');
const dest = path.join(root, 'dist', 'plugins');

if (!existsSync(src)) {
  process.exit(0);
}

await mkdir(dest, { recursive: true });
await cp(src, dest, {
  recursive: true,
  // .ts 由 tsc 产出，不要用源文件覆盖编译产物
  filter: (source) => path.extname(source) !== '.ts',
});

console.log(`[build] 已复制插件资源 ${path.relative(root, src)} → ${path.relative(root, dest)}`);
