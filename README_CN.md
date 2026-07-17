# ST-Auto-Regenerate-524

[English](README.md)

一个零配置的 SillyTavern 前端扩展：上游明确返回 HTTP 524 后，自动等待 3 秒并执行原生 Regenerate。

## 功能

- 同时识别直接 HTTP `524` 和 SSE 中结构化的 `error.status = 524`。
- 固定等待 3 秒，然后调用 SillyTavern 原生 `Generate('regenerate')`。
- 每次重试重新组装角色卡、聊天历史、世界书和扩展提示词。
- 删除本次失败产生的空回复、`...` 或部分助手回复。
- 不重复用户消息；页面保持打开时无限重试，直到成功。
- 点击停止、切换聊天/角色或关闭页面会立即取消。
- 不作用于群聊、Swipe、Continue、quiet/dry-run 和自动/后台生成。
- 不模糊匹配错误文本中的“524”；只有明确状态值才会重试。

## 使用条件

- SillyTavern 1.14.0 或更高版本。
- Chat Completions 流式输出已启用（`stream_openai=true`）。
- 524 响应最终能够到达浏览器。

本扩展不发送 SSE 心跳，不修改 Caddy/Cloudflare，不延长代理超时，也不安装服务端插件。

## 一键安装

1. 打开 SillyTavern 的“扩展”。
2. 选择“安装扩展”。
3. 粘贴以下地址：

   ```text
   https://github.com/syxupu/ST-Auto-Regenerate-524
   ```

4. 点击“为我安装”，并确认 **Auto Regenerate on 524** 已启用。

扩展没有设置面板；在“管理扩展”中禁用即可完全停止其行为。

## 重试与计费提示

每次 Regenerate 都是一次新的 API 请求，可能产生重复计费。只要页面未关闭且当前单角色聊天未切换，524 重试次数没有上限。

只有状态 524 会自动重试。HTTP 429/500、网络错误、HTTP 200 空内容和用户取消均交回 SillyTavern 原生错误处理。

## 开发与测试

无需构建，也没有运行时依赖。

```bash
npm run check
npm test
```

扩展使用原生 ES Module 和 Node 内置测试运行器。`fetch` 包装器支持与其他扩展串联：它包装加载时已有的 `fetch`，卸载时也只恢复自己仍占用的包装层。

## 许可证

[GNU Affero General Public License v3.0](LICENSE)
