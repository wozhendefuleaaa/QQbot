/**
 * 完全按真实 Yunzai 插件写法编写：通过相对路径 import 框架。
 * 旧兼容层没有 lib/ 目录，这一行就会 ERR_MODULE_NOT_FOUND。
 */
import plugin from '../../../lib/plugins/plugin.js'
import common from '../../../lib/common/common.js'

/** 一个文件里导出两个插件类，验证加载器不再只注册第一个 */
export class Hello extends plugin {
  constructor () {
    super({
      name: '打招呼',
      dsc: '测试用插件',
      event: 'message',
      priority: 100,
      rule: [
        { reg: '^#你好$', fnc: 'hello' },
        { reg: '^#图$', fnc: 'sendImage' },
        // 主人命令：非主人执行时必须被拒绝
        { reg: '^#重启$', fnc: 'restart', permission: 'master' }
      ]
    })
  }

  async hello () {
    await this.reply('你好呀')
    return true
  }

  async sendImage () {
    // segment 是注入的全局对象，这里发的必须是真图片而不是 [图片:url] 文本
    await this.reply(segment.image('https://example.test/a.png'))
    return true
  }

  async restart () {
    await this.reply('正在重启')
    return true
  }
}

export class Echo extends plugin {
  constructor () {
    super({
      name: '复读',
      dsc: '第二个插件类',
      rule: [{ reg: '^#复读', fnc: 'echo' }]
    })
  }

  async echo () {
    await common.sleep(1)
    await this.reply(this.e.msg.replace(/^#复读\s*/, ''))
    return true
  }
}
