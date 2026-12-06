/* ============================================================
   工作台后台 admin.js
   - 主数据更新：xlsx → 列字典压缩 → 分片存 KV
   - 阀门录入/支架备注汇总 + 导出 xlsx
   ============================================================ */
(function(){
"use strict";
const $=function(s){return document.querySelector(s);};
const DATA_API='/api/data', NOTES_API='/api/notes';
let PASS='';

function toast(msg){const t=$('#toast');t.textContent=msg;t.style.display='block';clearTimeout(t._t);t._t=setTimeout(function(){t.style.display='none';},2500);}
function apiUrl(path){
  const cfg=window.APP_CONFIG||{};
  let base=cfg.API_BASE||'';
  if(!base&&location.protocol==='file:')base='';
  return base+path;
}
async function dataApi(body){
  const r=await fetch(apiUrl(DATA_API),{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(Object.assign({password:PASS},body))});
  return r.json();
}
async function dataGet(params){
  const r=await fetch(apiUrl(DATA_API)+'?'+params,{cache:'no-store'});
  return r.json();
}

/* ===== 登录 ===== */
$('#loginBtn').addEventListener('click',async function(){
  PASS=$('#pwd').value.trim();
  if(!PASS){$('#loginErr').textContent='请输入密码';return;}
  try{
    const d=await dataApi({op:'check'});
    if(!d.ok)throw new Error(d.error||'密码错误');
    $('#login').style.display='none';$('#main').style.display='block';
    loadVersions();loadNotes();loadAccounts();
  }catch(e){$('#loginErr').textContent=(e&&e.message)?e.message:'连接失败';}
});
$('#logout').addEventListener('click',function(){location.reload();});
$('#pwd').addEventListener('keydown',function(e){if(e.key==='Enter')$('#loginBtn').click();});

/* ===== 数据版本 ===== */
async function loadVersions(){
  try{
    const d=await dataGet('op=meta');
    if(!d.ok)throw new Error(d.error);
    const v=d.version||{};
    const parts=[];
    ['pipeline','supports','valves'].forEach(function(n){
      if(v[n+'Ver'])parts.push(({pipeline:'管线',supports:'支架',valves:'阀门'})[n]+' v'+v[n+'Ver']+' ('+(v[n+'Parts']||0)+'片)');
    });
    $('#verInfo').textContent=parts.length?('云端版本：'+parts.join('，')):'云端暂无主数据（用APP内置数据）';
  }catch(e){$('#verInfo').textContent='版本读取失败：'+(e&&e.message?e.message:'');}
}
$('#refreshVer').addEventListener('click',loadVersions);

/* ===== 拖拽上传 xlsx ===== */
const parsed={}; // name -> {columns, rows}
const CHUNK_SIZE=2*1024*1024; // 2MB 每片
['pipeline','supports','valves'].forEach(function(name){
  const box=document.querySelector('.drop[data-name="'+name+'"]');
  const input=box.querySelector('input');
  box.addEventListener('click',function(){input.click();});
  box.addEventListener('dragover',function(e){e.preventDefault();box.classList.add('over');});
  box.addEventListener('dragleave',function(){box.classList.remove('over');});
  box.addEventListener('drop',function(e){e.preventDefault();box.classList.remove('over');if(e.dataTransfer.files[0])readFile(name,e.dataTransfer.files[0]);});
  input.addEventListener('change',function(){if(input.files[0])readFile(name,input.files[0]);});
});
function showFileLine(){
  const names=Object.keys(parsed);
  const el=$('#fileline');
  if(!names.length){el.style.display='none';return;}
  el.style.display='block';
  el.innerHTML=names.map(function(n){return '<div><span class="ok">✓</span> '+({pipeline:'管线',supports:'支架',valves:'阀门'})[n]+'：'+parsed[n].rows.length.toLocaleString()+' 行 × '+parsed[n].columns.length+' 列</div>';}).join('');
}
function readFile(name,file){
  const rd=new FileReader();
  rd.onload=function(ev){
    try{
      const wb=XLSX.read(new Uint8Array(ev.target.result),{type:'array'});
      const ws=wb.Sheets[wb.SheetNames[0]];
      const aoa=XLSX.utils.sheet_to_json(ws,{header:1,defval:'',raw:false});
      if(aoa.length<2)throw new Error('表格无数据行');
      const head=aoa[0].map(function(x){return String(x==null?'':x).trim().split('\n').pop().trim();});
      const rows=aoa.slice(1).map(function(r){return head.map(function(_,i){return r[i]==null?'':String(r[i]).trim();});});
      parsed[name]={columns:head,rows:rows};
      showFileLine();toast(({pipeline:'管线',supports:'支架',valves:'阀门'})[name]+'已解析：'+rows.length+'行');
    }catch(e){toast('解析失败：'+(e&&e.message?e.message:e));}
  };
  rd.readAsArrayBuffer(file);
}

/* ===== 压缩（与前台 inflate 对应） ===== */
function cv(v){return v==null?'n~':(typeof v==='boolean'?'b~'+v:(typeof v==='number'?'v~'+v:'s~'+v));}
function compress(obj){
  const cols=obj.columns,rows=obj.rows,n=cols.length;
  const dicts=[],data=[];
  for(let i=0;i<n;i++){
    const map={},vals=[];
    for(let j=0;j<rows.length;j++){
      const v=rows[j][i],k=cv(v);
      if(!(k in map)){map[k]=vals.length;vals.push(v);}
    }
    dicts.push(vals);
    const col=new Array(rows.length);
    for(let j=0;j<rows.length;j++)col[j]=map[cv(rows[j][i])];
    data.push(col);
  }
  return {columns:cols,dicts:dicts,data:data,lens:rows.map(function(r){return r.length;})};
}
function splitText(text){
  const parts=[];
  for(let i=0;i<text.length;i+=CHUNK_SIZE)parts.push(text.slice(i,i+CHUNK_SIZE));
  return parts;
}

/* ===== 发布到云端 ===== */
$('#publishBtn').addEventListener('click',async function(){
  const names=Object.keys(parsed);
  if(!names.length){toast('请先拖拽上传表格');return;}
  if(!window.confirm('确定把选中的 '+names.length+' 个数据集发布到云端？手机前台下次打开会用新数据。'))return;
  const btn=$('#publishBtn');btn.disabled=true;
  const st=$('#pubStatus');st.className='status info';st.textContent='正在压缩并上传…';
  try{
    // 保留已有版本号里的静态库信息（staticDate/staticParts），避免发布主数据后历史报表丢失
    const curMeta=await dataGet('op=meta');
    const version=(curMeta&&curMeta.version)||{};
    for(const name of names){
      const packed=compress(parsed[name]);
      const json=JSON.stringify(packed);
      const parts=splitText(json);
      st.textContent='上传 '+({pipeline:'管线',supports:'支架',valves:'阀门'})[name]+'（'+parts.length+' 片）…';
      // 上传分片
      for(let i=0;i<parts.length;i++){
        const r=await dataApi({op:'setchunk',name:name,i:i,text:parts[i]});
        if(!r.ok)throw new Error(r.error||('分片'+i+'上传失败'));
      }
      version[name+'Parts']=parts.length;
      version[name+'Ver']=Date.now();
    }
    const r=await dataApi({op:'setmeta',version:version});
    if(!r.ok)throw new Error(r.error||'版本更新失败');
    st.className='status ok';st.textContent='✅ 发布成功！手机前台下拉刷新或下次打开即可用新数据。';
    loadVersions();toast('发布成功');
  }catch(e){
    st.className='status err';st.textContent='❌ 发布失败：'+(e&&e.message?e.message:e);
  }finally{btn.disabled=false;}
});

/* ===== 读取 notes（阀门录入/支架备注） ===== */
let notesCache={notes:{},ts:{}};
async function loadNotes(){
  try{
    const r=await fetch(apiUrl(NOTES_API),{cache:'no-store'});
    const d=await r.json();
    if(d.ok){notesCache={notes:d.notes||{},ts:d.ts||{}};renderVf();renderSup();renderRep();loadStaticInfo();loadStaticReports().then(renderRep);}
  }catch(e){toast('录入数据读取失败');}
}
function esc(s){return String(s==null?'':s).replace(/[&<>"]/g,function(c){return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c];});}
/* ===== 工作量报表汇总 ===== */
const WORK_COLS=['序号','管线号','页码','管段号','焊口号','管径','壁厚','焊接类型','焊工号','材料名称1','材质1','炉批号1','材料名称2','材质2','炉批号2','备注'];
let repList=[];          // 当前筛选后的报表（供导出/明细用）
let staticRepList=[];    // 静态库报表缓存
function todayStr(){const d=new Date();return d.getFullYear()+'-'+String(d.getMonth()+1).padStart(2,'0')+'-'+String(d.getDate()).padStart(2,'0');}
function fmtTime(t){if(!t)return '';const d=new Date(t);return d.getFullYear()+'-'+String(d.getMonth()+1).padStart(2,'0')+'-'+String(d.getDate()).padStart(2,'0')+' '+String(d.getHours()).padStart(2,'0')+':'+String(d.getMinutes()).padStart(2,'0');}

// 管径(外径mm) -> 英寸（用壁厚表 nps）
function odToInch(od){
  const s=String(od==null?'':od).trim();if(!s)return 0;
  const rows=(window.WALL_TABLE&&window.WALL_TABLE.rows)||[];
  const row=rows.filter(function(o){return String(o.od)===s||String(o.od)===parseFloat(s).toFixed(1);})[0];
  if(!row||!row.nps)return 0;
  const m=String(row.nps).match(/(\d+)\/(\d+)/);
  if(m)return parseFloat(m[1])/parseFloat(m[2]);
  const f=parseFloat(String(row.nps).replace('-','.'));return isNaN(f)?0:f;
}
// 汇总（与前台 calcRepSummary 一致）
function calcSummary(r){
  const sum={pipeInst:0,pipePre:0,supCnt:0,supKg:0,valveCnt:0,inch2:0,reweld:0};
  (r.rows||[]).forEach(function(row){
    const d=row.data||{},cat=row.cat||'',inch=odToInch(d['管径']);
    if(row.type==='weld'){
      if(cat==='管道预制')sum.pipePre+=inch;else sum.pipeInst+=inch;
      if(parseFloat(d['管径'])<60.3)sum.inch2+=inch;
      if((d['备注']||'').indexOf('丢失重焊')>=0)sum.reweld+=inch;
    }else if(row.type==='sup'){
      if(d['支架号'])sum.supCnt++;
      sum.supKg+=parseFloat(d['重量kg'])||0;
      if((d['备注']||'').indexOf('丢失重焊')>=0)sum.reweld+=inch;
    }else if(row.type==='valve'){
      if(d['阀门位号'])sum.valveCnt++;
      if((d['备注']||'').indexOf('丢失重焊')>=0)sum.reweld+=inch;
    }
  });
  return sum;
}
function summaryText(r){
  const s=calcSummary(r),parts=[];
  if(s.pipeInst)parts.push('管道安装 '+(+s.pipeInst.toFixed(2))+'寸');
  if(s.pipePre)parts.push('管道预制 '+(+s.pipePre.toFixed(2))+'寸');
  if(s.supCnt)parts.push('支架 '+s.supCnt+'个');
  if(s.supKg)parts.push('重量 '+(+s.supKg.toFixed(2))+'kg');
  if(s.valveCnt)parts.push('阀门 '+s.valveCnt+'个');
  if(s.inch2)parts.push('2寸以下 '+(+s.inch2.toFixed(2))+'寸');
  if(s.reweld)parts.push('丢失重焊 '+(+s.reweld.toFixed(2))+'寸');
  return parts.join(' · ')||'—';
}

// 本地库报表（notes 里 work: 开头）
function parseLocalReports(){
  const out=[];
  Object.keys(notesCache.notes).forEach(function(k){
    if(k.indexOf('work:')!==0)return;
    let r={};try{r=JSON.parse(notesCache.notes[k]);}catch(e){return;}
    r._key=k;r._source='local';out.push(r);
  });
  return out;
}
// 静态库报表（KV staticwork 分片）
async function loadStaticReports(){
  try{
    const meta=await dataGet('op=meta');
    const v=(meta&&meta.version)||{};
    const parts=v.staticParts||0;
    if(!parts){staticRepList=[];return;}
    let text='';
    for(let i=0;i<parts;i++){
      const d=await dataGet('op=chunk&name=staticwork&i='+i);
      if(!d||!d.ok)throw new Error('静态分片'+i+'读取失败');
      text+=(d.text||'');
    }
    const arr=JSON.parse(text);
    staticRepList=Array.isArray(arr)?arr.map(function(r){r._source='static';return r;}):[];
  }catch(e){staticRepList=[];}
}
// 收集所有来源报表（按 id 去重，本地优先）
function collectReports(){
  const src=$('#repSource').value;
  const local=(src==='static')?[]:parseLocalReports();
  const stat=(src==='local')?[]:staticRepList;
  const out=[],ids={};
  local.forEach(function(r){ids[r.id]=1;out.push(r);});
  stat.forEach(function(r){if(!ids[r.id]){ids[r.id]=1;out.push(r);}});
  out.sort(function(a,b){return (b.createdAt||0)-(a.createdAt||0);});
  return out;
}
function reportPeople(r){
  return [r.workers&&r.workers['管工'],r.workers&&r.workers['焊工'],r.workers&&r.workers['普工']].filter(Boolean).join('/');
}
function filterReports(){
  const src=$('#repSource').value;
  const f=$('#repFilterDate').value.trim();
  const q=$('#repFilterUser').value.trim().toLowerCase();
  return collectReports().filter(function(r){
    const date=r.reportDate||(r.createdAt?fmtTime(r.createdAt).slice(0,10):'');
    if(f&&date!==f)return false;
    if(q&&reportPeople(r).toLowerCase().indexOf(q)<0)return false;
    return true;
  });
}
function renderRep(){
  repList=filterReports();
  const src={local:'本地库',static:'静态库',all:'全部'}[$('#repSource').value]||'';
  const f=$('#repFilterDate').value;
  const q=$('#repFilterUser').value.trim();
  $('#repCnt').textContent='共 '+repList.length+' 张（'+src+'）'+(f?' · '+f:'')+(q?' · 人名含"'+q+'"':'');
  const rows=repList.map(function(r,i){
    const line=(r.rows&&r.rows[0]&&r.rows[0].data&&r.rows[0].data['管线号'])?r.rows[0].data['管线号']:'—';
    const srcTag=r._source==='static'?' <span class="badge" style="background:#e8f0fe;color:#1a73e8">静态</span>':'';
    return '<tr><td>'+esc(r.reportDate||'—')+'</td><td>'+esc(reportPeople(r)||'—')+'</td>'+
      '<td class="sum-txt">'+esc(summaryText(r))+'</td>'+
      '<td class="note-txt">'+esc(r.totalNote||'—')+'</td>'+
      '<td>'+(r.rows?r.rows.length:0)+'</td><td>'+esc(line)+'</td><td>'+esc(fmtTime(r.createdAt))+'</td>'+
      '<td>'+srcTag+'<button class="link" data-rep-view="'+i+'">看明细</button></td></tr>';
  });
  $('#repTable').innerHTML='<thead><tr><th>报表日期</th><th>人员(管/焊/普)</th><th>汇总</th><th>总备注</th><th>行数</th><th>管线号</th><th>上传时间</th><th>操作</th></tr></thead><tbody>'+
    (rows.length?rows.join(''):'<tr><td colspan="8" class="empty">暂无报表（可切换来源或点"全部"）</td></tr>')+'</tbody>';
}
// 看明细弹窗
function showRepDetail(idx){
  const r=repList[idx];if(!r)return;
  $('#repModalTitle').textContent='报表明细 · '+(r.reportDate||'未填日期')+' · '+esc(reportPeople(r)||'—');
  const rows=r.rows||[];
  if(!rows.length){$('#repModalBody').innerHTML='<div class="empty">该报表没有明细行</div>';}
  else{
    const head='<tr>'+WORK_COLS.map(function(c){return '<th>'+esc(c)+'</th>';}).join('')+'<th>类型</th></tr>';
    const body=rows.map(function(row){
      const d=row.data||{};
      return '<tr>'+WORK_COLS.map(function(c){return '<td>'+esc(d[c]||'')+'</td>';}).join('')+'<td>'+esc(row.cat||row.type||'')+'</td></tr>';
    }).join('');
    $('#repModalBody').innerHTML='<div style="margin-bottom:10px;color:#666">总备注：'+esc(r.totalNote||'—')+'　汇总：'+esc(summaryText(r))+'</div>'+
      '<div class="tbl-wrap"><table>'+head+'<tbody>'+body+'</tbody></table></div>';
  }
  $('#repModal').style.display='flex';
}
async function loadStaticInfo(){
  try{
    const d=await dataGet('op=meta');
    const v=(d&&d.version)||{};
    $('#repStaticInfo').textContent=v.staticDate?('静态库：'+v.staticDate+'（'+(v.staticCount||0)+'张）'):'静态库：无';
  }catch(e){}
}
function renderVf(){
  const q=($('#vfSearch').value||'').trim().toLowerCase();
  const list=[];
  Object.keys(notesCache.notes).forEach(function(k){
    if(k.indexOf('vf:')!==0)return;
    const code=k.slice(3),v=notesCache.notes[k];let e={};
    try{e=JSON.parse(v);}catch(x){}
    const row=[code,e.w1||'',e.w2||'',e.sn||'',e.date||''];
    if(q&&row.join(' ').toLowerCase().indexOf(q)<0)return;
    list.push(row);
  });
  list.sort(function(a,b){return a[0].localeCompare(b[0]);});
  $('#vfCnt').textContent='共 '+list.length+' 条';
  $('#vfTable').innerHTML='<thead><tr><th>阀门识别代码</th><th>焊口号1</th><th>焊口号2</th><th>阀门序列号</th><th>安装日期</th></tr></thead><tbody>'+
    (list.length?list.map(function(r){return '<tr>'+r.map(function(c){return '<td>'+esc(c)+'</td>';}).join('')+'</tr>';}).join(''):'<tr><td colspan="5" class="empty">暂无阀门录入数据</td></tr>')+'</tbody>';
  window._vfList=list;
}
function renderSup(){
  const q=($('#supSearch').value||'').trim().toLowerCase();
  const list=[];
  Object.keys(notesCache.notes).forEach(function(k){
    if(k.indexOf('sup:')!==0)return;
    const code=k.slice(4),v=notesCache.notes[k];
    if(q&&(code+' '+v).toLowerCase().indexOf(q)<0)return;
    list.push([code,v]);
  });
  list.sort(function(a,b){return a[0].localeCompare(b[0]);});
  $('#supCnt').textContent='共 '+list.length+' 条';
  $('#supTable').innerHTML='<thead><tr><th>支架号</th><th>备注内容</th></tr></thead><tbody>'+
    (list.length?list.map(function(r){return '<tr><td>'+esc(r[0])+'</td><td>'+esc(r[1])+'</td></tr>';}).join(''):'<tr><td colspan="2" class="empty">暂无支架备注</td></tr>')+'</tbody>';
  window._supList=list;
}
$('#vfSearch').addEventListener('input',renderVf);
$('#supSearch').addEventListener('input',renderSup);

/* ===== 导出 xlsx ===== */
function exportXlsx(head,rows,name){
  if(!rows.length){toast('无数据可导出');return;}
  const aoa=[head].concat(rows);
  const ws=XLSX.utils.aoa_to_sheet(aoa);
  const wb=XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb,ws,'Sheet1');
  XLSX.writeFile(wb,name+'.xlsx');
}
$('#vfExport').addEventListener('click',function(){
  const list=window._vfList||[];
  // 按阀门数据库.xlsx 的 26 列格式
  const head=['施工承包商','施工队','单元号','图纸编号','管线号','图纸管线号','焊口号','焊口号2','阀门序列号','单线图页码','阀门名称','阀门识别代码','ISO材料清单序号','阀门ID代码','阀门描述','阀门公称直径','阀门公称压力','电传动装置出厂编号','安装状态','法兰型阀门安装日期','焊接型阀门安装日期','螺纹型阀门安装日期','安装数量','试压包号','实际试压日期','备注'];
  const rows=list.map(function(r){const out=new Array(26).fill('');out[6]=r[1];out[7]=r[2];out[8]=r[3];out[11]=r[0];out[19]=r[4];out[20]=r[4];return out;});
  exportXlsx(head,rows,'阀门录入_'+list.length+'条');
});
$('#supExport').addEventListener('click',function(){
  exportXlsx(['支架号','备注内容'],window._supList||[],'支架备注_'+(window._supList||[]).length+'条');
});
/* ===== 普通账号管理 ===== */
let accounts=[];
async function loadAccounts(){
  try{
    const d=await dataGet('op=accounts');
    accounts=(d&&d.ok&&d.accounts)?d.accounts:[];
    renderAccounts();
  }catch(e){}
}
function renderAccounts(){
  const box=$('#acctList');if(!box)return;
  box.innerHTML=accounts.length?accounts.map(function(a,i){
    return '<div style="display:flex;justify-content:space-between;align-items:center;padding:8px 10px;border:1px solid #eee;border-radius:8px;margin-bottom:6px"><span>'+esc(a.name)+(a.pwd?' <span style="color:#999;font-size:11px">(有密码)</span>':'')+'</span><button class="btn gray" data-aidx="'+i+'" style="padding:4px 12px;font-size:12px">删除</button></div>';
  }).join(''):'<div style="color:#999;font-size:13px">暂无账号，添加一个</div>';
}
async function saveAccounts(){
  const r=await dataApi({op:'setaccounts',accounts:accounts});
  if(!r.ok)throw new Error(r.error||'保存失败');
}
$('#acctAdd').addEventListener('click',async function(){
  const name=$('#acctName').value.trim(),pwd=$('#acctPwd').value.trim();
  if(!name){toast('请输入姓名');return;}
  if(accounts.some(function(a){return a.name===name;})){toast('姓名已存在');return;}
  accounts.push({name:name,pwd:pwd});
  try{await saveAccounts();$('#acctName').value='';$('#acctPwd').value='';renderAccounts();toast('已添加');}
  catch(e){accounts.pop();toast('添加失败：'+(e&&e.message?e.message:e));}
});
$('#acctList').addEventListener('click',async function(e){
  const b=e.target.closest('[data-aidx]');if(!b)return;
  const i=+b.dataset.aidx,name=accounts[i].name;
  if(!window.confirm('删除账号 '+name+'？'))return;
  accounts.splice(i,1);
  try{await saveAccounts();renderAccounts();toast('已删除');}
  catch(e){toast('删除失败');}
});
/* ===== 报表事件 ===== */
$('#repSource').addEventListener('change',renderRep);
$('#repFilterUser').addEventListener('input',renderRep);
$('#repFilterDate').addEventListener('change',renderRep);
$('#repFilterAll').addEventListener('click',function(){$('#repSource').value='local';$('#repFilterUser').value='';$('#repFilterDate').value='';renderRep();});
// 看明细（事件委托）
$('#repTable').addEventListener('click',function(e){
  const b=e.target.closest('[data-rep-view]');if(!b)return;
  showRepDetail(+b.dataset.repView);
});
$('#repModalClose').addEventListener('click',function(){$('#repModal').style.display='none';});
$('#repModal').addEventListener('click',function(e){if(e.target===this)this.style.display='none';});
$('#repExport').addEventListener('click',function(){
  const list=repList; // 当前筛选结果
  if(!list.length){toast('无报表可导出');return;}
  const f=$('#repFilterDate').value;
  // 三层表头：标题行 + 英文/中文 + 中文，再拼接所有明细行
  const aoa=[['管道焊接工作记录']];
  aoa.push(WORK_COLS.map(function(c){return c;})); // 中文表头
  const all=[];
  list.forEach(function(r){
    (r.rows||[]).forEach(function(row){
      const d=row.data||{},t=row.type||'weld';
      if(t==='weld'){
        const out=new Array(16).fill('');
        out[0]=d['序号']||'';out[1]=d['管线号']||'';out[2]=d['页码']||'';out[3]=d['管段号']||'';
        out[4]=d['焊口号']||'';out[5]=d['管径']||'';out[6]=d['壁厚']||'';out[7]=d['焊接类型']||'';
        out[8]=d['焊工号']||'';out[9]=d['材料名称1']||'';out[10]=d['材质1']||'';out[11]=d['炉批号1']||'';
        out[12]=d['材料名称2']||'';out[13]=d['材质2']||'';out[14]=d['炉批号2']||'';
        out[15]=(row.cat||'')+' '+((d['备注']||'')+(r.totalNote?' / '+r.totalNote:''));
        all.push(out);
      }else if(t==='sup'){
        const out=new Array(16).fill('');
        out[1]=d['管线号']||'';out[4]=d['支架号']||'';out[8]=d['焊工号']||'';
        out[15]=(row.cat||'')+' 重量:'+(d['重量kg']||'')+'kg '+(d['备注']||'')+(r.totalNote?' / '+r.totalNote:'');
        all.push(out);
      }else{
        const out=new Array(16).fill('');
        out[1]=d['管线号']||'';out[4]=d['阀门位号']||'';
        out[15]=(d['备注']||'')+(r.totalNote?' / '+r.totalNote:'');
        all.push(out);
      }
    });
  });
  aoa.push.apply(aoa,all);
  const ws=XLSX.utils.aoa_to_sheet(aoa);
  const wb=XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb,ws,'焊接记录');
  XLSX.writeFile(wb,'工作量报表_'+(f||'全部')+'_'+list.length+'张.xlsx');
});
// 今天报表写入静态库（存 KV 的 static 数据，版本号记录）
$('#repFreeze').addEventListener('click',async function(){
  const today=todayStr();
  const todays=parseLocalReports().filter(function(r){return (r.reportDate||fmtTime(r.createdAt).slice(0,10))===today;});
  if(!todays.length){toast('今天没有报表');return;}
  if(!window.confirm('把今天 '+todays.length+' 张报表写入静态库？写入后前台可读取，原报表仍保留。'))return;
  const st=$('#repStatus');st.className='status info';st.textContent='正在写入静态库…';
  try{
    const payload=JSON.stringify(todays);
    // 分片存（复用 data.js 的 setchunk，name=staticwork）
    const size=2*1024*1024,parts=[];
    for(let i=0;i<payload.length;i+=size)parts.push(payload.slice(i,i+size));
    for(let i=0;i<parts.length;i++){
      const r=await dataApi({op:'setchunk',name:'staticwork',i:i,text:parts[i]});
      if(!r.ok)throw new Error(r.error||'分片写入失败');
    }
    // 更新版本号里记录静态库信息
    const meta=await dataGet('op=meta');
    const ver=(meta&&meta.version)||{};
    ver.staticDate=today;ver.staticCount=todays.length;ver.staticParts=parts.length;
    const r=await dataApi({op:'setmeta',version:ver});
    if(!r.ok)throw new Error(r.error||'版本更新失败');
    st.className='status ok';st.textContent='✅ 已写入静态库：'+today+' '+todays.length+' 张';
    loadStaticInfo();loadStaticReports().then(renderRep);toast('写入成功');
  }catch(e){st.className='status err';st.textContent='❌ 写入失败：'+(e&&e.message?e.message:e);}
});
// 清除当天报表（从 notes 里删除 work: 当天的）
$('#repClear').addEventListener('click',async function(){
  const today=todayStr();
  const keys=Object.keys(notesCache.notes).filter(function(k){
    if(k.indexOf('work:')!==0)return false;
    let r={};try{r=JSON.parse(notesCache.notes[k]);}catch(e){return false;}
    return (r.reportDate||fmtTime(r.createdAt).slice(0,10))===today;
  });
  if(!keys.length){toast('今天没有报表可清除');return;}
  if(!window.confirm('确定清除今天 '+keys.length+' 张报表？此操作不可撤销（建议先写入静态库或导出）。'))return;
  const st=$('#repStatus');st.className='status info';st.textContent='正在清除…';
  try{
    const notes=Object.assign({},notesCache.notes),ts=Object.assign({},notesCache.ts);
    keys.forEach(function(k){delete notes[k];delete ts[k];});
    const r=await fetch(apiUrl(NOTES_API),{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({notes:notes,ts:ts,updatedBy:'admin-clear'})});
    const d=await r.json();
    if(!d.ok)throw new Error(d.error||'清除失败');
    st.className='status ok';st.textContent='✅ 已清除今天 '+keys.length+' 张报表';
    await loadNotes();toast('清除成功');
  }catch(e){st.className='status err';st.textContent='❌ 清除失败：'+(e&&e.message?e.message:e);}
});
})();
