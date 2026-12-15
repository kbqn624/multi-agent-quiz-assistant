# 第 5 题（提高题）：基于高德 MCP 的多日旅游规划智能体

**实验任务**：使用 TypeScript 编写 `trip.ts`，通过 LangChain 的 `createAgent()` 将本地 Ollama 模型与高德 MCP 服务连接起来。用户输入城市和游玩天数，智能体根据查询结果选择下一步操作，生成每日行程、驾车路线、餐饮建议及人均预算。

## 实验要求

1. 接收城市和 1～7 天的整数天数。通过 stdio 启动高德 MCP 服务，用 `MCPAdapter.listTools()` 发现工具，结束或异常时关闭连接。
2. 将高德工具封装成下表中的三个操作，用 Zod 定义参数。**由模型选择操作及参数，不得用固定的函数调用序列代替智能体决策。**
3. 每天安排两个不同的景点，跨天按高德 POI ID 去重。搜索结果不足时允许换类别；路线过远时允许重新选点。没有有效路线或未完成提交时，提示失败，不编造结果。
4. 输出每日工具调用记录、景点名称和地址、驾车距离和时间、午晚餐、费用明细及全程合计。餐馆查无结果时如实说明。

| 模型可选操作 | 模型决定什么 | 内部调用的高德 MCP 工具 |
|---|---|---|
| `search` | 搜索哪类景点、是否补搜 | `maps_text_search` |
| `route` | 用哪两个候选编号、是否换一组 | `maps_search_detail`、`maps_direction_driving` |
| `meals` | 午餐靠近哪个景点、两餐关键词、何时提交 | `maps_around_search` |

## 运行与验收

在 `demo/lab08/06` 打开 PowerShell，启动 Ollama，确认 `ollama list` 中有 `qwen3:1.7b`；没有时执行 `ollama pull qwen3:1.7b`。实测环境：Node.js 26.14.0、pnpm 11.22.0、Ollama 0.40.21。

```powershell
pnpm install
$env:AMAP_MAPS_API_KEY = "你的高德 Web 服务 Key"
pnpm start 上海 2
```

**提交**：智能体与工具的核心代码、一次两日游的完整运行截图。任选一天，说明模型给出的景点编号如何转换成高德查询所需的坐标，并核对预算。

**如何判断是智能体？** `createAgent()` 基于 LangGraph 运行。模型发出工具调用，框架执行并把结果反馈给模型；例如候选不足时，模型可以再次选择 `search`。程序从 `AIMessage.tool_calls` 打印实际调用顺序，不要求每次相同。模型调用 `meals` 成功后，`returnDirect: true` 直接返回核实过的行程。外层循环只控制天数、去重和汇总。

**边界**：20 公里是换线提示，不是距离上限。驾车数据仅覆盖两处景点之间的路程。餐馆在景点周边 1.5 公里内查询，无匹配时改搜“餐厅”。教学估算按每人每天门票 80 元、两餐 120 元、交通每公里 3 元（向上取整，最低 15 元）、每晚住宿 250 元计算；最后一天不计住宿，不含往返城市的大交通。价格、开放时间及营业状态需另行确认。

参考：[LangChain 智能体](https://docs.langchain.com/oss/javascript/langchain/agents) · [MCP 适配器 2.x](https://docs.langchain.com/oss/javascript/langchain/mcp)
