/* CloudNote · article research, outline and first draft. All writes use the existing authenticated editor API. */
(function(){
  'use strict';
  var B=window.CloudnoteEditor;if(!B)return;
  var $=function(s,el){return(el||document).querySelector(s);},E=B.esc;
  var categories={product:'本品',competitor:'竞对',capability:'核心能力'};
  var filter='product',loadedId='',lastStage='',refDraft=null,modalOwner=null;
  function today(){return new Date().toLocaleDateString('en-CA',{timeZone:'Asia/Shanghai'});}
  function num(v){var m=String(v||'').replace(/[,，\s]/g,'').toLowerCase().match(/^(\d+(?:\.\d+)?)(万|亿|w|k)?(\+|以上)?$/);return m?{n:Number(m[1])*({'万':1e4,'亿':1e8,w:1e4,k:1e3}[m[2]]||1),lower:!!m[3]}:null;}
  function assess(r){
    var n=num(r.kind==='index'?r.indexValue:r.current),dated=/^\d{4}-\d{2}-\d{2}$/.test(r.observedAt||'');
    if(r.kind==='index'){var complete=!!(r.query&&r.insight&&dated&&n&&(r.contentAssets||[]).length);return{complete:complete,hot:complete&&n.n>=5000000,text:n?(n.n/10000).toLocaleString('zh-CN',{maximumFractionDigits:1})+' 万':'待填写'};}
    if(r.format==='simple'||r.comparison){var simpleComplete=!!(r.url&&r.title&&r.insight&&String(r.comparison||'').trim()&&((r.baselineAssets||[]).length||(r.contentAssets||[]).length));return{complete:simpleComplete,hot:simpleComplete,text:r.comparison||'待填写表现对比',manual:true};}
    var a=String(r.baseline||'').split(/[,，;；\s]+/).filter(Boolean).map(num),valid=a.length>=3&&a.every(function(x){return x&&!x.lower&&x.n>0;}),median=null;
    if(valid){a=a.map(function(x){return x.n;}).sort(function(a,b){return a-b;});var i=Math.floor(a.length/2);median=a.length%2?a[i]:(a[i-1]+a[i])/2;}
    var ratio=median&&n?n.n/median:null,c=!!(r.url&&r.title&&r.author&&r.insight&&r.metric&&dated&&n&&valid&&(r.contentAssets||[]).length&&(r.baselineAssets||[]).length);
    return{complete:c,hot:c&&ratio>1,ratio:ratio,text:ratio?(n.lower?'至少 ':'')+ratio.toFixed(1)+'× 日常':'待补充对比',median:median,count:a.length};
  }
  function d(){return B.doc();}function w(){return d()&&d().workflow;}function stage(){return B.stage();}
  function editable(){var a=d(),f=w();return !!(B.me()&&a&&f&&f.canWrite&&a.canEdit!==false);}
  function inputValue(id,value){var el=$('#'+id);if(el&&document.activeElement!==el)el.value=value||'';}
  var bar=document.createElement('section');bar.id='wfStageBar';bar.hidden=true;bar.innerHTML='<div class="wf-stages" role="tablist" aria-label="文章写作阶段"><button type="button" role="tab" data-wf-stage="outline">大纲</button><button type="button" role="tab" data-wf-stage="draft">初稿</button></div><div class="wf-stage-actions"><button type="button" class="wf-button wf-research-toggle" id="wfResearchToggle" aria-expanded="false">调研与依据 <span id="wfRefCount">0</span></button></div>';
  $('.main').insertBefore(bar,$('.content-row'));
  var brief=document.createElement('section');brief.id='wfBrief';brief.innerHTML=`
    <label class="wf-topic-field">选题 / 话题 / 产品<input id="wfTopic" maxlength="200" placeholder="输入文章主题"></label>
    <section class="wf-planning" aria-label="选题与调研">
      <div class="wf-section-heading"><div><span class="wf-eyebrow">从调研形成判断</span><h2 id="wfPlanningTitle">选题与调研</h2></div></div>
      <p class="wf-planning-intro">收集参考，找到值得写的方向。边调研，边把读者和问题想清楚。</p>
      <div id="wfResearchSlot"></div>
      <section class="wf-conclusion" aria-label="选题结论">
        <div class="wf-section-heading"><h3>选题结论</h3><span class="wf-light-text">把调研后的判断写在这里，也可以随时调整</span></div>
        <div class="wf-brief-grid"><label>这篇写给谁<textarea id="wfAudience" rows="2" placeholder="例如：每周要整理多份访谈的公众号编辑"></textarea></label><label>解决什么问题，读完能获得什么<textarea id="wfProblem" rows="2" placeholder="结合参考，说明具体场景、阻碍和读者能带走的结果"></textarea></label></div>
      </section>
    </section>
    <div class="wf-section-heading wf-body-heading"><h2>文章大纲</h2></div>
    <details class="wf-outline-rules" open>
      <summary>大纲写作要求</summary>
      <ol>
        <li><strong>自己写，尽量口语化</strong><p>不允许使用 AI 写大纲，尽量用自然、口语化的表达。</p></li>
        <li><strong>开头清楚，给读者留下来的理由</strong><p>开头是否足够清晰？用什么引入，是否足够吸引人？能给读者什么具体的利益，让他们愿意继续看？</p></li>
        <li><strong>从开头顺畅地进入正文</strong><p>开头到正文的引出是否顺畅？读者能不能自然地跟上，而不是突然切到另一个话题？</p></li>
        <li><strong>结构清晰，始终围绕主题</strong><p>正文结构是否合理、脉络是否清晰？永远记得不要跑题，也不要想一次写很多，只围绕这篇文章的核心问题展开。</p></li>
        <li><strong>结尾有共鸣，有互动空间</strong><p>结尾不要宏大叙事。有没有能引起读者共鸣的点，或让他们愿意留言、回应和讨论的点？</p></li>
        <li><strong>案例要说清选择理由</strong><p>如果涉及案例，为什么用这个案例？参考了哪个爆款，还是出于其他原因？在大纲对应案例旁简要说明。</p></li>
      </ol>
    </details>`;
  $('.page').insertBefore(brief,$('#editor'));
  var titleBasis=document.createElement('section');titleBasis.id='wfTitleBasis';titleBasis.innerHTML=`
    <details id="wfTitleDetails" open>
      <summary><span>标题调研</span><span class="wf-light-text" id="wfTitleSummary">结合受众与参考，找到标题切入点</span></summary>
      <div class="wf-title-context"><div><span>这篇写给谁</span><p id="wfTitleAudience"></p></div></div>
      <details class="wf-title-standards" open>
        <summary>起标题参考标准</summary>
        <p class="wf-title-guide">围绕这篇文章，尽量抓住更多适合的点；不逐项填表，也不按数量打分。</p>
        <ol>
          <li><strong>受众与痛点</strong><p>这是写给目标受众的标题吗？有没有直击他们当下具体、迫切的问题？</p></li>
          <li><strong>点击理由与增量</strong><p>给了读者什么新信息、新方法或新判断？不看会错过什么、继续付出什么成本？为什么值得现在点开？</p></li>
          <li><strong>判断与情绪</strong><p>有没有你自己的观点、态度或情绪总结？能不能让人有所感受，而不是平铺直叙地介绍？</p></li>
          <li><strong>爆款参考</strong><p>有没有参考相关爆款？借鉴的是切入角度、表达结构还是情绪，再怎样改成适合这篇文章的标题？</p></li>
          <li><strong>开头与长度</strong><p>标题前半句足够吸引人吗？核心信息是否放得太后？有没有过长、重复或可以删掉的词？</p></li>
        </ol>
        <p class="wf-title-footnote">选最适合这篇的点，把这个标题吸引目标读者的理由说清楚即可。</p>
      </details>
      <label>这个标题主要抓住了哪几个点<textarea id="wfTitleReason" rows="4" placeholder="不用逐项回答，把最有把握的几个点说清楚即可。例如：面向反复整理访谈的编辑，抓住找原话耗时的痛点，用“可核对的新方法”突出增量；借鉴所关联爆款的场景切入，让目标读者一眼看出与自己有关。"></textarea></label>
      <div class="wf-field-label">关联参考：爆款内容或微信指数</div><div id="wfTitleRefs"></div>
    </details>
    <section class="wf-title-candidates" aria-label="标题候选">
      <div class="wf-section-heading"><h2>标题候选</h2><span class="wf-light-text" id="wfCandidateProgress" aria-live="polite"></span></div>
      <p class="wf-field-help">至少填写 3 个不同的标题，每行一个。可以新增或删除，未写完也会保存。</p>
      <div id="wfCandidateRows"></div>
      <button type="button" class="wf-button" id="wfAddTitle">＋ 新增标题</button>
    </section>`;
  $('.page').insertBefore(titleBasis,$('#editor'));
  var draftCheck=document.createElement('section');draftCheck.id='wfDraftCheck';draftCheck.hidden=true;draftCheck.innerHTML=`
    <details class="wf-outline-rules" open>
      <summary>初稿写作提醒</summary>
      <p class="wf-field-help">动笔前先想清楚这六点，写作时随时对照，完成后再检查一遍。</p>
      <ol>
        <li><strong>让小白、路人也能顺着读下去</strong><p>这篇文章逻辑顺畅吗？一个不了解背景、第一次接触这个话题的人，能不能看懂并跟上你的思路？</p></li>
        <li><strong>开头能不能迅速抓住读者</strong><p>读者看完开头，会有兴趣继续读下去吗？能不能很快抓住你想吸引的用户？</p></li>
        <li><strong>开头是否接住了标题带来的预期</strong><p>读者从信息流里的大量文章中，被你的标题吸引进来后，开头能达到他的预期吗？能吸引他继续往下看吗？</p></li>
        <li><strong>标题与正文是否面向同一群人</strong><p>标题想吸引的用户群体，和文章主题真正面向的人群是否一致？</p></li>
        <li><strong>读者为什么愿意转发</strong><p>看完这篇文章，读者有什么动力去转发？文章能给读者带来什么价值，让他愿意分享给别人？</p></li>
        <li><strong>有没有让人想回应的互动点</strong><p>有没有互动的钩子，让读者看完后想留言、回应，或分享自己的经验？</p></li>
      </ol>
    </details>`;
  $('.page').insertBefore(draftCheck,$('#editor'));
  var writingReminder=document.createElement('aside');
  writingReminder.id='wfWritingReminder';writingReminder.hidden=true;
  writingReminder.setAttribute('aria-label','常驻写作提醒');
  $('.content-row').appendChild(writingReminder);
  function renderWritingReminder(enabled){
    writingReminder.hidden=!enabled;
    if(!enabled)return;
    var st=stage();if(writingReminder.dataset.stage===st)return;
    writingReminder.dataset.stage=st;
    var source=st==='outline'?brief:draftCheck;
    var items=Array.from(source.querySelectorAll('.wf-outline-rules li'));
    writingReminder.innerHTML='<span class="wf-eyebrow">写作时随时对照</span><h2>'+(st==='outline'?'大纲写作提醒':'初稿写作提醒')+'</h2><ol>'+items.map(function(item){return '<li><strong>'+E($('strong',item).textContent)+'</strong><p>'+E($('p',item).textContent)+'</p></li>';}).join('')+'</ol>';
  }

  var panel=document.createElement('aside');panel.id='wfResearch';panel.setAttribute('aria-label','调研参考');panel.innerHTML=`
    <div class="wf-panel-head"><div><span class="wf-eyebrow">文章资料</span><h2>调研参考</h2></div><button type="button" class="wf-icon" id="wfCloseResearch" aria-label="关闭调研面板">×</button></div>
    <div class="wf-proof-summary" id="wfProofSummary" aria-label="各类调研进度"></div>
    <p class="wf-proof-help">分享前每类至少 2 条有效证明；微信指数每条达到 500 万并附截图。</p>
    <details id="wfResearchDetails" open>
      <summary><span id="wfCurrentCategory">本品参考</span><span class="wf-detail-hint">展开 / 收起参考</span></summary>
      <section id="wfResearchBody">
        <div class="wf-panel-tools"><button type="button" class="wf-inline" data-filter="all">全部参考</button><button type="button" class="wf-button wf-primary" id="wfAddRef">＋ 添加参考</button></div>
        <div id="wfRefList"></div>
        <details class="wf-research-notes"><summary>调研笔记（可选）</summary><p>记录搜索过程与未采用原因，说明不代替每类至少 2 条有效证明。</p><label>本品方向<textarea data-note="product" rows="2"></textarea></label><label>竞对方向<textarea data-note="competitor" rows="2"></textarea></label><label>核心能力方向<textarea data-note="capability" rows="2"></textarea></label></details>
      </section>
    </details>`;
  $('.content-row').insertBefore(panel,$('#commentPanel'));
  var backdrop=document.createElement('button');backdrop.type='button';backdrop.id='wfResearchScrim';backdrop.setAttribute('aria-label','关闭调研面板');document.body.appendChild(backdrop);
  var dialog=document.createElement('dialog');dialog.id='wfRefDialog';dialog.className='wf-dialog';dialog.innerHTML='<form id="wfRefForm"><div class="wf-dialog-head"><div><span class="wf-eyebrow" id="wfRefContext">内容参考</span><h2 id="wfRefHeading">添加参考</h2></div><button type="button" class="wf-icon" data-close-dialog aria-label="关闭参考窗口">×</button></div><div data-content-field><div class="wf-ref-category" id="wfRefCategories" aria-label="参考分类"><button type="button" data-ref-category="product">本品</button><button type="button" data-ref-category="competitor">竞对</button><button type="button" data-ref-category="capability">核心能力</button></div><label>链接<input name="url" type="url" placeholder="粘贴文章或视频链接"></label><a id="wfOpenSource" class="wf-inline wf-source-link" target="_blank" rel="noopener noreferrer" hidden>打开原文</a><label>标题<input name="title" maxlength="300" placeholder="参考内容的标题"></label></div><div data-index-field hidden><div class="wf-form-grid"><label>查询关键词<input name="query" maxlength="100" placeholder="与文章受众或问题相关的词"></label><label>当日微信指数<input name="indexValue" placeholder="例如：580万"></label></div><label>数据日期<input type="date" name="observedAt"></label></div><label><span id="wfInsightLabel">给我们的启发</span><textarea name="insight" rows="3" maxlength="2000" placeholder="这条内容的角度或表达，有什么值得我们借鉴？"></textarea></label><label data-content-field>比平常数据高多少<input name="comparison" maxlength="1000" placeholder="例如：平常约1000赞，这条5000赞，约5倍"></label><section class="wf-simple-proof"><div class="wf-upload-label" id="wfProofLabel">对比截图</div><p class="wf-field-help" id="wfProofHelp">上传作者内容列表的截图，能同时看到这条内容和平常内容的数据即可。</p><div id="wfProofAssets" class="wf-assets"></div><label class="wf-upload-button">＋ 上传截图<input type="file" id="wfProofFile" accept="image/png,image/jpeg,image/webp,image/gif" hidden></label></section><div id="wfRefError" class="wf-error" role="alert"></div><div class="wf-dialog-footer"><button type="button" id="wfRemoveRef" class="wf-button wf-danger">移除参考</button><span></span><button type="button" class="wf-button" data-close-dialog>关闭</button><button type="submit" class="wf-button wf-primary" id="wfSaveRef">保存参考</button></div></form>';
  document.body.appendChild(dialog);
  var imageDialog=document.createElement('dialog');imageDialog.id='wfImageDialog';imageDialog.className='wf-image-dialog';imageDialog.innerHTML='<button class="wf-icon" type="button" aria-label="关闭截图">×</button><img alt="调研证据原始截图">';document.body.appendChild(imageDialog);$('button',imageDialog).onclick=function(){imageDialog.close();};
  function openPanel(){
    if(stage()==='outline'){
      $('#wfResearchDetails').open=true;
      panel.scrollIntoView({behavior:'smooth',block:'start'});
    }else{document.body.classList.add('wf-research-open');$('#cpClose').click();}
    render();
  }
  function renderTitleContext(){
    var f=w();if(!f)return;
    $('#wfTitleAudience').textContent=f.audience||'大纲中还未填写受众，可以先想清楚这篇写给谁。';
  }
  function candidateCount(){return new Set((w().titleCandidates||[]).map(function(t){return t.normalize('NFKC').replace(/\s+/g,' ').trim();}).filter(Boolean)).size;}
  function renderCandidates(force){
    var f=w(),rows=$('#wfCandidateRows');if(!f)return;
    if(!Array.isArray(f.titleCandidates))f.titleCandidates=[];
    while(f.titleCandidates.length<3)f.titleCandidates.push('');
    var count=candidateCount();$('#wfCandidateProgress').textContent='已填写 '+count+' / 至少 3 个'+(count<3?' · 还差 '+(3-count)+' 个':'');
    if(force||!rows.contains(document.activeElement))rows.innerHTML=f.titleCandidates.map(function(t,i){return '<div class="wf-candidate-row"><label><span>标题 '+(i+1)+'</span><input type="text" data-title-index="'+i+'" aria-label="标题 '+(i+1)+'" maxlength="300" placeholder="写下第 '+(i+1)+' 个标题" value="'+E(t)+'" '+(!editable()?'disabled':'')+'></label><span class="wf-candidate-length">'+Array.from(t.replace(/\s/g,'')).length+' 字</span><button type="button" data-remove-title="'+i+'" aria-label="删除标题 '+(i+1)+'" '+(!editable()?'hidden':'')+'>删除</button></div>';}).join('');
    $('#wfAddTitle').hidden=!editable();$('#wfAddTitle').disabled=f.titleCandidates.length>=30;
  }
  function render(){
    var a=d(),f=w(),enabled=!!f;
    document.body.classList.toggle('wf-outline-mode',enabled&&stage()==='outline');
    document.body.classList.toggle('wf-enabled',enabled);bar.hidden=!enabled;brief.hidden=!enabled||stage()!=='outline';titleBasis.hidden=!enabled||stage()!=='draft';
    draftCheck.hidden=!enabled||stage()!=='draft';
    renderWritingReminder(enabled);
    if(!enabled){document.body.classList.remove('wf-research-open');return;}
    if(loadedId!==a.id){loadedId=a.id;filter='product';$('#wfResearchDetails').open=true;document.body.classList.remove('wf-research-open');}
    var st=stage();
    if(st==='outline'){
      if(panel.parentNode!==$('#wfResearchSlot'))$('#wfResearchSlot').appendChild(panel);
      document.body.classList.remove('wf-research-open');
    }else if(panel.parentNode!==$('.content-row'))$('.content-row').insertBefore(panel,$('#commentPanel'));
    if(lastStage!==st){lastStage=st;document.body.classList.remove('wf-research-open');}
    bar.querySelectorAll('[data-wf-stage]').forEach(function(b){var on=b.dataset.wfStage===st;b.classList.toggle('selected',on);b.setAttribute('aria-selected',String(on));});
    $('#wfResearchToggle').innerHTML=(st==='outline'?'选题与调研':'调研与依据')+' <span id="wfRefCount">'+f.references.length+'</span>';
    $('#wfResearchToggle').setAttribute('aria-expanded',String(st==='outline'?$('#wfResearchDetails').open:document.body.classList.contains('wf-research-open')));
    inputValue('wfTopic',f.topic);inputValue('wfAudience',f.audience);inputValue('wfProblem',f.problem);inputValue('wfTitleReason',f.titleReason);
    ['wfTopic','wfAudience','wfProblem','wfTitleReason'].forEach(function(id){$('#'+id).disabled=!editable();});
    var name=String(f.topic||'').trim(),base=name?(name.endsWith('选题')?name:name+'选题'):'选题';$('#wfPlanningTitle').textContent=base+'与调研';B.heading();
    renderCandidates();

    renderTitleContext();
    $('#wfTitleSummary').textContent=f.titleReason&&f.titleEvidenceIds.length?'已说明理由 · 关联 '+f.titleEvidenceIds.length+' 条依据':'待补充标题理由与参考';
    if(!titleBasis.contains(document.activeElement))$('#wfTitleRefs').innerHTML=f.references.length?f.references.map(function(r){var checked=f.titleEvidenceIds.includes(r.id);return '<label class="wf-checkbox"><input type="checkbox" data-title-ref="'+E(r.id)+'" '+(checked?'checked ':'')+(!editable()?'disabled':'')+'><span>'+E(r.kind==='index'?'微信指数 · '+r.query:r.title||'未命名参考')+'<small>'+E(assess(r).text)+(assess(r).hot?'':' · 待补充依据')+'</small></span></label>';}).join(''):'<p class="wf-field-help">先在大纲的「选题与调研」中添加参考，起标题时直接引用。</p>';
    renderResearch();
    var locked=!editable();$('#editor').contentEditable=locked?'false':'true';$('#editor').setAttribute('aria-readonly',String(locked));$('#docTitle').contentEditable='false';
    $('#toolbar').classList.toggle('wf-toolbar-locked',locked);
  }
  function renderResearch(){var f=w();if(!f)return;
    var proofs=proofSummary();$('#wfProofSummary').innerHTML=proofs.map(function(p){return '<button type="button" data-filter="'+p.key+'" class="wf-proof-item '+(p.count>=2?'wf-complete':'')+'" aria-pressed="'+String(filter===p.key)+'"><span>'+p.label+'</span><strong>'+p.count+'<small> / 2</small></strong><span class="wf-proof-status">'+(p.count>=2?'已齐备':'还差 '+(2-p.count)+' 条')+'</span></button>';}).join('');
    panel.querySelectorAll('[data-filter]').forEach(function(b){b.classList.toggle('selected',b.dataset.filter===filter);b.setAttribute('aria-pressed',String(b.dataset.filter===filter));});
    if(B.sharingSummary)B.sharingSummary(proofs);
    var refs=f.references.filter(function(r){return filter==='all'||filter==='index'&&r.kind==='index'||r.kind==='content'&&r.category===filter;});
    $('#wfCurrentCategory').textContent=(filter==='all'?'全部参考':filter==='index'?'微信指数':categories[filter]+'参考')+' · '+refs.length+' 条';
    $('#wfAddRef').hidden=!editable();
    $('#wfRefList').innerHTML=refs.length?refs.map(function(r){
      var m=assess(r),isIndex=r.kind==='index',images=Array.from(new Set((r.baselineAssets||[]).concat(r.contentAssets||[]))),preview=images[0],source='';
      try{var url=new URL(r.url);if(['http:','https:'].includes(url.protocol)&&!url.username&&!url.password)source=url.href;}catch(e){}
      return '<article class="wf-reference"><div class="wf-ref-meta"><span>'+E(isIndex?'微信指数':(r.platform==='其他'?'内容参考':r.platform))+'</span><span>'+E(isIndex?'热度依据':categories[r.category])+'</span></div><button type="button" class="wf-ref-open" data-ref="'+E(r.id)+'"><strong>'+E(isIndex?r.query||'待填写关键词':r.title||'未命名参考')+'</strong></button><div class="wf-ref-performance '+(m.hot?'wf-good':'')+'">'+E(m.text)+'</div>'+(preview?'<button type="button" class="wf-ref-preview" data-preview="'+E(preview)+'" aria-label="查看'+E(isIndex?'微信指数':'对比')+'截图"><img src="/api/research-assets/'+encodeURIComponent(preview)+'" alt="'+E(isIndex?'微信指数截图':'目标内容与平常数据对比截图')+'" loading="lazy"><span>点击放大 · '+images.length+' 张截图</span></button>':'<div class="wf-ref-no-image">待补充'+(isIndex?'微信指数':'对比')+'截图</div>')+'<div class="wf-ref-insight-label">'+(isIndex?'与选题的关系':'给我们的启发')+'</div><p class="wf-ref-insight">'+E(r.insight||'补充对这篇文章的启发')+'</p><div class="wf-ref-footer"><span>'+(m.complete?'资料完整':'待补齐')+'</span><span class="wf-ref-links">'+(source?'<a href="'+E(source)+'" target="_blank" rel="noopener noreferrer">原文 ↗</a>':'')+'<button type="button" data-ref="'+E(r.id)+'">'+(editable()?'编辑参考':'查看参考')+'</button></span></div></article>';
    }).join(''):'<div class="wf-empty"><div class="wf-empty-mark">↗</div><h3>从一条参考开始</h3><p>'+(filter==='index'?'记录关键词、微信指数和截图，说明与选题的关系。':'留下内容链接、标题、给我们的启发和比平常高多少，附上对比截图。')+'</p></div>';
    panel.querySelectorAll('[data-note]').forEach(function(el){if(document.activeElement!==el)el.value=f.researchNotes[el.dataset.note]||'';el.disabled=!editable();});
  }
  function proofSummary(){var refs=w()?w().references:[];return ['product','competitor','capability','index'].map(function(key){var matching=refs.filter(function(r){return key==='index'?r.kind==='index'&&assess(r).hot:r.kind==='content'&&r.category===key&&assess(r).complete;});var unique=new Set(matching.map(function(r){if(key==='index')return r.query.normalize('NFKC').trim()+'|'+r.observedAt;try{var u=new URL(r.url);u.hash='';u.searchParams.sort();return u.href;}catch(e){return r.url;}}));return {key:key,label:categories[key]||'微信指数',count:unique.size};});}
  bar.addEventListener('click',function(e){var b=e.target.closest('[data-wf-stage]');if(b)B.switchStage(b.dataset.wfStage).then(render).catch(function(e){B.toast(e.message);});});
  $('#wfResearchToggle').onclick=function(){if(stage()==='outline')openPanel();else{document.body.classList.toggle('wf-research-open');$('#cpClose').click();render();}};$('#wfCloseResearch').onclick=backdrop.onclick=function(){document.body.classList.remove('wf-research-open');render();};
  $('#wfResearchDetails').addEventListener('toggle',function(){if(stage()==='outline')$('#wfResearchToggle').setAttribute('aria-expanded',String(this.open));});
  [['wfTopic','topic'],['wfAudience','audience'],['wfProblem','problem'],['wfTitleReason','titleReason']].forEach(function(pair){$('#'+pair[0]).addEventListener('input',function(){if(!editable())return;w()[pair[1]]=this.value;if(pair[1]==='topic'){var name=this.value.trim(),base=name?(name.endsWith('选题')?name:name+'选题'):'选题';$('#wfPlanningTitle').textContent=base+'与调研';B.heading();}B.change();});});
  $('#wfCandidateRows').addEventListener('input',function(e){if(!e.target.matches('[data-title-index]')||!editable())return;w().titleCandidates[Number(e.target.dataset.titleIndex)]=e.target.value;$('.wf-candidate-length',e.target.closest('.wf-candidate-row')).textContent=Array.from(e.target.value.replace(/\s/g,'')).length+' 字';renderCandidates();B.change();});
  $('#wfCandidateRows').addEventListener('click',function(e){var b=e.target.closest('[data-remove-title]');if(!b||!editable())return;w().titleCandidates.splice(Number(b.dataset.removeTitle),1);renderCandidates(true);B.change();});
  $('#wfAddTitle').onclick=function(){if(!editable()||w().titleCandidates.length>=30)return;w().titleCandidates.push('');renderCandidates(true);var inputs=$('#wfCandidateRows').querySelectorAll('input');inputs[inputs.length-1].focus();B.change();};
  titleBasis.addEventListener('change',function(e){if(e.target.matches('[data-title-ref]')&&editable()){var ids=w().titleEvidenceIds,id=e.target.dataset.titleRef;if(e.target.checked&&!ids.includes(id))ids.push(id);else if(!e.target.checked)w().titleEvidenceIds=ids.filter(function(k){return k!==id;});B.change();}});
  panel.addEventListener('click',function(e){var el=e.target.closest('[data-filter],[data-ref],[data-preview]');if(!el)return;if(el.dataset.filter){filter=el.dataset.filter;$('#wfResearchDetails').open=true;renderResearch();}else if(el.dataset.ref)openRef(el.dataset.ref);else if(el.dataset.preview){$('img',imageDialog).src='/api/research-assets/'+encodeURIComponent(el.dataset.preview);imageDialog.showModal();}});
  panel.addEventListener('input',function(e){if(e.target.dataset.note&&editable()){w().researchNotes[e.target.dataset.note]=e.target.value;B.change();}});$('#wfAddRef').onclick=function(){openRef();};
  function openRef(id){var a=d();if(!a||!w())return;modalOwner=a;var existing=w().references.find(function(r){return r.id===id;});refDraft=existing?JSON.parse(JSON.stringify(existing)):{id:'ref_'+Date.now().toString(36)+Math.random().toString(36).slice(2,7),kind:filter==='index'?'index':'content',category:categories[filter]?filter:'product',platform:'其他',format:'simple',comparison:'',title:'',url:'',author:'',metric:'点赞',current:'',baseline:'',observedAt:today(),publishedAt:'',query:'',indexValue:'',insight:'',contentAssets:[],baselineAssets:[]};
    if(existing&&existing.kind==='content'&&!existing.comparison){var legacy=assess(existing);refDraft.comparison=legacy.ratio?legacy.text:'';}
    var form=$('#wfRefForm');form.reset();Object.keys(refDraft).forEach(function(k){var el=form.elements.namedItem(k);if(el)el.value=refDraft[k];});$('#wfRefHeading').textContent=existing?'查看与编辑参考':'添加参考';$('#wfRemoveRef').hidden=!existing||!editable();$('#wfSaveRef').hidden=!editable();$('#wfRefError').textContent='';form.querySelectorAll('input,select,textarea').forEach(function(el){el.disabled=!editable();});renderRefDialog();dialog.showModal();}
  function readRef(){var form=$('#wfRefForm');['title','url','observedAt','query','indexValue','insight','comparison'].forEach(function(k){refDraft[k]=form.elements.namedItem(k).value.trim();});
    if(refDraft.kind==='index')refDraft.platform='微信指数';else {refDraft.format='simple';if(!refDraft.platform||refDraft.platform==='其他'){try{var host=new URL(refDraft.url).hostname;refDraft.platform=/channels\.weixin\.qq\.com$/.test(host)?'视频号':/weixin\.qq\.com$/.test(host)?'公众号':/xiaohongshu\.com$|xhslink\.com$/.test(host)?'小红书':/douyin\.com$|iesdouyin\.com$/.test(host)?'抖音':'其他';}catch(e){refDraft.platform='其他';}}}return refDraft;}
  function renderRefDialog(){var r=readRef(),index=r.kind==='index';dialog.querySelectorAll('[data-content-field]').forEach(function(el){el.hidden=index;});dialog.querySelectorAll('[data-index-field]').forEach(function(el){el.hidden=!index;});
    $('#wfRefContext').textContent=index?'微信指数':'内容参考';$('#wfInsightLabel').textContent=index?'这个关键词与文章有什么关系':'给我们的启发';$('#wfProofLabel').textContent=index?'微信指数截图':'对比截图';$('#wfProofHelp').textContent=index?'保留关键词、日期和指数。团队门槛为500万，指数不代表搜索人数。':'上传作者内容列表的截图，能同时看到这条内容和平常内容的数据即可。每张最大8 MB。';
    dialog.querySelectorAll('[data-ref-category]').forEach(function(b){b.classList.toggle('selected',b.dataset.refCategory===r.category);b.disabled=!editable();});
    var sourceLink=$('#wfOpenSource');try{var sourceUrl=new URL(r.url);sourceLink.hidden=index||!['http:','https:'].includes(sourceUrl.protocol);sourceLink.href=sourceLink.hidden?'#':sourceUrl.href;}catch(e){sourceLink.hidden=true;}renderAssets();}
  function renderAssets(){var index=refDraft.kind==='index',items=[];['baselineAssets','contentAssets'].forEach(function(group){if(index&&group!=='contentAssets')return;(refDraft[group]||[]).forEach(function(id){if(!items.some(function(item){return item.id===id;}))items.push({id:id,group:group});});});$('#wfProofAssets').innerHTML=items.map(function(item){return '<div class="wf-asset"><button type="button" data-image="'+E(item.id)+'" aria-label="查看原始截图"><img src="/api/research-assets/'+E(item.id)+'" alt="已上传的对比截图"></button>'+(editable()?'<button type="button" class="wf-asset-remove" data-unlink="'+E(item.id)+'" data-group="'+item.group+'" aria-label="移除此截图">×</button>':'')+'</div>';}).join('');}
  $('#wfRefForm').addEventListener('input',renderRefDialog);$('#wfRefForm').addEventListener('change',function(e){if(!e.target.matches('[type=file]'))renderRefDialog();});
  dialog.addEventListener('click',function(e){var el=e.target.closest('[data-close-dialog],[data-image],[data-unlink],[data-ref-category]');if(!el)return;if(el.dataset.refCategory&&editable()){refDraft.category=el.dataset.refCategory;renderRefDialog();}else if(el.hasAttribute('data-close-dialog'))dialog.close();else if(el.dataset.image){$('img',imageDialog).src='/api/research-assets/'+encodeURIComponent(el.dataset.image);imageDialog.showModal();}else if(el.dataset.unlink){refDraft[el.dataset.group]=refDraft[el.dataset.group].filter(function(id){return id!==el.dataset.unlink;});renderAssets();}});
  async function uploadFile(input,key){var file=input.files[0];if(!file)return;var owner=modalOwner,docId;if(file.size>8*1024*1024){$('#wfRefError').textContent='每张截图最大 8 MB';input.value='';return;}if(refDraft[key].length>=5){$('#wfRefError').textContent='每组最多 5 张截图';input.value='';return;}$('#wfSaveRef').disabled=true;$('#wfRefError').textContent='正在上传截图…';try{await B.ensureSaved();if(modalOwner!==owner||d()!==owner)return;docId=owner.id;var body=new FormData();body.append('file',file);var r=await B.api('POST','/api/docs/'+docId+'/research-assets',body,true);if(modalOwner!==owner||d()!==owner)return;refDraft[key].push(r.id);$('#wfRefError').textContent='';renderAssets();}catch(e){$('#wfRefError').textContent=e.message;}finally{$('#wfSaveRef').disabled=false;input.value='';}}
  $('#wfProofFile').onchange=function(){uploadFile(this,refDraft.kind==='index'?'contentAssets':'baselineAssets');};
  $('#wfRefForm').onsubmit=async function(e){e.preventDefault();if(!editable()||d()!==modalOwner)return;var r=readRef();if(r.kind==='content'&&!r.title){$('#wfRefError').textContent='请先填写参考内容标题';return;}if(r.kind==='index'&&!r.query){$('#wfRefError').textContent='请先填写查询关键词';return;}var index=w().references.findIndex(function(item){return item.id===r.id;});if(index<0)w().references.push(JSON.parse(JSON.stringify(r)));else w().references[index]=JSON.parse(JSON.stringify(r));B.change();$('#wfSaveRef').disabled=true;if(await B.flush()){dialog.close();render();B.toast('参考已保存');}else $('#wfRefError').textContent='保存失败，当前内容仍保留在窗口中';$('#wfSaveRef').disabled=false;};
  $('#wfRemoveRef').onclick=async function(){if(!editable())return;w().references=w().references.filter(function(r){return r.id!==refDraft.id;});w().titleEvidenceIds=w().titleEvidenceIds.filter(function(id){return id!==refDraft.id;});B.change();if(await B.flush()){dialog.close();render();B.toast('参考已移除');}};
  window.CloudnoteWorkflow={render:render,proofSummary:proofSummary};render();
})();
