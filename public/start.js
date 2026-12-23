const app=document.getElementById('app')
async function start(lang){
  localStorage.language=lang
  document.documentElement.lang=lang
  const en=lang==='en'
  if(en){
    document.getElementById('terminal').setAttribute('aria-label','Git terminal')
    document.getElementById('lessons').setAttribute('aria-label','Tutorial')
  }
  const {messages,version}=await import('./messages.js')
  window.version=version
  window.localMessage=text=>!en?text:String(text).replace(/[一-龥][一-龥，。！？、：；「」…（）]*/gu,key=>messages[key]??key)
  app.innerHTML='<div class="loading">GitLoom · '+(en?'Checking Git…':'正在检测本机 Git…')+'</div>'
  await import(en?'./en/app.js':'./app.js')
}
if(['zh-CN','en'].includes(localStorage.language))start(localStorage.language)
else{
  app.innerHTML='<div class="setup"><div class="setup-inner"><img src="/logo.svg" width="62" alt=""><h1>GitLoom</h1><p>选择语言 / Choose language</p><div class="options"><button type="button" class="primary" data-lang="zh-CN">简体中文</button><button type="button" data-lang="en">English</button></div></div></div>'
  for(const b of app.querySelectorAll('[data-lang]'))b.onclick=()=>start(b.dataset.lang)
}
