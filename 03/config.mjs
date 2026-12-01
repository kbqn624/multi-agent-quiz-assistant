// 启动器与出题程序共用配置。已有的终端环境变量优先于 .env。
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";

const envPath = fileURLToPath(new URL("./.env", import.meta.url));
if (existsSync(envPath)) process.loadEnvFile(envPath);

export const LLM_BASE_URL = (process.env.LLM_BASE_URL?.trim() || "http://localhost:11434").replace(/\/$/, "");
export const LLM_MODEL = process.env.LLM_MODEL?.trim() || "qwen3:1.7b";
export const LLM_API_KEY = process.env.LLM_API_KEY?.trim() || "ollama";
export const CHROMA_URL = (process.env.CHROMA_URL?.trim() || "http://localhost:8000").replace(/\/$/, "");
// 对话模型负责生成答案，向量模型负责把知识点转换成可检索的数字向量。
export const EMBEDDING_BASE_URL = (process.env.EMBEDDING_BASE_URL?.trim() || "http://localhost:11434").replace(/\/$/, "");
export const EMBEDDING_MODEL = process.env.EMBEDDING_MODEL?.trim() || "bge-m3";
