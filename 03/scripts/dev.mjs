// 教学启动器：准备服务 → 等待就绪 → 运行出题程序 → 清理本次启动的进程。
// 智能体的学习代码仍在 quiz-multi-agent.ts；本文件只负责运行环境。
import { spawn } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import {
  LLM_BASE_URL, LLM_API_KEY, LLM_MODEL, CHROMA_URL,
  EMBEDDING_BASE_URL, EMBEDDING_MODEL,
} from "../config.mjs";

const projectDir = fileURLToPath(new URL("../", import.meta.url));
const ownedProcesses = [];
const services = [];
let interrupted = false;
let cleanupPromise;

function isLocal(url) {
  return ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
}

// 根据包自身声明的 bin 寻找命令入口，避免依赖某一版的 dist 目录布局。
function packageBin(packageName, command) {
  let directory = path.dirname(fileURLToPath(import.meta.resolve(packageName)));
  while (directory !== path.dirname(directory)) {
    const manifestPath = path.join(directory, "package.json");
    if (existsSync(manifestPath)) {
      const manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
      if (manifest.name === packageName) {
        const bin = typeof manifest.bin === "string" ? manifest.bin : manifest.bin?.[command];
        if (bin) return path.resolve(directory, bin);
        break;
      }
    }
    directory = path.dirname(directory);
  }
  throw new Error(`未找到 ${command} 命令入口，请先执行 pnpm install。`);
}

// 不经过 shell 拼接命令，中文目录和带空格的主题都作为完整参数传递。
function startProcess(label, command, args, extraEnv = {}) {
  if (interrupted) throw new Error("运行已取消。");
  const child = spawn(command, args, {
    cwd: projectDir,
    env: { ...process.env, ...extraEnv },
    stdio: "inherit",
    windowsHide: true,
    detached: process.platform !== "win32",
  });
  const entry = { label, child, outcome: undefined, done: undefined };
  entry.done = new Promise((resolve) => {
    child.once("error", (error) => {
      entry.outcome = { error };
      resolve(entry.outcome);
    });
    child.once("exit", (code, signal) => {
      entry.outcome = { code, signal };
      resolve(entry.outcome);
    });
  });
  ownedProcesses.push(entry);
  return entry;
}

async function stopProcess({ child, done }) {
  if (!child.pid || child.exitCode !== null || child.signalCode !== null) return;
  if (process.platform === "win32") {
    // Windows 上服务包装器可能还有子进程；只按本次记录的 PID 清理进程树。
    await new Promise((resolve) => {
      const killer = spawn("taskkill", ["/PID", String(child.pid), "/T", "/F"], {
        windowsHide: true,
        stdio: "ignore",
      });
      killer.once("error", resolve);
      killer.once("exit", resolve);
    });
  } else {
    try { process.kill(-child.pid, "SIGTERM"); } catch { return; }
    const exited = await Promise.race([done.then(() => true), delay(3000).then(() => false)]);
    if (!exited) {
      try { process.kill(-child.pid, "SIGKILL"); } catch { /* 进程已退出 */ }
    }
  }
}

function cleanup() {
  // 已经在运行的 Chroma/Ollama 不在列表里，始终不会被本脚本关闭。
  cleanupPromise ??= Promise.all([...ownedProcesses].reverse().map(stopProcess));
  return cleanupPromise;
}

for (const signal of ["SIGINT", "SIGTERM"]) {
  process.once(signal, () => {
    interrupted = true;
    console.log("\n[启动] 正在停止本次运行……");
    void cleanup();
  });
}

async function probe(url, valid) {
  try {
    const response = await fetch(url, { signal: AbortSignal.timeout(2000) });
    if (!response.ok) return null;
    const data = await response.json();
    return valid(data) ? data : null;
  } catch {
    return null;
  }
}

async function waitReady(url, valid, entry, timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (interrupted) throw new Error("运行已取消。");
    if (entry.outcome) {
      const reason = entry.outcome.error?.message ?? `退出码 ${entry.outcome.code}`;
      throw new Error(`${entry.label} 启动失败：${reason}。请检查上方日志。`);
    }
    const data = await probe(url, valid);
    if (data) return data;
    await delay(500);
  }
  throw new Error(`${entry.label} 启动超时，请检查服务日志和端口占用情况。`);
}

// 对话模型和向量模型可以共用同一个 Ollama 服务，分别检查模型是否已下载。
async function prepareOllama(baseUrl, modelName) {
  const base = new URL(baseUrl);
  modelName = modelName.trim();
  if (!modelName) throw new Error("请在 .env 中填写 Ollama 模型名称。");
  const tagsUrl = new URL("/api/tags", base);
  const validTags = (data) => Array.isArray(data?.models);
  let tags = await probe(tagsUrl, validTags);
  if (!tags) {
    if (!isLocal(base) || base.protocol !== "http:" || base.port !== "11434") {
      throw new Error(`无法连接自定义 Ollama 地址 ${base.origin}，请先启动该服务。`);
    }
    console.log("[模型] 正在启动本机 Ollama；课前需已安装 Ollama 并下载模型。");
    const server = startProcess("Ollama（请确认已安装并加入 PATH）", "ollama", ["serve"], {
      OLLAMA_HOST: base.host,
    });
    services.push(server);
    tags = await waitReady(tagsUrl, validTags, server, 30000);
  } else {
    console.log(`[模型] 复用已运行的 Ollama 服务：${base.origin}`);
  }
  const expected = modelName.includes(":") ? modelName : `${modelName}:latest`;
  if (!tags.models.some((model) => [model.name, model.model].includes(expected))) {
    throw new Error(`Ollama 服务 ${base.origin} 缺少模型 ${modelName}。请在该服务所在机器执行：ollama pull ${modelName}，完成后重新 pnpm dev。`);
  }
}

async function prepareModel() {
  const base = new URL(LLM_BASE_URL);
  const localOllama = isLocal(base) && (base.port === "11434" || LLM_API_KEY === "ollama");
  if (!LLM_MODEL.trim()) throw new Error("请在 .env 中填写 LLM_MODEL。");
  if (localOllama) {
    await prepareOllama(LLM_BASE_URL, LLM_MODEL);
  } else {
    if (!LLM_API_KEY.trim() || LLM_API_KEY === "ollama" || LLM_API_KEY.includes("替换")) {
      throw new Error("使用在线模型时，请在 .env 中填写有效的 LLM_API_KEY。");
    }
    console.log(`[模型] 使用已配置的模型接口：${LLM_MODEL}`);
  }
  if (interrupted) return;
  // 即使对话使用在线 API，知识库检索仍需要这里配置的 Ollama 向量模型。
  if (!EMBEDDING_MODEL.trim()) throw new Error("请在 .env 中填写 EMBEDDING_MODEL。");
  console.log(`[向量] 检查 Ollama 向量模型：${EMBEDDING_MODEL}`);
  await prepareOllama(EMBEDDING_BASE_URL, EMBEDDING_MODEL);
}

async function prepareChroma() {
  const base = new URL(CHROMA_URL);
  const heartbeatUrl = new URL("/api/v2/heartbeat", base);
  const validHeartbeat = (data) => data != null && "nanosecond heartbeat" in Object(data);
  if (await probe(heartbeatUrl, validHeartbeat)) {
    console.log(`[数据库] 复用已运行的 Chroma：${base.origin}`);
    return;
  }
  if (!isLocal(base) || base.protocol !== "http:") {
    throw new Error("无法连接配置的 Chroma 服务；启动器只会自动启动本机 HTTP 服务。");
  }
  console.log(`[数据库] 正在启动 Chroma：${base.origin}`);
  // 包装器读取统一配置，并处理官方 CLI 在 Windows x64 上的平台识别问题。
  const server = startProcess("Chroma", process.execPath, [
    path.join(projectDir, "scripts/serve-chroma.mjs"),
  ]);
  services.push(server);
  await waitReady(heartbeatUrl, validHeartbeat, server, 90000);
  console.log("[数据库] Chroma 已就绪。");
}

async function main() {
  await prepareModel();
  if (interrupted) return;
  await prepareChroma();
  if (interrupted) return;

  const args = process.argv.slice(2);
  if (args[0] === "--") args.shift();
  console.log(`[出题] 开始处理主题：${args[0] ?? "闭包"}`);
  const runner = packageBin("tsx", "tsx");
  const quiz = startProcess("出题程序", process.execPath, [
    runner, path.join(projectDir, "quiz-multi-agent.ts"), ...args,
  ]);
  const result = await Promise.race([
    quiz.done.then((outcome) => ({ entry: quiz, outcome })),
    ...services.map((entry) => entry.done.then((outcome) => ({ entry, outcome }))),
  ]);
  if (interrupted) return;
  if (result.outcome.error) throw result.outcome.error;
  if (result.entry !== quiz) throw new Error(`${result.entry.label} 意外退出，已停止出题。`);
  process.exitCode = result.outcome.code ?? 1;
  if (process.exitCode === 0) console.log("[出题] 本次运行结束。");
}

try {
  await main();
} catch (error) {
  if (!interrupted) {
    console.error("[启动失败]", error instanceof Error ? error.message : error);
    process.exitCode = 1;
  }
} finally {
  await cleanup();
  if (interrupted) process.exitCode = 130;
}
