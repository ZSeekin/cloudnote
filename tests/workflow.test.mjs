import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import net from 'node:net';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const initSqlJs = require('sql.js');
const sourcePath = process.env.TOPIC_APP_PATH;
assert.ok(sourcePath, 'Set TOPIC_APP_PATH to the real topic-collab/server/index.mjs');
process.env.SECURE_COOKIE = 'false';
const { createApp } = await import(pathToFileURL(resolve(sourcePath)));
const root = fileURLToPath(new URL('../', import.meta.url));
const PASSWORD = 'isolated-test-password-2026';
const NEXT_PASSWORD = 'isolated-changed-password-2026';
async function freePort() {
  const s = net.createServer(); s.listen(0, '127.0.0.1'); await once(s, 'listening');
  const port = s.address().port; await new Promise(r => s.close(r)); return port;
}
function cookieFrom(headers) { return headers.getSetCookie().map(v => v.split(';')[0]).filter(v => !v.endsWith('=')).join('; '); }
async function fixture(t, options = {}) {
  const dir = await mkdtemp(join(tmpdir(), 'cloudnote-central-auth-'));
  const source = createApp({ dataDir: join(dir, 'topic') });
  source.server.listen(0, '127.0.0.1'); await once(source.server, 'listening');
  const sourceBase = 'http://127.0.0.1:' + source.server.address().port;
  const port = await freePort(); const base = 'http://127.0.0.1:' + port;
  let child, errors = '', sourceClosed = false;
  async function request(at, path, method = 'GET', body, cookie = '', extra = {}) {
    const response = await fetch(at + path, { method, headers: { 'Content-Type': 'application/json', ...(cookie ? { Cookie: cookie } : {}), ...extra }, ...(body !== undefined ? { body: JSON.stringify(body) } : {}) });
    return { status: response.status, body: await response.json(), cookie: cookieFrom(response.headers), headers: response.headers };
  }
  const topic = (...args) => request(sourceBase, ...args);
  const cloud = (...args) => request(base, ...args);
  const admin = await topic('/api/setup', 'POST', { name: '隔离管理员', password: PASSWORD });
  assert.equal(admin.status, 200);
  async function start() {
    child = spawn(process.env.CLOUDNOTE_NODE || process.execPath, ['server.js'], { cwd: root, env: { ...process.env, HOST: '127.0.0.1', PORT: String(port), TOPIC_AUTH_URL: sourceBase, DATA_DIR: join(dir, 'cloud-data'), UPLOAD_DIR: join(dir, 'uploads'), SECURE_COOKIE: options.secure ? 'true' : 'false' }, stdio: ['ignore', 'ignore', 'pipe'] });
    child.stderr.on('data', c => { errors += c; });
    for (let attempt = 0; attempt < 100; attempt++) {
      try { if ((await cloud('/api/health')).status === 200) return; } catch (_) {}
      if (child.exitCode !== null) throw new Error('CloudNote failed: ' + errors);
      await new Promise(r => setTimeout(r, 30));
    }
    throw new Error('CloudNote startup timed out: ' + errors);
  }
  async function stop() {
    if (child && child.exitCode === null) { const done = once(child, 'exit'); child.kill('SIGTERM'); await done; }
  }
  async function stopSource() {
    if (sourceClosed) return;
    sourceClosed = true; source.server.closeAllConnections();
    await new Promise(r => source.server.close(r)); source.store.close();
  }
  t.after(async () => { await stop(); await stopSource(); await rm(dir, { recursive: true, force: true }); });
  await start();
  async function member(name = '隔离成员', status = 'approved') {
    const account = await topic('/api/admin/accounts', 'POST', { name, password: PASSWORD, role: 'user' }, admin.cookie);
    assert.equal(account.status, 201);
    if (status === 'rejected') await topic('/api/admin/accounts/' + account.body.account.accountId, 'PATCH', { status }, admin.cookie);
    return account.body.account;
  }
  async function database() { const SQL = await initSqlJs(); const { readFile } = await import('node:fs/promises'); return new SQL.Database(await readFile(join(dir, 'cloud-data', 'lite-doc.db'))); }
  return { cloud, topic, admin, source, member, stop, start, stopSource, database, base, dir };
}


async function login(f,name='隔离管理员'){const r=await f.cloud('/api/auth/login','POST',{name,password:PASSWORD});assert.equal(r.status,200);return r;}
async function uploadEvidence(f,id,cookie){const fd=new FormData();fd.append('file',new Blob([Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aN1sAAAAASUVORK5CYII=','base64')],{type:'image/png'}),'isolated-evidence.png');const r=await fetch(f.base+'/api/docs/'+id+'/research-assets',{method:'POST',headers:{Cookie:cookie},body:fd});assert.equal(r.status,201);return r.json();}
async function prepared(t){const f=await fixture(t),author=await login(f);const member=await f.member('共享成员'),other=await login(f,member.name);const former=await f.member('郑永祺'),formerLogin=await login(f,former.name);const created=await f.cloud('/api/docs','POST',{title:'团队写作验收'},author.cookie);const doc=created.body,asset=await uploadEvidence(f,doc.id,author.cookie),w=doc.workflow;
 Object.assign(w,{titleCandidates:['候选标题甲','候选标题乙','候选标题丙'],audience:'整理访谈的公众号编辑',problem:'整理资料并核对引文',outlineHtml:'<h2>大纲场景</h2><p>方法与核对</p>',titleReason:'标题回应整理资料的需求',titleEvidenceIds:['product_0']});
 w.references=['product','competitor','capability'].flatMap(category=>[0,1].map(i=>({id:category+'_'+i,kind:'content',format:'simple',category,title:'参考 '+category+i,url:'https://example.com/'+category+'/'+i,insight:'从具体场景切入',comparison:'平常1000赞，这篇5000赞，约5倍',contentAssets:[],baselineAssets:[asset.id]}))).concat([0,1].map(i=>({id:'index_'+i,kind:'index',query:['访谈整理','素材管理'][i],observedAt:'2026-12-02',indexValue:'580万',insight:'对应编辑资料整理需求',contentAssets:[asset.id],baselineAssets:[]})));
 const p={f,author,other,formerLogin,doc,asset,w};await save(p);return p;}
async function save(p,extra={},cookie=p.author.cookie){const r=await p.f.cloud('/api/docs/'+p.doc.id,'PUT',{baseRev:p.doc.rev,title:p.doc.title,html:p.doc.html,scope:'outline',workflow:p.w,...extra},cookie);if(r.status===200){p.doc.rev=r.body.rev;if(extra.html!==undefined)p.doc.html=extra.html;if(extra.title!==undefined)p.doc.title=extra.title;p.w=r.body.workflow;}return r;}
async function share(p,mode='view',cookie=p.author.cookie){return p.f.cloud('/api/docs/'+p.doc.id+'/share','PUT',{mode},cookie);}
async function rewriteStored(p,fn){await p.f.stop();const db=await p.f.database();fn(db);const {writeFile}=await import('node:fs/promises');await writeFile(join(p.f.dir,'cloud-data','lite-doc.db'),Buffer.from(db.export()));db.close();await p.f.start();}

test('workflow: no review roles, transitions or locks; both stages stay editable with conflict protection',async t=>{
 const p=await prepared(t);
 for(const cookie of [p.author.cookie,p.formerLogin.cookie])assert.equal((await p.f.cloud('/api/me','GET',undefined,cookie)).body.user.canReview,undefined);
 assert.equal((await p.f.cloud('/api/docs/'+p.doc.id,'GET',undefined,p.formerLogin.cookie)).status,403);
 assert.equal((await p.f.cloud('/api/docs','GET',undefined,p.formerLogin.cookie)).body.length,0);
 for(const action of ['submit','approve','withdraw','request_changes','reopen'])assert.equal((await p.f.cloud('/api/docs/'+p.doc.id+'/workflow','POST',{action,stage:'outline',baseRev:p.doc.rev},p.author.cookie)).status,410);
 p.w.references=[];p.w.audience='';p.w.problem='';let r=await save(p,{scope:'draft',html:'<p>不需要大纲审核即可写初稿</p>'});assert.equal(r.status,200);assert.equal(r.body.workflow.stage,'draft');assert.equal(r.body.workflow.canReview,undefined);
 const rev=p.doc.rev;r=await save(p,{scope:'outline',title:'更具体的文章标题'});assert.equal(r.status,200);assert.equal((await save(p,{baseRev:rev})).status,409);
 const full=await p.f.cloud('/api/docs/'+p.doc.id,'GET',undefined,p.author.cookie);assert.equal(full.body.workflow.outlineHtml,'<h2>大纲场景</h2><p>方法与核对</p>');assert.equal(full.body.html,'<p>不需要大纲审核即可写初稿</p>');
});

test('workflow: sharing needs two distinct complete proofs in ALL four categories, with 500万 index threshold',async t=>{
 const p=await prepared(t),full=structuredClone(p.w);
 for(const category of ['product','competitor','capability','index']){
   p.w=structuredClone(full);p.w.references=p.w.references.filter(r=>r.id!==category+'_1');assert.equal((await save(p)).status,200);
   const r=await share(p);assert.equal(r.status,422);assert.equal(r.body.items.length,1);assert.match(r.body.items[0],/还差 1 条/);
 }
 p.w=structuredClone(full);p.w.references.find(r=>r.id==='index_1').indexValue='499万';await save(p);assert.equal((await share(p)).status,422);
 p.w.references.find(r=>r.id==='index_1').indexValue='500万';await save(p);assert.equal((await share(p)).status,200);await share(p,'off');
 p.w=structuredClone(full);p.w.references.find(r=>r.id==='product_1').url=p.w.references.find(r=>r.id==='product_0').url+'#same';await save(p);assert.equal((await share(p)).status,422);
 p.w=structuredClone(full);p.w.references.find(r=>r.id==='index_1').query='访谈整理';await save(p);assert.equal((await share(p)).status,422);
 p.w=structuredClone(full);p.w.references.find(r=>r.id==='competitor_1').baselineAssets=[];p.w.researchNotes.competitor='搜过但没找到';await save(p);assert.equal((await share(p)).status,422);
 p.w=structuredClone(full);await save(p);assert.equal((await share(p,'edit')).status,200);
 p.w.references=[];assert.equal((await save(p)).status,422);assert.equal((await share(p,'off')).status,200);assert.equal((await save(p)).status,200);
});

test('workflow: shared outline, draft, research screenshots and separate comments are readable by every link holder; revoke protects all',async t=>{
 const p=await prepared(t);await save(p,{scope:'draft',html:'<p>初稿内容</p>'});
 assert.equal((await fetch(p.f.base+'/api/research-assets/'+p.asset.id)).status,403);assert.equal((await share(p)).status,200);
 for(const cookie of ['',p.other.cookie,p.formerLogin.cookie]){
   const r=await p.f.cloud('/api/docs/'+p.doc.id,'GET',undefined,cookie);assert.equal(r.status,200);assert.match(r.body.workflow.outlineHtml,/大纲场景/);assert.equal(r.body.html,'<p>初稿内容</p>');assert.equal(r.body.workflow.references.length,8);assert.equal(r.body.workflow.canWrite,false);assert.equal(r.body.workflow.history,undefined);
   const image=await fetch(p.f.base+'/api/research-assets/'+p.asset.id,{headers:cookie?{Cookie:cookie}:{}});assert.equal(image.status,200);assert.match(image.headers.get('cache-control'),/no-store/);
   assert.equal((await save(p,{},cookie)).status,403);assert.equal((await share(p,'edit',cookie)).status,403);
 }
 for(const scope of ['outline','draft'])assert.equal((await p.f.cloud('/api/docs/'+p.doc.id+'/comments','POST',{scope,cid:scope,body:scope+'的评论'},p.author.cookie)).status,200);
 for(const scope of ['outline','draft']){const r=await p.f.cloud('/api/docs/'+p.doc.id+'/comments?scope='+scope);assert.equal(r.body.length,1);assert.equal(r.body[0].scope,scope);}
 assert.equal((await share(p,'edit')).status,200);assert.equal((await save(p,{scope:'draft',html:'<p>成员协作内容</p>'},p.other.cookie)).status,200);assert.equal((await save(p,{},'')).status,401);
 assert.equal((await share(p,'off')).status,200);
 for(const cookie of ['',p.other.cookie,p.formerLogin.cookie]){assert.equal((await p.f.cloud('/api/docs/'+p.doc.id,'GET',undefined,cookie)).status,403);assert.equal((await p.f.cloud('/api/docs/'+p.doc.id+'/comments?scope=outline','GET',undefined,cookie)).status,403);assert.equal((await fetch(p.f.base+'/api/research-assets/'+p.asset.id,{headers:cookie?{Cookie:cookie}:{}})).status,403);}
});

test('workflow: legacy submitted/approved content unlocks without changing old reviews or granting prior reviewers access',async t=>{
 const p=await prepared(t),legacy={...p.w,outlineStatus:'submitted',draftStatus:'approved',reviewerId:p.formerLogin.body.user.memberId,reviewerName:'郑永祺'};
 await rewriteStored(p,db=>{db.run('UPDATE article_workflows SET data=? WHERE doc_id=?',[JSON.stringify({...legacy,references:[]}),p.doc.id]);db.run("UPDATE docs SET share_mode='edit' WHERE id=?",[p.doc.id]);db.run("INSERT INTO article_reviews (doc_id,stage,event,actor_id,actor_name,note,snapshot,created) VALUES (?,'outline','submit','legacy','旧账号','旧意见','{}',1)",[p.doc.id]);});
 let r=await p.f.cloud('/api/docs/'+p.doc.id,'GET',undefined,p.author.cookie);assert.equal(r.body.share_mode,'off');assert.equal(r.body.rev,p.doc.rev+1);assert.equal(r.body.workflow.outlineStatus,undefined);assert.equal(r.body.workflow.reviewerName,undefined);assert.equal(r.body.workflow.history,undefined);p.doc=r.body;p.w=r.body.workflow;
 assert.equal((await save(p,{scope:'outline'})).status,200);assert.equal((await save(p,{scope:'draft',html:'<p>可以直接修改</p>'})).status,200);
 assert.equal((await p.f.cloud('/api/docs/'+p.doc.id,'PUT',{baseRev:p.doc.rev,html:'<p>普通保存同样可用</p>'},p.author.cookie)).status,200);
 assert.equal((await p.f.cloud('/api/docs/'+p.doc.id,'GET',undefined,p.formerLogin.cookie)).status,403);assert.equal((await p.f.cloud('/api/docs/'+p.doc.id+'/reviews/1','GET',undefined,p.author.cookie)).status,410);
 await p.f.stop();const db=await p.f.database();const rows=db.exec('SELECT note FROM article_reviews');assert.equal(rows[0].values[0][0],'旧意见');db.close();
});

test('workflow: safe evidence URLs, document-scoped images, partial drafts and simple reference compatibility',async t=>{
 const p=await prepared(t),second=await p.f.cloud('/api/docs','POST',{title:'另一篇文章'},p.author.cookie),foreign=await uploadEvidence(p.f,second.body.id,p.author.cookie);
 p.w.references[0].baselineAssets=[foreign.id];assert.equal((await save(p)).status,400);p.w.references[0].baselineAssets=[p.asset.id];p.w.references[0].url='javascript:alert(1)';assert.equal((await save(p)).status,400);p.w.references[0].url='https://example.com/safe';assert.equal((await save(p)).status,200);
 p.w.references[0].comparison='';assert.equal((await save(p)).status,200);assert.equal((await share(p)).status,422);
 const {assessReference}=await import('../article-workflow.js');assert.equal(assessReference({...p.w.references[0],comparison:'约5倍'}).complete,true);
});

test('workflow: evidence comparisons preserve lower bounds, units and the team index rule',async()=>{
 const {numberValue,assessReference}=await import('../article-workflow.js');assert.equal(numberValue('10万+').value,100000);assert.equal(numberValue('10万+').lowerBound,true);assert.equal(numberValue('abc'),null);
 const r={kind:'content',url:'https://example.com/',title:'test',author:'test',insight:'test',metric:'点赞',observedAt:'2026-12-02',current:'10万+',baseline:'8000,10000,12000',contentAssets:['a'],baselineAssets:['b']};const a=assessReference(r);assert.equal(a.ratio,10);assert.equal(a.lowerBound,true);assert.equal(a.hot,true);assert.equal(assessReference({...r,baseline:'1万+,2万,3万'}).complete,false);assert.equal(assessReference({...r,baseline:'0,0,0'}).hot,false);
});

test('workflow: topic names and candidate titles persist across stages; legacy titles remain available',async t=>{
 const p=await prepared(t);p.w.topic='星河产品';p.w.titleCandidates=['标题一','标题二','标题三','标题四'];
 let r=await save(p,{scope:'outline'});assert.equal(r.status,200);
 let full=await p.f.cloud('/api/docs/'+p.doc.id,'GET',undefined,p.author.cookie);assert.equal(full.body.title,'星河产品选题与调研');assert.equal(full.body.workflow.topic,'星河产品');assert.deepEqual(full.body.workflow.titleCandidates,p.w.titleCandidates);
 await p.f.stop();await p.f.start();full=await p.f.cloud('/api/docs/'+p.doc.id,'GET',undefined,p.author.cookie);p.doc=full.body;p.w=full.body.workflow;
 p.w.titleCandidates.splice(1,1);r=await save(p,{scope:'draft',html:'<p>初稿正文独立保存</p>'});assert.equal(r.status,200);assert.equal(r.body.workflow.stage,'draft');assert.deepEqual(r.body.workflow.titleCandidates,['标题一','标题三','标题四']);
 assert.equal((await share(p)).status,200);assert.equal((await share(p,'off')).status,200);
 p.w.topic='星河选题';await save(p);full=await p.f.cloud('/api/docs/'+p.doc.id,'GET',undefined,p.author.cookie);assert.equal(full.body.title,'星河选题与调研');
 await rewriteStored(p,db=>{const legacy={...p.w,alternatives:['原备选甲','原备选乙']};delete legacy.topic;delete legacy.titleCandidates;db.run('UPDATE article_workflows SET data=? WHERE doc_id=?',[JSON.stringify(legacy),p.doc.id]);db.run("UPDATE docs SET title='原文章标题' WHERE id=?",[p.doc.id]);});
 full=await p.f.cloud('/api/docs/'+p.doc.id,'GET',undefined,p.author.cookie);assert.deepEqual(full.body.workflow.titleCandidates,['原文章标题','原备选甲','原备选乙']);assert.match(full.body.html,/初稿正文独立保存/);
});

test('workflow: draft sharing requires three distinct titles; partial private saves and outline-only sharing remain possible',async t=>{
 const p=await prepared(t);p.w.titleCandidates=['标题甲','标题乙',''];assert.equal((await save(p)).status,200);
 let r=await p.f.cloud('/api/docs/'+p.doc.id+'/share','PUT',{mode:'view',stage:'draft'},p.author.cookie);assert.equal(r.status,422);assert.match(r.body.items.join(' '),/还差 1 个/);
 assert.equal((await share(p)).status,200);
 assert.equal((await p.f.cloud('/api/docs/'+p.doc.id,'PUT',{baseRev:p.doc.rev,html:'<p>绕过工作流写初稿</p>'},p.author.cookie)).status,422);
 assert.equal((await save(p,{scope:'draft',html:'<p>开始写初稿</p>'})).status,422);
 await share(p,'off');assert.equal((await save(p,{scope:'draft',html:'<p>开始写初稿</p>'})).status,200);assert.equal((await share(p)).status,422);
 p.w.titleCandidates=['ＡI 标题','AI 标题','另一个标题'];await save(p);assert.equal((await share(p)).status,422);
 p.w.titleCandidates=['标题甲','标题乙','标题丙'];await save(p);assert.equal((await share(p,'edit')).status,200);
 p.w.titleCandidates.pop();assert.equal((await save(p,{},p.other.cookie)).status,422);await share(p,'off');assert.equal((await save(p)).status,200);
 p.w.titleCandidates=Array(31).fill('标题');assert.equal((await save(p)).status,400);
 p.w.titleCandidates=[{},'标题乙','标题丙'];assert.equal((await save(p)).status,400);
});


test('workflow: migrating an existing database preserves old document HTML and comment content',async t=>{
 const f=await fixture(t),a=await login(f),html='<p><span style="background-color: yellow">保留原始正文</span></p>';
 const doc=await f.cloud('/api/docs','POST',{title:'旧文章',html},a.cookie);
 await f.cloud('/api/docs/'+doc.body.id+'/comments','POST',{cid:'old-comment',body:'保留旧评论'},a.cookie);
 await f.stop();const db=await f.database();db.run('DROP TABLE article_workflows');db.run('DROP TABLE article_reviews');db.run('DROP TABLE research_assets');db.run('ALTER TABLE comments DROP COLUMN scope');
 const {writeFile}=await import('node:fs/promises');await writeFile(join(f.dir,'cloud-data','lite-doc.db'),Buffer.from(db.export()));db.close();await f.start();
 const migrated=await f.cloud('/api/docs/'+doc.body.id,'GET',undefined,a.cookie);assert.equal(migrated.body.html,html);assert.equal(migrated.body.title,'旧文章');assert.equal(migrated.body.workflow.stage,'draft');assert.equal(migrated.body.workflow.outlineHtml,'');
 const comments=await f.cloud('/api/docs/'+doc.body.id+'/comments','GET',undefined,a.cookie);assert.equal(comments.body[0].body,'保留旧评论');assert.equal(comments.body[0].scope,'draft');
});

