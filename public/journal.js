const statuses={success:'成功',failed:'失败',stopped:'已停止',blocked:'已拦截',unknown:'结果未知'}
const date=s=>new Date(s).toLocaleString('zh-CN',{hour12:false})
const short=id=>id?.slice(0,9)||'无提交'
const label=v=>v?(v.branch||'分离 HEAD')+' · '+short(v.id):'不可用'

export function createJournal({api,esc,dialog,field,button,showLogs,mutate}){
  const $=id=>document.getElementById(id)
  const btn=(k,icon,text,cls='')=>button('jr-'+k,icon,text,cls,text)
  let data,tab,selected
  function actions(id){
    return '<div class="jr-actions" data-oid="'+esc(id)+'">'+btn('restore','git-branch','创建恢复分支')+'</div>'
  }
  function row(record){
    const {before,after,target,point,commands,status,repo}=record
    const current=record.key===data.key
    const saved=point&&data.points.some(p=>p.reference===point.reference&&point.id===p.id)
    const id=target||point?.id||(before?.id!==after?.id?before?.id:null)
    const log=data.logs.findIndex(r=>r.id===record.diagnostic)
    const hint=!current?'请先打开对应仓库。':status==='blocked'?'执行前已拦截，未运行预览命令。':
      saved?'已保留本地恢复点 · '+short(id):id?'可尝试找回原提交 · '+short(id)+'，对象被清理后可能无法恢复。':
      record.action==='stage'||record.action==='stageGroup'?'可在工作区取消暂存。':
      record.action==='unstage'||record.action==='unstageGroup'?'可在工作区重新暂存。':
      record.action==='push'?'远端修改需要另行处理，不能直接撤销。':
      record.action==='stash'?'可在贮藏区检查和恢复。':'没有可确认的提交变化。未提交、未跟踪内容无法从历史中还原。'
    return '<details class="jr-event"><summary><time>'+esc(date(record.time))+'</time><code>'+esc(commands.at(-1))+'</code><b class="jr-'+esc(status)+'">'+esc(statuses[status]||statuses.unknown)+'</b></summary>'+
      '<div class="jr-detail"><p>'+esc(repo)+'</p><pre>'+esc(commands.join('\n'))+'</pre>'+
      '<p>执行前：'+esc(label(before))+'　→　执行后：'+esc(label(after))+'</p>'+
      '<p>'+esc(hint)+(record.code!=null?'　退出码 '+record.code:'')+'</p>'+
      (current&&id&&status!=='blocked'?actions(id):'')+
      (log>=0?'<div data-log="'+log+'">'+btn('diagnosis','file-text','查看诊断')+'</div>':'')+'</div></details>'
  }
  function filter(){
    const query=$('jr-query').value.toLowerCase(),status=$('jr-status').value
    const rows=data.rows.filter(r=>($('jr-all').checked||r.key===data.key)&&(!status||r.status===status)&&
      [r.repo,...r.commands,label(r.before),label(r.after),r.target,r.before?.id,r.after?.id].join(' ').toLowerCase().includes(query))
    $('jr-list').innerHTML=rows.map(row).join('')||'<p>暂无匹配的操作记录</p>'
  }
  async function show(key='history'){
    data=await api('journal')
    tab=key
    const nav='<div class="auth-tabs">'+btn('history','history','操作历史',tab==='history'?'active':'')+btn('points','git-branch','恢复点 · '+data.points.length,tab==='points'?'active':'')+btn('reflog','undo-2','Reflog')+btn('errors','file-text','错误日志')+'</div>'
    const body=tab==='history'?'<div class="jr-filter"><input id="jr-query" placeholder="搜索命令、分支、提交或仓库" aria-label="搜索操作"><select aria-label="执行结果" id="jr-status"><option value="">全部结果</option>'+
      Object.entries(statuses).map(([v,t])=>'<option value="'+v+'">'+t+'</option>').join('')+'</select><label><input type="checkbox" id="jr-all"> 全部仓库</label></div><div id="jr-list"></div>':
      '<p>恢复点只保留提交，不包含暂存区、未提交或未跟踪的文件。恢复分支不会切换当前工作区。</p><div id="jr-list">'+
      (data.points.map((p,i)=>{
        const stamp=p.reference.split('/').at(-1)
        const time=stamp.replace(/^(\d{4})(\d\d)(\d\d)T(\d\d)(\d\d)(\d\d)\d+Z$/,'$1-$2-$3T$4:$5:$6Z')
        return '<section data-point="'+i+'"><strong>'+esc(short(p.id)+' · '+p.title)+'</strong><p>'+esc(date(time))+'</p>'+actions(p.id)+btn('remove','trash-2','删除恢复点','danger')+'</section>'
      }).join('')||'<p>当前仓库还没有恢复点。</p>')+'</div>'
    const help='<details class="recovery-help"><summary>我想撤回什么？</summary>'+
      '<p>选错文件：取消暂存，保留磁盘内容。</p>'+button('recoverWork','layers','检查暂存区','','检查暂存区')+
      '<p>在「提交历史」里，未推送的提交可选「撤销最近提交」保留改动。已推送的提交可右键选「撤销此次改动」。</p>'+
      button('recoverHistory','history','检查提交','','检查提交')+
      '<p>误删分支：从恢复点或 Reflog 找到原提交，创建恢复分支。没有提交记录的文件无法据此恢复。</p>'+btn('points','git-branch','查看恢复点')+btn('reflog','undo-2','Reflog')+'</details>'
    dialog('操作历史与恢复','<div id="journal">'+help+nav+body+'</div>')
    if(tab==='history'){
      $('jr-query').oninput=$('jr-status').onchange=$('jr-all').onchange=filter
      filter()
    }
  }
  function run(key,el){
    switch(key){
      case 'history':case 'points':return show(key)
      case 'errors':return showLogs(data.logs)
      case 'diagnosis':return showLogs(data.logs,Number(el.closest('[data-log]').dataset.log))
      case 'restore':
        selected=el.closest('[data-oid]').dataset.oid
        return dialog('创建恢复分支','<p>从 '+esc(short(selected))+' 新建本地分支，当前分支和工作区保持不变。</p>'+field('recoveryName','分支名称','recovery/'+short(selected)),'jr-confirm','预览恢复命令')
      case 'confirm':return mutate('tool',{tool:'recover',id:selected,name:$('recoveryName').value.trim()},'已创建恢复分支')
      case 'remove':
        selected=data.points[el.closest('[data-point]').dataset.point]
        return dialog('删除恢复点？','<p class="warning">删除后，未由其他引用保留的提交可能被 Git 清理。不会删除现有分支。</p><code>'+esc(selected.reference)+'</code>','jr-delete','预览删除')
      case 'delete':return mutate('removePoint',{id:selected.id,name:selected.reference,confirmation:selected.reference},'已删除恢复点')
    }
  }
  return {show,run}
}
