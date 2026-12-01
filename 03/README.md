# 第 7 讲：智能体演示

本目录默认启动 `quiz-multi-agent.ts`：检索知识库 → 出题 → 审核，必要时重写一次。

## 课前准备

- 安装 Node.js 22.12 或更新版本、pnpm 10.26 或更新版本。
- 默认使用本地 Ollama。安装后，课前分别执行 `ollama pull qwen3:1.7b`（对话模型）和 `ollama pull bge-m3`（向量模型）；各下载一次，下载本身需要联网。
- 程序通过 Ollama 的本地接口生成向量，运行时不再从 Hugging Face 下载 MiniLM。启动前会检查所需模型是否存在。
- Chroma 及其启动命令包含在项目依赖中，无需学生另装 Python 或手工启动数据库。

## 学生运行

在本目录打开终端：

```powershell
cd "E:\WJH\2026-2027-1\AI大前端项目开发\demo\07\agent-demo-student-verified"
pnpm install
pnpm dev
```

`pnpm dev` 会检查模型服务、按需启动本地 Ollama 和 Chroma，等待服务可用后出题。默认主题为“闭包”；换主题使用 `pnpm dev "Promise"`。

本地 Ollama 使用 JSON 模式、关闭 Qwen 长推理，并限制回复长度，减少课堂等待；代码中的智能体 `think()` 仍然负责调用模型生成答案。

其他电脑请将 `cd` 后的路径换成实际解压目录，确认当前目录能看到 `package.json`。如果只有 `qwen3:8b`，在 `.env` 中设置 `LLM_MODEL=qwen3:8b`；本机默认使用已安装的 `qwen3:1.7b`。

终端会依次显示筛选后的 `[资料]`、每轮 `[草稿]` 和 `[审核]`，便于观察智能体如何合作。审核意见包含实际判断的正确选项索引和简短理由。

成功时输出 `question`、四个 `options` 和从 0 开始的 `answerIndex`。出题只围绕一个知识点构造同类选项；审核既检查语义，也核对唯一正确选项与答案索引。出题智能体保留历史以便改题，每轮审核使用独立实例，避免上一轮评价影响当前判断。

如果两轮均未通过，程序显示最后一条具体反馈并以退出码 1 结束，不会打印正常完成提示。模型仍可能生成错误或误审；不要通过强制返回 `pass:true` 或取消审核来掩盖问题。

这是单次执行的命令行程序，不会打开网页。出题结束或按 Ctrl+C 时，启动器会关闭本次创建的服务；运行前已存在的服务会继续运行。再次出题可重新执行 `pnpm dev`。数据库内容保存在 `chroma-data`。

## 模型配置

默认配置可直接使用，无需创建 `.env`。如需更换本地模型或使用在线接口，将 `.env.example` 复制为 `.env`，修改对应变量。在线接口示例：

```dotenv
LLM_BASE_URL=https://api.deepseek.com
LLM_API_KEY=填写真实密钥
LLM_MODEL=deepseek-chat
```

使用在线对话接口时，向量生成仍使用 Ollama `bge-m3`，因此仍需准备 Ollama 和向量模型；无需下载本地对话模型。向量服务可通过 `EMBEDDING_BASE_URL` 和 `EMBEDDING_MODEL` 配置。`.env` 已加入忽略规则，教学分发时不要包含真实密钥。已有终端环境变量优先于 `.env`。

从旧版更新时无需删除 `chroma-data`：新版按向量模型名称创建独立集合，避免与旧向量混用。相同模型标签的内容若被替换，则需要另建集合再导入。

## 其他入口

| 命令 | 用途 |
| --- | --- |
| `pnpm dev "闭包"` | 自动准备服务并运行多智能体出题 |
| `pnpm check` | 检查出题程序的 TypeScript 类型 |
| `pnpm test` | 教师使用：检查重复选项、错误答案索引和矛盾审核结论的处理 |
| `pnpm meal` | 独立运行完整点餐案例，使用该文件顶部的模型配置 |
| `pnpm meal:student` | 运行学生填空版；补全 TODO 后才会完成点餐 |
| `pnpm chroma` | 单独启动 Chroma，供排查问题使用 |
| `pnpm quiz "闭包"` | 仅运行出题文件，需要服务已启动 |

`pnpm dev` 只启动出题案例必需的进程，不会同时运行点餐案例或其他子目录中的项目。
