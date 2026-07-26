/**
 * 云崽插件示例。
 *
 * 这个文件演示的是**本平台内置插件目录**下的写法：直接写一个带 `rule` 数组的类。
 * 如果你要移植现成的 Yunzai 插件包，请把整个包放进 `backend/yunzai/plugins/`，
 * 那里可以原样使用 `import plugin from '../../../lib/plugins/plugin.js'`，
 * 不需要照抄本文件的形式。详见 docs/YUNZAI_MIGRATION.md。
 */

/** `initYunzaiGlobals()` 注入的全局对象 */
declare const segment: {
  text: (text: string) => unknown;
  image: (file: string) => unknown;
  at: (qq: string | number, name?: string) => unknown;
};

export class ExampleYunzaiPlugin {
  name = '云崽示例插件';
  dsc = '演示云崽插件适配功能';
  event = 'message';
  priority = 1000;
  enable = true;

  /** 云崽会把当前事件挂在 this.e 上 */
  e: any;

  rule: Array<{
    reg?: string | RegExp;
    atBot?: boolean;
    fnc: string;
    describe?: string;
    permission?: 'master' | 'owner' | 'admin' | 'all';
  }> = [
    { reg: '^#你好$', fnc: 'hello', describe: '打招呼' },
    { reg: '^#时间$', fnc: 'getTime', describe: '获取当前时间' },
    { reg: '^#复读\\s*(.+)$', fnc: 'repeat', describe: '复读消息' },
    { reg: '^#图片$', fnc: 'sendImage', describe: '发送图片示例' },
    { reg: '^#at$', fnc: 'atSender', describe: '@发送者' },
    { reg: '^#我的图$', fnc: 'showMyImages', describe: '回显你发的图片' },
    // permission 会被真正校验：非主人执行会被拒绝
    { reg: '^#示例重启$', fnc: 'restart', describe: '仅主人可用', permission: 'master' },
  ];

  async hello(e: any): Promise<boolean> {
    await e.reply('你好！我是通过云崽插件适配运行的机器人 🎉');
    return true;
  }

  async getTime(e: any): Promise<boolean> {
    const timeStr = new Date().toLocaleString('zh-CN', {
      timeZone: 'Asia/Shanghai',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
    await e.reply(`当前时间：${timeStr}`);
    return true;
  }

  async repeat(e: any): Promise<boolean> {
    // 用 e.msg（纯文本）而不是 e.message（消息段数组）—— 后者没有 .match 方法
    const match = String(e.msg || '').match(/^#复读\s*(.+)$/);
    if (!match) return false;
    await e.reply(`你说了：${match[1]}`);
    return true;
  }

  async sendImage(e: any): Promise<boolean> {
    // segment.image 现在会真正发出图片，而不是 [图片:url] 文本
    await e.reply(
      segment.image('https://cdn.jsdelivr.net/gh/twitter/twemoji/assets/72x72/1f916.png'),
    );
    return true;
  }

  async atSender(e: any): Promise<boolean> {
    await e.reply([segment.at(e.user_id, e.sender?.nickname), segment.text(' 我@了你！')]);
    return true;
  }

  /** 演示 e.img：收到的图片 URL 数组 */
  async showMyImages(e: any): Promise<boolean> {
    if (!e.img?.length) {
      await e.reply('你这条消息里没有图片，试试带图发送 #我的图');
      return true;
    }
    await e.reply([segment.text(`收到 ${e.img.length} 张图：`), segment.image(e.img[0])]);
    return true;
  }

  async restart(e: any): Promise<boolean> {
    await e.reply('（示例）只有主人能看到这条消息');
    return true;
  }
}

export default ExampleYunzaiPlugin;
