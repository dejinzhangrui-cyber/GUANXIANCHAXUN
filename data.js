/* EdgeOne Pages 边缘函数：主数据云端读写 API
   路径：/api/data
   绑定的 KV 变量名：MY_KV（和 notes.js 用同一个命名空间）

   GET  /api/data?op=meta                 -> 读取各数据集版本号
   GET  /api/data?op=chunk&name=pipeline&i=0 -> 读取一个分片
   POST /api/data  {op:'setmeta'|'setchunk'|'cleardata', password, ...}

   管理密码：在下面 ADMIN_PASSWORD 修改（改完重新部署生效）
   数据分片存 KV，每片约 2MB，规避单值大小限制。
*/
const ADMIN_PASSWORD = '370983'; // ★ 后台管理密码，建议改成你自己的
const META_KEY = 'appdata_meta';
const ACCOUNT_KEY = 'appdata_accounts';
const DATASETS = ['pipeline','supports','valves','staticwork'];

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
function chunkKey(name,i){ return 'appdata_' + name + '_' + i; }

export async function onRequest(context){
  const request = context.request || (context.req && context.req.raw) || context;
  const method = (request.method || 'GET').toUpperCase();
  if(method==='OPTIONS') return new Response(null,{status:204,headers:cors()});

  const kv = getKV(context);
  if(!kv) return json({ok:false,error:'KV 未绑定，请在 EdgeOne 控制台把命名空间绑定到本项目，变量名 MY_KV'},500);

  try{
    const url = new URL(request.url);
    if(method==='GET'){
      const op = url.searchParams.get('op') || 'meta';
      if(op==='meta'){
        const raw = await kv.get(META_KEY);
        let meta=null;
        if(raw){ try{ meta=typeof raw==='string'?JSON.parse(raw):raw; }catch(e){ meta=null; } }
        return json({ok:true, version:(meta&&meta.version)?meta.version:{}, updatedAt:meta?meta.updatedAt:0});
      }
      if(op==='accounts'){
        const raw = await kv.get(ACCOUNT_KEY);
        let arr=[];
        if(raw){ try{ arr=typeof raw==='string'?JSON.parse(raw):raw; }catch(e){ arr=[]; } }
        return json({ok:true, accounts:Array.isArray(arr)?arr:[]});
      }
      if(op==='chunk'){
        const name=url.searchParams.get('name'), i=url.searchParams.get('i');
        if(DATASETS.indexOf(name)<0) return json({ok:false,error:'未知数据集'},400);
        const raw = await kv.get(chunkKey(name,i));
        return json({ok:true, text:raw==null?'':(typeof raw==='string'?raw:String(raw))});
      }
      return json({ok:false,error:'不支持的 GET 操作'},400);
    }
    if(method==='POST'){
      let body={};
      try{ body=await request.json(); }catch(e){ return json({ok:false,error:'请求体不是合法 JSON'},400); }
      if(body.password !== ADMIN_PASSWORD) return json({ok:false,error:'密码错误'},403);

      const op=body.op;
      if(op==='check') return json({ok:true});
      if(op==='setchunk'){
        const name=body.name, i=body.i, text=body.text;
        if(DATASETS.indexOf(name)<0) return json({ok:false,error:'未知数据集'},400);
        if(i==null || typeof text!=='string') return json({ok:false,error:'缺少分片数据'},400);
        await kv.put(chunkKey(name,i), text);
        return json({ok:true});
      }
      if(op==='setmeta'){
        const version=body.version||{};
        const meta={version:version,updatedAt:Date.now()};
        await kv.put(META_KEY, JSON.stringify(meta));
        return json({ok:true,updatedAt:meta.updatedAt});
      }
      if(op==='setaccounts'){
        if(!Array.isArray(body.accounts))return json({ok:false,error:'accounts 必须是数组'},400);
        await kv.put(ACCOUNT_KEY, JSON.stringify(body.accounts));
        return json({ok:true});
      }
      if(op==='cleardata'){
        // 删除所有旧分片（按 meta 里记录的数量）
        let meta=null;
        const raw=await kv.get(META_KEY);
        if(raw){ try{ meta=JSON.parse(raw); }catch(e){} }
        for(const name of DATASETS){
          const n=(meta&&meta.version&&meta.version[name+'Parts'])||0;
          for(let i=0;i<n;i++){ try{ await kv.delete(chunkKey(name,i)); }catch(e){} }
        }
        try{ await kv.delete(META_KEY); }catch(e){}
        return json({ok:true});
      }
      return json({ok:false,error:'不支持的 POST 操作'},400);
    }
    return json({ok:false,error:'不支持的方法'},405);
  }catch(e){
    return json({ok:false,error:(e&&e.message)?e.message:'服务器错误'},500);
  }
}
