// ==========================================
// 智能体四要素演示：LLM(大脑) + 记忆 + 规划 + 工具
// 新增：get_date 工具，支持查询当前日期
// 完善点：支持一次调用多个工具、增加异常捕获、匹配实验代码结构
// ==========================================

// ① 规则 (LLM 大脑的设定)
const rules = "你是助手。查天气必须调用get_weather工具，地点照抄原文；询问日期时间调用get_date工具。";

// 工具集合
const tools = {
    weatherSkill: {
        definition: {
            type: 'function',
            function: {
                name: 'get_weather',
                description: '查询指定城市当前的天气',
                parameters: {
                    type: 'object',
                    properties: { city: { type: 'string', description: '城市名' } },
                    required: ['city']
                },
            },
        },
        async execute({ city }) {
            // 1. 查坐标
            const geoRes = await fetch(`https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(city)}&count=1&language=zh`);
            const geo = await geoRes.json();
            if (!geo.results?.length) throw new Error('找不到该地点');
            const { latitude, longitude, name } = geo.results[0];
            // 2. 查天气
            const wRes = await fetch(`https://api.open-meteo.com/v1/forecast?latitude=${latitude}&longitude=${longitude}&current=temperature_2m`);
            const w = await wRes.json();
            // 3. 返回结果
            return `${name} 现在气温 ${w.current.temperature_2m} °C`;
        }
    },
    dateSkill: {
        definition: {
            type: 'function',
            function: {
                name: 'get_date',
                description: '获取当前北京时间，包括年月日、星期和时间',
                parameters: {
                    type: 'object',
                    properties: {},
                    required: []
                },
            },
        },
        async execute() {
            const now = new Date();
            return now.toLocaleString("zh-CN", {
                timeZone: "Asia/Shanghai",
                hour12: false,
            }) + "（北京时间）";
        }
    }
};

// 取出所有工具定义，传给LLM
const toolDefinitions = [tools.weatherSkill.definition, tools.dateSkill.definition];
// 工具映射：name -> execute函数
const skills = {
    get_weather: tools.weatherSkill,
    get_date: tools.dateSkill
};

// ③ 大脑封装 (LLM 推理接口)
async function askModel(messages, tools) {
    const payload = {
        model: 'qwen3:1.7b',
        messages
    };
    if (tools) payload.tools = tools;
    const res = await fetch('http://127.0.0.1:11434/v1/chat/completions', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
    });
    const json = await res.json();
    return json.choices[0].message;
}

// ④ 规划与记忆 (Agent 核心循环，支持多工具调用，和截图代码结构对齐)
async function answer(question) {
    // 记忆：初始化消息数组
    const messages = [{ role: 'system', content: rules }, { role: 'user', content: question }];

    // 第一次思考：把所有工具说明书给模型
    let reply = await askModel(messages, toolDefinitions);

    // 规划：判断模型是否决定调用工具
    if (reply.tool_calls?.length > 0) {
        // 先把带tool_calls的assistant消息写入记忆
        messages.push(reply);
        // 循环处理每一个工具调用（支持同时查时间+天气）
        for (const call of reply.tool_calls) {
            const name = call.function.name;
            console.log(`[模型决定调用工具]:`, name);
            const skill = skills[name];
            if (!skill) throw new Error(`未知工具: ${name}`);

            const args = call.function.arguments ? JSON.parse(call.function.arguments) : {};
            const result = await skill.execute(args);

            // 工具结果放回记忆
            messages.push({
                role: "tool",
                tool_call_id: call.id,
                content: result
            });
        }
        // 第二次思考：让模型根据全部工具结果组织语言
        reply = await askModel(messages);
    }

    return reply.content;
}

// ⑤ 运行入口
const q = process.argv.slice(2).join(' ') || '现在北京时间几点？广东广州现在天气怎么样？';
console.log('用户:', q);
answer(q).then(console.log).catch(err => console.error('出错:', err.message));
