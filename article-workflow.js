'use strict';
const fs = require('fs');
const path = require('path');
const multer = require('multer');
const crypto = require('crypto');
const CATEGORIES = ['product', 'competitor', 'capability'];
const PLATFORMS = ['公众号', '视频号', '小红书', '抖音', '其他'];
const safeText = (v, max = 2000) => typeof v === 'string' ? v.slice(0, max).trim() : '';
function numberValue(value) {
  const text = String(value || '').replace(/[,，\s]/g, '').toLowerCase();
  const m = text.match(/^(\d+(?:\.\d+)?)(万|亿|w|k)?(\+|以上)?$/);
  if (!m) return null;
  const n = Number(m[1]) * ({'万':1e4,'亿':1e8,w:1e4,k:1e3}[m[2]] || 1);
  return Number.isFinite(n) && n >= 0 ? { value:n, lowerBound:!!m[3] } : null;
}
function assessReference(ref) {
  const dated = /^\d{4}-\d{2}-\d{2}$/.test(ref.observedAt || '') && !Number.isNaN(Date.parse(ref.observedAt));
  if (ref.kind === 'index') {
    const value = numberValue(ref.indexValue);
    const complete = !!(ref.query && ref.insight && dated && value && ref.contentAssets.length);
    return { complete, hot:complete && value.value >= 5000000, indexValue:value ? value.value : null };
  }
  if (ref.format === 'simple' || typeof ref.comparison === 'string' && ref.comparison.trim()) {
    const complete = !!(ref.url && ref.title && ref.insight && safeText(ref.comparison,1000) && ((ref.baselineAssets || []).length || (ref.contentAssets || []).length));
    // Performance is editor supplied; the team checks it against the contextual screenshot.
    return { complete, hot:complete, comparison:safeText(ref.comparison,1000), manual:true };
  }
  const current = numberValue(ref.current);
  const samples = String(ref.baseline || '').split(/[,，;；\s]+/).filter(Boolean).map(numberValue);
  const validSamples = samples.length >= 3 && samples.every(v => v && !v.lowerBound && v.value > 0);
  let median = null;
  if (validSamples) {
    const values = samples.map(v => v.value).sort((a,b) => a-b), i = Math.floor(values.length/2);
    median = values.length % 2 ? values[i] : (values[i-1]+values[i])/2;
  }
  const complete = !!(ref.url && ref.title && ref.author && ref.insight && ref.metric && dated && current && validSamples && ref.contentAssets.length && ref.baselineAssets.length);
  const ratio = median && current ? current.value/median : null;
  return { complete, hot:complete && ratio > 1, ratio, lowerBound:!!(current && current.lowerBound), median, sampleCount:samples.length };
}
function defaultWorkflow(legacy = false) {
  return { stage:legacy ? 'draft' : 'outline', topic:'', titleCandidates:[], audience:'', problem:'', outlineHtml:'', references:[], researchNotes:{product:'',competitor:'',capability:''}, titleReason:'', titleEvidenceIds:[], alternatives:[] };
}
function topicHeading(topic,stage='outline') {
  const name=safeText(topic,200),base=name?(name.endsWith('选题')?name:name+'选题'):'选题';
  return base+(stage==='draft'?'的初稿':'与调研');
}
function distinctTitles(titles){return new Set((titles||[]).map(t=>safeText(t,300).normalize('NFKC').replace(/\s+/g,' ')).filter(Boolean)).size;}
function installWorkflow(ctx) {
  const { app, all, get, run, persistNow, user, canWriteDoc, canReadDoc, isOwner, dataDir } = ctx;
  const assetDir = path.join(dataDir, 'research-assets'); fs.mkdirSync(assetDir, { recursive:true });
  function flow(id) {
    const row=get('SELECT data FROM article_workflows WHERE doc_id=?',[id]);if(!row)return defaultWorkflow();
    const stored=JSON.parse(row.data),w={...defaultWorkflow(),...stored};
    if(!Array.isArray(stored.titleCandidates)){
      const doc=get('SELECT title FROM docs WHERE id=?',[id]),oldTitle=doc&&doc.title&&!['无标题文章','无标题文档','我的第一篇文章','选题与调研','选题的初稿','未命名选题'].includes(doc.title)?doc.title:'';
      w.titleCandidates=[...new Set([oldTitle,...(stored.alternatives||[])].filter(Boolean))];
    }
    return w;
  }
  function access(doc, u) { return canReadDoc(doc,u); }
  function enrich(doc, u) {
    if (!access(doc,u)) return doc;
    const stored=flow(doc.id), visible=defaultWorkflow();
    // Retain archived review data on disk, but it no longer grants access or locks writing.
    Object.keys(visible).forEach(key=>{if(stored[key]!==undefined)visible[key]=stored[key];});
    doc.workflow = {...visible,canManage:isOwner(doc,u),canWrite:canWriteDoc(doc,u)};
    return doc;
  }
  function init() {
    run('CREATE TABLE IF NOT EXISTS article_workflows (doc_id TEXT PRIMARY KEY, data TEXT NOT NULL)');
    run('CREATE TABLE IF NOT EXISTS research_assets (id TEXT PRIMARY KEY,doc_id TEXT NOT NULL,name TEXT NOT NULL,mime TEXT NOT NULL,size INTEGER NOT NULL)');
    run('CREATE TABLE IF NOT EXISTS article_reviews (id INTEGER PRIMARY KEY AUTOINCREMENT,doc_id TEXT NOT NULL,stage TEXT NOT NULL,event TEXT NOT NULL,actor_id TEXT NOT NULL,actor_name TEXT NOT NULL,note TEXT NOT NULL DEFAULT \'\',snapshot TEXT NOT NULL,created INTEGER NOT NULL)');
    all('SELECT id FROM docs').forEach(d => { if (!get('SELECT doc_id FROM article_workflows WHERE doc_id=?',[d.id])) run('INSERT INTO article_workflows VALUES (?,?)',[d.id,JSON.stringify(defaultWorkflow(true))]); });
    const cols=all('PRAGMA table_info(comments)').map(c=>c.name);
    if (!cols.includes('scope')) run("ALTER TABLE comments ADD COLUMN scope TEXT NOT NULL DEFAULT 'draft'");
    // Existing links also follow the new evidence rule; retain all article content.
    all("SELECT id,html FROM docs WHERE share_mode!='off'").forEach(d=>{
      if(sharingRequirements(flow(d.id),{html:d.html}).length){
        run("UPDATE docs SET share_mode='off',rev=rev+1 WHERE id=?",[d.id]);
        console.log('[cloudnote] disabled incomplete legacy share: '+d.id);
      }
    });
  }
  function create(id, legacy) { run('INSERT INTO article_workflows VALUES (?,?)',[id,JSON.stringify(defaultWorkflow(legacy))]); }
  function fail(status,message){const e=new Error(message);e.status=status;throw e;}
  function assets(value, id) {
    if (!Array.isArray(value)) return [];
    if (value.length>5) fail(400,'每组最多 5 张截图');
    return [...new Set(value)].map(key=>{if(typeof key!=='string'||!get('SELECT id FROM research_assets WHERE id=? AND doc_id=?',[key,id]))fail(400,'截图不存在或不属于本篇文章');return key;});
  }
  function normalize(input, id, old) {
    if (!input || typeof input!=='object' || Array.isArray(input)) fail(400,'文章信息格式不正确');
    if (!Array.isArray(input.references) || input.references.length>60) fail(400,'每篇文章最多 60 条参考');
    const refs=input.references.map(r=>{
      if (!r || typeof r!=='object' || !/^[a-zA-Z0-9_-]{1,80}$/.test(r.id||'')) fail(400,'参考记录格式不正确');
      const url=safeText(r.url,3000); if(url){try{const u=new URL(url);if(!['http:','https:'].includes(u.protocol)||u.username||u.password)throw 0;}catch{fail(400,'请输入 http 或 https 内容链接');}}
      const kind=r.kind==='index'?'index':'content';
      if(kind==='content' && (!CATEGORIES.includes(r.category)||(r.platform && !PLATFORMS.includes(r.platform))))fail(400,'请选择调研方向');
      return {id:r.id,kind,category:CATEGORIES.includes(r.category)?r.category:'product',platform:kind==='index'?'微信指数':r.platform||'其他',format:r.format==='simple'?'simple':'legacy',comparison:safeText(r.comparison,1000),title:safeText(r.title,300),url,author:safeText(r.author,100),metric:safeText(r.metric,30),current:safeText(r.current,40),baseline:safeText(r.baseline,1000),observedAt:safeText(r.observedAt,10),publishedAt:safeText(r.publishedAt,10),query:safeText(r.query,100),indexValue:safeText(r.indexValue,40),insight:safeText(r.insight),contentAssets:assets(r.contentAssets,id),baselineAssets:assets(r.baselineAssets,id)};
    });
    if(new Set(refs.map(r=>r.id)).size!==refs.length)fail(400,'参考记录重复');
    const notes={};CATEGORIES.forEach(k=>notes[k]=safeText((input.researchNotes||{})[k],1000));
    const selected=Array.isArray(input.titleEvidenceIds)?[...new Set(input.titleEvidenceIds)].filter(k=>refs.some(r=>r.id===k)):[];
    const candidates=input.titleCandidates===undefined?old.titleCandidates:input.titleCandidates;
    if(!Array.isArray(candidates)||candidates.length>30||candidates.some(t=>typeof t!=='string'))fail(400,'标题候选最多 30 条，每条必须为文字');
    return {topic:input.topic===undefined?old.topic:safeText(input.topic,200),titleCandidates:candidates.map(t=>safeText(t,300)),audience:safeText(input.audience,500),problem:safeText(input.problem,1500),outlineHtml:typeof input.outlineHtml==='string'?input.outlineHtml.slice(0,500000):'',references:refs,researchNotes:notes,titleReason:safeText(input.titleReason,3000),titleEvidenceIds:selected,alternatives:Array.isArray(input.alternatives)?input.alternatives.slice(0,5).map(t=>safeText(t,300)).filter(Boolean):[]};
  }
  function sharingRequirements(w, context={}) {
    const errors=[];
    CATEGORIES.forEach((category,i)=>{
      const count=new Set(w.references.filter(r=>r.kind==='content'&&r.category===category&&assessReference(r).complete).map(r=>{const u=new URL(r.url);u.hash='';u.searchParams.sort();return u.href;})).size;
      if(count<2)errors.push(['本品','竞对','核心能力'][i]+'需要至少 2 条完整参考，目前 '+count+' 条（还差 '+(2-count)+' 条）');
    });
    const count=new Set(w.references.filter(r=>r.kind==='index'&&assessReference(r).hot).map(r=>r.query.normalize('NFKC').trim()+'|'+r.observedAt)).size;
    if(count<2)errors.push('微信指数需要至少 2 条达到 500 万并附截图的记录，目前 '+count+' 条（还差 '+(2-count)+' 条）');
    if(context.stage==='draft'||String(context.html||'').replace(/<[^>]*>/g,'').replace(/&nbsp;/g,' ').trim()||/<(?:img|video)\b/i.test(context.html||'')){
      const titles=distinctTitles(w.titleCandidates);
      if(titles<3)errors.push('初稿需要至少 3 个不同的标题，目前 '+titles+' 个（还差 '+(3-titles)+' 个）');
    }
    return errors;
  }
  async function save(req,res,next) {
    try{
      const id=req.params.id,doc=get('SELECT * FROM docs WHERE id=?',[id]),u=user(req),b=req.body||{};
      if(!doc)return next();
      if(!access(doc,u)||!canWriteDoc(doc,u))return next();
      if(!b.workflow)return next();
      if(!Number.isInteger(b.baseRev)||b.baseRev!==doc.rev)fail(409,'文章已被更新，请保留本地内容并刷新后再编辑');
      const old=flow(id),clean=normalize(b.workflow,id,old),w={...old,...clean};
      w.stage=['outline','draft'].includes(b.scope)?b.scope:old.stage;
      if(doc.share_mode!=='off'){
        const errors=sharingRequirements(w,{stage:w.stage,html:b.html===undefined?doc.html:String(b.html)});
        if(errors.length)return res.status(422).json({error:'分享内容还有未完成的调研或标题；可先关闭分享再保存未完成内容',items:errors});
      }
      run('BEGIN');
      const title=b.workflow.topic!==undefined||w.topic?topicHeading(w.topic):b.title===undefined?doc.title:String(b.title).slice(0,500);
      try{run('UPDATE article_workflows SET data=? WHERE doc_id=?',[JSON.stringify(w),id]);run('UPDATE docs SET title=?,html=?,updated=?,rev=rev+1 WHERE id=?',[title,b.html===undefined?doc.html:String(b.html),Date.now(),id]);run('COMMIT');}catch(e){run('ROLLBACK');throw e;}
      persistNow();const result=get('SELECT * FROM docs WHERE id=?',[id]);res.json({ok:true,rev:result.rev,updated:result.updated,workflow:enrich(result,u).workflow});
    }catch(e){res.status(e.status||500).json({error:e.message});}
  }
  app.put('/api/docs/:id',save);
  // Retired endpoints prevent stale browser tabs from creating review transitions.
  app.post('/api/docs/:id/workflow',(req,res)=>res.status(410).json({error:'审核流程已取消，请直接编辑或分享文章'}));
  app.get('/api/docs/:id/reviews/:reviewId',(req,res)=>res.status(410).json({error:'审核流程已取消'}));
  const memory=multer({storage:multer.memoryStorage(),limits:{fileSize:8*1024*1024,files:1}});
  app.post('/api/docs/:id/research-assets',(req,res)=>{
    const doc=get('SELECT * FROM docs WHERE id=?',[req.params.id]);if(!access(doc,user(req))||!canWriteDoc(doc,user(req)))return res.status(403).json({error:'没有上传权限'});
    memory.single('file')(req,res,error=>{
      try{
        if(error)fail(400,'截图最大 8 MB，请上传一张图片');
        if(!req.file)fail(400,'请选择截图');const b=req.file.buffer;
        let mime,ext;
        if(b.length>=8&&b.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10]))){mime='image/png';ext='.png';}
        else if(b.length>=3&&b[0]===255&&b[1]===216&&b[2]===255){mime='image/jpeg';ext='.jpg';}
        else if(b.length>=6&&['GIF87a','GIF89a'].includes(b.subarray(0,6).toString())){mime='image/gif';ext='.gif';}
        else if(b.length>=12&&b.subarray(0,4).toString()==='RIFF'&&b.subarray(8,12).toString()==='WEBP'){mime='image/webp';ext='.webp';}
        else fail(400,'仅支持 PNG、JPEG、WebP、GIF 截图');
        const id=crypto.randomBytes(20).toString('hex')+ext;
        fs.writeFileSync(path.join(assetDir,id),b,{flag:'wx'});run('INSERT INTO research_assets VALUES (?,?,?,?,?)',[id,doc.id,safeText(req.file.originalname,200),mime,b.length]);persistNow();res.status(201).json({id,url:'/api/research-assets/'+id,name:req.file.originalname});
      }catch(e){res.status(e.status||500).json({error:e.message});}
    });
  });
  app.get('/api/research-assets/:id',(req,res)=>{
    const row=get('SELECT * FROM research_assets WHERE id=?',[req.params.id]);const doc=row&&get('SELECT * FROM docs WHERE id=?',[row.doc_id]);if(!access(doc,user(req)))return res.status(403).json({error:'没有查看截图的权限'});
    res.set('X-Content-Type-Options','nosniff');res.set('Cache-Control','private, no-store');res.type(row.mime);res.sendFile(path.join(assetDir,row.id));
  });
  return {init,create,flow,access,enrich,sharingRequirements,assessReference};
}
module.exports={installWorkflow,defaultWorkflow,numberValue,assessReference};
