import {impactHTML} from './impact.js'

const descriptions = {
  status:'检查状态', diff:'比较文件', log:'浏览历史', show:'查看提交', blame:'逐行追溯',
  reflog:'查找丢失的提交', bisect:'二分查找', grep:'搜索内容', shortlog:'提交统计',
  add:'暂存', restore:'恢复文件', rm:'删除文件', mv:'移动文件', commit:'提交',
  branch:'管理分支', switch:'切换分支', checkout:'检出', merge:'合并', rebase:'变基',
  'cherry-pick':'拣选提交', revert:'反向提交', reset:'重置', stash:'贮藏', clean:'清理未跟踪文件',
  clone:'克隆', init:'初始化', fetch:'抓取', pull:'拉取', push:'推送', remote:'管理远程',
  tag:'管理标签', worktree:'管理工作区', submodule:'子模块', 'sparse-checkout':'稀疏检出',
  config:'配置', apply:'应用补丁', 'format-patch':'生成补丁', bundle:'打包仓库', archive:'导出快照',
  lfs:'大文件', gc:'维护', help:'帮助'
}

export function createTerminal({api,ico,esc,context,complete,showLogs,viewCommit}) {
  const box=document.querySelector('#terminal')
  const find=selector=>box.querySelector(selector)
  let plan,job,term,fit,observer,mode,diagnostic,catalog=[]
  let inputQueue=Promise.resolve()
  const button=(id,icon,text,cls='')=>'<button type="button" data-cmd="'+id+'" class="'+cls+'">'+ico(icon)+text+'</button>'
  const call=(op,data={})=>api(op,{ticket:plan?.ticket,...data})
  const dimensions=()=>({cols:term.cols,rows:term.rows})
  const active=()=>mode==='running'||mode==='waiting'
  function shell(path) {
    const ctx=context()
    box.innerHTML='<div class="term-heading">'+ico('terminal',20)+'<h2>Git 终端</h2><span class="term-state"></span><div class="spacer"></div>'+
      '<button data-cmd="close" title="关闭终端" aria-label="关闭终端">'+ico('x')+'</button></div>'+
      '<div class="term-location">'+ico('folder-open',16)+'<span title="'+esc(path)+'">'+esc(path)+'</span>'+
      (ctx.cwd===path?ico('git-branch',16)+'<b>'+esc(ctx.branch)+'</b>':'')+'</div>'+
      '<div class="term-content"></div><div id="term-error" role="alert" hidden></div><div class="term-actions"></div>'
    if(!box.open)box.showModal()
  }
  function state(key,label,actions){
    mode=key
    box.dataset.mode=key
    find('.term-state').textContent=label
    find('.term-actions').innerHTML=actions
    find('[data-cmd=close]').disabled=active()
  }
  function outputError(e) {
    const area=find('#term-error')
    area.hidden=false
    area.textContent=e.message||String(e)
  }
  function dispose(){
    observer?.disconnect()
    term?.dispose()
    term=fit=observer=null
  }
  function close(){
    if(active())return
    if(mode==='preview')call('cancel').catch(()=>{})
    dispose()
    box.close()
    mode='closed'
    plan=job=diagnostic=null
  }
  function choices(){
    const text=find('#cmdline').value.trim().replace(/^git\s*/i,'').toLowerCase()
    const items=catalog.filter(s=>s.includes(text)||(descriptions[s]||'').includes(text))
    find('.cmd-list').innerHTML=items.map(s=>'<button data-git="'+esc(s)+'"><code>'+esc(s)+'</code><span>'+esc(descriptions[s])+'</span></button>').join('')
    find('.cmd-count').textContent=items.length+' 条命令'
  }
  async function manual(text='git '){
    dispose()
    shell(context().cwd)
    find('.term-content').innerHTML='<label class="cmdline"><b>$</b><input id="cmdline" autocomplete="off" spellcheck="false" aria-label="Git 命令"></label>'+
      '<div class="cmd-head"><strong>本机 Git 命令</strong><span class="cmd-count"></span></div><div class="cmd-list"></div>'
    state('edit','编辑','<span>仅运行 Git，路径含空格请用引号，Windows 路径推荐使用 /。</span><div class="spacer"></div>'+button('preview','arrow-right','预览命令','primary'))
    const input=find('#cmdline')
    input.value=text
    input.focus()
    input.setSelectionRange(text.length,text.length)
    input.oninput=choices
    input.onkeydown=e=>{if(e.key==='Enter'&&!e.isComposing){e.preventDefault();find('[data-cmd=preview]').click()}}
    const list=await api('catalog').catch(()=>[])
    catalog=[...new Set([...Object.keys(descriptions).filter(n=>!list.length||list.includes(n)),...list])]
    if(mode==='edit')choices()
  }
  async function preview(action,data={},message=''){
    const ctx=context()
    const fromEditor=mode==='edit'
    const prepared=await api('prepare',{action,head:ctx.head,branch:ctx.branch,index:ctx.index,...data})
    if((fromEditor&&mode!=='edit')||(action==='fetch'&&!document.querySelector('#modal').open)){await api('cancel',{ticket:prepared.ticket});return}
    plan=prepared
    job={action,data,message,before:ctx.head}
    shell(plan.cwd)
    const removing=action==='dropStash'||action==='clearStashes'
    const destructive=['discard','remove','reset','discardLines','deleteTag','deleteRemote','deleteRemoteTag','rebase'].includes(data.tool)
    const risk=action==='manual'||action==='forceDeleteBranch'||removing||data.shared||action==='abortOp'||destructive
    const note=action==='manual'?'直接使用本机 Git 权限，可能运行别名、外部工具或删除数据。请核对完整命令。':
      action==='forceDeleteBranch'?'跳过合并检查，未保留的提交可能丢失。':
      removing?(action==='dropStash'?'删除贮藏 '+data.id.slice(0,7):'清空全部 '+data.stash_ids.length+' 条贮藏')+'，此操作无法直接撤销。':'请核对目录和命令，取消不会执行。'
    find('.term-content').innerHTML='<div class="pending-lines">'+plan.lines.map(line=>'<div><b>$</b><pre>'+esc(line)+'</pre></div>').join('')+'</div><div id="pty"></div>'
    const alternative=action==='forceDeleteBranch'?'可能失去独有提交。可先比较分支或保留恢复点。':
      action==='clearStashes'?'将删除全部贮藏。可先恢复到新分支。':
      ['discard','discardLines','remove'].includes(data.tool)?'未提交的内容可能丢失。可先贮藏或另存副本。':
      data.tool==='reset'&&data.mode==='hard'?'将覆盖暂存区与工作区。可改用保留修改的重置。':''
    if(alternative)find('.pending-lines').insertAdjacentHTML('beforebegin','<p class="warning">'+alternative+'</p>')
    if(action==='commit'||['stageGroup','unstageGroup'].includes(action)){
      const items=ctx.files.filter(f=>action==='commit'?!f.conflict&&![' ','?'].includes(f.x):
        (data.name==='.'||f.name.startsWith(data.name+'/'))&&(action==='stageGroup'?f.y!==' ':![' ','?'].includes(f.x)))
      const names=items.slice(0,3).map(f=>f.name).join(', ')+(items.length>3?'…':'')
      const summary=action==='commit'?'将提交已暂存内容到本机 '+(ctx.branch||'HEAD')+' · '+names+' · 另有 '+(ctx.files.length-items.length)+' 个文件不会提交。':
        (action==='stageGroup'?'选入本次提交':'取消暂存，保留磁盘内容')+' · '+items.length+' · '+names
      find('.pending-lines').insertAdjacentHTML('afterbegin','<div class="sync-preview">'+esc(summary)+'</div>')
    }
    if(action==='connection'){
      const desc={clone:'克隆到 '+data.name,login:'使用 Git Credential Manager 授权',logout:'注销系统凭据中的 '+data.account,removeRemote:'移除本地远程配置与跟踪记录，不删除服务器仓库。'}
      if(desc[data.tool])find('#pty').insertAdjacentHTML('beforebegin','<div class="sync-preview">'+esc(desc[data.tool])+'</div>')
    }
    if(plan.patch){
      find('#pty').insertAdjacentHTML('beforebegin','<pre class="patch-view">'+esc(plan.patch)+'</pre>')
    }
    if(action==='push'||action==='pull'){
      const remote=data.remote+'/'+(data.source?data.source.slice(11):data.name)
      const direction=action==='push'?data.name+' → '+remote:remote+' → '+data.name
      find('#pty').insertAdjacentHTML('beforebegin','<div class="sync-preview">'+esc(direction)+'</div>')
    }
    if(action==='fetch'){
      const names=plan.stale
      const kept=ctx.refs.filter(r=>r.kind==='heads'&&names.includes(r.upstream)).map(r=>r.name)
      find('#pty').insertAdjacentHTML('beforebegin','<div class="sync-preview">'+esc(data.remote)+' → 本地跟踪记录 · 不修改当前文件'+(kept.length?' · 保留本地分支：'+esc(kept.join(', ')):'')+'</div>')
      const title=!data.prune?'已关闭清理，保留现有远程跟踪记录':names.length?'将清理 '+names.length+' 条远程跟踪记录':'没有需要清理的远程跟踪记录'
      find('#pty').insertAdjacentHTML('beforebegin','<div class="prune-list"><strong>'+title+'</strong>'+
        names.map(name=>'<div>'+ico('git-branch',15)+'<code>'+esc(name)+'</code></div>').join('')+'</div>')
    }
    find('.term-content').insertAdjacentHTML('afterend',impactHTML(plan,action,data,ctx,esc))
    if(plan.point){
      find('.pending-lines').insertAdjacentHTML('afterbegin','<div id="point-command"><b>$</b><pre>'+esc(plan.point.command)+'</pre></div>')
      find('#makePoint').onchange=e=>{find('#point-command').hidden=!e.target.checked}
    }
    state('preview','待执行','<span class="'+(risk?'term-warn':'')+'">'+esc(data.syncHint||(destructive?'此操作可能删除改动或改变历史，请核对目标。':note))+'</span><div class="spacer"></div>'+
      (action==='manual'?button('edit','chevron-left','编辑'):'')+button('close','x','取消')+button('execute','play','执行','primary'))
    find('.term-actions [data-cmd=close]').focus()
  }
  function send(op,payload){
    const ticket=plan.ticket
    inputQueue=inputQueue.then(()=>api(op,{...payload,ticket})).catch(()=>{})
  }
  async function execute(){
    if(mode!=='preview')return
    state('waiting','检查中','')
    term=new window.Terminal({
      fontFamily:'Consolas, "Microsoft YaHei UI", monospace',fontSize:14,lineHeight:1.22,
      theme:{background:'#151b21',foreground:'#e4ebed',cursor:'#64dfb5',selectionBackground:'#416359'},
      cursorBlink:true,scrollback:5000,allowProposedApi:false
    })
    fit=new window.FitAddon.FitAddon()
    term.loadAddon(fit)
    term.open(find('#pty'))
    fit.fit()
    term.onData(text=>{if(mode==='running')send('input',{text})})
    observer=new ResizeObserver(()=>{
      if(mode==='running'){fit.fit();send('resize',dimensions())}
    })
    observer.observe(find('#pty'))
    await call('execute',{...dimensions(),checkpoint:!!find('#makePoint')?.checked})
    const started=Date.now()
    state('running','运行中','<progress></progress><span class="elapsed"></span><div class="spacer"></div>'+button('stop','square','停止','danger'))
    term.focus()
    for(;;){
      const result=await call('poll')
      find('.elapsed').textContent=Math.floor((Date.now()-started)/1000)+' s'
      if(result.bytes.length)await new Promise(resolve=>term.write(Uint8Array.from(result.bytes),resolve))
      if(result.code!==undefined){
        const ok=result.code===0
        diagnostic=result.diagnostic
        if(diagnostic&&job.action==='deleteBranch')diagnostic={...diagnostic,remedy:'compare',ref:'refs/heads/'+job.data.name}
        if(diagnostic&&['push','pull'].includes(job.action)&&job.data.remote)
          diagnostic={...diagnostic,ref:'refs/remotes/'+job.data.remote+'/'+(job.data.source?.slice(11)||job.data.name)}
        if(!result.saved)outputError(Error('无法保存操作历史，请检查 Data/Logs 写入权限。'))
        term.options.disableStdin=true
        let verified=false
        try{
          await complete(job,ok)
          verified=ok&&job.action==='commit'&&context().head&&context().head!==job.before
        }catch(e){outputError(e)}
        const counts=result.changes
        const summary=ok&&job.action==='commit'?(verified?'<strong>已在本机创建提交。未执行推送。</strong>'+button('inspect','git-commit-horizontal','查看这次提交'):'结果待确认'):job.action!=='fetch'?'':counts?
          '<strong class="fetch-summary" role="status">新增 '+counts.added+'　更新 '+counts.updated+'　清理 '+counts.removed+'</strong>':
          '<span>未能读取分支统计</span>'
        state('done',ok?'已完成':result.code===130?'已停止':'执行失败',
          summary+'<span>退出码 '+result.code+'</span><div class="spacer"></div>'+
          (diagnostic?button('diagnose','file-text','查看诊断'):'')+
          (job.action==='manual'?button('edit','terminal','继续输入'):'')+button('close','check','完成','primary'))
        return
      }
      await new Promise(resolve=>setTimeout(resolve,35))
    }
  }
  box.addEventListener('cancel',e=>{e.preventDefault();close()})
  box.addEventListener('click',async e=>{
    const el=e.target.closest('button')
    if(!el||el.disabled)return
    const key=el.dataset.cmd
    try{
      if(el.dataset.git){
        const input=find('#cmdline')
        input.value='git '+el.dataset.git+' '
        input.focus()
        choices()
      }else if(key==='close')close()
      else if(key==='preview'){
        el.disabled=true
        await preview('manual',{text:find('#cmdline').value})
      }else if(key==='edit'){
        if(mode==='preview')await call('cancel')
        await manual(mode==='done'?'git ':job.data.text)
      }else if(key==='execute')await execute()
      else if(key==='stop'){el.disabled=true;await call('stop')}
      else if(key==='inspect'){close();viewCommit()}
      else if(key==='diagnose')showLogs([diagnostic])
    }catch(err){
      if(!box.open)return
      if(mode==='edit'){outputError(err);el.disabled=false;return}
      diagnostic=err.diagnostic
      state('done','未完成','<div class="spacer"></div>'+(diagnostic?button('diagnose','file-text','查看诊断'):'')+button('close','x','关闭'))
      outputError(err)
    }
  })
  return {preview,manual,close}
}
