# ChatGPT Full Exporter

一个运行在 ChatGPT Web 页面中的 Tampermonkey userscript，用于把当前页面中可见或通过正常界面展开的内容导出为 Markdown 和 JSON。

当前候选版本：`v0.3.13`

> 本项目不是 OpenAI 官方项目，也不代表 OpenAI。

## 功能

- 单条 Assistant 回复导出；
- User/Assistant 消息选择导出；
- 完整会话导出；
- Markdown 与 JSON 双格式输出；
- 导出内容在浏览器本地生成，不上传到第三方服务。

## 安装

1. 在 Chrome 中安装并启用 Tampermonkey。
2. 新建用户脚本，将 `chatgpt-full-exporter.user.js` 的完整内容粘贴进去并保存。
3. 打开或刷新 `https://chatgpt.com/` 会话页面。

## 使用边界

脚本只读取当前页面 DOM 中用户可见或由正常网页 UI 展开的内容，不读取 Cookie、密码、Local Storage、私有 React 状态、系统提示词、隐藏推理 token、私有思维链或未公开 API 数据。

完整会话扫描依赖正常网页滚动和当前页面结构。扫描期间需要保持 ChatGPT 页面在前台；如果页面结构、滚动容器或边界无法可靠确认，脚本会报告失败，不把部分结果伪装成完整会话。

脚本不修改会话内容，不包含远程 API、遥测、第三方上传或外部依赖。

## 文件

- `chatgpt-full-exporter.user.js`：userscript 源码；
- `test/chatgpt-full-exporter.test.js`：Node.js 内置测试；
- `chatgpt-full-exporter.schema.example.json`：单条导出 JSON 示例；
- `chatgpt-full-exporter.selection.schema.example.json`：选择导出 JSON 示例；
- `chatgpt-full-exporter.conversation.schema.example.json`：完整会话导出 JSON 示例。

## 测试

项目不依赖 npm 包：

```bash
node --test test/chatgpt-full-exporter.test.js
node --check chatgpt-full-exporter.user.js
```

## 版本

当前候选基线为 `v0.3.13`。后续功能通过新的版本号和 Git tag 管理。

## 许可证状态

当前仓库候选尚未指定开源许可证，因此在许可证确认前不应作为公开开源项目发布。公开前需要确认代码与文档的发布权，并补充正式许可证文件。
