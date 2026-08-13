# ChatGPT Full Exporter

<p align="center">
  <img src="./assets/readme/chatgpt-exporter-showcase.svg" width="100%" alt="ChatGPT Full Exporter：单条导出、批量导出和导出完整会话功能预览">
</p>

<p align="center">
  <strong>把可见聊天内容整理成清晰、可复用的导出文件。</strong><br>
  单条导出、批量导出、完整会话导出，均在浏览器本地生成 Markdown；可按设置选择是否同时生成 JSON。
</p>

<p align="center">
  <code>v0.3.19</code>
  ·
  <code>Tampermonkey</code>
  ·
  <code>Markdown + JSON</code>
  ·
  <code>DOM only</code>
</p>

> 本项目不是 OpenAI 官方项目，也不代表 OpenAI。

## 适合什么场景

当一条 ChatGPT 回复值得保存，或者一段对话需要进入笔记、代码审查和后续整理流程时，直接在当前会话页面导出即可。脚本保留用户与 Assistant 的角色顺序，也会记录页面中正常展开后可见的工具调用等内容。

## 四种导出方式

| 操作 | 导出范围 | 适合场景 |
| --- | --- | --- |
| **单条导出** | 当前一条可见的 Assistant 回复 | 保存一条答案及其页面可见的展开内容 |
| **批量导出** | 勾选的 User / Assistant 消息 | 只保留一段对话中的重点消息 |
| **导出完整会话** | 自动增量扫描并确认边界后的整段会话 | 保存完整聊天记录 |
| **导出后续内容** | 当前 Assistant 消息及其之后的 User / Assistant 消息 | 从某条回复开始保存后续对话 |

Markdown 始终生成；JSON 默认生成，也可以通过工具栏中的“同时导出 JSON”开关关闭：

- **Markdown**：适合阅读、归档和继续编辑；消息使用 `role: "user"` / `role: "assistant"` 标注角色。
- **JSON**：默认生成，适合程序处理，包含会话元数据、消息顺序、捕获状态和可展开区段。
- 取消勾选后，单条、批量、已加载消息和完整会话四种模式都只保存 Markdown；设置会跨刷新保持。

## 安装

1. 在 Chrome 中安装并启用 Tampermonkey。
2. 新建用户脚本，将 [`chatgpt-full-exporter.user.js`](./chatgpt-full-exporter.user.js) 的完整内容粘贴进去并保存。
3. 打开或刷新 [ChatGPT](https://chatgpt.com/) 会话页面。

## 使用

### 导出一条回复

在 Assistant 回复下方点击 **单条导出**。工具栏中的“同时导出 JSON”默认勾选；保持勾选会保存 Markdown 和 JSON，取消后只保存 Markdown。

### 批量导出

1. 点击页面右下角 **批量导出**。
2. 勾选要保留的 User 或 Assistant 消息。
3. 点击 **导出选中**，然后在浏览器保存窗口中确认文件位置。

### 导出完整会话

1. 点击 **导出完整会话**。
2. 导出期间保持 ChatGPT 页面在前台运行；工具栏会显示“正在导出完整会话中…”和已发现的消息数量。
3. 等待扫描完成并确认保存窗口。需要中止时点击 **取消导出**。

浏览器后台运行页面时可能节流滚动、渲染和 DOM 更新。若页面结构、滚动容器或消息边界无法可靠确认，脚本会报告失败，而不会把部分结果伪装成完整会话。

### 导出后续内容

1. 在目标 Assistant 回复下方点击 **导出后续内容**。
2. 导出期间保持 ChatGPT 页面在前台运行；工具栏会显示已发现的消息数量，并提供 **取消导出**。
3. 脚本从当前 Assistant 回复开始向下导出，直到会话底部，不包含锚点之前的消息。
4. 设置行中的 **导出后恢复页面状态** 默认开启；关闭后，成功导出会停留在扫描结束位置，取消或失败仍会恢复页面状态。

该模式只读取当前页面 DOM 中可见的内容。正文中的文件引用名称可以保留，但不会通过悬浮卡片或侧边文件面板读取文件正文。

## 工作方式

```text
ChatGPT 页面 DOM
      │
      ├─ 定位消息角色、顺序和稳定身份
      │
      ├─ 捕获可见正文与正常展开的可见区段
      │
      └─ 生成 Markdown + JSON
             ├─ 单条回复
             ├─ 批量导出
             ├─ 完整会话
             └─ 后续内容
```

脚本不依赖 ChatGPT 私有 React 状态，也不调用未公开 API。完整会话模式会通过正常页面滚动进行自动增量扫描，并在边界和消息身份没有充分确认时停止。

## 输出示例

仓库内提供了与三种模式对应的结构示例：

- [`chatgpt-full-exporter.schema.example.json`](./chatgpt-full-exporter.schema.example.json)：单条 Assistant 回复；
- [`chatgpt-full-exporter.selection.schema.example.json`](./chatgpt-full-exporter.selection.schema.example.json)：User / Assistant 消息选择；
- [`chatgpt-full-exporter.conversation.schema.example.json`](./chatgpt-full-exporter.conversation.schema.example.json)：完整会话及发现状态。
- [`chatgpt-full-exporter.from-message.schema.example.json`](./chatgpt-full-exporter.from-message.schema.example.json)：从指定 Assistant 消息开始的后续内容。

完整会话 JSON 使用 `discovery_status: "complete"` 表示边界已确认；消息本身保留 `role`、`message_id`、`content_markdown` 和 `capture_status` 等字段。

Markdown 消息标题使用序号前置格式，例如：

```markdown
### 1 · 👤 用户消息
### 2 · 🤖 GPT 消息
```

其中 `GPT` 只是 Markdown 中更直观的展示名称；JSON 仍使用 `role: "assistant"`。

## 使用边界与隐私

脚本只读取当前页面 DOM 中用户可见，或由正常网页 UI 展开后可见的内容。它不会读取：

- Cookie、密码或 Local Storage；
- 私有 React 状态、系统提示词、隐藏推理 token 或私有思维链；
- 未公开 API 数据。

脚本不修改会话内容，不包含远程 API、遥测、第三方上传或外部运行依赖。导出内容在浏览器本地生成。

## 项目文件

| 文件 | 用途 |
| --- | --- |
| [`chatgpt-full-exporter.user.js`](./chatgpt-full-exporter.user.js) | userscript 源码 |
| [`test/chatgpt-full-exporter.test.js`](./test/chatgpt-full-exporter.test.js) | Node.js 内置测试 |
| [`assets/readme/chatgpt-exporter-showcase.svg`](./assets/readme/chatgpt-exporter-showcase.svg) | 三种导出方式的功能预览图 |
| `*.schema.example.json` | 三种导出模式的 JSON 结构示例 |

## 验证

项目不依赖 npm 包：

```bash
node --test test/chatgpt-full-exporter.test.js
node --check chatgpt-full-exporter.user.js
```

## 状态与许可证

当前公开版本为 `v0.3.19`，已完成真实 Chrome 验收；后续功能通过新的版本号和 Git tag 管理。

本项目采用 [MIT License](./LICENSE) 发布。
