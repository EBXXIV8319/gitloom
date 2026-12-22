export function createBranches({context,button,ico,esc,dialog,field,stashMenu}) {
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
      '<div class="menu-sub">'+esc(local?relation:'远程分支 · '+r.id.slice(0,7))+'</div><hr>'
    if(local){
      if(!current)content+=item('switch','git-branch','切换到该分支')
      content+=item('refHistory','history','查看提交历史')
      if(!current)content+=item('merging','git-merge','合并到当前分支…')
      content+='<hr>'+item('publish','arrow-up-from-line','推送到同名分支并跟踪…')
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
    menu.innerHTML=stash?stashMenu(row):branchMenu(row)
    menu.querySelectorAll('button').forEach(el=>{
      if(!stash){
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
    if(keyboard)menu.querySelector('button').focus()
  }
  const selector='aside .ref[aria-haspopup=menu],.row[data-slot]'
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
      if(e.key==='Escape'||e.key==='Tab'){hide();anchor.focus();return}
      if(!['ArrowDown','ArrowUp','Home','End'].includes(e.key))return
      e.preventDefault()
      const items=[...menu.querySelectorAll('button')]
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
      '新分支的上游为 '+ref.name+'，拉取时默认使用此分支。':
      '仅使用起点的提交，不设置上游。之后可推送到自己的同名远程分支。'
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

  function sync(local,pull,publish){
    const repo=context()
    if(!local)throw Error('请先切换到已有提交的本地分支。')
    if(!repo.remotes.length)throw Error('当前仓库尚未关联远程地址。')
    const upstream=local.upstreamRemote
    const available=!publish&&!local.gone&&repo.remotes.includes(upstream)&&local.upstreamBranch.startsWith('refs/heads/')
    const same=local.upstreamBranch==='refs/heads/'+local.name
    const options=repo.remotes.map(remote=>({remote,branch:local.name,source:''}))
    const preferred=repo.remotes.includes(upstream)?upstream:repo.remotes.includes('origin')?'origin':repo.remotes[0]
    let selected=options.findIndex(o=>o.remote===preferred)
    if(available){
      const target={remote:upstream,source:local.upstreamBranch,branch:local.upstreamBranch.slice(11),tracked:true}
      if(same)options[selected]=target
      else {
        options.push(target)
        if(pull)selected=options.length-1
      }
    }
    const title=pull?'拉取':publish?'推送并跟踪同名分支':'推送'
    dialog(title,`<p>本地分支：<strong>${esc(local.name)}</strong><br>当前上游：${esc(local.upstream||'未设置')}${local.gone?'（远端已删除）':''}</p>
      <label class="field">${pull?'拉取来源':'推送目标'}<select id="syncTarget">${options.map((o,i)=>
        `<option value="${i}" ${i===selected?'selected':''}>${esc(o.remote+'/'+o.branch)}${o.tracked?'（当前上游）':''}</option>`).join('')}</select></label>
      <p id="syncHint"></p>`,'confirmSync','预览'+(pull?'拉取':'推送'))
    const select=$('#syncTarget')
    const update=()=>{
      const dest=options[select.value]
      const hint=$('#syncHint')
      const changing=local.upstreamRef&&!dest.tracked&&local.upstreamRef!=='refs/remotes/'+dest.remote+'/'+dest.branch
      hint.className=!pull&&(changing||dest.branch!==local.name)?'warning':''
      hint.textContent=pull?'仅快进更新当前分支，不改变跟踪关系。':
        dest.branch!==local.name?'即将推送到不同名的上游分支，请确认这不是共享分支。':
        changing?'推送成功后，上游将从 '+local.upstream+' 改为 '+dest.remote+'/'+dest.branch+'。':
        '推送成功后将跟踪 '+dest.remote+'/'+dest.branch+'。'
    }
    select.onchange=update
    update()
    $('#modal [data-act=confirmSync]').request=()=>{
      const {remote,source}=options[select.value]
      return {action:pull?'pull':'push',data:{remote,source,...(pull?{}:{name:local.name,id:local.id,upstream:local.upstreamRef})}}
    }
  }
  return {createFrom,chooseUpstream,sync,remoteOf,hide}
}
