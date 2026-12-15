//node outing_recommend.ts 上海
import { getWeather, withAmap } from "../02/weather.ts";

const city = process.argv[2]?.trim() || "上海";

await withAmap(async client => {
  const { 天气 } = await getWeather(client, city);
  const indoor = /[阴雨雪]/.test(天气);
  if (!indoor && !/晴|多云/.test(天气)) return console.log(`${city}今日${天气}，暂无推荐方案。`);

  const keywords = indoor ? "博物馆|美术馆|电影院|商场" : "风景区|公园|植物园|动物园";
  const result = await client.callTool({
    name: "maps_text_search",
    arguments: { city, keywords, citylimit: "true" },
  });
  if (result.isError || !Array.isArray(result.content) || result.content[0]?.type !== "text") {
    throw new Error("地点搜索失败");
  }

  console.log(`城市：${city}`);
  console.log(`今日天气：${天气}`);
  console.log(`推荐场景：${indoor ? "室内活动" : "室外活动"}`);
  console.log(`推荐理由：${indoor ? `天气为${天气}，适合选博物馆、美术馆这类室内场所` : `天气为${天气}，适合去公园、风景区走走`}\n`);
  const { pois } = JSON.parse(result.content[0].text);
  if (!Array.isArray(pois) || !pois.length) return console.log("未找到相关地点。");
  for (const [index, place] of pois.slice(0, 3).entries()) {
    console.log(`${index + 1}. ${place.name}（${place.address?.length ? place.address : "暂无地址"}）`);
  }
});
