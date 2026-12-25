import {impactHTML} from './impact.js'
import {topics} from './guide.js'

const descriptions = {
  status:'检查状态', diff:'比较文件', log:'浏览历史', show:'查看提交', blame:'逐行追溯',
  reflog:'查找丢失的提交', bisect:'二分查找', grep:'搜索内容', shortlog:'提交统计',
  add:'暂存', restore:'恢复文件', rm:'删除文件', mv:'移动文件', commit:'提交',
  branch:'管理分支', switch:'切换分支', checkout:'检出', merge:'合并', rebase:'变基',
  'cherry-pick':'应用此提交', revert:'撤销此次改动', reset:'重置', stash:'贮藏', clean:'清理未跟踪文件',
  clone:'克隆', init:'初始化', fetch:'抓取', pull:'拉取', push:'推送', remote:'管理远程',
  tag:'管理标签', worktree:'管理工作区', submodule:'子模块', 'sparse-checkout':'稀疏检出',
  config:'配置', apply:'应用补丁', 'format-patch':'生成补丁', bundle:'打包仓库', archive:'导出快照',
  lfs:'大文件', gc:'维护', help:'帮助'
}

const flags={
  branch:{
    '-c':'复制分支及配置，不切换','-C':'强制复制，可覆盖同名分支','-m':'重命名分支','-M':'强制重命名，可覆盖同名分支',
    '-a':'列出本地和远程跟踪分支','-r':'列出远程跟踪分支','-vv':'显示最近提交和上游','--show-current':'显示当前分支名',
    '-d':'删除已合并分支','-D':'强制删除，可能丢失提交','--merged':'列出已合并分支','--no-merged':'列出未合并分支',
    '--contains':'包含指定提交的分支','--track':'建立上游','--no-track':'不建立上游','--set-upstream-to':'指定上游','--unset-upstream':'取消上游跟踪'
  },
  switch:{'-c':'新建并切换分支','-C':'重置或新建分支并切换','--track':'建立上游','--no-track':'不建立上游','--detach':'切换到此版本'},
  checkout:{'-b':'新建并切换分支','--ours':'采用当前版本','--theirs':'采用传入版本'},
  status:{'-s':'精简输出','-b':'显示分支信息','--ignored':'显示忽略项'},
  diff:{'--cached':'查看已暂存差异','--stat':'查看改动统计','--name-only':'只显示文件名'},
  log:{'--oneline':'每条提交一行','--graph':'绘制分支图','--all':'所有引用','-n':'限制记录条数'},
  add:{'-p':'逐块暂存','-A':'暂存所有变化','-u':'更新已跟踪文件'},
  commit:{'-m':'指定提交说明','--amend':'替换最近提交','--dry-run':'仅检查提交范围'},
  fetch:{'--all':'抓取所有远程','--prune':'清理失效记录','--dry-run':'仅预览'},
  pull:{'--ff-only':'仅快进','--rebase':'变基后更新'},
  push:{'-u':'推送并设置上游','--dry-run':'仅预览','--force-with-lease':'检查远程位置后强制推送'},
  merge:{'--squash':'压缩合并到暂存区','--ff-only':'仅快进','--abort':'中止合并','--continue':'继续合并'},
  reset:{'--soft':'保留暂存和工作区','--mixed':'保留工作区','--hard':'覆盖工作区，可能丢失修改'},
  restore:{'--staged':'取消暂存','--source':'指定还原来源'},
  tag:{'-a':'创建附注标签','-d':'删除本地标签','-l':'列出标签'},
  stash:{push:'保存改动',list:'列出贮藏',apply:'恢复并保留副本',pop:'恢复成功后移除副本',drop:'删除贮藏'},
  rebase:{'-i':'交互式变基','--abort':'中止变基','--continue':'继续变基'}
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
    const raw=find('#cmdline').value.trimStart().replace(/^git(?:\s+|$)/i,'')
    const command=raw.split(/\s/)[0]
    const options=Object.hasOwn(flags,command)?flags[command]:null
    const list=find('.cmd-list')
    list.classList.toggle('flag-list',!!options)
    find('.cmd-head strong').textContent=options?'git '+command+' · 常用参数':'本机 Git 命令'
    if(options){
      const partial=raw.match(/\s(-[^\s]*)$/)?.[1]||''
      const pairs=Object.entries(options).filter(([flag])=>flag.startsWith(partial))
      find('.cmd-count').textContent=command==='branch'?topics.copyBranch.command:command==='switch'?topics.noTrack.command:''
      list.innerHTML=pairs.map(([flag,title])=>'<button type="button" data-flag="'+flag+'"><code>'+flag+'</code><span>'+title+'</span></button>').join('')
      return
    }
    const text=raw.toLowerCase()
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
    if(action==='commit'||plan.paths){
      const items=plan.paths||ctx.files.filter(f=>!f.conflict&&![' ','?'].includes(f.x)).map(f=>f.name)
      const names=items.slice(0,3).join(', ')+(items.length>3?'…':'')
      const summary=action==='commit'?'将提交已暂存内容到本机 '+(ctx.branch||'HEAD')+' · '+names+' · 另有 '+(ctx.files.length-items.length)+' 个文件不会提交。':
        (action.startsWith('stage')?'选入本次提交':'取消暂存，保留磁盘内容')+' · '+items.length+' · '+names
      const full=items.length>3?'<details><summary>'+esc(summary)+'</summary><pre>'+esc(items.join('\n'))+'</pre></details>':esc(summary)
      find('.pending-lines').insertAdjacentHTML('afterbegin','<div class="sync-preview">'+full+'</div>')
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
      const {fetched,rows,count,other}=plan.sync
      const date=fetched?new Date(fetched*1000).toLocaleString():'未知'
      const stale=!fetched||Date.now()/1000-fetched>86400
      const title=action==='push'?'待推送':'待拉取'
      const list=!rows?'缺少可比较的跟踪记录，请先抓取。':
        !rows.length?(stale?'跟踪记录可能过期，请先抓取。':Number(other)>0?'目标有独有提交':'提交一致'):
        '<details><summary>'+title+' · '+count+(Number(count)>100?' · 仅列出前一百条':'')+
        (Number(other)>0?(Number(count)>0?' · 已分叉':' · 目标有独有提交'):'')+'</summary><pre>'+esc(rows.join('\n'))+'</pre></details>'
      find('#pty').insertAdjacentHTML('beforebegin','<div class="sync-preview">'+esc(direction)+
        '<br>上游：'+esc(ctx.refs.find(r=>r.ref==='refs/heads/'+data.name)?.upstream||'未设置')+
        ' · 仓库最近抓取：'+esc(date)+(stale?' · 跟踪记录可能过期':' · 基于本地跟踪记录')+'<div>'+list+'</div></div>')
    }
    if(action==='fetch'){
      const names=plan.stale
      const kept=ctx.refs.filter(r=>r.kind==='heads'&&names.includes(r.upstream)).map(r=>r.name)
      find('#pty').insertAdjacentHTML('beforebegin','<div class="sync-preview">'+esc(data.remote)+' → 本地跟踪记录 · 不修改当前文件'+(kept.length?' · 保留本地分支：'+esc(kept.join(', ')):'')+'</div>')
      const title=!data.prune?'已关闭清理，保留现有远程跟踪记录':names.length?'将清理 '+names.length+' 条远程跟踪记录':'没有需要清理的远程跟踪记录'
      find('#pty').insertAdjacentHTML('beforebegin','<div class="prune-list"><strong>'+title+'</strong>'+
        names.map(name=>'<div>'+ico('git-branch',15)+'<code>'+esc(name)+'</code></div>').join('')+'</div>')
    }
    const args=plan.args[0]
    const example=Object.values(topics).filter(t=>{
      const [,cmd,...options]=t.command.split(' ')
      if(cmd!==args[0]||!options.length)return false
      const prefix=args.slice(1,args.includes('--')?args.indexOf('--'):args.length)
      return options.filter(v=>v.startsWith('-')||cmd==='stash').every(v=>prefix.includes(v))
    }).sort((a,b)=>b.command.length-a.command.length)[0]
    find('.term-content').insertAdjacentHTML('afterend',impactHTML(plan,action,data,ctx,esc,example?.text))
    find('.meaning').ontoggle=e=>{localStorage.commandHelp=e.target.open?'open':'closed'}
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
      if(el.dataset.flag){
        const input=find('#cmdline')
        const prefix=input.value.replace(/\s-[^\s]*$/,'').trimEnd()
        input.value=prefix+' '+el.dataset.flag+' '
        input.focus()
        choices()
      }else if(el.dataset.git){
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
