export function initResourceMenu({getResource,onOpen,onDelete,icon}){
  const menu=document.createElement('div');menu.id='resource-context-menu';menu.className='resource-context-menu';menu.role='menu';menu.hidden=true;menu.setAttribute('aria-label','资源菜单');
  menu.innerHTML=`<button role="menuitem" data-resource-action="open">${icon('file')}打开资源</button><div role="separator"></div><button role="menuitem" class="delete-resource" data-resource-action="delete">${icon('trash')}删除资源</button>`;
  document.body.append(menu);let owner=null,id=null;
  function hide(focus=false){const previous=owner;owner?.classList.remove('has-context-menu');owner?.setAttribute('aria-expanded','false');menu.hidden=true;owner=null;id=null;if(focus&&previous?.isConnected)previous.focus();}
  function show(row,x,y){
    const r=getResource(row.dataset.open);if(!r)return;hide();owner=row;id=r.id;row.classList.add('has-context-menu');row.setAttribute('aria-expanded','true');
    const busy=['queued','downloading','processing'].includes(r.status),button=menu.querySelector('[data-resource-action="delete"]');button.disabled=busy;button.title=busy?'资源正在处理，完成后再删除':'';
    menu.hidden=false;menu.style.left=`${Math.max(8,Math.min(x,window.innerWidth-menu.offsetWidth-8))}px`;menu.style.top=`${Math.max(8,Math.min(y,window.innerHeight-menu.offsetHeight-8))}px`;menu.querySelector('button').focus();
  }
  const groups=document.querySelector('#resource-groups');
  groups.addEventListener('contextmenu',event=>{const row=event.target.closest('.resource-row');if(!row)return;event.preventDefault();show(row,event.clientX,event.clientY);});
  groups.addEventListener('keydown',event=>{const row=event.target.closest('.resource-row');if(row&&(event.key==='ContextMenu'||event.shiftKey&&event.key==='F10')){event.preventDefault();const rect=row.getBoundingClientRect();show(row,rect.left+30,rect.top+24);}});
  menu.addEventListener('click',event=>{const button=event.target.closest('[data-resource-action]');if(!button||button.disabled)return;const selected=id;hide();if(button.dataset.resourceAction==='delete')onDelete(selected);else onOpen(selected);});
  menu.addEventListener('keydown',event=>{
    const buttons=[...menu.querySelectorAll('button:not(:disabled)')],current=buttons.indexOf(document.activeElement);
    if(event.key==='Escape'){event.preventDefault();event.stopPropagation();hide(true);}
    else if(event.key==='Tab')hide(true);
    else if(['ArrowUp','ArrowDown','Home','End'].includes(event.key)){event.preventDefault();buttons[event.key==='Home'?0:event.key==='End'?buttons.length-1:(current+(event.key==='ArrowUp'?-1:1)+buttons.length)%buttons.length].focus();}
  });
  document.addEventListener('pointerdown',event=>{if(!menu.contains(event.target))hide();});document.addEventListener('scroll',()=>hide(),true);window.addEventListener('resize',()=>hide());
  return {hide};
}
