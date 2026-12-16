// 在线版动态数据桥（EdgeOne Pages Function + KV）
// 把桌面 bridge.py 的 /api/kv、/api/tails、/api/work 语义翻译成对
// /api/notes 同一份 KV {notes:{key:jsonStr}, ts:{key:ms}} 的读写，
// 让网页版和桌面/手机共用同一份动态数据（备注/阀门/委托/返修/尾项/工作量）。
// 前端零 token。鉴权接口 auth 在网页版降级为游客（不开放管理写操作）。

var CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, DELETE, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization, X-App-Token',
  'Access-Control-Max-Age': '86400'
};
function json(obj, extra) {
  return new Response(JSON.stringify(obj), {
    headers: Object.assign({ 'Content-Type': 'application/json; charset=utf-8' }, CORS, extra || {})
  });
}
function findKV(env) {
  var cands = [];
  ['MY_KV','NOTES','NOTES_KV','KV','my_kv'].forEach(function(n){
    try { if (typeof globalThis[n] !== 'undefined') cands.push(globalThis[n]); } catch(e){}
  });
  Object.keys(env || {}).forEach(function(k){ cands.push(env[k]); });
  for (var i=0;i<cands.length;i++){
    var kv=cands[i];
    if (kv && typeof kv.get==='function' && typeof kv.put==='function') return kv;
  }
  return null;
}
var PREFIX = {
  notes:'kv:note:', valves:'kv:valve:', commission:'kv:com:',
  repair:'kv:repair:', tails:'kv:tail:', work:'kv:work:', auth:'sys:auth:'
};
function jget(store,key,def){
  var raw=store.notes[key];
  if(raw==null||raw==='')return def;
  if(typeof raw==='object')return raw;
  try{return JSON.parse(raw)}catch(e){return def}
}
function jset(store,key,val){
  store.notes[key]=(typeof val==='string')?val:JSON.stringify(val);
  store.ts[key]=Date.now();
}
function jdel(store,key){ delete store.notes[key]; store.ts[key]=Date.now(); }
function prefixKeys(store,p){ return Object.keys(store.notes).filter(function(k){return k.indexOf(p)===0}); }

export async function onRequest(context){
  var req=context.request, env=context.env;
  if(req.method==='OPTIONS') return new Response(null,{headers:CORS,status:204});
  var kv=findKV(env);
  if(!kv) return json({error:'KV binding missing'},{status:500});
  var url=new URL(req.url);
  var seg=url.pathname.replace(/^\/api\//,'').replace(/\/$/,'');
  var action=url.searchParams.get('action')||'';
  var body={};
  if(req.method==='POST'||req.method==='PUT'){
    try{ body=await req.json(); }catch(e){ body={}; }
  }
  // 读整份 KV
  var raw=await kv.get('data');
  var store=raw?JSON.parse(raw):{notes:{},ts:{}};
  store.notes=store.notes||{}; store.ts=store.ts||{};
  var save=function(){ return kv.put('data',JSON.stringify(store)); };

  // ---------- kv ----------
  if(seg==='kv'){
    if(action==='get-notes'){
      var out={};
      prefixKeys(store,PREFIX.notes).forEach(function(k){
        var rec=jget(store,k,{});
        if(!rec||typeof rec!=='object')rec={};
        if(!Array.isArray(rec.notes)){
          var arr=[];
          if(rec.note)arr.push({note:rec.note||'',time:rec.timestamp||rec.updateTime||'',user:rec.user||''});
          rec={bracketId:rec.bracketId||'',pipeNo:rec.pipeNo||'',notes:arr};
        }
        out[k.slice(PREFIX.notes.length)]=rec;
      });
      return json(out);
    }
    if(action==='save-note'){
      var key=body.key||((body.bracketId||'')+'_'+(body.pipeNo||''));
      var full=PREFIX.notes+key;
      var rec=jget(store,full,{})||{}; if(typeof rec!=='object')rec={};
      var arr=Array.isArray(rec.notes)?rec.notes.slice():[];
      if(!rec.notes&&rec.note)arr.push({note:rec.note||'',time:rec.timestamp||rec.updateTime||'',user:rec.user||''});
      arr.push({note:body.note||'',time:body.timestamp||body.time||'',user:body.user||''});
      jset(store,full,{bracketId:body.bracketId||rec.bracketId||'',pipeNo:body.pipeNo||rec.pipeNo||'',notes:arr});
      await save(); return json({success:true});
    }
    if(action==='delete-note'){
      var key=(url.searchParams.get('key')||body.key||'');
      if(!key||key==='_')key=(body.bracketId||url.searchParams.get('bracketId')||'')+'_'+(body.pipeNo||url.searchParams.get('pipeNo')||'');
      if(key&&key!=='_')jdel(store,PREFIX.notes+key);
      await save(); return json({success:true,deleted:key});
    }
    if(action==='get-valves'){
      var o={},data=[];
      prefixKeys(store,PREFIX.valves).forEach(function(k){
        var tag=k.slice(PREFIX.valves.length);
        var rec=jget(store,k,{}); if(!rec||typeof rec!=='object')rec={};
        if(!rec.valveTag){rec=Object.assign({},rec);rec.valveTag=tag;}
        o[tag]=rec; data.push(rec);
      });
      o.success=true; o.data=data; return json(o);
    }
    if(action==='save-valve'){
      var key=body.key||body.valveTag||String(Date.now());
      jset(store,PREFIX.valves+key,body); await save(); return json({success:true});
    }
    if(action.indexOf('delete-valve')===0){
      var key=url.searchParams.get('key')||body.key||'';
      if(key)jdel(store,PREFIX.valves+key);
      else prefixKeys(store,PREFIX.valves).forEach(function(k){jdel(store,k)});
      await save(); return json({success:true});
    }
    if(action==='get-commission'||action==='get-repair'){
      var p=action==='get-commission'?PREFIX.commission:PREFIX.repair, o2={};
      prefixKeys(store,p).forEach(function(k){ o2[k.slice(p.length)]=jget(store,k,{}); });
      return json(o2);
    }
    if(action==='save-commission'){
      var rec=body.data||body, rid=String(rec.id||rec.key||Date.now());
      jset(store,PREFIX.commission+rid,rec); await save(); return json({success:true,id:rid});
    }
    if(action==='delete-commission'){
      var rid=url.searchParams.get('id')||body.id||''; jdel(store,PREFIX.commission+String(rid));
      await save(); return json({success:true});
    }
    if(action==='delete-repair'){
      var rid=url.searchParams.get('id')||body.id||''; jdel(store,PREFIX.repair+String(rid));
      await save(); return json({success:true});
    }
    if(action==='clear-commission'){
      prefixKeys(store,PREFIX.commission).forEach(function(k){jdel(store,k)});
      await save(); return json({success:true});
    }
    return json({});
  }

  // ---------- tails ----------
  if(seg==='tails'){
    if(action==='get-all'){
      var o3={}; prefixKeys(store,PREFIX.tails).forEach(function(k){o3[k.slice(PREFIX.tails.length)]=jget(store,k,[])});
      return json(o3);
    }
    if(action==='save'){
      var key=body.key||String(Date.now()); jset(store,PREFIX.tails+key,body);
      await save(); return json({success:true});
    }
    if(action==='update'){
      var id=body.id||''; jset(store,PREFIX.tails+String(id),body);
      await save(); return json({success:true});
    }
    if(action==='delete'){
      var id=url.searchParams.get('id')||body.id||''; jdel(store,PREFIX.tails+String(id));
      await save(); return json({success:true});
    }
    if(action==='clear'||action==='undo-clear'){
      // 网页版简化：清空所有尾项（不做逐条 undo 快照）
      prefixKeys(store,PREFIX.tails).forEach(function(k){jdel(store,k)});
      await save(); return json({success:true});
    }
    return json({});
  }

  // ---------- work（工作量报表：存 kv:work:rid） ----------
  if(seg==='work'){
    if(action==='report-list'){
      var o4={}; prefixKeys(store,PREFIX.work).forEach(function(k){o4[k.slice(PREFIX.work.length)]=jget(store,k,{})});
      return json(o4);
    }
    if(action==='report-save'){
      var rec=body.data||body, rid=String(rec.id||Date.now());
      jset(store,PREFIX.work+rid,rec); await save(); return json({success:true,id:rid});
    }
    if(action==='report-delete'){
      var rid=url.searchParams.get('id')||body.id||''; jdel(store,PREFIX.work+String(rid));
      await save(); return json({success:true});
    }
    if(action==='report-clear'){
      prefixKeys(store,PREFIX.work).forEach(function(k){jdel(store,k)});
      await save(); return json({success:true});
    }
    return json({});
  }

  // ---------- auth：网页版游客模式，不开放写 ----------
  if(seg==='auth'){
    if(action==='login') return json({success:false,message:'在线版为游客模式，无需登录'});
    return json({success:true});
  }

  return json({});
}
