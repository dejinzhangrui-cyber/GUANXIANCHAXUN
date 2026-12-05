/* EdgeOne Pages 边缘函数：备注共享 API
   路径：/api/notes
   绑定的 KV 变量名：MY_KV（与 EdgeOne 控制台里填的保持一致）

   GET  /api/notes  -> 读取共享备注
   POST /api/notes  -> 保存共享备注（body: {notes:{...}, updatedBy, updatedAt}）
*/
const KV_KEY = 'pipeline_notes'; // KV 里存的 key（只能字母数字下划线）

// 兼容两种 KV 注入方式：全局变量 或 context.env
function getKV(context){
  if(typeof MY_KV !== 'undefined') return MY_KV;
  if(context && context.env && context.env.MY_KV) return context.env.MY_KV;
  if(context && context.MY_KV) return context.MY_KV;
  return null;
}
function cors(){
  return {
    'Access-Control-Allow-Origin':'*',
    'Access-Control-Allow-Methods':'GET,POST,OPTIONS',
    'Access-Control-Allow-Headers':'Content-Type'
  };
}
function json(data,code){
  return new Response(JSON.stringify(data),{status:code||200,headers:Object.assign({'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store'},cors())});
}

export async function onRequest(context){
  const request = context.request || (context.req && context.req.raw) || context;
  const method = (request.method || 'GET').toUpperCase();

  if(method==='OPTIONS') return new Response(null,{status:204,headers:cors()});

  const kv = getKV(context);
  if(!kv) return json({ok:false,error:'KV 未绑定，请在 EdgeOne 控制台把命名空间绑定到本项目，变量名 MY_KV'},500);

  try{
    if(method==='GET'){
      const raw = await kv.get(KV_KEY);
      let data=null;
      if(raw){ try{ data=typeof raw==='string'?JSON.parse(raw):raw; }catch(e){ data=null; } }
      return json({ok:true,notes:(data&&data.notes)?data.notes:{},ts:(data&&data.ts)?data.ts:{},updatedAt:data?data.updatedAt:0,updatedBy:data?data.updatedBy:''});
    }
    if(method==='POST'){
      let body={};
      try{ body=await request.json(); }catch(e){ return json({ok:false,error:'请求体不是合法 JSON'},400); }
      if(!body.notes || typeof body.notes!=='object') return json({ok:false,error:'缺少 notes 数据'},400);
      const payload={notes:body.notes,ts:body.ts||{},updatedAt:Date.now(),updatedBy:body.updatedBy||''};
      await kv.put(KV_KEY, JSON.stringify(payload));
      return json({ok:true,updatedAt:payload.updatedAt});
    }
    return json({ok:false,error:'不支持的方法'},405);
  }catch(e){
    return json({ok:false,error:(e&&e.message)?e.message:'服务器错误'},500);
  }
}
