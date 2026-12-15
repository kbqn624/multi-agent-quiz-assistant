import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import { PDFDocument } from "pdf-lib";
import { existsSync } from "node:fs";
import { readFile, writeFile } from "node:fs/promises";

const server = new McpServer({ name: "pdf-server", version: "1.0.0" });

// 工具一：把多个 PDF 按顺序合并成一个
server.registerTool(
  "merge_pdfs",
  {
    description: "按顺序合并多个 PDF 文件，结果保存到 output",
    inputSchema: { files: z.array(z.string()).min(1), output: z.string() },
  },
  async ({ files, output }) => {
    const merged = await PDFDocument.create();
    for (const file of files) {
      if (!existsSync(file)) throw new Error(`找不到文件：${file}`);
      const source = await PDFDocument.load(await readFile(file));
      const pages = await merged.copyPages(source, source.getPageIndices());
      for (const page of pages) merged.addPage(page);
    }
    await writeFile(output, await merged.save());
    return {
      content: [{ type: "text", text: `OK: ${files.length} 个文件 -> ${output}（${merged.getPageCount()} 页）` }],
    };
  },
);

// 工具二：按页拆分，一页输出一个文件，页码从 1 开始
server.registerTool(
  "split_pdf_by_page",
  {
    description: "把 PDF 按页拆成多个单页文件，文件名由前缀加页码组成",
    inputSchema: { pdf_path: z.string(), output_prefix: z.string() },
  },
  async ({ pdf_path, output_prefix }) => {
    if (!existsSync(pdf_path)) throw new Error(`找不到文件：${pdf_path}`);
    const source = await PDFDocument.load(await readFile(pdf_path));
    const total = source.getPageCount();
    const names = Array.from({ length: total }, (_, index) => `${output_prefix}_${index + 1}.pdf`);

    const taken = names.filter(name => existsSync(name));
    if (taken.length) throw new Error(`已存在同名文件（如 ${taken[0]}），请更换前缀，未做任何改动`);

    for (let index = 0; index < total; index++) {
      const single = await PDFDocument.create();
      const [page] = await single.copyPages(source, [index]);
      single.addPage(page);
      await writeFile(names[index], await single.save());
    }

    return {
      content: [{ type: "text", text: `拆分完成！共${total}页，已保存为 ${names[0]} ～ ${names.at(-1)}` }],
    };
  },
);

await server.connect(new StdioServerTransport());
