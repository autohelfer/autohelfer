/* Sichtbarer Bereich der täglichen Formulare; keine Felder oder Entwürfe speichern. */
(()=>{
'use strict';
const selector='#modal-kunde,#modal-fahrzeug,#modal-auftrag,#modal-rechnung,#modal-reifenlager,#ah-sheet,#fa-dialog,#ah-approval,#ah-mp,#avd-dialog';
const mobile=matchMedia('(max-width:600px)');
let pending=false;
const opened=root=>root.tagName==='DIALOG'?root.open:root.classList.contains('open');
function reveal(){
 const field=document.activeElement,root=field?.closest?.(selector);
 if(!root?.hasAttribute('data-mobile-form')||!opened(root)||!field.matches('input:not([type=hidden]),textarea,select'))return;
 // Nur in den eigenen Scrollbereichen bewegen, niemals die Seite dahinter.
 for(let pane=field.parentElement;pane&&root.contains(pane);pane=pane.parentElement){
  if(!/auto|scroll/.test(getComputedStyle(pane).overflowY)||pane.clientHeight<1)continue;
  const p=pane.getBoundingClientRect(),r=field.getBoundingClientRect(),gap=8;
  if(r.top<p.top+gap||r.bottom>p.bottom-gap){
   pane.scrollTop+=r.height>p.height-gap*2?r.top-p.top-gap:
    (r.top+r.bottom-p.top-p.bottom)/2;
  }
  if(pane===root)break;
 }
}
function fit(){
 pending=false;
 const viewport=window.visualViewport;
 const enabled=mobile.matches&&(!viewport||viewport.scale===1);
 for(const root of document.querySelectorAll(selector)){
  if(!enabled||!opened(root)){
   root.removeAttribute('data-mobile-form');
   root.style.removeProperty('--mf-height');root.style.removeProperty('--mf-top');
   continue;
  }
  root.dataset.mobileForm=root.tagName==='DIALOG'?'native':'overlay';
  root.style.setProperty('--mf-height',Math.floor(viewport?.height||innerHeight)+'px');
  root.style.setProperty('--mf-top',Math.max(0,viewport?.offsetTop||0)+'px');
 }
 reveal();
}
function schedule(){if(!pending){pending=true;requestAnimationFrame(fit);}}
document.addEventListener('focusin',schedule);
document.addEventListener('input',schedule);
document.addEventListener('invalid',schedule,true);
window.visualViewport?.addEventListener('resize',schedule);
window.visualViewport?.addEventListener('scroll',schedule);
window.addEventListener('resize',schedule);
mobile.addEventListener('change',schedule);
new MutationObserver(records=>{
 if(records.some(r=>r.target.closest?.(selector)||[...r.addedNodes].some(n=>n.matches?.(selector)||n.querySelector?.(selector))))schedule();
}).observe(document.body,{subtree:true,childList:true,attributes:true,attributeFilter:['class','open']});
schedule();
})();
