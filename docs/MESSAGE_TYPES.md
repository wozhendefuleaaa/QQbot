# 消息类型支持矩阵

所有平台的消息在进入存储前都会被归一化成 `MessageSegment[]`
（`backend/src/core/message/segment.ts`），这是全项目消息内容的唯一真相来源。
`Message.text` 是由段生成的纯文本表示，只用于预览与降级渲染。

## 段类型

| 段 | QQ 官方 收 | QQ 官方 发 | OneBot 收 | OneBot 发 | 前端渲染 |
| --- | :-: | :-: | :-: | :-: | :-: |
| `text` | ✅ | ✅ | ✅ | ✅ | ✅ |
| `image` | ✅ | ✅ | ✅ | ✅ | ✅ 懒加载 + 灯箱 |
| `record` 语音 | ✅ | ✅ | ✅ | ✅ | ✅ audio 控件 |
| `video` | ✅ | ✅ | ✅ | ✅ | ✅ video 控件 |
| `file` | ✅ | ✅ | ✅ | ✅ | ✅ 下载 |
| `at` | ✅ | ✅ | ✅ | ✅ | ✅ 内联高亮 |
| `reply` 引用 | ✅ | ⚠️ 仅频道 | ✅ | ✅ | ✅ 气泡顶部预览 |
| `face` 表情 | ✅ | ✅ | ✅ | ✅ | ✅ |
| `markdown` | — | ✅ | — | ⛔ 降级文本 | ✅ react-markdown |
| `keyboard` 按钮 | — | ✅ | — | ⛔ 降级文本 | ✅ 预览 |
| `ark` 卡片 | — | ✅ | — | ⛔ 降级文本 | ✅ 摘要 |
| `embed` | — | ⚠️ 仅频道/私信 | — | ⛔ | ✅ 摘要 |
| `forward` 合并转发 | ⛔ | ⛔ | ✅ | ✅ | ✅ 可展开 |
| `node` 转发节点 | ⛔ | ⛔ | ✅ | ✅ | ✅ |
| `json` / `xml` | — | ⛔ | ✅ | ✅ | ✅ 可折叠 |
| `poke` 戳一戳 | — | ⛔ | ✅ | ✅ | ✅ |
| `share` / `location` / `music` | — | ⛔ | ✅ | ✅ | ✅ 摘要 |
| `contact` / `dice` / `rps` / `shake` | — | ⛔ | ✅ | ✅ | ✅ |

✅ 支持 · ⚠️ 有条件 · ⛔ 平台不支持（发送时自动降级为文本） · — 平台无此概念

**引用回复的平台差异**：QQ 官方 v2 的群/单聊接口目前**不支持** `message_reference`
（官方文档标注「暂未支持」），只有频道接口支持。因此群聊里的「引用」实际是通过
被动回复的 `msg_id` 实现的关联，客户端不会显示引用气泡。

## QQ 官方事件

| 事件 (`t`) | 处理 |
| --- | --- |
| `GROUP_AT_MESSAGE_CREATE` / `GROUP_MESSAGE_CREATE` | 记录为群会话消息 |
| `C2C_MESSAGE_CREATE` | 记录为私聊消息 |
| `AT_MESSAGE_CREATE` / `MESSAGE_CREATE` | 记录为频道消息 |
| `DIRECT_MESSAGE_CREATE` | 记录为私信（peerId 用 guild_id） |
| `INTERACTION_CREATE` | 记录消息 + 自动 `PUT /interactions/{id}` 回执 |
| `FRIEND_ADD` / `FRIEND_DEL` | notice 通道 |
| `GROUP_ADD_ROBOT` / `GROUP_DEL_ROBOT` | notice 通道 |
| `GROUP_MEMBER_ADD` / `GROUP_MEMBER_REMOVE` | notice 通道 |
| `GROUP_MSG_REJECT` / `RECEIVE`、`C2C_MSG_REJECT` / `RECEIVE` | notice 通道 |
| `MESSAGE_AUDIT_PASS` / `MESSAGE_AUDIT_REJECT` | notice 通道 |
| `GUILD_*` / `CHANNEL_*` / `GUILD_MEMBER_*` | 记录日志 |
| `MESSAGE_REACTION_*` / `FORUM_*` / `AUDIO_*` | 记录日志 |
| `READY` / `RESUMED` | 网关生命周期 |

通知类事件走 `dispatchNotice()`，**不会**出现在会话列表里。

## OneBot v11 事件

| `post_type` | 处理 |
| --- | --- |
| `message` | `private` / `group` 均支持；优先解析 `message` 段数组，`raw_message` 作 CQ 码回退 |
| `notice` | `group_increase/decrease/admin/ban/recall/upload`、`friend_add/recall`、`notify`（poke/honor/lucky_king） |
| `request` | `friend` / `group`（add / invite） |
| `meta_event` | `lifecycle`（connect/enable/disable → 更新账号在线状态）、`heartbeat` |

### 已实现的 OneBot 动作

`send_msg` `send_private_msg` `send_group_msg` `send_group_forward_msg`
`send_private_forward_msg` `get_msg` `delete_msg` `set_group_ban`
`set_group_whole_ban` `set_group_kick` `set_group_card` `set_group_admin`
`set_group_leave` `set_group_special_title` `get_group_list` `get_group_info`
`get_group_member_list` `get_group_member_info` `get_friend_list`
`get_stranger_info` `get_login_info` `get_status` `get_version_info`
`set_friend_add_request` `set_group_add_request`

## 富媒体发送流程（QQ 官方）

官方不接受直接在消息体里带二进制，必须先上传拿 `file_info`：

```
URL 素材:  POST /v2/{users|groups}/{id}/files
           { file_type: 1|2|3|4, url, srv_send_msg: false }
           → { file_info }

本地文件:  POST .../upload_prepare → PUT 各分片预签名地址
           → POST .../upload_part_finish → POST .../files（带 upload_id）
           → { file_info }

发送:      POST .../messages
           { msg_type: 7, content: " ", media: { file_info } }
```

`file_type`：1 图片 · 2 视频 · 3 语音(silk) · 4 文件。

> `msg_type=7` 时 `content` 仍必须非空是官方已知 bug，约定填一个空格。
> 详见官方文档 `send-receive/send.md`，请不要「顺手修掉」。

大小限制：图片/语音 20MB、视频 30MB、文件 200MB（软限制），超过软限制会被平台
降级为文件类型，超过 200MB 硬限制直接报错。

## 被动回复与 msg_seq

唯一键是 `(msg_id, msg_seq)`，重复的组合会被服务端拒绝。要对同一条用户消息
回复多次，必须保持 `msg_id` 不变、`msg_seq` 从 1 递增。

有效期：群 5 分钟、C2C 60 分钟；超时报 `304027`。

`backend/src/core/qqbot/msg-seq.ts` 负责维护这个计数器，所有发送入口都会自动带上。

## 数据模型

```ts
type Message = {
  id: string;
  accountId: string;
  conversationId: string;
  direction: 'in' | 'out';
  text: string;                      // 由 toPlainText(segments) 生成
  segments?: MessageSegment[];       // 结构化内容
  createdAt: string;
  status?: 'pending' | 'sent' | 'failed';
  platformMessageId?: string | null; // 撤回/引用要用它，不是本地 id
  senderId?: string;                 // 群聊里的实际发送者
  senderName?: string;
  replyTo?: string;
  mentionedUsers?: string[];
};
```

段模型上线前的历史消息没有 `segments`，`store` 在加载时会由 `text` 反推出
一个 text 段，因此下游可以无条件读 `segments`，不需要数据迁移脚本。
