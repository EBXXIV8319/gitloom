// Keep offsets in the textarea's LF coordinates, including for diff3 and zdiff3.
export function blocks(text){
  const result=[]
  let start,left,base,split,right
  for(const mark of text.matchAll(/^(<{7,}|\|{7,}|={7,}|>{7,})(?:[ \t].*)?(?:\n|$)/gm)){
    const pos=mark.index,end=pos+mark[0].length
    switch(mark[1][0]){
      case '<':start=pos;left=end;base=split=right=undefined;break
      case '|':base=pos;break
      case '=':split=pos;right=end;break
      case '>':
        if(start!==undefined&&right!==undefined){
          result.push({start,end,ours:text.slice(left,base??split),theirs:text.slice(right,pos)})
          start=undefined
        }
    }
  }
  return result
}

export function createIntegration({collaboration,showGraph,api,context,dialog,esc,ico,button,mutate}){
  const $=s=>document.querySelector(s)
  const btn=(key,icon,title,cls='',label=title)=>button('team-'+key,icon,title,cls,label)
  let file,view,at,items,ref,limit
  const modal=$('#modal')
  const result=()=>$('#merge-result')
  const dirty=()=>modal.open&&result()&&result().value!==view.work.replace(/\r\n?/g,'\n')
  const discard=()=>!dirty()||window.confirm('放弃尚未保存的合并结果？')
  modal.addEventListener('cancel',e=>{if(!discard())e.preventDefault()})
  function update(){
    items=blocks(result().value)
    at=Math.max(0,Math.min(at,items.length-1))
    $('#block-count').textContent=items.length?'冲突 '+(at+1)+' / '+items.length:'编辑完成，尚未暂存'
    for(const b of document.querySelectorAll('.block-actions button'))b.disabled=!items.length
    $('#merge-save').disabled=items.length>0||/^(?:<{7,}|>{7,}|\|{7,})(?:\s|$)/m.test(result().value)
  }
  function jump(delta=0){
    if(!items.length)return
    at=(at+delta+items.length)%items.length
    const {start,end,ours,theirs}=items[at]
    const area=result()
    area.focus()
    area.setSelectionRange(start,end)
    area.scrollTop=Math.max(0,(area.value.slice(0,start).split('\n').length-3)*21)
    for(const [id,chunk] of [['ours',ours],['theirs',theirs]]){
      const side=$('#merge-'+id)
      const pos=side.value.indexOf(chunk.trimEnd())
      if(pos>=0&&chunk){
        side.setSelectionRange(pos,pos+chunk.length)
        side.scrollTop=Math.max(0,(side.value.slice(0,pos).split('\n').length-3)*21)
      }
    }
    update()
  }
  async function editor(name){
    const repo=context()
    const data=await api('conflictView',{name,operation:repo.operation})
    if(data.index!==repo.index)throw Error('暂存区已变化，请刷新后再试。')
    file=name;view=data;at=0
    const {work,stages,binary,deleted,renames}=data
    const base=stages[1],ours=stages[2],theirs=stages[3]
    const editable=!binary&&!deleted
    const rebase=repo.operation==='rebase'
    const left=(rebase?'当前 · 新基底':'当前版本')+' · '+(repo.branch||'HEAD')+' '+repo.head.slice(0,8)
    const right=(rebase?'传入 · 重放提交':'传入版本')+(data.incoming?' · '+data.incoming:'')
    const special=renames.length?'重命名冲突':!ours||!theirs?'删除或路径冲突':binary?'非文本冲突':'合并编辑器'
    const pane=(key,title,stage)=>'<section><h3 title="'+esc(title)+'">'+esc(title)+'<small>'+(stage?stage.id.slice(0,8):'无此路径')+'</small></h3>'+
      (stage&&stage.text!==null?'<textarea wrap="off" readonly aria-label="'+esc(title)+'" id="merge-'+key+'"></textarea>':
        '<p>'+(stage?stage.size+' 字节':'此侧不存在该文件')+'</p>')+'</section>'
    dialog(special+' · '+name,'<div class="integration" id="merge-view">'+
      (renames.length?'<p class="warning">'+esc(renames.join('　 /　 '))+'<br>仅处理当前路径。其他冲突路径需分别确认保留或删除。</p>':'')+
      (binary?'<p>二进制、非 UTF-8 或超过 2 MiB 的文件仅支持整文件处理。</p>':'')+
      (editable?'<div class="block-actions"><strong id="block-count"></strong>'+
        btn('prev','chevron-left','上一处冲突','','')+btn('next','chevron-right','下一处冲突','','')+
        '<div class="spacer"></div>'+btn('left','check','采用当前')+btn('both','layers','采用双方')+btn('right','check','采用传入')+'</div>':'')+
      '<div class="merge-grid">'+pane('ours',left,ours)+
      '<section class="merge-middle"><h3>合并结果<small>'+(editable?'可编辑':deleted?'已删除':'整文件')+'</small></h3>'+
      (editable?'<textarea id="merge-result" wrap="off" spellcheck="false" aria-label="合并结果"></textarea>':'<p>执行后标记已解决</p>')+'</section>'+
      pane('theirs',right,theirs)+'</div>'+
      (base?'<details><summary>共同祖先 · '+base.id.slice(0,8)+'</summary><pre>'+esc(base.text??base.size+' 字节')+'</pre></details>':'<p>无共同祖先版本</p>')+
      '<div class="integration-tools">'+btn('external','code-xml','外部合并工具')+'<div class="spacer"></div>'+
      (ours?btn('ours','file-text','保留当前文件'):'')+(theirs?btn('theirs','file-text','保留传入文件'):'')+
      (!ours||!theirs?btn('delete','trash-2','保留删除','danger'):'')+
      (editable?btn('save','check','保存并标记已解决','primary').replace('<button','<button id="merge-save"'):'')+'</div></div>')
    for(const [key,stage] of [['ours',ours],['theirs',theirs]]){
      const field=$('#merge-'+key)
      if(field)field.value=stage.text
    }
    if(editable){
      result().value=work
      result().oninput=update
      result().onclick=()=>{
        const pos=result().selectionStart
        const index=items.findIndex(b=>pos>=b.start&&pos<b.end)
        if(index>=0){at=index;update()}
      }
      update();jump()
    }
  }
  let comparison
  async function compare(target,count=100){
    const repo=context()
    const choices=repo.refs.filter(r=>r.kind!=='tags'&&r.ref!=='refs/heads/'+repo.branch)
    if(!choices.length)throw Error('没有其他分支可比较。')
    ref=target?choices.find(r=>r.ref===target.ref&&r.id===target.id):choices[0]
    if(!ref)throw Error('目标已改变，请重新预览。')
    limit=count
    const data=await api('comparison',{id:ref.id,head:repo.head,upstream:ref.ref,limit})
    const log=(title,rows,total)=>'<section><h3>'+title+'<small>'+total+'</small></h3><div>'+
      (rows.map(c=>'<button type="button" data-act="team-detail" data-id="'+c.id+'" title="'+esc(c.title)+'"><code>'+c.id.slice(0,7)+'</code><span>'+esc(c.title)+'</span></button>').join('')||'<p>无独有提交</p>')+
      (rows.length<total&&limit<5000?btn('more','chevron-down','加载更多'):'')+'</div></section>'
    comparison=data
    const {ahead,behind,files}=data
    const totals=files.reduce((a,f)=>[a[0]+f.added,a[1]+f.removed],[0,0])
    const stats=(a,b)=>a===null?'<small>二进制</small>':'<b class="pos">+'+a+'</b><b class="neg">−'+b+'</b>'
    dialog('分支比较','<div class="integration" id="branch-compare"><div class="compare-head"><strong>'+esc(repo.branch||repo.head.slice(0,8))+'</strong>'+ico('arrow-right')+
      '<select aria-label="比较目标" id="compare-target">'+choices.map(r=>'<option value="'+esc(r.ref)+'" '+(r===ref?'selected':'')+'>'+esc(r.name)+'</option>').join('')+'</select>'+
      '<strong>'+(ahead&&behind?'已分叉':ahead?'当前领先':behind?'当前落后':'提交一致')+'</strong></div>'+
      '<div class="branch-base">共同祖先 · '+(data.bases.map(id=>id.slice(0,8)).join(', ')||'无共同历史')+'</div>'+
      '<div class="compare-logs">'+log('当前独有 · 领先',data.local,ahead)+log('目标独有 · 落后',data.incoming,behind)+'</div>'+
      '<h3>文件差异 · 当前 → 目标 <small>'+files.length+' 个文件</small><div class="spacer"></div>'+stats(...totals)+'</h3>'+
      '<div class="compare-files">'+(files.map(f=>'<div><span title="'+esc(f.path)+'">'+esc(f.path)+'</span>'+stats(f.added,f.removed)+'</div>').join('')||'<p>文件内容一致</p>')+'</div>'+
      '<div class="integration-tools">'+btn('graph','git-branch','在图谱中查看')+btn('diff','file-diff','查看差异')+(repo.remotes.length?btn('pr','git-pull-request','创建 PR'):'')+
      '<div class="spacer"></div>'+(behind&&repo.branch?btn('rebase','git-fork','变基到目标')+btn('merge','git-merge','合并到当前','primary'):'')+'</div></div>')
  }
  async function run(key,el){
    const repo=context()
    if(key==='prev'||key==='next')return jump(key==='prev'?-1:1)
    if(['left','right','both'].includes(key)){
      const {start,end,ours,theirs}=items[at]
      const area=result()
      area.setRangeText(key==='both'?ours+theirs:key==='left'?ours:theirs,start,end,'end')
      update();jump();return
    }
    const hints={save:'写入合并结果并暂存',ours:'用当前侧整文件覆盖并暂存',theirs:'用传入侧整文件覆盖并暂存',delete:'删除该路径并标记已解决',external:'启动 Git 配置的外部合并工具，可能修改文件和暂存区'}
    if(hints[key]){
      if(key!=='save'&&!discard())return
      const text=key==='save'?result().value.replaceAll('\n',view.work.includes('\r\n')?'\r\n':'\n'):''
      return mutate('resolution',{name:file,mode:key==='save'?'edit':key,text,index:view.index,file_state:view.state,operation:repo.operation,syncHint:hints[key]+'：'+file},'冲突处理完成')
    }
    if(key==='graph')return showGraph(comparison,ref)
    if(key==='more')return compare(ref,limit+200)
    if(key==='detail')return mutate('tool',{tool:'details',id:el.dataset.id},'')
    if(key==='diff')return mutate('tool',{tool:'compare',source:repo.head,id:ref.id},'')
    if(key==='pr')return collaboration.show('createForm',undefined,ref)
    if(key==='merge'||key==='rebase'){
      const hint=key==='merge'?ref.name+' 合并到 '+repo.branch:repo.branch+' 变基到 '+ref.name+'，将改写当前分支历史。'
      return mutate('tool',{tool:key,id:ref.id,upstream:ref.ref,syncHint:hint},'已完成'+(key==='merge'?'合并':'变基'))
    }
  }
  return {editor,compare,run,discard}
}
