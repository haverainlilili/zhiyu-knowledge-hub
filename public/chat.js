export function initChat({api,esc,icon,getResources,getSettings,openResource,showSettings,modal,closeModal,onLayout,getCollapsed,onCollapsedChange}){
  const $=s=>document.querySelector(s);let conversation=null,conversations=[],busy=false,mode='auto',selected=[],opened=!getCollapsed(),loading=false;
  $('#toggle-chat').innerHTML=`${icon('spark')} AI 对话`;$('#new-chat').innerHTML=icon('plus');$('#delete-chat').innerHTML=icon('trash');
  function show(open=true){opened=open;onCollapsedChange(!open);if(open){loadHistory();$('#chat-input').focus();}else $('#chat-panel .pane-rail button').focus();}
  function status(message,error=false){$('#chat-status').textContent=message;$('#chat-status').classList.toggle('error',error);}
  function renderHistory(){const picker=$('#chat-history');picker.innerHTML='<option value="">新对话</option>'+conversations.map(c=>`<option value="${esc(c.id)}" ${c.id===conversation?.id?'selected':''}>${esc(c.title)}</option>`).join('');picker.value=conversation?.id||'';picker.disabled=busy;$('#new-chat').disabled=busy;$('#delete-chat').disabled=busy||!conversation;}
  async function loadHistory(){if(loading)return;loading=true;try{const result=await api('/api/chat');conversations=result.conversations;renderHistory();}catch(error){status(error.message,true);}finally{loading=false;}}
  function renderScope(){selected=selected.filter(id=>getResources().some(r=>r.id===id));$('#chat-auto').classList.toggle('active',mode==='auto');$('#chat-auto').setAttribute('aria-pressed',String(mode==='auto'));$('#chat-select').classList.toggle('active',mode==='selected');$('#chat-select').textContent=mode==='selected'?`已选 ${selected.length} 份资料`:'选择资料';$('#chat-selected').innerHTML=mode==='selected'?selected.map(id=>`<button class="chat-chip" data-chat-remove="${esc(id)}" title="移除 ${esc(getResources().find(r=>r.id===id)?.title)}">${icon('file')}<span>${esc(getResources().find(r=>r.id===id)?.title)}</span>${icon('close')}</button>`).join(''):'';$('#chat-scope-description').textContent=mode==='auto'?'先查找相关正文，再根据资料回答。':'仅从所选资料检索；每轮最多提供 6 份相关资料的摘录。';$('#chat-auto').disabled=busy;$('#chat-select').disabled=busy;}
  function renderContent(content,sources=[]){
    return esc(content).replace(/\[(\d+)\]/g,(match,n)=>{const s=sources.find(s=>s.number===Number(n));return s?`<button class="inline-citation" data-chat-source="${esc(s.resourceId)}" title="打开 ${esc(s.title)}">[${n}]</button>`:match;}).replace(/```(?:[a-z]+)?\n([\s\S]*?)```/g,'<pre>$1</pre>').replace(/\*\*([^\n*]+)\*\*/g,'<strong>$1</strong>');
  }
  function renderMessages(){
    const list=$('#chat-messages'),messages=conversation?.messages||[];
    list.innerHTML=messages.length?messages.map(m=>`<article class="chat-message ${m.role}"><div class="chat-message-label">${m.role==='user'?'你':m.method==='local'?'检索结果':'知屿 AI'}</div><div class="chat-message-content">${renderContent(m.content,m.role==='assistant'?m.sources:[])}</div>${m.sources?.length?`<details class="chat-evidence"><summary>本轮检索资料 · ${m.sources.length} 份${m.sources.some(s=>s.cited)?' · 可核对引用':' · 回复未标注引用'}</summary>${m.sources.map(s=>`<section><button class="chat-source" data-chat-source="${esc(s.resourceId)}"><span>[${s.number}]</span><strong>${esc(s.title)}</strong>${icon('external')}</button>${s.extractionLimited?'<p class="chat-limited">此文件的正文提取范围有限。</p>':''}<details><summary>查看提供给 AI 的摘录</summary>${s.excerpts.map(e=>`<p class="chat-excerpt">${esc(e)}</p>`).join('')}</details></section>`).join('')}</details>`:''}</article>`).join(''):`<div class="chat-welcome">${icon('spark')}<h3>让资料回答你的问题</h3><p>可以问某个概念、比较几篇资料，或整理它们的共同观点。</p><p>使用自动检索，也可以点“选择资料”指定范围。回答中的引用可直接打开原文。</p>${!getSettings().model?'<button class="quiet-button" data-chat-settings>配置 AI 模型</button>':''}</div>`;
    if(busy)list.insertAdjacentHTML('beforeend','<div class="chat-thinking pulse">正在查找资料并生成回复…</div>');
    updateSourceButtons();list.scrollTop=list.scrollHeight;
  }
  function updateSourceButtons(){for(const button of document.querySelectorAll('[data-chat-source]')){const r=getResources().find(r=>r.id===button.dataset.chatSource);button.disabled=!r;button.title=r?`打开 ${r.title}`:'这份资源已移到回收站，恢复后可查看原文';}}
  function render(){renderHistory();renderScope();renderMessages();$('#chat-send').disabled=busy;$('#chat-input').disabled=busy;}
  function chooseResources(){
    const resources=getResources();modal('选择对话资料','勾选要讨论的资源，最多 20 份。只有已提取正文的资料可用于对话。',`<form id="chat-resources-form"><input id="chat-resource-search" class="form-input" type="search" placeholder="搜索资料" aria-label="搜索对话资料"><div class="chat-resource-picker">${resources.map(r=>{const ready=r.status==='ready'&&r.hasText;return `<label class="chat-resource-option" data-chat-option="${esc(r.title.toLowerCase())}"><input type="checkbox" name="chat-resource" value="${esc(r.id)}" ${selected.includes(r.id)?'checked':''} ${ready?'':'disabled'}><span><strong>${esc(r.title)}</strong><small>${ready?esc(r.summary?.slice(0,110)||'正文已提取'):'尚未提取正文'}</small></span></label>`;}).join('')||'<p class="empty-small">资源库还没有资料，先添加资源。</p>'}</div><p id="chat-picker-error" class="form-error" hidden></p><button class="primary-button" type="submit">使用所选资料</button></form>`);$('#chat-resource-search').focus();
  }
  async function send(){
    if(busy)return;const message=$('#chat-input').value.trim();if(!message)return;
    if(mode==='selected'&&!selected.length){status('请先选择资料，或切换为自动检索。',true);return;}
    if(!getSettings().model){status('请在设置中填写模型名称与接口地址。',true);showSettings();return;}
    busy=true;status('正在检索正文并生成回复…');render();
    try{const result=await api('/api/chat',{method:'POST',body:JSON.stringify({conversationId:conversation?.id||null,message,mode,resourceIds:selected})});conversation=result.conversation;conversations=result.conversations;$('#chat-input').value='';status('对话已保存在本机。');}
    catch(error){status(`${error.message} 问题已保留，可重试。`,true);}
    finally{busy=false;render();if(opened)$('#chat-input').focus();}
  }
  $('#toggle-chat').onclick=()=>show(!opened);$('#new-chat').onclick=()=>{if(busy)return;conversation=null;status('');render();$('#chat-input').focus();};
  $('#chat-auto').onclick=()=>{mode='auto';renderScope();};$('#chat-select').onclick=chooseResources;
  $('#chat-history').onchange=async event=>{if(busy)return;const id=event.target.value;try{conversation=id?await api(`/api/chat/${id}`):null;const last=conversation?.messages.filter(m=>m.role==='user').at(-1);mode=last?.mode||'auto';selected=last?.resourceIds||selected;status('');render();}catch(error){status(error.message,true);}};
  $('#delete-chat').onclick=()=>{if(!conversation||busy)return;modal('删除这段对话',`将删除“${conversation.title}”的聊天记录。`, '<form id="chat-delete-form"><p class="form-help">资源库中的资料会保留。</p><button class="primary-button" type="submit">删除对话记录</button></form>');};
  $('#chat-input').addEventListener('keydown',event=>{if(event.isComposing)return;if((event.metaKey||event.ctrlKey)&&event.key==='Enter'){event.preventDefault();send();}});
  document.addEventListener('click',event=>{const el=event.target.closest('button');if(!el)return;if(el.dataset.togglePane==='chat')show(!opened);if(el.dataset.chatSource)openResource(el.dataset.chatSource);if(el.hasAttribute('data-chat-settings'))showSettings();if(el.dataset.chatRemove&&!busy){selected=selected.filter(id=>id!==el.dataset.chatRemove);renderScope();}if(el.dataset.chatResource&&!busy){selected=[...new Set([...selected,el.dataset.chatResource])].slice(0,20);mode='selected';show();renderScope();}});
  document.addEventListener('input',event=>{if(event.target.id==='chat-resource-search'){const query=event.target.value.trim().toLowerCase();for(const label of document.querySelectorAll('[data-chat-option]'))label.hidden=!label.dataset.chatOption.includes(query);}});
  document.addEventListener('submit',async event=>{
    if(event.target.id==='chat-form'){event.preventDefault();send();}
    if(event.target.id==='chat-resources-form'){event.preventDefault();const ids=[...event.target.querySelectorAll('[name=chat-resource]:checked')].map(el=>el.value);if(!ids.length||ids.length>20){$('#chat-picker-error').textContent='请选择 1–20 份资料。';$('#chat-picker-error').hidden=false;return;}selected=ids;mode='selected';closeModal();renderScope();$('#chat-input').focus();}
    if(event.target.id==='chat-delete-form'){event.preventDefault();const button=event.submitter;button.disabled=true;try{const result=await api(`/api/chat/${conversation.id}`,{method:'DELETE'});conversations=result.conversations;conversation=null;closeModal();status('对话记录已删除。');render();}catch(error){status(error.message,true);}finally{button.disabled=false;}}
  });
  render();onLayout();if(opened)loadHistory();return {refresh(){if(opened)renderScope();updateSourceButtons();}};
}
