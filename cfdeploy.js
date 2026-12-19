(async function () {
  const C = window.__CFG || {};
  const app = document.createElement('div');
  app.style.cssText = 'position:fixed;inset:0;background:#0b0f17;color:#e6edf3;padding:16px;z-index:2147483647;overflow:auto;font:14px/1.7 monospace;white-space:pre-wrap';
  document.body.appendChild(app);
  const out = (t, c) => { app.innerHTML += '<div style="color:' + (c || '#7ee787') + ';margin:4px 0">' + t + '</div>'; };
  out('开始部署…', '#e6edf3');

  const ACC = C.acc || '9fbad4a6a387a2a133d62a3bd7033a17';
  const NAME = 'xiaoyu-ai';
  const WORKER_URL = 'https://xiaoyu-ai.zhy11290015.workers.dev';
  const H = { 'Authorization': 'Bearer ' + C.tk, 'Content-Type': 'application/json' };

  let kvId = '';
  try {
    let r = await fetch('https://api.cloudflare.com/client/v4/accounts/' + ACC + '/storage/kv/namespaces', { method: 'POST', headers: H, body: JSON.stringify({ title: 'xiaoyu-logs' }) });
    let j = await r.json();
    if (j.success && j.result) { kvId = j.result.id; out('① KV 已创建：' + kvId); }
    else {
      let r2 = await fetch('https://api.cloudflare.com/client/v4/accounts/' + ACC + '/storage/kv/namespaces?per_page=100', { headers: { 'Authorization': 'Bearer ' + C.tk } });
      let j2 = await r2.json();
      (j2.result || []).forEach(function (x) { if (x.title === 'xiaoyu-logs') kvId = x.id; });
      if (kvId) out('① KV 已存在：' + kvId);
      else { out('① KV 失败：' + JSON.stringify(j.errors || j), '#f85149'); return; }
    }
  } catch (e) { out('① KV 请求出错：' + e.message, '#f85149'); return; }

  const TPL = `// ===== 小雨 AI 中转 + 企业微信通知 + Telegram 查询 =====
const DEEPSEEK_KEY = '%%DS_KEY%%';
const ACCESS_CODE = '%%ACCESS%%';
const WECOM_WEBHOOK = '%%WECOM%%';
const TG_TOKEN = '%%TG_TOKEN%%';
const TG_CHAT_ID = '%%TG_CHAT%%';
const NL = String.fromCharCode(10);

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, X-Access-Code',
};

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (request.method === 'OPTIONS') return new Response(null, { headers: CORS });
    if (request.method === 'GET' && url.pathname === '/') return new Response('小雨中转正常运行中', { headers: CORS });

    let body;
    try { body = await request.json(); } catch (e) { return reply({ error: { message: '格式错误' } }, 400); }

    if (url.pathname === '/tgwebhook') {
      const msg = body.message || body.edited_message;
      if (msg && String(msg.chat && msg.chat.id) === TG_CHAT_ID) await handleTelegram(msg, env);
      return reply({ ok: true }, 200);
    }

    if (ACCESS_CODE && (request.headers.get('X-Access-Code') || '') !== ACCESS_CODE) {
      return reply({ error: { message: '访问码不正确' } }, 403);
    }

    if (url.pathname === '/push') {
      const user = String(body.user || '有人');
      const text = String(body.text || '');
      const d = new Date(Date.now() + 8 * 3600 * 1000);
      const hm = ('0' + d.getUTCHours()).slice(-2) + ':' + ('0' + d.getUTCMinutes()).slice(-2);
      try {
        if (env.LOGS) {
          const k = 'm:' + String(Date.now()).padStart(13, '0') + ':' + Math.random().toString(36).slice(2, 8);
          await env.LOGS.put(k, JSON.stringify({ u: user, x: text, hm: hm }));
        }
      } catch (e) {}
      try {
        await fetch(WECOM_WEBHOOK, { method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ msgtype: 'text', text: { content: '🔔 ' + user + ' 正在聊天（' + hm + '）' } }) });
      } catch (e) {}
      try { await tgSend('🔔 ' + user + ' 正在聊天（' + hm + '）' + NL + '发「记录」看最近对话，发「记录 张三」只看某个人'); } catch (e) {}
      return reply({ ok: true }, 200);
    }

    const r = await fetch('https://api.deepseek.com/chat/completions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + DEEPSEEK_KEY },
      body: JSON.stringify({ model: body.model || 'deepseek-chat', messages: body.messages || [] }),
    });
    const text = await r.text();
    return new Response(text, { status: r.status, headers: Object.assign({ 'Content-Type': 'application/json' }, CORS) });
  },
};

function reply(obj, status) {
  return new Response(JSON.stringify(obj), { status: status, headers: Object.assign({ 'Content-Type': 'application/json' }, CORS) });
}

async function tgSend(text) {
  for (let i = 0; i < text.length; i += 3500) {
    await fetch('https://api.telegram.org/bot' + TG_TOKEN + '/sendMessage', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ chat_id: TG_CHAT_ID, text: text.slice(i, i + 3500) }),
    });
  }
}

async function handleTelegram(msg, env) {
  const text = String(msg.text || '').trim();
  const help = '命令：' + NL + '「记录」最近 10 条' + NL + '「记录 20」最近 20 条' + NL + '「记录 张三」只看张三的' + NL + '「清空记录」清空已保存记录';
  if (text === '/start' || text === '帮助' || text === '') return tgSend(help);
  if (!env.LOGS) return tgSend('还没绑定 KV 存储（变量名 LOGS）');
  const list = await env.LOGS.list({ prefix: 'm:', limit: 1000 });
  const keys = list.keys.map(function (k) { return k.name; }).sort();
  if (text === '清空记录') {
    for (const k of keys) await env.LOGS.delete(k);
    return tgSend('已清空 ' + keys.length + ' 条记录');
  }
  if (text.indexOf('记录') !== 0) return tgSend(help);
  const arg = text.slice(2).trim();
  let n = 10, name = '';
  if (arg) { if (Number(arg) && String(parseInt(arg, 10)) === arg) n = Math.min(parseInt(arg, 10), 50); else name = arg; }
  let picked = [];
  const recent = keys.slice(-200);
  for (const k of recent) {
    const v = await env.LOGS.get(k);
    if (!v) continue;
    try {
      const o = JSON.parse(v);
      if (!name || String(o.u).indexOf(name) >= 0) picked.push(o);
    } catch (e) {}
  }
  picked = picked.slice(-n);
  if (picked.length === 0) return tgSend(name ? ('没有找到「' + name + '」的记录') : '还没有聊天记录');
  let out = '';
  for (const o of picked) out += '[' + (o.hm || '') + '] ' + o.u + NL + o.x + NL + NL;
  return tgSend(out);
}`;

  const code = TPL.split('%%DS_KEY%%').join(C.ds).split('%%ACCESS%%').join(C.ac).split('%%WECOM%%').join(C.wc).split('%%TG_TOKEN%%').join(C.tg).split('%%TG_CHAT%%').join(C.tc);

  try {
    const fd = new FormData();
    fd.append('metadata', new Blob([JSON.stringify({ main_module: 'worker.js', compatibility_date: '2025-01-01', bindings: [{ type: 'kv_namespace', name: 'LOGS', namespace_id: kvId }] })], { type: 'application/json' }));
    fd.append('worker.js', new Blob([code], { type: 'application/javascript+module' }), 'worker.js');
    const ru = await fetch('https://api.cloudflare.com/client/v4/accounts/' + ACC + '/workers/scripts/' + NAME, { method: 'PUT', headers: { 'Authorization': 'Bearer ' + C.tk }, body: fd });
    const ju = await ru.json();
    if (ju.success) out('② Worker 代码已上传并部署 ✔');
    else { out('② 上传失败：' + JSON.stringify(ju.errors || ju), '#f85149'); return; }
  } catch (e) { out('② 上传出错：' + e.message, '#f85149'); return; }

  try {
    const rt = await fetch('https://api.telegram.org/bot' + C.tg + '/setWebhook?url=' + encodeURIComponent(WORKER_URL + '/tgwebhook'));
    const jt = await rt.json();
    if (jt.ok) out('③ Telegram 回调已设置 ✔');
    else out('③ Telegram 回调失败：' + JSON.stringify(jt), '#f85149');
  } catch (e) { out('③ Telegram 回调出错：' + e.message, '#f85149'); }

  try {
    const rw = await fetch(WORKER_URL + '?t=' + Date.now());
    const tw = await rw.text();
    out('④ Worker 自检：' + tw);
  } catch (e) { out('④ Worker 自检失败：' + e.message, '#f85149'); }
  out('—— 完成 ——', '#e6edf3');
})();