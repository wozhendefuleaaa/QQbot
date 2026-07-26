import plugin from '../../../../lib/plugins/plugin.js'

/** 放在 apps 子目录里，验证递归扫描（官方 loader 只扫一层，我们放宽了） */
export class Deep extends plugin {
  constructor () {
    super({ name: '深层插件', rule: [{ reg: '^#深层$', fnc: 'run' }] })
  }
  async run () {
    await this.reply('deep ok')
    return true
  }
}
