export function preferences({api,dialog,button,esc,toast,context,refresh,run,idle}){
  const $=id=>document.getElementById(id)
  let next=0,running=false,checking=false,status='',current='',loading=false,dirty=false
  const interval=()=>Number(localStorage.getItem('fetch:'+current)||0)
  const schedule=()=>{next=Date.now()+interval()*60000}
  const link=(key,icon,title)=>button('pref-'+key,icon,title,'',title)
  const startup=localStorage.updates!=='off'?setTimeout(check,3500):null
  function opened(){
    current=context().cwd
    running=false
    dirty=false
    schedule()
  }
  async function check(account=''){
    if(checking)return
    checking=true
    status='正在检查更新…'
    buttons()
    if($('version-status'))$('version-status').textContent=status
    try{
      const {version:latest,problem}=await window.__TAURI__.core.invoke('latest_release',{account})
      const compare=latest?.localeCompare(window.version,'en',{numeric:true})
      const newer=compare>0
      const reasons={
        missing:account?'此账号无法访问发布仓库，或尚无正式版。':'发布仓库可能为私有或暂无正式版。请登录有权限的账号后重试。',
        auth:'授权失效，请重新登录 GitHub.',denied:'访问被拒绝或请求过多，请检查权限或稍后重试。',
        invalid:'发布版本格式无效。',network:'无法连接 GitHub. 请检查网络与代理。'
      }
      status=!latest?reasons[problem]||reasons.network:newer?'可用更新：v'+latest:compare<0?'当前构建高于最新正式版 v'+latest:'已是最新版本'
      if(newer)toast(status)
    }catch{
      status='更新检查未完成，请重新打开设置。'
    }finally{
      checking=false
      buttons()
      if($('version-status'))$('version-status').textContent=status
    }
  }
  function show(tabs){
    const opts=[0,1,5,15,30,60].map(n=>'<option value="'+n+'" '+(n===interval()?'selected':'')+'>'+(n?n+' 分钟':'关闭')+'</option>').join('')
    dialog('设置',tabs+'<label class="field">语言<select id="locale"><option value="zh-CN">&#31616;&#20307;&#20013;&#25991;</option><option value="en">English</option></select></label>'+
      '<label class="prune-option"><input type="checkbox" id="autoWatch" '+(localStorage.watch!=='off'?'checked':'')+'>自动刷新工作区</label>'+
      '<label class="field">后台抓取间隔 · '+esc(context().name)+'<select id="frequency">'+opts+'</select></label>'+
      '<p>启用后定时执行以下命令，仅对当前仓库生效。</p><code class="pref-cmd">git fetch --all --no-prune --no-tags --no-recurse-submodules --no-write-fetch-head</code>'+
      '<p id="bg-status">'+(running?'正在抓取…':'')+'</p><div class="options">'+link('fetch','cloud-download','立即抓取')+link('stop','square','停止')+'</div><hr>'+
      '<label class="prune-option"><input type="checkbox" id="autoUpdate" '+(localStorage.updates!=='off'?'checked':'')+'>启动时检查更新</label>'+
      '<label class="field" hidden>手动检查账号<select id="updateAccount"><option value="">匿名</option></select></label>'+
      '<p>GitLoom v'+esc(window.version)+' · <span id="version-status">'+esc(status)+'</span></p><div class="options">'+link('check','refresh-cw','检查更新')+link('releases','arrow-down','发布页面')+'</div>','pref-save','保存')
    const picker=$('updateAccount')
    api('accounts',{host:'github.com'}).then(info=>{
      for(const account of info.accounts)picker.add(new Option(account,account))
      picker.parentElement.hidden=!info.accounts.length
    }).catch(()=>{})
    $('locale').value=localStorage.language
    buttons()
  }
  function buttons(){
    if($('updateAccount'))$('updateAccount').disabled=checking
    for(const [key,disabled] of [['check',checking],['stop',!running],['fetch',running||!context()?.remotes.length]]){
      const el=document.querySelector('[data-act=pref-'+key+']')
      if(el)el.disabled=disabled
    }
  }
  async function fetchNow(){
    schedule()
    await api('backgroundFetch')
    running=true
    if($('bg-status'))$('bg-status').textContent='正在抓取…'
    buttons()
  }
  async function poll(mode=''){
    const result=await api('backgroundStatus',{mode})
    if(result==='running')return
    running=false
    schedule()
    buttons()
    const message=result==='success'?'抓取完成':result==='failed'?'抓取失败，请检查连接和认证。':'已停止抓取'
    if($('bg-status'))$('bg-status').textContent=message
    else toast(message)
    if(result==='success'&&idle())await run(refresh)
  }
  async function act(key){
    if(key==='check'){
      clearTimeout(startup)
      void check($('updateAccount').value)
      return
    }
    if(key==='releases')return api('releasePage')
    if(key==='fetch')return fetchNow()
    if(key==='stop')return poll('stop')
    localStorage.watch=$('autoWatch').checked?'on':'off'
    localStorage.updates=$('autoUpdate').checked?'on':'off'
    if(localStorage.updates==='off')clearTimeout(startup)
    localStorage.setItem('fetch:'+current,$('frequency').value)
    schedule()
    if(localStorage.language!==$('locale').value){
      localStorage.language=$('locale').value
      location.reload()
    }else $('modal').close()
  }
  setInterval(async()=>{
    if(!current||loading||document.querySelector('#terminal[open]'))return
    loading=true
    try{
      if(running)await poll()
      else if(interval()&&Date.now()>=next&&context().remotes.length&&idle())await fetchNow()
      else if(idle()&&localStorage.watch!=='off'){
        dirty=dirty||await api('changed')
        if(dirty&&idle())dirty=await refresh(true)===false
      }
    }catch{schedule()}finally{loading=false}
  },1200)
  return {show,act,opened}
}
