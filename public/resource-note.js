// Render a manual note as plain text, outside the scrolling node card.
export function initResourceNoteTooltip(getResource){
  const tip=document.createElement('div');
  tip.id='resource-note-tooltip';tip.className='resource-note-tooltip';tip.role='tooltip';tip.hidden=true;
  const label=document.createElement('span');label.className='resource-note-label';label.textContent='我的一句话总结';
  const text=document.createElement('p');tip.append(label,text);document.body.append(tip);
  let anchor=null;
  function hide(){anchor?.removeAttribute('aria-describedby');anchor=null;tip.hidden=true;}
  function show(button){
    if(!button||document.querySelector('#modal')?.open)return;
    const r=getResource(button.dataset.open);if(!r)return;
    if(anchor!==button)hide();anchor=button;
    const note=r.oneLineSummary||'';text.textContent=note||'尚未填写，在阅读面板中记录你的一句话总结。';
    tip.classList.toggle('is-empty',!note);tip.hidden=false;button.setAttribute('aria-describedby',tip.id);
    const rect=button.getBoundingClientRect(),width=tip.offsetWidth,height=tip.offsetHeight;
    const left=Math.max(12,Math.min(rect.left+(rect.width-width)/2,window.innerWidth-width-12));
    const top=rect.top-height-10>=12?rect.top-height-10:Math.min(rect.bottom+10,window.innerHeight-height-12);
    tip.style.left=`${left}px`;tip.style.top=`${Math.max(12,top)}px`;
  }
  const target=event=>event.target instanceof Element?event.target.closest('.node-resource'):null;
  document.addEventListener('pointerover',event=>{const button=target(event);if(button&&!button.contains(event.relatedTarget))show(button);});
  document.addEventListener('pointerout',event=>{const button=target(event);if(button&&button===anchor&&!button.contains(event.relatedTarget))hide();});
  document.addEventListener('focusin',event=>{const button=target(event);if(button)show(button);});
  document.addEventListener('focusout',event=>{if(target(event)===anchor)hide();});
  document.addEventListener('pointerdown',hide);
  document.addEventListener('keydown',event=>{if(event.key==='Escape')hide();});
  document.addEventListener('scroll',hide,true);window.addEventListener('resize',hide);
  return {hide};
}
