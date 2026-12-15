import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { CallToolResultSchema } from "@modelcontextprotocol/sdk/types.js";
import { fileURLToPath } from "node:url";

const args = process.argv.slice(2);
const action = args[0] === "split" || args[0] === "merge" ? args.shift() : "merge";
if (action === "split" ? args.length !== 2 : args.length < 3) {
  console.error("合并：node dist/client.js merge a.pdf b.pdf merged.pdf");
  console.error("拆分：node dist/client.js split merged.pdf page");
  process.exit(1);
}

const request = action === "split"
  ? { name: "split_pdf_by_page", arguments: { pdf_path: args[0], output_prefix: args[1] } }
  : { name: "merge_pdfs", arguments: { files: args.slice(0, -1), output: args.at(-1) } };

const client = new Client({ name: "pdf-client", version: "1.0.0" });
const transport = new StdioClientTransport({
  command: process.execPath,
  args: [fileURLToPath(new URL("./server.js", import.meta.url))],
});

try {
  await client.connect(transport);
  const result = CallToolResultSchema.parse(await client.callTool(request));
  const text = result.content.find(item => item.type === "text")?.text;
  if (result.isError) throw new Error(text ?? "工具调用失败");
  console.log(text);
} catch (error) {
  console.error("操作失败：", error instanceof Error ? error.message : error);
  process.exitCode = 1;
} finally {
  await client.close();
}
