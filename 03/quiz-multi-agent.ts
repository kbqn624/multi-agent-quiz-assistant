// 多智能体出题助手——Agent 抽象版
//
// 这一版把"智能体"的四个核心特征，固定成代码里能直接指出来的东西，
// 而不是藏在一堆看起来差不多的函数里：
//
//   记忆 Memory —— this.memory：智能体自己的对话历史。
//                比如出题智能体被打回重写时，审核意见是存进它自己的 memory 里的，
//                不是靠外面再传一个参数进去——这才是"记住上一轮发生了什么"。
//   工具 Tools  —— this.tools：智能体能调用的外部能力。
//                只有检索智能体真的需要"动手做事"（查向量库），所以只有它拥有工具。
//   思考 Think  —— this.think()：把当前 memory 喂给 LLM，拿到一段推理/结论文本。
//                这是所有智能体共用的通用能力，写在基类里。
//   规划 Plan   —— 每个智能体自己的 plan()：把"思考"出来的文本，
//                翻译成"这一步具体要做什么"——是否调用工具、是否放行、是否重写。
//                这是每个角色特有的逻辑，写在各自的子类里。
//
// 知识库来源：./js-notes.txt（按行切分，每行一个知识点）
// 向量检索：ChromaDB + Ollama bge-m3 embedding（真实 RAG 整合）
//
// 在本文件所在目录执行 pnpm install，然后 pnpm dev。
// pnpm dev 自动准备服务并运行本文件；也可以 pnpm dev "Promise" 指定主题。
// 默认使用本地 Ollama；课前准备、在线模型配置与其他命令见 README.md。

import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import http from "node:http";
import { spawn, type ChildProcess } from "node:child_process";
import { URL, fileURLToPath } from "node:url";
import { ChromaClient, type EmbeddingFunction } from "chromadb";
import { LLM_BASE_URL, LLM_API_KEY, LLM_MODEL, CHROMA_URL, EMBEDDING_BASE_URL, EMBEDDING_MODEL } from "./config.mjs";
import { QuizFormatError, validateQuiz, validateReview, type Quiz, type Review } from "./quiz-validation.js";

// 不同向量模型使用不同集合，避免与旧 MiniLM 的向量维度混用；旧数据保留。
const modelId = createHash("sha256").update(EMBEDDING_MODEL).digest("hex").slice(0, 12);
const COLLECTION_NAME = `js-notes-ollama-${modelId}`;
// fs 可以直接读取 URL，兼容 Windows 盘符与中文路径。
const NOTES_PATH = new URL("./js-notes.txt", import.meta.url);
// 本文件所在目录，用来定位自动启动 Chroma 的启动脚本。
const PROJECT_DIR = path.dirname(fileURLToPath(import.meta.url));

// ============================================================
// 基础设施部分：LLM 调用、JSON 解析、向量检索工具
// 这些是所有智能体共用的"底层能力"，本身不属于某一个智能体。
// ============================================================

type ChatMessage = { role: "system" | "user" | "assistant"; content: string };

async function callLLM(messages: ChatMessage[]): Promise<string> {
  // 课堂只需要简短 JSON 结果。Ollama 原生接口可以关闭 Qwen 的长推理模式。
  // 智能体的 think() 仍会调用模型；这里的 think:false 是模型服务的生成选项。
  const localOllama = LLM_API_KEY === "ollama" || new URL(LLM_BASE_URL).port === "11434";
  const endpoint = localOllama ? "/api/chat" : "/v1/chat/completions";
  const body = localOllama
    ? { model: LLM_MODEL, messages, stream: false, think: false, format: "json",
        options: { temperature: 0.1, num_predict: 768 } }
    : { model: LLM_MODEL, messages, temperature: 0.1, max_tokens: 768,
        response_format: { type: "json_object" } };
  const res = await fetch(`${LLM_BASE_URL}${endpoint}`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${LLM_API_KEY}` },
    // JSON 模式约束格式；降低随机性帮助课堂复现，但不能保证内容正确。
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(180000),
  });
  if (!res.ok) throw new Error(`模型请求失败：HTTP ${res.status}，请检查 .env 中的模型地址、密钥和名称。`);
  const data = await res.json();
  const content = localOllama ? data.message?.content : data.choices?.[0]?.message?.content;
  if (typeof content !== "string" || !content.trim()) throw new Error("模型没有返回有效文本。");
  return content;
}

function parseJSON<T>(raw: string): T {
  return JSON.parse(raw.trim().replace(/^```json|```$/g, "").trim()) as T;
}

/** 调用已下载到 Ollama 的向量模型，生成供 Chroma 存储和检索的向量。 */
class OllamaEmbeddingFunction implements EmbeddingFunction {
  async generate(texts: string[]): Promise<number[][]> {
    if (texts.length === 0) return [];
    let response: Response;
    try {
      response = await fetch(`${EMBEDDING_BASE_URL}/api/embed`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ model: EMBEDDING_MODEL, input: texts, truncate: false }),
        signal: AbortSignal.timeout(180000),
      });
    } catch {
      throw new Error(`无法连接向量服务或请求超时：${EMBEDDING_BASE_URL}。请确认 Ollama 已启动。`);
    }
    if (!response.ok) {
      const detail = await response.text();
      throw new Error(`向量生成失败（HTTP ${response.status}）：${detail}。请确认已执行 ollama pull ${EMBEDDING_MODEL}。`);
    }
    const data = await response.json();
    const vectors: unknown = data.embeddings;
    if (!Array.isArray(vectors) || vectors.length !== texts.length ||
      vectors.some((vector) => !Array.isArray(vector) || vector.length === 0 ||
        vector.some((value: unknown) => typeof value !== "number" || !Number.isFinite(value)))) {
      throw new Error("向量服务返回的 embeddings 格式不正确。");
    }
    if (vectors.some((vector) => vector.length !== vectors[0].length)) {
      throw new Error("向量服务返回了不同维度的向量。");
    }
    return vectors as number[][];
  }
}

const chromaAddress = new URL(CHROMA_URL);
const chroma = new ChromaClient({
  host: chromaAddress.hostname,
  port: Number(chromaAddress.port || (chromaAddress.protocol === "https:" ? 443 : 80)),
  ssl: chromaAddress.protocol === "https:",
});
const embeddingFunction = new OllamaEmbeddingFunction();

// ------------------------------------------------------------
// 自动准备 Chroma：先探测向量库是否在线，不在线就由本文件自动拉起。
// 这样只运行 `pnpm exec tsx quiz-multi-agent.ts` 也能直接出题，
// 不必再另开一个终端手工启动数据库，避免 "Failed to connect to chromadb"。
// ------------------------------------------------------------
let chromaProcess: ChildProcess | null = null;
let chromaStarting: Promise<void> | null = null;

function stopChroma() {
  const child = chromaProcess;
  if (!child?.pid) return;
  chromaProcess = null;
  // Windows 上服务包装器可能还有子进程，按进程树清理。
  if (process.platform === "win32") {
    spawn("taskkill", ["/PID", String(child.pid), "/T", "/F"], { stdio: "ignore", windowsHide: true });
  } else {
    try { process.kill(child.pid, "SIGTERM"); } catch { /* 进程已退出 */ }
  }
}

async function chromaAlive(): Promise<boolean> {
  try {
    const res = await fetch(`${CHROMA_URL}/api/v2/heartbeat`, { signal: AbortSignal.timeout(1500) });
    if (!res.ok) return false;
    const data = await res.json();
    return data != null && "nanosecond heartbeat" in Object(data);
  } catch {
    return false;
  }
}

async function ensureChromaServer(): Promise<void> {
  if (await chromaAlive()) return;
  if (!chromaStarting) {
    chromaStarting = (async () => {
      const address = new URL(CHROMA_URL);
      if (!["localhost", "127.0.0.1", "[::1]"].includes(address.hostname)) {
        throw new Error(`无法连接 Chroma：${CHROMA_URL}，请先启动该服务。`);
      }
      console.log(`[数据库] 未检测到 Chroma，正在自动启动：${CHROMA_URL}`);
      chromaProcess = spawn(process.execPath, [path.join(PROJECT_DIR, "scripts/serve-chroma.mjs")], {
        cwd: PROJECT_DIR,
        env: { ...process.env, RUST_LOG: process.env.RUST_LOG ?? "error" },
        stdio: "ignore",
        windowsHide: true,
      });
      chromaProcess.once("exit", () => { chromaProcess = null; });

      const deadline = Date.now() + 90000;
      while (Date.now() < deadline) {
        if (await chromaAlive()) {
          console.log("[数据库] Chroma 已就绪。");
          return;
        }
        await new Promise((resolve) => setTimeout(resolve, 500));
      }
      stopChroma();
      throw new Error("Chroma 启动超时，请检查 8000 端口是否被占用，或执行 pnpm chroma 查看报错。");
    })().finally(() => { chromaStarting = null; });
  }
  await chromaStarting;
}

// 出题结束或按 Ctrl+C 时，关掉本次自动启动的数据库；原先已运行的实例不受影响。
for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.once(signal, () => {
    stopChroma();
    process.exit(0);
  });
}
process.once("exit", stopChroma);

async function ensureCollection() {
  const collection = await chroma.getOrCreateCollection({
    name: COLLECTION_NAME,
    embeddingFunction,
    metadata: { "hnsw:space": "cosine" },
  });

  if ((await collection.count()) === 0) {
    console.log(`[知识库] 首次导入笔记，通过 Ollama ${EMBEDDING_MODEL} 生成向量……`);
    const notes = fs
      .readFileSync(NOTES_PATH, "utf-8")
      .split("\n")
      .map((l) => l.trim())
      .filter(Boolean);
    await collection.add({ ids: notes.map((_, i) => `note-${i}`), documents: notes });
  }
  return collection;
}

/** "向量检索"工具：输入主题，返回 top-3 知识点及其 cosine 距离（越小越相似）。*/
async function vectorSearch(topic: string): Promise<{ snippets: string[]; distances: number[] }> {
  const collection = await ensureCollection();
  const result = await collection.query({ queryTexts: [topic], nResults: 3 });
  const snippets = (result.documents[0] ?? []).filter((d): d is string => d !== null);
  const distances = (result.distances?.[0] ?? []) as number[];
  return { snippets, distances };
}

// ============================================================
// Agent 基类：固定"记忆"和"思考"这两个通用能力
// ============================================================

abstract class Agent {
  /** 记忆：这个智能体自己的对话历史，跨多轮 think() 调用持续累积。 */
  memory: ChatMessage[];
  /** 工具：这个智能体能调用的外部能力；不需要动手做事的智能体，这里就是空对象。 */
  tools: Record<string, (...args: any[]) => Promise<any>>;

  constructor(systemPrompt: string, tools: Agent["tools"] = {}) {
    this.memory = [{ role: "system", content: systemPrompt }];
    this.tools = tools;
  }

  /** 思考：把新的输入追加进记忆，交给 LLM，再把 LLM 的回复也存回记忆。 */
  protected async think(input: string): Promise<string> {
    this.memory.push({ role: "user", content: input });
    const thought = await callLLM(this.memory);
    this.memory.push({ role: "assistant", content: thought });
    return thought;
  }
}

// ============================================================
// 智能体①：检索智能体
//   工具：vectorSearch（它手里唯一能动手做的事）
//   思考：拿到检索结果和距离后，判断这些资料是否真的跟主题相关
//   规划：根据思考结果，决定资料要不要继续往下传给出题智能体
// ============================================================

class RetrievalAgent extends Agent {
  constructor() {
    super(
      `你是检索智能体。你会收到一个复习主题，以及向量检索返回的资料和 cosine 距离（越小越相似）。
从候选资料中选择直接解释该主题、足够支撑出题的资料编号。不要因为距离较小就保留无关知识。
资料编号从 1 开始。只输出 JSON：{"sourceIds":[1,2]}；无相关资料时输出 {"sourceIds":[]}。`,
      { vectorSearch }
    );
  }

  async plan(topic: string): Promise<{ relevant: boolean; snippets: string[] }> {
    // 规划第一步：这个角色手里只有一个工具，直接调用它去拿资料
    const { snippets, distances } = await this.tools.vectorSearch(topic);
    if (snippets.length === 0) return { relevant: false, snippets: [] };

    // 思考：把"检索结果 + 距离"这个观察结果交给 LLM，由它判断相关性
    const observation = snippets
      .map((s: string, i: number) => `资料${i + 1}（距离 ${distances[i].toFixed(3)}）：${s}`)
      .join("\n");
    const thought = await this.think(`主题：${topic}\n检索结果：\n${observation}`);
    const result = parseJSON<{ sourceIds?: unknown } | null>(thought);
    if (!result || !Array.isArray(result.sourceIds) || result.sourceIds.some(
      (id) => !Number.isInteger(id) || id < 1 || id > snippets.length
    )) throw new Error("检索智能体返回了无效的资料编号。");
    const selected = [...new Set<number>(result.sourceIds)].map((id) => snippets[id - 1]);

    // 规划第二步：只放行筛选后的资料，不把无关的近邻结果一起交给出题智能体。
    return { relevant: selected.length > 0, snippets: selected };
  }
}

// ============================================================
// 智能体②：出题智能体
//   工具：无——它不需要动手做事，只需要资料和语言能力
//   思考：依据资料（以及可能存在的审核意见）生成一道题
//   规划：决定这一轮该怎么措辞——首次直接出题，还是带着审核意见重写
// ============================================================

class QuestionAgent extends Agent {
  constructor() {
    super(`你是出题智能体。根据资料出一道适合初学者的四选项单选题。
规则：
1. 只考与主题相关的一个知识点，题干清楚具体，优先用正向提问。
2. 四个选项必须回答同一个问题，只有一个选项正确；正确答案必须由资料直接支持。
3. 其他三个选项应是同一知识点的明确错误说法，例如颠倒条件或否定关键特征。
   不要把应用、定义等不同角度的真命题混在选项里，不要加入无关知识点凑数。
   干扰项可以对资料中的概念做错误改写，无需照抄资料；不要引入新概念或有争议的表述。
   干扰项必须能被明确判定为错误，不能是“资料没提到”或“部分正确”的表述。
   输出前逐个核对四个选项，确认除 answerIndex 指向的那一项外，其余三项都明确错误。
4. 四个选项内容不能重复，不要给选项加 A/B/C/D 标签；answerIndex 从 0 开始，必须指向唯一正确答案。
5. 收到审核意见时，检查上一题的全部选项并改正，不能只换一种措辞保留原问题。
6. 四个选项必须围绕同一个知识点；资料里如果还有别的知识点，不要把那个知识点的正确说法
   直接搬进选项。例如资料分别讲了“闭包定义”和“闭包用途”，题目问定义时，就不能把用途的正确描述当选项。
7. 审核意见指出某个选项其实也正确时，必须改写这些被点名的选项，使它们变成明确错误的说法，
   不得原样重复上一题。
只输出 JSON：{"question":"...","options":["...","...","...","..."],"answerIndex":0}`);
  }

  // feedback 是审核智能体传过来的新信息，没法凭空出现在记忆里，必须有人告诉它；
  // 但"我上一次出的题目具体是什么"不需要再专门传一遍——因为 this.memory 里
  // 已经留着上一轮的输入和输出，LLM 看到的是完整的历史，而不是一句孤立的反馈。
  async plan(topic: string, snippets: string[], feedback?: string) {
    const material = snippets.map((s, i) => `资料${i + 1}：${s}`).join("\n");

    // 规划：根据"是不是第一次出题"，决定这一轮输入该怎么写
    const input = feedback
      ? `主题：${topic}\n资料：\n${material}\n上一次审核意见：${feedback}，请据此修改后重新出题`
      : `主题：${topic}\n资料：\n${material}`;

    const thought = await this.think(input);
    try {
      return validateQuiz(parseJSON<unknown>(thought));
    } catch (error) {
      throw new QuizFormatError(error instanceof Error ? error.message : "题目 JSON 格式不正确。");
    }
  }
}

// ============================================================
// 智能体③：审核智能体
//   工具：无
//   思考：独立检查"能否从资料推出"和"是否只有一个正确答案"
//   规划：把检查结果翻译成"通过"或"打回重写 + 具体修改意见"
// ============================================================

class ReviewAgent extends Agent {
  constructor() {
    super(`你是独立的审核智能体，只审核本轮题目。
先依据题干和资料，逐项判断哪些选项正确，再核对 answerIndex，所有选项索引从 0 开始。
通过条件：题意清楚；正确答案有资料依据；恰好一个选项正确，且与 answerIndex 一致。
干扰项本来就应该是错误说法，不要因为某个干扰项错误或未被资料支持就拒绝整题。
判断选项是否回答题干，不要把与题干无关的真命题当成正确答案。
资料里常有多条知识点：如果某个选项陈述的是资料中另一个知识点，而题干问的是本条知识点，
即使该说法本身正确，也算答非所问，不计入 correctIndexes。
不要求正确答案逐字照抄资料；语义一致可以通过，但答案歧义、多解、标注错误必须拒绝。
反馈必须简短具体：说明有问题的选项索引、问题及修改方向；通过时说明对应的资料依据。
只输出 JSON：{"pass":true,"correctIndexes":[0],"feedback":"简短审核意见"}。
未通过时 pass 为 false，correctIndexes 列出实际正确的选项；没有正确项则为 []。`);
  }

  async plan(snippets: string[], draft: Quiz): Promise<Review> {
    const material = snippets.map((s, i) => `资料${i + 1}：${s}`).join("\n");
    const thought = await this.think(`资料：\n${material}\n待审核题目：${JSON.stringify(draft)}`);
    return validateReview(parseJSON<unknown>(thought), draft);
  }
}

// ============================================================
// 编排：只负责创建智能体、按顺序调用各自的 plan()、决定重试几次
// 这里完全没有"判断业务逻辑"的代码，所有判断都封装在三个智能体内部。
// ============================================================

type ApiResult = Quiz | { error: string };

export async function runQuizAgent(topic: string): Promise<ApiResult> {
  if (!topic.trim()) throw new Error("出题主题不能为空。");
  // 检索前先确保向量库可用；没启动就自动拉起，避免连接失败。
  await ensureChromaServer();
  console.log(`[检索] 正在查找与“${topic}”相关的知识……`);
  const retrievalAgent = new RetrievalAgent();
  const retrieval = await retrievalAgent.plan(topic);
  if (!retrieval.relevant) {
    return { error: "知识库中无相关内容" };
  }
  console.log("[资料]", JSON.stringify(retrieval.snippets));

  const questionAgent = new QuestionAgent();
  let feedback: string | undefined;
  for (let attempt = 0; attempt <= 1; attempt++) {
    console.log(`[出题] 第 ${attempt + 1} 轮生成与审核……`);
    let draft: Quiz;
    try {
      draft = await questionAgent.plan(topic, retrieval.snippets, feedback);
    } catch (error) {
      if (!(error instanceof QuizFormatError)) throw error;
      feedback = `题目格式不合格：${error.message} 请修正后重新输出完整 JSON。`;
      console.log("[格式检查]", feedback);
      continue;
    }
    console.log("[草稿]", JSON.stringify(draft));
    // 出题智能体保留历史以便改题；每轮使用新的审核实例，只依据本轮题目独立判断。
    const reviewAgent = new ReviewAgent();
    const review = await reviewAgent.plan(retrieval.snippets, draft);
    console.log("[审核]", JSON.stringify(review));

    if (review.pass) {
      return draft;
    }
    feedback = review.feedback;
  }
  return { error: "两轮审核仍未通过，未能生成合格题目" };
}

// ------------------------------
// HTTP 服务，给前端 index.html 提供接口 /api/generate
// 修改端口为3001，避开3000占用
// ------------------------------
async function startHttpServer(port = 3001) {
  const server = http.createServer(async (req, res) => {
    const urlObj = new URL(req.url ?? "/", `http://127.0.0.1:${port}`);
    res.setHeader("Access-Control-Allow-Origin", "*");
    res.setHeader("Content-Type", "application/json;charset=utf-8");

    if (urlObj.pathname === "/api/generate") {
      const topic = urlObj.searchParams.get("topic") ?? "";
      try {
        const result = await runQuizAgent(topic);
        res.end(JSON.stringify(result));
      } catch (err) {
        res.end(JSON.stringify({ error: err instanceof Error ? err.message : "服务异常" }));
      }
      return;
    }

    // 返回 index.html 静态页面
    if (urlObj.pathname === "/" || urlObj.pathname === "/index.html") {
      res.setHeader("Content-Type", "text/html;charset=utf-8");
      try {
        const html = fs.readFileSync(new URL("./index.html", import.meta.url), "utf-8");
        res.end(html);
      } catch {
        res.end("<div>请把 index.html 放在同目录。访问 /api/generate?topic=闭包 调用接口</div>");
      }
      return;
    }

    res.statusCode = 404;
    res.end(JSON.stringify({ error: "not found" }));
  });
  server.listen(port, () => {
    console.log(`[HTTP服务] 前端页面：http://127.0.0.1:${port}/index.html`);
  });
  return server;
}

// ------------------------------
// 命令行入口
// ------------------------------
(async function cliMain() {
  const argTopic = process.argv[2];
  // 如果有命令行参数：终端模式；无参数则启动 http 网页服务
  if (argTopic) {
    const ret = await runQuizAgent(argTopic);
    console.log(JSON.stringify(ret, null, 2));
    if ("error" in ret) process.exitCode = 1;
    // 出题结束：先关掉本次自动启动的数据库，再退出，避免进程挂住不返回终端。
    stopChroma();
    process.exit(process.exitCode ?? 0);
  } else {
    await startHttpServer(3001);
  }
})().catch((error: unknown) => {
  console.error("出题失败：", error instanceof Error ? error.message : error);
  stopChroma();
  process.exitCode = 1;
  process.exit(1);
});
