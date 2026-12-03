import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
const html=readFileSync(new URL('../public/index.html',import.meta.url),'utf8');
const code=html.slice(html.indexOf('  function newLocalDoc()'),html.indexOf('  function scheduleSave()'));
function fixture(){
 const calls=[];let failCreate=false;
 const ctx={Promise,Date,me:{id:'writer'},uid:()=>Math.random().toString(36),store:{docs:[],activeId:null},dirty:true,window:{},setStatus(){},renderList(){},toast(){},articleStage:d=>d.workflow.stage,
 document:{createElement:()=>({innerHTML:'',get textContent(){return this.innerHTML.replace(/<[^>]*>/g,'').replace(/&nbsp;/g,' ');},querySelector(){return /<(img|video|audio|iframe|table|hr)\b/.test(this.innerHTML);}})},
 api:async(method,url,body)=>{calls.push({method,url,body});if(method==='POST'){if(failCreate)throw Error('offline');return{id:'saved-id',rev:0};}return{rev:1,workflow:body.workflow};}};
 ctx.activeDoc=()=>ctx.store.docs.find(d=>d.id===ctx.store.activeId);
 vm.createContext(ctx);vm.runInContext(code,ctx);
 const doc=ctx.newLocalDoc();ctx.store.docs=[doc];ctx.store.activeId=doc.id;
 return{ctx,doc,calls,fail:()=>{failCreate=true;},recover:()=>{failCreate=false;}};
}
test('untouched or whitespace-only new draft never creates a server document',async()=>{
 const{ctx,doc,calls}=fixture();doc.workflow.titleCandidates=['','',''];
 assert.equal(await ctx.persist(),true);assert.equal(calls.length,0);
 doc.workflow.outlineHtml='<p><br></p><p>&nbsp;</p>';doc.workflow.topic='  ';
 assert.equal(await ctx.persist(),true);assert.equal(calls.length,0);assert.equal(doc._local,true);assert.equal(ctx.dirty,false);
});
test('first meaningful edit creates once, saves payload and switches to persistent ID',async()=>{
 const{ctx,doc,calls}=fixture();doc.workflow.topic='文章主题';doc._editVersion=1;
 await Promise.all([ctx.persist(),ctx.persist()]);
 assert.equal(calls.filter(c=>c.method==='POST').length,1);assert.equal(calls.filter(c=>c.method==='PUT').length,1);
 assert.equal(calls[1].url,'/api/docs/saved-id');assert.equal(calls[1].body.workflow.topic,'文章主题');
 assert.equal(ctx.store.activeId,'saved-id');assert.equal(doc._local,false);assert.equal(ctx.dirty,false);
});
test('body, title candidates and references independently count as content',()=>{
 for(const update of [d=>d.html='<p>正文</p>',d=>d.workflow.outlineHtml='<img src="example.png">',d=>d.workflow.titleCandidates=['标题'],d=>d.workflow.references=[{title:'调研'}],d=>d.workflow.audience='编辑']){
 const{ctx,doc}=fixture();update(doc);assert.equal(ctx.hasArticleContent(doc),true);
 }
});
test('failed first save retains local content and can retry',async()=>{
 const{ctx,doc,calls,fail,recover}=fixture();doc.workflow.topic='保留主题';fail();assert.equal(await ctx.persist(),false);
 assert.equal(doc._local,true);assert.equal(doc.workflow.topic,'保留主题');recover();assert.equal(await ctx.persist(),true);assert.equal(doc._local,false);
 assert.equal(calls.filter(c=>c.method==='PUT').length,1);
});
