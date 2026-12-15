# 03 · 基于 MCP 的 PDF 文件合并与拆分

`server.ts` 使用 `pdf-lib` 实现并注册两个 MCP 工具。`client.ts` 通过 stdio 自动启动服务端，调用工具后关闭连接。只需一个终端，无需大模型或 API Key。

## 1. 安装与编译

在 `demo/lab08/03` 目录中执行以下命令。修改 TypeScript 源码后需重新执行 `pnpm build`。

```powershell
pnpm install
pnpm build
```

## 2. 合并 PDF

`merge_pdfs` 按 `files` 数组中的顺序合并各文件，将结果保存到 `output` 指定的路径。命令中的最后一个参数是输出路径，请勿使用需要保留的文件名。

```powershell
node dist/client.js merge a.pdf b.pdf combined.pdf
```

```text
OK: 2 个文件 -> combined.pdf（2 页）
```

原命令格式仍可使用：`node dist/client.js a.pdf b.pdf combined.pdf`。

## 3. 按页拆分 PDF

`split_pdf_by_page` 接收两个参数：`pdf_path` 是待拆分的 PDF 路径，`output_prefix` 是输出文件前缀，不包含页码和扩展名。

```powershell
node dist/client.js split combined.pdf page
```

```text
拆分完成！共2页，已保存为 page_1.pdf ～ page_2.pdf
```

页码从 1 开始。仅使用前缀 `page` 时，文件保存在当前目录。若任一目标文件已存在，工具会提示更换前缀，不会覆盖原文件。

## 4. 验证结果

打开 `combined.pdf`，确认共 2 页。再打开 `page_1.pdf` 和 `page_2.pdf`，确认每个文件只有 1 页，内容分别与 `a.pdf`（数字 1）和 `b.pdf`（字母 b）一致。
