import {topics} from './guide.js'

export function createActions({collaboration,api,context,dialog,button,field,esc,ico,toast,mutate,selectRow}){
  const $=s=>document.querySelector(s)
  const item=(key,icon,label,reason='',danger=false)=>button('op-'+key,icon,reason||label,'option'+(danger?' danger':''),label)
    .replace('<button',reason?'<button disabled':'<button')
  const heading=(icon,text)=>'<div class="menu-title">'+ico(icon)+'<strong>'+esc(text)+'</strong></div><hr>'
  const sep='<hr>'
  const copy=(key,label)=>item(key,'copy',label)
  const inspect=(tool,data={})=>api('inspect',{tool,...data})
  const execute=(tool,data={})=>mutate('tool',{tool,...data},'')
  const fileAction=(tool,data)=>mutate('patch',{tool,...data},'已更新工作区')
  const send=async text=>{await api('copyLog',{text});toast('已复制')}
  let picked={}, interval=[], last=-1
  function menu(row){
    const {repo,state,raw}=context()
    const work=state.view==='work'
    if(row.matches('.ref')){
      const ref=repo.refs[row.dataset.i]
      picked={id:ref.id,name:ref.name,ref}
      const compare=ref.kind==='tags'?item('compareHead','columns-2','与当前提交比较'):
        button('branchCompare','columns-2','分支比较','option','分支比较…').replace('<button','<button data-i="'+row.dataset.i+'"')
      const create=item('branchAt','git-fork','从此处新建分支…')
      if(ref.kind==='tags')return heading('tag',ref.name)+compare+item('compare','columns-2','选择版本比较…')+create+
        item('tag','tag','新建标签…')+item('pushTag','arrow-up','推送标签…')+item('archive','archive','导出源码 ZIP…')+
        item('release','package','在 GitHub 创建 Release')+sep+item('deleteTag','trash-2','删除本地标签…','',true)+item('deleteRemoteTag','trash-2','删除远程标签…','',true)
      const local=ref.kind==='heads'
      const integrate=ref.name===repo.branch?'':item('merge','git-merge','普通合并…')+item('squash','layers','压缩合并…')+item('rebase','git-pull-request','变基到此分支…')
      return sep+copy('copyName','复制分支名')+compare+integrate+(local?create+item('rename','file-text','重命名分支…')+item('worktree','folder-plus','新建工作树…')+item('pulls','git-pull-request','查看关联 PR'):
        item('tree','cloud','在 GitHub 查看')+item('pr','git-pull-request','在 GitHub 创建 PR')+item('deleteRemote','trash-2','删除远程分支…','',true))
    }
    if(row.matches('.row')){
      selectRow(row)
      const c=(state.search?.rows||repo.history).find(v=>v.id===row.dataset.id)
      picked={id:c.id,parents:c.parents}
      const request=picked,checking='正在核对远程记录…'
      const update=(label,remote)=>{
        const el=$('#branch-menu [data-act=op-web]')
        if(!el||picked!==request||context().repo!==repo)return
        el.disabled=!remote
        if(remote)el.dataset.remote=remote
        el.title=label
        el.setAttribute('aria-label',label)
        const text=document.createElement('span')
        text.textContent=label
        el.replaceChildren(el.querySelector('svg'),text)
      }
      inspect('githubRemotes',{id:c.id}).then(([remote])=>{
        update(remote?'查看远程提交 · GitHub / '+remote:'未在远程跟踪记录中找到此提交',remote)
      }).catch(()=>update('无法读取远程跟踪记录'))
      return heading('git-commit-horizontal',c.id.slice(0,10))+
        item('details','file-text','查看提交详情')+copy('full','复制完整哈希')+copy('short','复制短哈希')+copy('message','复制提交说明')+
        sep+item('compareHead','columns-2','与 HEAD 比较')+item('previous','columns-2','与上一提交比较',c.parents.length?'':'初始提交没有父提交')+
        item('compare','columns-2','选择另一提交比较…')+sep+item('branchAt','git-fork','从此提交创建分支…')+item('tag','tag','创建标签…')+
        item('detach','git-branch','切换到此版本…')+item('cherry','git-pull-request','应用此提交…')+item('revert','undo-2','撤销此次改动…')+
        item('reset','refresh-cw','重置到此提交…','',true)+sep+item('export','arrow-down-to-line','导出补丁…',c.parents.length>1?'合并提交请使用版本比较':'')+item('web','cloud',checking,checking)
    }
    if(row.matches('.file')){
      const name=row.dataset.name,folder=row.classList.contains('folder')
      const staged=folder?!!row.querySelector('[data-act=unstageGroup]'):row.dataset.staged==='true'
      const conflict=repo.files.some(f=>f.conflict&&(f.name===name||f.name.startsWith(name+'/')))
      picked={name,staged,folder}
      const mod=work&&!conflict
      return heading(folder?'folder':'file-text',name)+
        (work&&conflict&&!folder?button('mergeEditor','git-merge','解决冲突','option','解决冲突…').replace('<button','<button data-file="'+esc(name)+'"')+sep:'')+
        (mod?item('stageFile',staged?'minus':'plus',staged?'取消暂存':'暂存')+item('stashPath','archive','贮藏此路径…')+sep:'')+
        item('edit','folder-open',folder?'打开文件夹':'用记事本打开')+item('code','code-xml','使用 VS Code 打开')+item('reveal','folder','在资源管理器中定位')+
        copy('relative','复制相对路径')+copy('absolute','复制绝对路径')+sep+item('fileLog','history','查看路径历史')+
        (folder?'':item('blame','list','逐行追溯（Blame）'))+item('fileDiff','file-diff','与 HEAD 比较')+
        (mod?sep+item('ignorePath','file-text','添加到 .gitignore…')+item('untrack','minus','停止跟踪并保留文件…')+
        (!staged?item('discard','undo-2','丢弃未暂存改动…','',true):'')+item('remove','trash-2',folder?'删除文件夹内容…':'删除文件…','',true):'')
    }
    const at=Number(row.dataset.line)
    const lines=raw.split('\n')
    let start=at
    while(start>0&&!lines[start].startsWith('@@'))start--
    let end=start+1
    while(end<lines.length&&!lines[end].startsWith('@@'))end++
    const changed=i=>/^[+-]/.test(lines[i])
    const block=Array.from({length:end-start},(_,i)=>start+i).filter(changed)
    const chosen=interval.includes(at)?interval:changed(at)?[at]:[]
    picked={name:state.file,staged:state.staged,slot:Number(row.dataset.next)||1,raw,block,chosen}
    const label=state.staged?'取消暂存':'暂存'
    return heading('file-diff',state.file)+
      (work?item('pickedLines',state.staged?'minus':'plus',label+'选中行（'+chosen.length+'）',chosen.length?'':'请先选择增删行')+
      item('blockLines','layers',label+'当前代码块')+(!state.staged?item('discardLines','undo-2','丢弃当前代码块…','',true):'')+sep:'')+
      copy('added','复制新增内容')+copy('removed','复制删除内容')+item('code','code-xml','跳转至 VS Code')
  }

  function resetLines(){interval=[];last=-1}
  function toggleLine(row,e){
    const pos=Number(row.dataset.line)
    const lines=context().raw.split('\n')
    if(e.shiftKey&&last>=0){
      interval=lines.map((_,i)=>i).filter(i=>i>=Math.min(last,pos)&&i<=Math.max(last,pos)&&/^[+-]/.test(lines[i]))
    }else{
      interval=interval.includes(pos)?interval.filter(i=>i!==pos):[...interval,pos]
    }
    last=pos
    document.querySelectorAll('.line[data-line]').forEach(el=>el.classList.toggle('marked',interval.includes(Number(el.dataset.line))))
    const control=$('[data-act=op-selectedLines]')
    if(control){control.disabled=!interval.length;control.querySelector('span').textContent=interval.length}
  }

  function help(key){
    const text=topics[key==='newTag'?'tag':key]?.text
    return text?'<details class="operation-help"><summary>用途与影响</summary>'+esc(text)+'</details>':''
  }
  function form(title,body,submit,label='预览命令'){
    dialog(title,body,'op-confirm',label)
    $('#modal [data-act=op-confirm]').submitTool=submit
  }
  function danger(title,description,token,submit){
    form(title,'<p class="warning">'+esc(description)+'</p>'+field('verify','输入 <strong>'+esc(token)+'</strong> 确认'),submit)
    const confirm=$('#modal [data-act=op-confirm]')
    confirm.disabled=true
    $('#verify').oninput=()=>{confirm.disabled=$('#verify').value!==token}
  }
  function remoteField(){
    const {repo}=context()
    if(!repo.remotes.length)throw Error('当前仓库没有远程。')
    return '<label class="field">远程仓库<select id="targetRemote">'+repo.remotes.map(r=>'<option>'+esc(r)+'</option>').join('')+'</select></label>'
  }
  async function run(key,el){
    const {repo,state,raw}=context()
    let {id,name,ref,parents,folder,staged}=picked
    const short=id?.slice(0,7)
    const val=id=>$('#'+id).value
    const remote=ref?.kind==='remotes'?repo.remotes.filter(r=>name.startsWith(r+'/')).sort((a,b)=>b.length-a.length)[0]:repo.remotes.includes('origin')?'origin':repo.remotes[0]
    const branch=ref?.kind==='remotes'&&remote?name.slice(remote.length+1):name
    const github=text=>inspect('github',{remote:remote||'',text})
    switch(key){
      case 'confirm':return el.submitTool()
      case 'full':return send(id)
      case 'short':return send(short)
      case 'message':return send(await inspect('message',{id}))
      case 'relative':case 'copyName':return send(name)
      case 'absolute':return send(repo.cwd+'\\'+name.replaceAll('/','\\'))
      case 'details':return execute(key,{id})
      case 'web':return inspect('github',{remote:el.dataset.remote,text:'/commit/'+id})
      case 'tree':return github('/tree/'+encodeURIComponent(branch))
      case 'pr':return collaboration.show('createForm',ref)
      case 'pulls':return collaboration.show('linked',ref)
      case 'release':return github('/releases/new?tag='+encodeURIComponent(name))
      case 'compareHead':case 'previous':return execute('compare',{id,source:key==='previous'?parents[0]:repo.head})
      case 'compare':{
        const options=[...repo.refs,...repo.history].filter(c=>c.id!==id)
        if(!options.length)throw Error('没有其他可比较的版本。')
        return form('比较版本',help(key)+'<label class="field">起点<select id="other">'+options.map(c=>'<option value="'+c.id+'">'+esc(c.id.slice(0,7)+' '+(c.name||c.title))+'</option>').join('')+'</select></label><p>终点：'+short+'</p>',()=>execute('compare',{id,source:val('other')}))
      }
      case 'rename':return form('重命名本地分支',help(key)+field('name','新名称',name),()=>execute(key,{name,id,source:val('name')}))
      case 'branchAt':case 'recover':{
        if(key==='recover')id=el.dataset.id
        return form(key==='recover'?'创建恢复分支':'创建并切换分支',help(key)+'<p>起点：'+id.slice(0,10)+(key==='recover'?' · 保持当前分支和工作区不变':'')+'</p>'+field('name','分支名称',key==='recover'?'recovery/'+id.slice(0,7):''),()=>execute(key,{id,name:val('name')}))
      }
      case 'worktree':return collaboration.show('trees',ref)
      case 'newTag':if(!repo.head)throw Error('尚无提交。');id=repo.head
      case 'tag':return form('创建标签',help(key)+'<p>提交：'+esc(id.slice(0,10))+'</p>'+field('name','标签名称')+field('note','附注（留空创建轻量标签）'),()=>execute('tag',{id,name:val('name'),message:val('note')}))
      case 'pushTag':return form('推送标签 '+name,help(key)+remoteField(),()=>execute(key,{id,name,remote:val('targetRemote')}))
      case 'deleteRemoteTag':{
        const options=remoteField()
        danger('删除远程标签','只删除指定远程的标签。',name,()=>execute(key,{name,id,remote:val('targetRemote'),confirmation:val('verify')}))
        $('#verify').closest('label').insertAdjacentHTML('beforebegin',options)
        return
      }
      case 'deleteRemote':return danger('删除远程分支','从 '+remote+' 删除 '+branch+'，会影响其他协作者。',branch,()=>execute(key,{name:branch,id,remote,confirmation:val('verify')}))
      case 'deleteTag':return danger('删除本地标签','不会删除远程标签。',name,()=>execute(key,{name,id,confirmation:val('verify')}))
      case 'archive':case 'export':{
        const path=await inspect('savePath',{name:'GitLoom-'+short+(key==='archive'?'.zip':'.patch')})
        if(path)return execute(key,{id,name:path})
        return
      }
      case 'detach':case 'merge':case 'squash':case 'rebase':case 'cherry':case 'revert':{
        const title={detach:'切换到此版本',merge:'合并到当前分支',squash:'压缩合并到暂存区',rebase:'将当前分支变基到目标',cherry:'应用到当前分支',revert:'撤销此次改动'}[key]
        return form(title,help(key)+'<p>目标：'+esc(name||short)+' · '+short+'</p><p>当前分支：'+esc(repo.branch)+'</p>'+(parents?.length>1?'<p>合并提交以第一父提交为基准。</p>':'')+(key==='rebase'?'<p class="warning">变基会改写当前分支的提交历史。</p>':''),()=>execute(key,{id,upstream:ref?.ref||'',syncHint:title+' · '+(name||short)}))
      }
      case 'log':{
        const rows=await inspect('reflog')
        dialog('Reflog · 恢复提交',help(key)+'<div class="recovery">'+(rows.map(r=>'<button type="button" class="option" data-id="'+r.id+'" data-act="op-recover"><code>'+esc(r.label)+' · '+r.id.slice(0,7)+'</code><span>'+esc(r.message)+'</span>'+ico('git-branch')+'</button>').join('')||'<p>暂无操作记录</p>')+'</div>')
        return
      }
      case 'amend':case 'undo':case 'reset':{
        const head=repo.head
        if(!head)throw Error('尚无提交。')
        const warning=await inspect('published',{id:head})?'<p class="warning">当前提交已出现在远程跟踪历史中。共享分支建议使用 Revert，避免改写历史。</p>':''
        if(key==='amend'){
          const text=await inspect('message',{id:head})
          return form('修改最近提交',help(key)+warning+'<p>替换 '+head.slice(0,7)+'，包括当前已暂存的内容。</p><textarea class="op-text" id="note">'+esc(text)+'</textarea>',()=>execute(key,{message:val('note')}))
        }
        if(key==='undo'){
          const parent=repo.history.find(c=>c.id===head)?.parents[0]
          if(!parent)throw Error('没有可用的父提交，请切到当前分支历史。')
          return form('撤销最近提交',help(key)+warning+'<p>分支退回 '+parent.slice(0,7)+'，撤销的修改保留在暂存区。工作区文件不变。</p>',()=>execute('reset',{id:parent,mode:'soft'}))
        }
        const modes={soft:'移动分支，暂存区和工作区不变。',mixed:'同时重置暂存区，工作区修改保留。',hard:'重置暂存区和工作区，未提交的修改可能永久丢失。'}
        form('重置到 '+short,help(key)+warning+'<label class="field">重置方式<select id="mode"><option value="soft">Soft</option><option value="mixed">Mixed</option><option value="hard">Hard</option></select></label><p id="impact"></p>'+field('verify','输入 '+short+' 确认'),()=>execute('reset',{id,mode:val('mode'),confirmation:val('verify')}))
        const update=()=>{
          const hard=val('mode')==='hard'
          $('#impact').textContent=modes[val('mode')]
          $('#impact').className=hard?'warning':''
          $('#verify').closest('label').style.display=hard?'block':'none'
          $('#modal [data-act=op-confirm]').disabled=hard&&val('verify')!==short
        }
        $('#mode').onchange=$('#verify').oninput=update
        update();$('#mode').focus();return
      }
      case 'edit':case 'code':case 'reveal':return inspect(key,{name,slot:picked.slot})
      case 'stageFile':return mutate((staged?'unstage':'stage')+(folder?'Group':''),{name})
      case 'fileLog':case 'blame':case 'fileDiff':case 'stashPath':return execute(key,{name})
      case 'remove':case 'untrack':case 'discard':{
        const labels={remove:'删除所选路径中的文件，包括未跟踪文件，不删除忽略项。',untrack:'从暂存区删除，保留磁盘文件。',discard:'恢复到暂存版本，并删除所选路径下未跟踪的文件。无法直接撤销。'}
        return danger('确认文件操作',labels[key],name,()=>execute(key,{name,confirmation:val('verify')}))
      }
      case 'ignore':case 'ignorePath':{
        const text=await inspect('ignore')
        let next=text
        if(key==='ignorePath'){
          const pattern='/'+name.replace(/[!*?\[\]#]/g,c=>'\\'+c)+(folder?'/':'')
          if(!text.split(/\r?\n/).includes(pattern))next+=(text&&!text.endsWith('\n')?'\n':'')+pattern+'\n'
        }
        return form('编辑 .gitignore','<p>忽略规则不影响已跟踪文件。</p><textarea class="op-text" id="note" spellcheck="false">'+esc(next)+'</textarea>',()=>fileAction('ignore',{name:'.gitignore',text,message:val('note').replace(/\n/g,text.includes('\r\n')?'\r\n':'\n')}))
      }
      case 'added':case 'removed':{
        const lines=picked.raw.split('\n'),sign=key==='added'?'+':'-'
        const result=(picked.chosen.length?picked.chosen:picked.block).map(i=>lines[i]).filter(s=>s.startsWith(sign)).map(s=>s.slice(1))
        if(!result.length)throw Error('所选范围没有对应内容。')
        return send(result.join('\n'))
      }
      case 'selectedLines':case 'pickedLines':case 'blockLines':case 'discardLines':{
        const current=key==='selectedLines'?{name:state.file,staged:state.staged,raw}:picked
        const lines=key==='selectedLines'?interval:key==='pickedLines'?picked.chosen:picked.block
        const tool=key==='discardLines'?key:current.staged?'unstageLines':'stageLines'
        const submit=()=>fileAction(tool,{name:current.name,staged:current.staged,text:current.raw,lines})
        if(key==='discardLines')return form('丢弃代码块','<p class="warning">只丢弃当前代码块的未暂存修改，此操作无法直接撤销。</p>',submit)
        return submit()
      }
    }
  }
  return {menu,run,toggleLine,resetLines}
}
