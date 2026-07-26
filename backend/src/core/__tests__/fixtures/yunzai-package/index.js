/**
 * 真实 Yunzai 插件包入口的标准写法：扫描 apps/ 并导出 apps 对象。
 * 这个 fixture 完全按真实插件的写法编写，不为本平台做任何适配 ——
 * 它能被加载，才说明「原封不动搬过来就能用」是真的。
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const appsDir = path.join(__dirname, 'apps')

const files = fs.readdirSync(appsDir).filter((file) => file.endsWith('.js'))

const apps = {}
for (const file of files) {
  const mod = await import(`./apps/${file}`)
  for (const [exportName, value] of Object.entries(mod)) {
    apps[exportName] = value
  }
}

export { apps }
