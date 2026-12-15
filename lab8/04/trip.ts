// cd E:\WJH\2026-2027-1\AI大前端项目开发\demo\lab08\06
// pnpm install
// $env:AMAP_MAPS_API_KEY = "你的高德Key"
// pnpm start 上海 2
import { AIMessage, createAgent, tool } from "langchain";
import { ChatOllama } from "@langchain/ollama";
import { MCPAdapter } from "@langchain/mcp-adapters";
import { fileURLToPath } from "node:url";
import { setTimeout as delay } from "node:timers/promises";
import { z } from "zod";

const city = process.argv[2]?.trim();
const days = Number(process.argv[3]);
const key = process.env.AMAP_MAPS_API_KEY?.trim();
if (!city || !Number.isInteger(days) || days < 1 || days > 7 || !key) {
  console.error("请设置 AMAP_MAPS_API_KEY，再运行 pnpm start 上海 2（1～7 天）");
  process.exit(1);
}

const model = new ChatOllama({
  model: process.env.OLLAMA_MODEL || "qwen3:1.7b",
  think: false, temperature: 0, numPredict: 160, maxRetries: 0,
});
const adapter = new MCPAdapter({
  prefixToolNameWithServerName: false,
  servers: {
    amap: {
      command: process.execPath,
      args: [fileURLToPath(import.meta.resolve("@amap/amap-maps-mcp-server"))],
      env: { AMAP_MAPS_API_KEY: key },
    }
  },
});

type Place = { id: string; name: string; address: string; typecode: string };
const visited = new Set<string>();

try {
  const tools = await adapter.listTools();
  async function amap(name: string, args: Record<string, string>) {
    const selected = tools.find(item => item.name === name);
    if (!selected) throw new Error(`缺少高德工具：${name}`);
    await delay(400);
    const text = await selected.invoke(args);
    if (typeof text !== "string" || !text.startsWith("{")) throw new Error(`${name} 查询失败`);
    return JSON.parse(text);
  }

  async function meal(location: string, dish: string) {
    for (const keywords of new Set([dish, "餐厅"])) {
      const { pois } = await amap("maps_around_search", { location, keywords, radius: "1500" });
      const place = pois?.find((item: Place) => item.typecode?.startsWith("05"));
      if (place) return `${place.name}（${place.address?.length ? place.address : "地址待确认"}）`;
    }
    return "附近暂无匹配餐馆";
  }

  let total = 0;
  for (let day = 1; day <= days; day++) {
    console.log(`\n${city} · 第 ${day} 天`);
    const spots: Place[] = [];
    let leg: { start: Place; end: Place; origin: string; destination: string; km: number; drive: string } | undefined;
    let budget = 0;

    const search = tool(async ({ keywords }) => {
      const { pois } = await amap("maps_text_search", { city, keywords, citylimit: "true" });
      const fresh = (pois ?? []).filter((place: Place) => place.id && place.name && !visited.has(place.id));
      for (const place of fresh.slice(0, 10)) {
        if (!spots.some(item => item.id === place.id)) spots.push(place);
      }
      console.log(`[search] ${keywords} → ${spots.length} 个候选`);
      if (spots.length < 2) return "候选不足两个，请换类别搜索";
      return spots.map((place, index) => `${index + 1}.${place.name}`).join("、");
    }, {
      name: "search", description: "按类别搜索本市未游览的景点，返回编号和名称。可换类别追加候选。",
      schema: z.object({ keywords: z.enum(["名胜古迹", "博物馆", "公园", "美术馆", "风景区"]) }),
    });

    const route = tool(async ({ morning, afternoon }) => {
      const start = spots[morning - 1], end = spots[afternoon - 1];
      if (!start || !end || start === end) return "请从 search 结果中选两个不同的有效编号";
      const { location: origin } = await amap("maps_search_detail", { id: start.id });
      const { location: destination } = await amap("maps_search_detail", { id: end.id });
      if (!origin || !destination) return "缺少坐标，请改选景点";
      const data = await amap("maps_direction_driving", { origin, destination });
      const path = data.route?.paths?.[0];
      const km = Number(path?.distance) / 1000, minutes = Math.ceil(path?.duration / 60);
      if (!(km > 0 && minutes > 0)) return "路线不可用，请换一组景点";
      const roads = new Set(path.steps?.map((step: { road: string }) => step.road).filter(Boolean));
      const drive = `${start.name} → ${end.name}，驾车约 ${km.toFixed(1)} 公里 / ${minutes} 分钟`
        + (roads.size ? `，途经${[...roads].slice(0, 3).join("、")}` : "");
      console.log(`[route] ${morning} → ${afternoon}：${drive}`);
      leg = { start, end, origin, destination, km, drive };
      return drive + (km > 20 ? "，较远，可换一组或调用 meals 提交" : "，可调用 meals 提交");
    }, {
      name: "route", description: "用上午、下午的两个景点编号查驾车路线。再次调用可更换路线。",
      schema: z.object({ morning: z.number().int(), afternoon: z.number().int() }),
    });

    const meals = tool(async ({ near, lunch, dinner }) => {
      if (!leg) throw new Error("请先用 route 核实景点间的路线");
      console.log(`[meals] ${near}景点附近吃午餐，搜索：${lunch}、${dinner}`);
      const noon = "12:00 午餐：" + await meal(near === "上午" ? leg.origin : leg.destination, lunch);
      const evening = await meal(leg.destination, dinner);
      const fare = Math.max(15, Math.ceil(leg.km * 3)), hotel = day < days ? 250 : 0;
      budget = 80 + 120 + fare + hotel;
      visited.add(leg.start.id);
      visited.add(leg.end.id);
      const drive = "交通  " + leg.drive;
      return `09:00 ${leg.start.name}（${leg.start.address?.length ? leg.start.address : "地址待确认"}）
${(near === "上午" ? [noon, drive] : [drive, noon]).join("\n")}
14:00 ${leg.end.name}（${leg.end.address?.length ? leg.end.address : "地址待确认"}）
18:00 晚餐：${evening}
估算：门票 80 + 餐饮 120 + 交通 ${fare} + 住宿 ${hotel} = ${budget} 元`;
    }, {
      name: "meals", description: "查询两餐并提交行程。lunch、dinner 各填一个具体美食名，不加地名。near 选择午餐靠近哪个景点。",
      schema: z.object({
        lunch: z.string().trim().min(1), dinner: z.string().trim().min(1),
        near: z.enum(["上午", "下午"]).default("上午"),
      }),
      returnDirect: true,
    });

    const agent = createAgent({
      model, tools: [search, route, meals],
      systemPrompt: "你是本地导游。每轮只调用一个工具，依据结果决策。选择两个相近的不同景点，核实路线后用 meals 提交。两餐推荐不同的当地美食，不得编造地点。",
    });
    const result = await agent.invoke({
      messages: [{ role: "user", content: `规划${city}${days}日游的第${day}天，已游景点已从搜索结果中排除。` }],
    }, { recursionLimit: 14, signal: AbortSignal.timeout(120_000) });
    const calls = result.messages.flatMap(msg => AIMessage.isInstance(msg) ? msg.tool_calls ?? [] : []);
    console.log("模型调用：", calls.map(call => call.name).join(" → ") || "无");
    const last = result.messages.at(-1);
    if (!budget || last?.name !== "meals") throw new Error("未提交完整行程，请重试或更换支持工具调用的模型。");
    console.log(last.text);
    total += budget;
  }
  console.log(`\n全程人均估算：${total} 元（非实时报价，不含往返城市的大交通）。`);
} catch (error) {
  const reason = error instanceof Error ? error.message : String(error);
  console.error("规划失败：", reason.includes("Recursion limit") ? "达到推理步数上限，未完成规划。" : reason);
  process.exitCode = 1;
} finally {
  await adapter.close();
}
