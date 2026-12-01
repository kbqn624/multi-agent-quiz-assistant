/**
 * 点餐推荐智能体——学生填空版（模拟天气，规避外网接口超时）
 *
 * 学习任务：补全“记忆、工具、思考、规划”四个组成部分。
 * 场景：查询城市气温，结合最近的推荐记录，连续推荐 5 次菜品。
 *
 * 建议顺序（搜索对应的 TODO 编号；同一步可能分布在不同位置）：
 * 步骤 1【记忆】1.1 初始化对话 → 1.2 初始化业务记录 → 1.3 保存推荐。
 * 步骤 2【工具】2.1 保存工具表 → 2.2 实现天气查询 → 2.3 注册 → 2.4 调用。
 * 步骤 3【思考】3.1 实现 think → 3.2 生成推荐 → 3.3 纠正重复推荐。
 * 步骤 4【规划】4.1 判断历史是否充足 → 4.2 限制重复类别 → 4.3 考虑低温。
 * 共 13 处 TODO。填空可以是一行表达式，也可以是多行语句。
 *
 * 填完所有位置再运行完整流程；步骤编号是学习顺序，不是代码执行顺序。
 *
 * 执行流程：工具取气温 → 规划输入 → 模型生成 → 校验/重试 → 保存业务记忆。
 * 概念边界：这是程序按规则编排的简化智能体；工具调用由代码决定，
 * 并未使用模型自主选择工具的 Function Calling，也没有实现 MCP。
 */

// ============================================================
// 已提供：环境配置与基础设施（本次不挖空）
// ============================================================
// const LLM_BASE_URL = "https://api.deepseek.com";
// const LLM_API_KEY = "替换成你的 API Key";
// const LLM_MODEL = "deepseek-chat";
const LLM_BASE_URL = "http://localhost:11434";
const LLM_API_KEY = "ollama";
const LLM_MODEL = "qwen3:1.7b"; // 改成自己已下载、可用的模型名称
const CITY = (process.argv[2] ?? "Beijing").trim();

type ChatMessage = { role: "system" | "user" | "assistant"; content: string };
type Meal = { category: string; dish: string };
type Recommendation = Meal & { reason: string };
type Weather = { city: string; temp: number };

/** 占位符：never 表示函数只会抛错，不会正常返回；填空后不再调用它。 */
function todo(step: string): never {
  throw new Error(`请先补全 TODO ${step}`);
}

async function callLLM(messages: ChatMessage[]): Promise<string> {
  const res = await fetch(`${LLM_BASE_URL}/v1/chat/completions`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${LLM_API_KEY}` },
    body: JSON.stringify({ model: LLM_MODEL, temperature: 0.7, messages }),
  });
  if (!res.ok) throw new Error(`模型请求失败：HTTP ${res.status}`);
  const data = await res.json();
  const content = data.choices?.[0]?.message?.content;
  if (typeof content !== "string" || !content.trim()) {
    throw new Error("模型没有返回有效文本，请检查接口配置和模型响应。");
  }
  return content;
}

function parseJSON<T>(raw: string): T {
  return JSON.parse(raw.trim().replace(/^```json|```$/g, "").trim()) as T;
}

// as T 只是 TypeScript 类型断言，不能保证模型真的返回了正确字段。
// 因此解析后还要检查；不合格的结果不能写入推荐记录。
function parseMeal(raw: string): Recommendation {
  const value = parseJSON<Partial<Recommendation> | null>(raw);
  const categories = ["川菜", "粤菜", "湘菜", "鲁菜", "面食", "汤羹", "凉菜", "甜点"];
  if (
    !value || typeof value.category !== "string" || !categories.includes(value.category) ||
    typeof value.dish !== "string" || !value.dish.trim() ||
    typeof value.reason !== "string" || !value.reason.trim()
  ) {
    throw new Error("推荐格式不正确：需要有效的 category、dish 和 reason。");
  }
  return value as Recommendation;
}

// ============================================================
// Agent 基类：通用的对话记忆、工具表、模型调用能力
// ============================================================
abstract class Agent {
  // 对话记忆：保存系统角色、发给模型的输入、模型的完整回复。
  // 应用每次重新发送这些消息，模型才能利用上下文；这不是训练模型。
  memory: ChatMessage[];

  // 工具表：键是工具名，值是异步函数；保存函数本身，不是执行后的结果。
  tools: Record<string, (...args: any[]) => Promise<any>>;

  constructor(systemPrompt: string, tools: Agent["tools"] = {}) {
    // TODO 1.1【记忆：初始化对话】
    this.memory = [{ role: "system", content: systemPrompt }];

    // TODO 2.1【工具：保存工具表】
    this.tools = tools;
  }

  protected async think(input: string): Promise<string> {
    // TODO 3.1【思考：让模型基于上下文生成回复】
    const userMsg: ChatMessage = { role: "user", content: input };
    const sendMessages = [...this.memory, userMsg];
    const replyContent = await callLLM(sendMessages);
    const assistantMsg: ChatMessage = { role: "assistant", content: replyContent };
    this.memory.push(userMsg, assistantMsg);
    return replyContent;
  }
}

// ============================================================
// 工具实现：【修改为模拟天气，不再请求外网】，满足作业要求
// ============================================================
async function getWeather(city: string): Promise<Weather> {
  // TODO 2.2【工具：实现天气查询】
  if (!city.trim()) throw new Error("城市名称不能为空");
  // 模拟气温，广州默认26℃，北京默认12℃
  let temp = 25;
  const name = city;
  if (city.toLowerCase().includes("beijing")) temp = 12;
  if (city.toLowerCase().includes("guangzhou")) temp = 26;
  return { city: name, temp };
}

// ============================================================
// MealAgent：把四个组成部分连接成点餐推荐流程
// ============================================================
class MealAgent extends Agent {
  // TODO 1.2【记忆：初始化业务记录】
  private history: Meal[] = [];

  constructor() {
    super(
      `你是点餐推荐智能体，根据气温和最近的推荐记录推荐一道具体菜品。
category 必须从以下类别中选择一个：川菜、粤菜、湘菜、鲁菜、面食、汤羹、凉菜、甜点。
禁止使用"热菜""肉菜""家常菜"这类笼统的类别名。
每次只推荐一道菜，只输出 JSON：{"category":"...","dish":"...","reason":"..."}`,
      // TODO 2.3【工具：注册天气工具】
      { getWeather }
    );
  }

  async recommend(): Promise<Meal> {
    // TODO 2.4【工具：调用天气工具】
    const { city, temp }: Weather = await this.tools.getWeather(CITY);

    // TODO 4.1【规划：判断历史是否足够】
    let hint: string;
    if (this.history.length < 3) {
      hint = "历史不足，推荐一道大众喜欢的菜";
    } else {
      const recent = this.history.slice(-3);
      hint = `最近3条推荐记录：${JSON.stringify(recent)}`;
    }

    // TODO 4.2【规划：提前提出避免重复的要求】
    if (this.history.length >= 3) {
      const last1 = this.history.at(-1)!.category;
      const last2 = this.history.at(-2)!.category;
      if (last1 === last2) {
        hint += `，已连续两次推荐${last1}，本次换类别`;
      }
    }

    // TODO 4.3【规划：加入天气因素】
    if (temp < 15) {
      hint += `，当前城市${city}气温${temp}℃，优先推荐暖身菜品（如炖菜或汤羹）`;
    }

    // TODO 3.2【思考：执行规划好的输入】
    let thought: string = await this.think(hint);
    let meal = parseMeal(thought);

    // 已提供：反馈检查。规划在生成前给建议，检查在生成后看结果。
    // 延续原程序：只要和上一次类别相同，就纠正一次；
    // 因此它比步骤 4.2 的“连续两次同类别”触发条件更严格。
    const lastCategory = this.history.at(-1)?.category;
    if (lastCategory && meal.category === lastCategory) {
      const correction = `你刚才推荐的类别"${meal.category}"和上一次重复了，请从其他类别中重新推荐，只输出 JSON。`;
      // TODO 3.3【思考：根据反馈再次生成】
      thought = await this.think(correction);
      meal = parseMeal(thought);
    }
    // 本例最多重试一次；提示与重试都不能保证模型一定换类别。
    // 被纠正的候选回复会留在对话记忆中，但不应写入业务记录。

    // TODO 1.3【记忆：保存本轮结果】
    this.history.push({ category: meal.category, dish: meal.dish });
    return meal;
  }
}

// ============================================================
// 已提供：连续演示 5 次，复用同一个实例才能保留跨轮记忆
// ============================================================
async function main() {
  if (!CITY) throw new Error("城市名不能为空，例如：Beijing。");
  const agent = new MealAgent();
  for (let round = 1; round <= 5; round++) {
    const meal = await agent.recommend();
    console.log(`第 ${round} 次推荐：`, meal);
  }
}

main().catch((error: unknown) => {
  console.error("运行停止：", error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
