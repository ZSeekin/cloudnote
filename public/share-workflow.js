(function(){
  'use strict';
  var $=function(s){return document.querySelector(s);},id=location.pathname.split('/').filter(Boolean).pop(),doc,stage,commentRequest=0;
  var categories={product:'本品',competitor:'竞对',capability:'核心能力'};
  function esc(v){return String(v||'').replace(/[&<>"']/g,function(c){return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c];});}
  function safeUrl(value){try{var u=new URL(value);return ['http:','https:'].includes(u.protocol)&&!u.username&&!u.password?u.href:'';}catch(e){return '';}}
  function fmtTime(ts){return new Date(ts).toLocaleString('zh-CN',{month:'short',day:'numeric',hour:'2-digit',minute:'2-digit'});}
  function render(){
    var w=doc.workflow||{},outline=stage==='outline';
    var name=String(w.topic||'').trim(),base=name?(name.endsWith('选题')?name:name+'选题'):'选题',heading=base+(outline?'与调研':'的初稿');
    $('#docTitle').textContent=heading;document.title=heading+' · 云笺';
    document.querySelectorAll('[data-stage]').forEach(function(b){b.setAttribute('aria-selected',String(b.dataset.stage===stage));});
    $('#content').innerHTML=(outline?w.outlineHtml:doc.html)||'<p class="stage-empty">'+(outline?'还没有填写大纲':'还没有开始撰写初稿')+'</p>';
    var titles=(w.titleCandidates||[]).filter(function(t){return t.trim();});
    var brief=$('#shareBrief');brief.hidden=outline?!w.audience&&!w.problem:!w.titleReason&&!titles.length;
    brief.innerHTML=outline?'<h2>选题说明</h2><h3>这篇写给谁</h3><p>'+esc(w.audience||'尚未填写')+'</p><h3>解决什么问题，读完能获得什么</h3><p>'+esc(w.problem||'尚未填写')+'</p>':(w.titleReason?'<h2>标题调研</h2><p>'+esc(w.titleReason)+'</p>':'')+(titles.length?'<h2>标题候选</h2><ol>'+titles.map(function(t){return '<li>'+esc(t)+'</li>';}).join('')+'</ol>':'');
    var refs=w.references||[];$('#shareResearch').hidden=!refs.length;$('#shareRefCount').textContent=refs.length;
    $('#shareRefs').innerHTML=refs.map(function(r){
      var index=r.kind==='index',url=safeUrl(r.url),assets=Array.from(new Set((r.baselineAssets||[]).concat(r.contentAssets||[]))),performance=r.comparison||'';
      if(!performance&&!index&&r.current)performance='这条内容 '+r.current+'；平常数据 '+(r.baseline||'未填写');
      return '<article class="share-ref"><small>'+esc(index?'微信指数':(categories[r.category]||'内容参考')+(r.platform&&r.platform!=='其他'?' · '+r.platform:''))+'</small><h3>'+esc(index?r.query:r.title)+'</h3>'+(url?'<a href="'+esc(url)+'" target="_blank" rel="noopener noreferrer">打开参考原文 ↗</a>':'')+'<p>'+esc(index?'指数：'+r.indexValue+' · '+(r.observedAt||''):performance)+'</p><p><strong>'+(index?'与文章的关系':'给我们的启发')+'</strong><br>'+esc(r.insight)+'</p><div class="share-ref-images">'+assets.map(function(asset){var src='/api/research-assets/'+encodeURIComponent(asset);return '<a href="'+src+'" target="_blank" rel="noopener noreferrer" aria-label="查看原始截图"><img src="'+src+'" alt="'+(index?'微信指数截图':'目标内容与平常数据对比截图')+'" loading="lazy"></a>';}).join('')+'</div></article>';
    }).join('');
    var params=new URLSearchParams(location.search);params.set('stage',stage);history.replaceState(null,'','?'+params.toString());
    loadComments();
  }
  function loadComments(){
    var request=++commentRequest;$('#cList').textContent='正在加载评论…';$('#cCount').textContent='0';
    fetch('/api/docs/'+encodeURIComponent(id)+'/comments?scope='+stage).then(function(r){if(!r.ok)throw new Error();return r.json();}).then(function(cs){
      if(request!==commentRequest)return;$('#cList').textContent='';$('#cCount').textContent=cs.length;
      if(!cs.length){$('#cList').innerHTML='<div class="cempty">还没有评论</div>';return;}
      cs.forEach(function(c){var it=document.createElement('div');it.className='citem';it.innerHTML='<div class="chead"><span class="cauthor">'+esc(c.author)+'</span><span class="ctime">'+esc(fmtTime(c.created))+'</span></div><div class="cquote">'+esc(c.quote)+'</div><div class="cbody">'+esc(c.body)+'</div>';
        it.onclick=function(){var el=Array.from($('#content').querySelectorAll('[data-cid]')).find(function(el){return el.dataset.cid===c.cid;});if(el){el.scrollIntoView({behavior:'smooth',block:'center'});el.classList.remove('flash');void el.offsetWidth;el.classList.add('flash');}};$('#cList').appendChild(it);});
    }).catch(function(){if(request===commentRequest)$('#cList').textContent='评论暂时无法加载，请刷新重试';});
  }
  document.querySelectorAll('[data-stage]').forEach(function(b){b.onclick=function(){if(doc){stage=b.dataset.stage;render();}};});
  fetch('/api/docs/'+encodeURIComponent(id)).then(function(r){if(!r.ok)throw new Error(r.status===403?'这篇文档未开放分享，请联系作者开启分享':'文档不存在或已被删除');return r.json();}).then(function(d){
    doc=d;var requested=new URLSearchParams(location.search).get('stage');stage=['outline','draft'].includes(requested)?requested:(d.workflow?d.workflow.stage:'draft');
    if(d.share_mode==='edit'){location.replace('/?doc='+encodeURIComponent(id)+'&stage='+stage);return;}
    document.title=(d.title||'分享的文档')+' · 云笺';$('#docTitle').textContent=d.title||'无标题文章';$('#loading').style.display='none';$('#main').style.display='block';render();
  }).catch(function(error){$('#loading').style.display='none';$('#msg').style.display='block';$('#msg').textContent=error.message;});
})();
