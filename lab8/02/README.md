# TypeScript 最小 Streamable HTTP 案例

与 Python 案例相同：服务端提供 `greeting://{name}` 资源和 `add` 工具，客户端依次连接、读取资源、调用工具。

需要 Node.js 20.19+ 和 pnpm，无需模型或密钥。服务地址为 `http://127.0.0.1:8000/mcp`。

## 启动顺序

终端1（安装后启动服务端，保持运行）：

```powershell
cd 'E:\WJH\2026-2027-1\AI大前端项目开发\demo\08\mcp-http-minimal'
pnpm install
pnpm server
```

终端2（进入同一目录，启动客户端）：

```powershell
cd 'E:\WJH\2026-2027-1\AI大前端项目开发\demo\08\mcp-http-minimal'
pnpm client
```

客户端输出：

```text
MCP 连接成功
Hello, Zhangsan!
579
```

- `client.connect()` 自动完成协议初始化。
- HTTP 客户端不会自动启动服务端；关闭客户端后，服务端继续监听，可再次运行客户端。
- 本例采用无状态 Streamable HTTP 与 JSON 响应，省去会话映射和持续推送；每次请求创建独立实例并清理。它展示与原案例相同的调用效果，不保存跨请求业务状态。
- `createMcpExpressApp()` 由 SDK 提供 HTTP 应用及 JSON 请求解析；本项目无需直接导入 Express。
- `pnpm server` 先编译到 `dist` 再启动服务端；停止服务端按 Ctrl+C。

已在 Node.js 26.14.0、pnpm 11.22.0 下完成严格编译和实际 HTTP 调用，验证上述三行输出。依赖沿用 SDK 1.32.2、Zod 4.6.7、TypeScript 5.9.3，并补充 `@types/express` 供 SDK 的 HTTP 应用类型检查使用。

参考：[SDK 官方无状态 HTTP 示例](https://github.com/modelcontextprotocol/typescript-sdk/blob/v1.x/src/examples/server/simpleStatelessStreamableHttp.ts)。
