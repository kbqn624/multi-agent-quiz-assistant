import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { CallToolResultSchema } from "@modelcontextprotocol/sdk/types.js";
import { fileURLToPath } from "node:url";
import { z } from "zod";

/**
 * 用高德地图 MCP 服务执行一段操作。
 *
 * 负责「准备工作 + 收尾」：
 *   1. 读取并校验环境变量 AMAP_MAPS_API_KEY；
 *   2. 启动高德 MCP 服务子进程，并通过 stdio 建立客户端连接；
 *   3. 把连接好的 client 交给调用方（run）去使用；
 *   4. 无论成功失败，最后都关闭客户端、回收子进程。
 *
 * @param run 拿到已连接的 client 后要执行的回调，例如查询天气
 * @returns 无返回值；出错时打印错误信息并将进程退出码设为 1
 */
export async function withAmap(run: (client: Client) => Promise<void>) {
  const client = new Client({ name: "weather-client", version: "1.0.0" });
  try {
    const key = process.env.AMAP_MAPS_API_KEY?.trim();
    if (!key) throw new Error("请先设置环境变量AMAP_MAPS_API_KEY");

    await client.connect(new StdioClientTransport({
      command: process.execPath,
      args: [fileURLToPath(import.meta.resolve("@amap/amap-maps-mcp-server"))],
      env: { AMAP_MAPS_API_KEY: key },
    }));
    await run(client);
  } catch (error) {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  } finally {
    await client.close();
  }
}
// Zod schema 定义，作用是描述并校验“天气预报”数据的结构
const forecast = z.object({
  dayweather: z.string().trim().min(1),
  daytemp_float: z.union([z.number(), z.string().trim().min(1)]),
});
/**
 * 通过高德 MCP 服务查询指定城市的今日天气。
 *
 * 流程：
 *   1. 调用服务端的 maps_weather 工具，传入城市名；
 *   2. 取出返回的文本内容，若是错误则解析错误码并抛出；
 *   3. 解析 JSON，取 forecasts[0]（今日预报），用 zod 校验字段完整性；
 *   4. 返回整理好的 { 城市, 天气, 温度 } 对象。
 *
 * @param client 已连接的高德MCP客户端（由 withAmap 提供）
 * @param city   城市名称，例如 "上海"、"北京"
 * @returns      包含城市、天气、温度的对象
 * @throws       查询失败或数据不完整时抛出 Error
 */
export async function getWeather(client: Client, city: string) {
  const result = CallToolResultSchema.parse(
    await client.callTool({ name: "maps_weather", arguments: { city } }),
  );
  const text = result.content.find(item => item.type === "text")?.text;
  if (result.isError || !text) {
    const reason = text?.match(/^Get weather failed: ([A-Z0-9_]+)$/)?.[1];
    throw new Error(`${city}天气查询失败：${reason ?? "请检查高德 Key 和网络连接"}`);
  }

  const today = forecast.safeParse(JSON.parse(text).forecasts?.[0]);
  if (!today.success) throw new Error(`${city}今日白天预报数据不完整`);
  const { dayweather, daytemp_float } = today.data;
  return { 城市: city, 天气: dayweather, 温度: `${daytemp_float} ℃` };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const city = process.argv[2]?.trim() || "北京";
  await withAmap(async client => {
    console.table([await getWeather(client, city)]);
  });
}
