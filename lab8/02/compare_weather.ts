// pnpm compare   或   node dist/compare_weather.js 北京 上海
import { getWeather, withAmap } from "./weather.js";

const cities = process.argv.slice(2).map(city => city.trim()).filter(Boolean);
const list = cities.length ? cities : ["北京", "广州", "郑州"];

await withAmap(async client => {
  const rows = [];
  for (const city of list) rows.push(await getWeather(client, city));

  console.table(rows);

  const temps = rows.map(row => ({ ...row, value: Number.parseFloat(row.温度) })).filter(row => !Number.isNaN(row.value));
  if (temps.length) {
    const warmest = temps.reduce((a, b) => (b.value > a.value ? b : a));
    const coolest = temps.reduce((a, b) => (b.value < a.value ? b : a));
    console.log(`最热：${warmest.城市} ${warmest.温度}；最凉：${coolest.城市} ${coolest.温度}；相差 ${Math.abs(warmest.value - coolest.value)} ℃`);
  }
});
