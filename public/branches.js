export function createBranches({context,button,ico,esc,dialog,field,stashMenu,api,actions}) {
  const menu=document.createElement('div')
  menu.id='branch-menu'
  menu.setAttribute('role','menu')
  menu.hidden=true
  document.body.append(menu)
  const $=sel=>document.querySelector(sel)
  let anchor

  function hide(){
    menu.hidden=true
    menu.replaceChildren()
    anchor?.removeAttribute('aria-expanded')
  }
  function branchMenu(row){
    const repo=context(),r=repo.refs[row.dataset.i]
    const local=r.kind==='heads',current=local&&r.name===repo.branch
    const item=(act,icon,label,cls='')=>button(act,icon,label,'option '+cls,label)
    const relation=r.gone?'上游已删除：'+r.upstream:r.upstream?'上游：'+r.upstream:'未设置上游'
    let content='<div class="menu-title">'+ico(local?'git-branch':'cloud')+'<strong>'+esc(r.name)+'</strong></div>'+
      '<div class="menu-sub">'+esc(local?relation:'上次抓取记录 · '+r.id.slice(0,7))+'</div><hr>'
    if(local){
      if(!current)content+=item('switch','git-branch','切换到该分支')
      content+=item('refHistory','history','查看提交历史')
      if(!current)content+=item('merging','git-merge','合并到当前分支…')
      content+='<hr>'+item('publish','arrow-up-from-line','推送到同名分支并跟踪…')
      content+=item('pushAs','arrow-up','推送到指定分支…')
      if(current)content+=item('pull','arrow-down','拉取更新…')
      content+=item('chooseUpstream','cloud',r.upstream?'更改上游…':'设置上游…')
      if(r.upstream)content+=item('unsetUpstream','minus','取消上游跟踪…')
      content+=item('tracking','list','查看所有跟踪关系')
      if(!current)content+='<hr>'+item('askDeleteBranch','trash-2','删除本地分支…','danger')
    }else{
      content+=item('independent','git-fork','从此处新建独立分支…')+
        item('tracked','git-branch','新建并跟踪此分支…')
      if(repo.branch && repo.head)content+=item('trackCurrent','cloud','设为当前分支的上游…')
      content+='<hr>'+item('refHistory','history','查看提交历史')+item('fetch','cloud-download','抓取远程更新…')
    }
    return content
  }
  function show(row,x,y,keyboard){
    hide()
    const stash=row.hasAttribute('data-slot')
    const branch=row.matches('.ref')&&context().refs[row.dataset.i].kind!=='tags'
    menu.innerHTML=stash?stashMenu(row):(branch?branchMenu(row):'')+actions.menu(row)
    const danger=[...menu.querySelectorAll('button.danger')]
    if(!branch&&danger.length){
      danger.forEach(b=>b.remove())
      if(!menu.lastElementChild?.matches('hr'))menu.insertAdjacentHTML('beforeend','<hr>')
      menu.append(...danger)
    }
    if(branch){
      const groups=['切换与创建','比较与同步','管理与删除']
      const items=Array.from(menu.querySelectorAll('button'))
      const group=b=>['switch','tracked','independent','op-branchAt','op-worktree'].includes(b.dataset.act)?0:
        /delete|rename|copy|upstream|track|remove/i.test(b.dataset.act)?2:1
      menu.querySelectorAll('hr,button').forEach(n=>n.remove())
      for(const [i,title] of groups.entries()){
        const list=items.filter(b=>group(b)===i)
        if(list.length){menu.insertAdjacentHTML('beforeend','<hr><div class="menu-sub">'+title+'</div>');menu.append(...list)}
      }
    }
    menu.scrollTop=0
    menu.querySelectorAll('button').forEach(el=>{
      if(branch&&!el.dataset.act.startsWith('op-')){
        el.dataset.i=row.dataset.i
        el.dataset.branchMenu='1'
      }
      el.setAttribute('role','menuitem')
    })
    anchor=row
    row.setAttribute('aria-expanded','true')
    menu.hidden=false
    menu.style.left=Math.max(6,Math.min(x,innerWidth-menu.offsetWidth-6))+'px'
    menu.style.top=Math.max(6,Math.min(y,innerHeight-menu.offsetHeight-6))+'px'
    if(keyboard)menu.querySelector('button:enabled')?.focus()
    for(const b of menu.querySelectorAll('button:disabled')){
      if(b.title&&b.title!==b.textContent.trim()){
        const reason=document.createElement('small')
        reason.className='menu-sub'
        reason.textContent=b.title
        b.after(reason)
      }
    }
  }
  const selector='aside .ref,.row[data-id],.file,#diff:not(.paged) [data-line]'
  document.addEventListener('contextmenu',e=>{
    const row=e.target.closest(selector)
    if(!row){hide();return}
    e.preventDefault()
    show(row,e.clientX,e.clientY,false)
  })
  document.addEventListener('keydown',e=>{
    const row=e.target.closest(selector)
    if(row && (e.key==='ContextMenu'||(e.shiftKey&&e.key==='F10'))){
      e.preventDefault()
      const rect=row.getBoundingClientRect()
      show(row,rect.right,rect.top,true)
    }else if(!menu.hidden){
      if(e.key==='Escape'||e.key==='Tab'){hide();if(anchor.isConnected)(anchor.matches('button')?anchor:anchor.querySelector('button:enabled'))?.focus();return}
      if(!['ArrowDown','ArrowUp','Home','End'].includes(e.key))return
      e.preventDefault()
      const items=[...menu.querySelectorAll('button:enabled')]
      if(!items.length)return
      const at=items.indexOf(document.activeElement)
      const next=e.key==='Home'?0:e.key==='End'?items.length-1:e.key==='ArrowDown'?at+1:at<=0?items.length-1:at-1
      items[next%items.length].focus()
    }
  })
  menu.addEventListener('click',e=>{if(e.target.closest('button'))hide()})
  document.addEventListener('pointerdown',e=>{if(!menu.hidden&&!menu.contains(e.target))hide()})
  document.addEventListener('scroll',e=>{if(!menu.hidden&&e.target!==menu)hide()},true)
  window.addEventListener('resize',hide)
  window.addEventListener('blur',hide)

  function remoteOf(ref){
    return context().remotes.filter(r=>ref.name.startsWith(r+'/')).sort((a,b)=>b.length-a.length)[0]
  }
  function createFrom(ref,track){
    const repo=context()
    const short=ref.name.slice((remoteOf(ref)?.length??ref.name.indexOf('/'))+1)
    const suggested=track&&!repo.refs.some(r=>r.kind==='heads'&&r.name===short)?short:''
    dialog('从远程分支新建',`<p>起点：<strong>${esc(ref.name)}</strong> · <code>${ref.id.slice(0,7)}</code></p>
      ${field('name','本地分支名称',suggested,'feature/new-page')}
      <label class="prune-option"><input type="checkbox" id="track" ${track?'checked':''}>跟踪起点分支</label>
      <p id="relation"></p>`,'createFrom','创建并切换')
    const update=()=>$('#relation').textContent=$('#track').checked?
      '--track · 上游：'+ref.name+' · 默认从这里拉取，推送目标需单独核对。':
      '--no-track · 不设上游。拉取时需指定来源，首次推送请选择目标。'
    $('#track').onchange=update
    update()
    $('#modal [data-act=createFrom]').dataset.i=repo.refs.indexOf(ref)
  }
  function chooseUpstream(local,preferred){
    const refs=context().refs
    if(!refs.some(r=>r.kind==='remotes'))throw Error('没有可用的远程分支，请先抓取。')
    const selected=preferred?.ref||local.upstreamRef
    dialog('设置上游',`<p>本地分支：${esc(local.name)}<br>当前上游：${esc(local.upstream||'未设置')}</p>
      <label class="field">跟踪的远程分支<select id="upstream">${refs.map((r,i)=>r.kind==='remotes'?
        `<option value="${i}" ${r.ref===selected?'selected':''}>${esc(r.name)}</option>`:'').join('')}</select></label>
      <p>仅修改跟踪关系，不会拉取、推送或切换分支。</p>`,'setUpstream','预览设置')
    $('#modal [data-act=setUpstream]').dataset.i=refs.indexOf(local)
  }

  async function sync(local,pull,publish,custom=false){
    const repo=context()
    if(!local)throw Error('请先切换到已有提交的本地分支。')
    if(!repo.remotes.length)throw Error('当前仓库尚未关联远程地址。')
    const action=pull?'pull':'push'
    const {pushRemote,routes}=await api('syncInfo',{name:local.name,action})
    const upstream=local.upstreamRemote
    const available=!publish&&!local.gone&&repo.remotes.includes(upstream)&&local.upstreamBranch.startsWith('refs/heads/')
    const same=local.upstreamBranch==='refs/heads/'+local.name
    const options=repo.remotes.map(remote=>({remote,branch:local.name,source:''}))
    const fallback=repo.remotes.includes('origin')?'origin':repo.remotes.length===1?repo.remotes[0]:''
    const preferred=(!pull&&pushRemote)||(repo.remotes.includes(upstream)?upstream:fallback)
    let selected=options.findIndex(o=>o.remote===preferred)
    if(available){
      const target={remote:upstream,source:local.upstreamBranch,branch:local.upstreamBranch.slice(11),tracked:true}
      if(same)options[repo.remotes.indexOf(upstream)]=target
      else {
        options.push(target)
        if(pull)selected=options.length-1
      }
    }
    const title=custom?'推送到指定分支':pull?'拉取':publish?'推送并跟踪同名分支':'推送'
    dialog(title,`<p>本地分支：<strong>${esc(local.name)}</strong><br>当前上游：${esc(local.upstream||'未设置')}${local.gone?'（远端已删除）':''}</p>
      <label class="field">${pull?'拉取来源':'推送目标'}<select id="syncTarget">${selected<0?'<option value="" selected disabled>请选择远程目标</option>':''}${options.map((o,i)=>
        `<option value="${i}" ${i===selected?'selected':''}>${esc(o.remote+'/'+o.branch)}${o.tracked?'（当前上游）':''}</option>`).join('')}</select></label>
      ${custom?field('pushAsName','目标分支名称',local.name):''}
      ${pull?'':`<label class="prune-option"><input type="checkbox" id="setTracking" ${publish||!local.upstreamRef?'checked':''}>推送成功后将目标设为上游</label>`}
      <p id="syncHint"></p>`,'confirmSync','预览'+(pull?'拉取':'推送'))
    const select=$('#syncTarget')
    const tracking=$('#setTracking')
    const destination=()=>{
      const option=options[select.value]
      if(!option||!custom)return option
      const branch=$('#pushAsName').value.trim()
      return {...option,branch,source:'refs/heads/'+branch,tracked:option.remote===upstream&&local.upstreamBranch==='refs/heads/'+branch}
    }
    const confirm=$('#modal [data-act=confirmSync]')
    const shared=dest=>!pull && (dest.branch!==local.name || dest.remote==='upstream' ||
      (repo.remotes.length>1 && (dest.remote===upstream || dest.remote!==(pushRemote||fallback))) ||
      ['main','master','develop'].includes(dest.branch))
    const update=()=>{
      const dest=destination()
      const hint=$('#syncHint')
      confirm.disabled=!dest?.branch || !routes[dest.remote] || (!pull && routes[dest.remote].count!==1)
      if(confirm.disabled){
        hint.className='warning'
        hint.textContent=!dest?'未找到可用的默认目标，请明确选择。':'目标地址不可用或包含多个推送地址，请检查远程配置。'
        return
      }
      const target=dest.remote+'/'+dest.branch
      const changing=tracking?.checked && !dest.tracked
      hint.className=shared(dest)||changing?'warning':''
      hint.textContent=pull?'快进拉取会更新当前文件，不改变上游。分叉时先比较分支。':
        '推送本地提交，不修改当前文件。'+(shared(dest)?'可能是团队仓库或不同名分支，请核对目标。\n':'')+
        (changing?'上游：'+(local.upstream||'未设置')+' → '+target:'上游保持不变：'+(local.upstream||'未设置'))
      hint.textContent+='\n'+window.localMessage(routes[dest.remote].transport)
    }
    select.onchange=update
    if(tracking)tracking.onchange=update
    if(custom)$('#pushAsName').oninput=update
    update()
    confirm.request=()=>{
      const dest=destination()
      const {remote,source}=dest
      return {action,data:{remote,source,name:local.name,id:local.id,upstream:local.upstreamRef,
        route:routes[remote].token,track:!!tracking?.checked,shared:shared(dest),syncHint:$('#syncHint').textContent}}
    }
  }
  return {createFrom,chooseUpstream,sync,remoteOf,hide}
}
