// 使用项目内的官方 Chroma 二进制启动服务，不要求安装 Python。
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { CHROMA_URL } from "../config.mjs";

const address = new URL(CHROMA_URL);
if (!["localhost", "127.0.0.1", "[::1]"].includes(address.hostname) || address.protocol !== "http:") {
  throw new Error("pnpm chroma 只启动本机 HTTP 服务；外部服务请在对应机器启动。");
}
// 默认只输出错误日志，避免 Chroma 的 INFO 日志刷屏，遮挡出题结果。
process.env.RUST_LOG ??= "error";
const args = [
  "run", "--host", address.hostname.replace(/^\[|\]$/g, ""),
  "--port", address.port || "80",
  "--path", fileURLToPath(new URL("../chroma-data", import.meta.url)),
];

if (process.platform === "win32" && process.arch === "x64") {
  // chromadb 3.5.0 的 CLI 平台判断有误；直接使用它的官方 Windows x64 绑定。
  const require = createRequire(import.meta.url);
  const binding = require("chromadb-js-bindings-win32-x64-msvc");
  process.on("SIGINT", () => process.exit(0));
  process.on("SIGTERM", () => process.exit(0));
  binding.cli(["chroma", ...args]);
} else {
  // macOS / Linux 使用包自带 CLI；仍读取同一套地址和数据目录。
  const cli = new URL("./cli.mjs", import.meta.resolve("chromadb"));
  process.argv = [process.execPath, fileURLToPath(cli), ...args];
  await import(cli.href);
}
