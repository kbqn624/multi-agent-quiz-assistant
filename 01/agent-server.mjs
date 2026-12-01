// ==========================================
// 智能体四要素演示：LLM(大脑) + 记忆 + 规划 + 工具（模拟天气，无外网超时）
// ==========================================
import http from 'node:http';
import url from 'node:url';

const rules = `你是工具调用助手。用户询问时间，必须调用get_date；用户询问天气，必须调用get_weather。
调用get_weather时，城市名称只写城市名，不要带上省份。
禁止直接回答，优先使用工具获取结果，再整合结果回答用户。`;

// 工具集合，天气改为模拟数据，不再请求外网
const tools = {
    weatherSkill: {
        definition: {
            type: 'function',
            function: {
                name: 'get_weather',
                description: '查询指定城市当前的气温，必须传入城市名称参数city，只传城市名，不带省份',
                parameters: {
                    type: 'object',
                    properties: { city: { type: 'string', description: '城市名，例如广州、北京' } },
                    required: ['city']
                },
            },
        },
        async execute({ city }) {
            console.log("[工具执行] get_weather city=", city);
            // 清理省份
            city = city.replace(/(广东|广西|江苏|浙江|山东|河南|河北|湖南|湖北|四川|安徽|福建|江西|海南|辽宁|吉林|黑龙江|山西|陕西|甘肃|贵州|云南|青海|台湾|内蒙古|宁夏|新疆|西藏|北京|上海|天津|重庆)/g, '');
            city = city.trim();
            // 模拟温度
            const temp = Math.floor(18 + Math.random() * 12);
            const ret = `${city} 现在气温 ${temp} °C`;
            console.log("[工具返回] ", ret);
            return ret;
        }
    },
    dateSkill: {
        definition: {
            type: 'function',
            function: {
                name: 'get_date',
                description: '获取当前北京时间，包含年月日、星期、时分秒，不需要参数',
                parameters: {
                    type: 'object',
                    properties: {},
                    required: []
                },
            },
        },
        async execute() {
            console.log("[工具执行] get_date");
            const now = new Date();
            const ret = now.toLocaleString("zh-CN", {
                timeZone: "Asia/Shanghai",
                hour12: false,
            }) + "（北京时间）";
            console.log("[工具返回] ", ret);
            return ret;
        }
    }
};

const toolDefinitions = [tools.weatherSkill.definition, tools.dateSkill.definition];
const skills = {
    get_weather: tools.weatherSkill,
    get_date: tools.dateSkill
};

async function askModel(messages, tools) {
    const payload = {
        model: 'qwen3:1.7b',
        messages
    };
    if (tools) payload.tools = tools;
    console.log("[请求ollama] payload=", JSON.stringify(payload, null, 2));
    const res = await fetch('http://127.0.0.1:11434/v1/chat/completions', {
        signal: AbortSignal.timeout(8000), // 8秒超时
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
    });
    if (!res.ok) throw new Error(`ollama返回状态码:${res.status}`);
    const json = await res.json();
    console.log("[ollama返回消息] ", json.choices[0].message);
    return json.choices[0].message;
}

async function answer(question) {
    console.log("\n===== 用户提问：", question, "=====");
    const messages = [{ role: 'system', content: rules }, { role: 'user', content: question }];
    let reply = await askModel(messages, toolDefinitions);
    const log = [];
    log.push({type:"think",content:"发起第一次思考，提交工具定义给大模型"});

    if (reply.tool_calls?.length > 0) {
        messages.push(reply);
        log.push({type:"plan",content:`模型决定调用工具：${reply.tool_calls.map(c=>c.function.name).join(',')}`});
        for (const call of reply.tool_calls) {
            const name = call.function.name;
            const skill = skills[name];
            if (!skill) throw new Error(`未知工具: ${name}`);
            const args = call.function.arguments ? JSON.parse(call.function.arguments) : {};
            log.push({type:"tool",content:`执行工具 ${name}，参数：${JSON.stringify(args)}`});
            const result = await skill.execute(args);
            log.push({type:"toolResult",content:`工具返回：${result}`});
            messages.push({
                role: "tool",
                tool_call_id: call.id,
                content: result
            });
        }
        log.push({type:"think",content:"拿到工具结果，第二次思考，生成最终回答"});
        reply = await askModel(messages);
    }else{
        log.push({type:"plan",content:"模型没有调用工具，直接返回文本回答"});
    }
    console.log("[最终回答] ", reply.content);
    return {content:reply.content, log};
}

// 前端页面
const html = `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="UTF-8">
<title>Agent智能体演示</title>
<style>
*{box-sizing:border-box;margin:0;padding:0;font-family:system-ui}
body{padding:20px;background:#f4f5f7}
.container{max-width:1200px;margin:0 auto;display:grid;grid-template-columns:1fr 1fr;gap:16px}
.card{background:#fff;border-radius:10px;padding:16px;box-shadow:0 2px 8px #00000014}
h3{margin-bottom:12px;color:#222}
.input-area{display:flex;gap:8px;margin-bottom:12px}
#question{flex:1;padding:10px;border:1px solid #ddd;border-radius:6px;font-size:14px}
#send{padding:10px 18px;border:none;background:#2563eb;color:#fff;border-radius:6px;cursor:pointer}
#send:disabled{background:#94a3b8}
.chat-box{height:420px;overflow:auto;border:1px solid #eee;padding:12px;border-radius:6px}
.msg{margin:8px 0;padding:8px;border-radius:6px}
.user{background:#dbeafe;text-align:right}
.assistant{background:#f1f5f9}
.log-box{height:480px;overflow:auto;border:1px solid #eee;padding:12px;border-radius:6px;font-size:13px}
.log-item{margin:6px 0;padding:6px;border-left:3px solid #2563eb;background:#f8fafc}
</style>
</head>
<body>
<div class="container">
    <div class="card">
        <h3>对话窗口</h3>
        <div class="input-area">
            <input id="question" placeholder="输入问题，例如：现在几点？广州天气？" value="现在北京时间几点？广东广州现在天气怎么样？">
            <button id="send">发送</button>
        </div>
        <div class="chat-box" id="chat"></div>
    </div>
    <div class="card">
        <h3>智能体执行日志</h3>
        <div class="log-box" id="log"></div>
    </div>
</div>
<script>
const chatEl = document.getElementById('chat');
const logEl = document.getElementById('log');
const sendBtn = document.getElementById('send');
const inputEl = document.getElementById('question');
sendBtn.onclick = async ()=>{
    const q = inputEl.value.trim();
    if(!q) return;
    sendBtn.disabled=true;
    chatEl.innerHTML += '<div class="msg user">👤 '+q+'</div>';
    logEl.innerHTML = '';
    try{
        const res = await fetch('/api/ask',{
            method:'POST',
            headers:{'Content-Type':'application/json'},
            body:JSON.stringify({question:q})
        });
        if(!res.ok) throw new Error("后端接口异常");
        const data = await res.json();
        chatEl.innerHTML += '<div class="msg assistant">🤖 '+data.content+'</div>';
        if(data.log && Array.isArray(data.log)){
            data.log.forEach(item=>{
                logEl.innerHTML += '<div class="log-item">['+item.type+'] '+item.content+'</div>';
            })
        }
    }catch(e){
        console.error(e);
        chatEl.innerHTML += '<div class="msg assistant">❌ 出错：'+e.message+'</div>';
        logEl.innerHTML += '<div class="log-item">[error] '+e.message+'</div>';
    }
    sendBtn.disabled=false;
    chatEl.scrollTop = chatEl.scrollHeight;
    logEl.scrollTop = logEl.scrollHeight;
}
</script>
</body>
</html>`;

const server = http.createServer(async (req, res)=>{
    const p = url.parse(req.url,true);
    if(req.method==='GET' && p.pathname === '/'){
        res.writeHead(200,{'Content-Type':'text/html;charset=utf-8'});
        return res.end(html);
    }
    if(req.method==='POST' && p.pathname === '/api/ask'){
        let body = '';
        for await (const chunk of req) body += chunk;
        const {question} = JSON.parse(body);
        try{
            const ret = await answer(question);
            res.writeHead(200,{'Content-Type':'application/json;charset=utf-8'});
            res.end(JSON.stringify(ret));
        }catch(err){
            console.error("[后端异常]",err);
            const errLog = [{type:"error",content:err.message}];
            res.writeHead(500,{'Content-Type':'application/json;charset=utf-8'});
            res.end(JSON.stringify({content:'服务异常：'+err.message,log:errLog}));
        }
        return;
    }
    res.writeHead(404);
    res.end('Not Found');
});
server.listen(3001,()=>{
    console.log("✅ 服务启动：http://127.0.0.1:3001");
});
