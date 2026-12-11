// 管道数据查询 - 动态数据中转（EdgeOne Pages Function + KV）
// 前端零 token：桌面和手机只连本项目的固定网址 /api/notes。
// 数据存 KV：{"notes":{...}, "ts":{...}, "updatedBy":...}

var CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type',
  'Access-Control-Max-Age': '86400'
};

function json(obj, extra) {
  return new Response(JSON.stringify(obj), {
    headers: Object.assign({ 'Content-Type': 'application/json; charset=utf-8' }, CORS, extra || {})
  });
}

// 自动找到绑定的 KV 命名空间
// EdgeOne Pages 把 KV 绑定作为全局常量注入（变量名 = 绑定时填的），
// 部分版本也放进 context.env，两种都兼容。
function findKV(env) {
  var candidates = [];
  // 全局变量（EdgeOne 官方模板用法）
  ['MY_KV', 'NOTES', 'NOTES_KV', 'KV', 'my_kv'].forEach(function (n) {
    try { if (typeof globalThis[n] !== 'undefined') candidates.push(globalThis[n]); } catch (e) {}
  });
  // context.env
  Object.keys(env || {}).forEach(function (k) { candidates.push(env[k]); });
  for (var i = 0; i < candidates.length; i++) {
    var kv = candidates[i];
    if (kv && typeof kv.get === 'function' && typeof kv.put === 'function') return kv;
  }
  return null;
}

// 按 key 时间戳合并，避免两端并发写互相覆盖
function mergeNotes(cur, incoming) {
  var notes = Object.assign({}, (cur && cur.notes) || {});
  var ts = Object.assign({}, (cur && cur.ts) || {});
  var incNotes = (incoming && incoming.notes) || {};
  var incTs = (incoming && incoming.ts) || {};
  Object.keys(incNotes).forEach(function (k) {
    var t = Number(incTs[k] || 0);
    if (t >= Number(ts[k] || 0) && incNotes[k] !== '' && incNotes[k] != null) {
      notes[k] = incNotes[k];
      ts[k] = t;
    }
  });
  return { notes: notes, ts: ts, updatedBy: (incoming && incoming.updatedBy) || 'sync', serverTs: Date.now() };
}

export async function onRequest(context) {
  var request = context.request;
  var env = context.env;

  if (request.method === 'OPTIONS') {
    return new Response(null, { headers: CORS, status: 204 });
  }

  var kv = findKV(env);
  if (!kv) return json({ error: 'KV binding missing' }, { status: 500 });

  var url = new URL(request.url);

  if (url.pathname.indexOf('/api/notes') !== -1) {
    if (request.method === 'GET') {
      try {
        var raw = await kv.get('data');
        var obj = raw ? JSON.parse(raw) : { notes: {}, ts: {}, updatedBy: '' };
        return json(obj, { 'Cache-Control': 'no-store' });
      } catch (e) {
        return json({ error: String(e) }, { status: 500 });
      }
    }
    if (request.method === 'POST') {
      try {
        var incoming = await request.json();
        var raw2 = await kv.get('data');
        var cur = raw2 ? JSON.parse(raw2) : { notes: {}, ts: {} };
        var next = mergeNotes(cur, incoming);
        await kv.put('data', JSON.stringify(next));
        return json({ success: true, count: Object.keys(next.notes).length });
      } catch (e) {
        return json({ success: false, error: String(e) }, { status: 400 });
      }
    }
  }

  if (url.pathname.indexOf('/debug') !== -1) {
    var dbg = {};
    Object.keys(env || {}).forEach(function (k) {
      var v = env[k];
      dbg[k] = (v && typeof v.get === 'function' && typeof v.put === 'function') ? 'KV' : typeof v;
    });
    return json({ ok: true, envKeys: dbg, foundKV: !!kv });
  }

  if (url.pathname === '/' || url.pathname === '/health' || url.pathname.indexOf('/api/health') !== -1) {
    return json({ ok: true, service: 'pipe-sync', kv: !!kv, ts: Date.now() });
  }

  return json({ error: 'not found' }, { status: 404 });
}
