const $ = s => document.querySelector(s)
const app = $('#app'), modal = $('#modal')
const esc = value => String(value ?? '').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;')
const ico = (name,size=17) => `<svg class="icon" width="${size}" height="${size}" aria-hidden="true"><use href="/icons.svg#${name}"/></svg>`
const button = (act,icon,title,cls='',label='') => `<button type="button" class="${cls}" title="${esc(title)}" aria-label="${esc(title)}" data-act="${act}">${icon?ico(icon):''}${label}</button>`
const empty = (title,icon='inbox') => `<div class="empty">${ico(icon,30)}${esc(title)}</div>`
const colors = ['#079e7c','#8961ed','#4385ee','#ee9252','#dc5995','#199db6']
const state = { view:'history', filter:'', limit:150, query:'', selected:'', staged:false, file:'', expanded:false }
let repo, demo, windows, listing=[], raw='', seq=0, busy=false, timer, draft=''
let split=localStorage.split==='true'
let theme=localStorage.theme || 'light'
document.documentElement.dataset.theme=theme
const recent = () => JSON.parse(localStorage.recent || '[]')
const branchName = () => repo.branch || repo.head.slice(0,7) || '未创建分支'
const entries = () => state.view==='stash' ? repo.stashes : repo.history
const selected = () => entries().find(c=>c.id===state.selected)
const stageable = () => repo.files.filter(f=>f.y!==' ')
const staged = () => repo.files.filter(f=>![' ','?'].includes(f.x))

function toast(msg) {
  clearTimeout(timer)
  $('#toast').textContent=msg
  $('#toast').hidden=false
  timer=setTimeout(()=>$('#toast').hidden=true,3600)
}
async function api(op, data={}) {
  const result=await window.gitloom.request({cwd:repo?.cwd,op,...data})
  if (result.error) throw Object.assign(Error(result.error),{diagnostic:result.diagnostic})
  return result.data
}
function age(t) {
  const m = Math.floor((Date.now()/1000-t)/60)
  if(m<1) return '刚刚'
  if(m<60) return m+' 分钟前'
  if(m<1440) return Math.floor(m/60)+' 小时前'
  if(m<10080) return Math.floor(m/1440)+' 天前'
  return new Date(t*1000).toLocaleDateString('zh-CN')
}
function avatar(name='Git') {
  const i=[...name].reduce((n,c)=>n+c.codePointAt(0),0)%6
  const color=['#f4c58d','#a2d6ef','#c9b9fb','#f2b6be','#a1dcc6','#ffdaa4'][i]
  const hair=['#433332','#53382a','#2b2d40','#764436','#263a46','#473430'][i]
  const long=/Mia|Luna/.test(name)
  return `<svg class="avatar" viewBox="0 0 32 32" aria-hidden="true"><circle cx="16" cy="16" r="16" fill="${color}"/>
  <path fill="${hair}" d="${long?'M5 26V14Q6 3 16 3T27 15L28 25Z':'M7 17Q3 6 12 6L10 3Q29 2 25 18Z'}"/>
  <path d="M5 28Q16 16 27 28Q16 36 5 28" fill="${i%2?'#366496':'#28645e'}"/>
  <rect x="8" y="7" width="16" height="17" rx="8" fill="#ffddb9"/>
  <path d="M7 15V9L13 5H21L25 9V15L19 9Q17 13 7 15" fill="${hair}"/>
  <path d="M13 16v1m6-1v1" stroke="#232a34" stroke-width="1.5" stroke-linecap="round"/>
  <path d="M14 20q2 2 4 0" fill="none" stroke="#b05e49"/></svg>`
}

// Keep each pending parent in a lane until it is reached. Route joins at the child.
function graph(history) {
  const lanes=[], chart=new Map()
  let width=1
  const x=i=>24+20*i
  for (const c of history) {
    let col=lanes.indexOf(c.id)
    const before=lanes.slice()
    const slot=()=>lanes.includes(null)?lanes.indexOf(null):lanes.length
    if(col<0) col=slot()
    lanes[col]=null
    let svg=''
    function line(a,y,b,z,color) {
      svg+=`<path d="M${x(a)} ${y} C${x(a)} ${(y+z)/2} ${x(b)} ${(y+z)/2} ${x(b)} ${z}" fill="none" stroke="${colors[color%6]}" stroke-width="2.3"/>`
    }
    before.forEach((id,i)=>{if(id) line(i,0,i,col===i?21:42,i)})
    c.parents.forEach((id,n)=>{
      let target=lanes.indexOf(id)
      if(target<0) {
        target=n?slot():col
        lanes[target]=id
      }
      line(col,21,target,42,n?target:col)
    })
    width=Math.max(width,lanes.length)
    const color=colors[col%6]
    if(c.id===repo.head) svg+=`<circle cx="${x(col)}" cy="21" r="10" fill="${color}" opacity=".17"/>`
    svg+=`<circle cx="${x(col)}" cy="21" r="5.3" fill="${color}" stroke="var(--surface)" stroke-width="1.6"/>`
    if(c.parents.length>1) svg+=`<circle cx="${x(col)}" cy="21" r="2" fill="var(--surface)"/>`
    chart.set(c.id,{color,svg})
  }
  return {chart, width:Math.min(205,Math.max(104,width*20+29))}
}
function sidebar() {
  const nav=(view,icon,label,count)=>button(view,icon,label,'nav '+(state.view===view?'active':''),label+(count?`<small>${count}</small>`:''))
  function group(kind,label,icon) {
    const rows = repo.refs.map((r,i)=>({ ...r,i })).filter(r=>r.kind===kind)
    if(kind==='heads') rows.sort((a,b)=>Number(b.name===repo.branch)-Number(a.name===repo.branch))
    return `<section><div class="group"><button data-act="fold" data-kind="${kind}">${ico(localStorage[kind]?'chevron-right':'chevron-down',14)}${label}</button>${kind==='heads'?button('create','plus','新建分支'):''}</div>
    ${localStorage[kind]?'':rows.map(r=>{
      const active=kind==='heads'&&r.name===repo.branch
      return `<button class="ref ${active?'current':''}" data-act="ref" data-i="${r.i}" title="${esc(r.name)}">${ico(icon,16)}<span>${esc(r.name)}</span>${active?ico('check',15):''}</button>`
    }).join('') || '<p class="muted">暂无</p>'}</section>`
  }
  return `<div class="brand"><img src="/logo.svg" width="32">GitLoom${button('sidebar','panel-left','收起侧栏')}</div>
    <nav>${nav('work','layers','工作区',repo.files.length)}${nav('history','history','提交历史')}${nav('stash','archive','贮藏区',repo.stashes.length)}
    ${group('heads','本地分支','git-branch')}${group('remotes','远程分支','cloud')}${group('tags','标签','tag')}</nav>
    <div class="scenery"></div>
    <div class="tools">${button('identity','settings','仓库设置','settings','仓库设置')}${button('logs','file-text','错误日志','','日志')}</div>`
}
function toolbar() {
  const sync=(action,icon,title,desc,count=0)=>button(action,icon,title+' · '+desc,action==='push'?'push':'',`<span>${title}${count?' '+count:''}</span>`)
  return `${button('sidebar','panel-left','展开侧栏','hamburger')}
    ${button('open','folder-git-2','打开仓库 · '+repo.cwd,'selector',`<strong>${esc(repo.name)}</strong>${ico('chevron-down',14)}`)}
    <i></i>${button('branches','git-branch','切换分支','selector branch',`<strong>${esc(branchName())}</strong>${ico('chevron-down',14)}`)}
    <div class="spacer"></div>
    ${sync('fetch','cloud-download','抓取','更新远程分支记录')}${sync('pull','arrow-down','拉取','接收远程更新',repo.counts[1])}${sync('push','arrow-up','推送','将提交发送到远程',repo.counts[0])}
    <i></i>${button('refresh','refresh-cw','刷新仓库')}${button('theme',theme==='dark'?'sun':'moon','切换主题')}`
}
function render() {
  const scroll=$('nav')?.scrollTop || 0
  document.title=repo.name+' · GitLoom'
  app.innerHTML=`<aside>${sidebar()}</aside><div class="shade" data-act="sidebar"></div>
  <main><header>${toolbar()}</header><article></article></main>
  <footer>${ico('git-branch',14)}${esc(branchName())}<i></i>${ico('circle-check',14)}${repo.files.length?repo.files.length+' 个文件有改动':'工作区干净'}<div class="spacer"></div>${demo===repo.cwd?'练习仓库':'本地仓库'}<i></i>${ico('user-round',14)}${esc(repo.user || '未设置身份')}</footer>`
  $('nav').scrollTop=scroll
  if(state.view==='work') work()
  else history()
}
function history() {
  const stash=state.view==='stash'
  $('article').className=state.expanded?'expanded':''
  $('article').innerHTML=`<div class="timeline">
  <div class="bar"><h1>${stash?'贮藏区':'提交历史'}</h1><div class="spacer"></div>
  <label class="search">${ico('search',16)}<input type="search" id="query" placeholder="${innerWidth<760?'搜索':stash?'搜索贮藏':'搜索提交、作者或哈希'}" value="${esc(state.query)}"></label>
  ${stash?'':`<label class="filter">${ico('git-branch',16)}<select aria-label="筛选分支" id="filter"><option value="">所有分支</option>${repo.refs.map(r=>`<option value="${esc(r.ref)}" ${state.filter===r.ref?'selected':''}>${esc(r.name)}</option>`).join('')}</select>${ico('chevron-down',14)}</label>`}</div>
  <div id="rows"></div></div><div id="details"></div>`
  drawRows()
}
function drawRows() {
  const q=state.query.toLowerCase(), stash=state.view==='stash'
  const rows=entries().filter(c=>[c.title,c.author,c.id].join(' ').toLowerCase().includes(q))
  const {chart,width}=graph(stash?[]:repo.history)
  $('#rows').style.setProperty('--lanes', (q||stash?52:width)+'px')
  if(!rows.some(c=>c.id===state.selected)) state.selected=rows[0]?.id || ''
  $('#rows').innerHTML=`<div class="tr th"><span>图谱</span><span>${stash?'贮藏说明':'提交信息'}</span><span>作者</span><span>提交时间</span><span>哈希</span></div>`+
  rows.map(c=>{
    const g=chart.get(c.id)
    const refs=repo.refs.filter(r=>r.id===c.id)
    const badges=refs.filter(r=>r.kind!=='remotes'||!refs.some(other=>other.upstream===r.name)).map(r=>{
      const tag=r.kind==='tags',color=tag?'#c08016':g?.color
      return `<span class="badge" style="--badge:${color}">${ico(tag?'tag':r.kind==='remotes'?'cloud':'git-branch',13)}${esc(r.name)}</span>`
    }).join('')
    return `<button class="tr row ${state.selected===c.id?'selected':''}" data-act="select" data-id="${c.id}">
    <span class="graph">${q||stash?ico(stash?'archive':'git-commit-horizontal'):`<svg width="${width}" height="42">${g.svg}</svg>`}</span>
    <span class="title" title="${esc(c.title)}">${badges}<span>${esc(c.title)}</span></span>
    <span class="author">${c.author?avatar(c.author):''}<span>${esc(c.author || '本地')}</span></span>
    <time title="${new Date(c.time*1000).toLocaleString()}">${age(c.time)}</time><code>${c.id.slice(0,7)}</code></button>`
  }).join('')+(!rows.length?empty(q?'没有匹配的记录':stash?'暂无贮藏':'暂无提交'):'')+
  (!stash&&repo.history.length===state.limit&&state.limit<3000?button('more','chevron-down','加载更多','more','加载更多'):'')
  details()
}
async function details() {
  const token=++seq
  const c=selected()
  if(!c) { $('#details').innerHTML='';return }
  $('#details').innerHTML=`<div id="files"><div class="summary"><strong title="${esc(c.title)}">${esc(c.title)}</strong>
  <div>${c.author?avatar(c.author):''}${esc(c.author)} <code>${c.id.slice(0,7)}</code>${button('copy','copy','复制完整哈希')}${state.view==='stash'?button('apply','undo-2','恢复贮藏','','恢复'):''}</div></div>
  <div id="list"></div></div><div id="diff"></div>`
  try {
    const files=await api('files',{id:c.id})
    if(c.extra) {
      const extra=await api('files',{id:c.extra})
      files.push(...extra.map(f=>({...f,source:c.extra})))
    }
    if(token!==seq) return
    listing=files
    state.file=listing[0]?.name || ''
    fileList()
    preview()
  } catch(e) { if(token===seq) showError(e) }
}
function fileRow(f, stagedFile=false, depth=0) {
  const work=state.view==='work'
  const status=f.conflict?'U':(work&&!stagedFile?f.y:f.x).replace('?','A')
  const active=f.name===state.file&&(!work||stagedFile===state.staged)
  return `<div class="file ${active?'picked':''}" style="--depth:${Math.min(depth,8)}" data-name="${esc(f.name)}" data-staged="${stagedFile}">
    <button title="${esc(f.name)}" data-act="file">${ico('file-code-2',16)}<span>${esc(work?f.name.split('/').pop():f.name)}</span><b class="s${status}">${status}</b></button>
    ${work&&!f.conflict?button(stagedFile?'unstage':'stage',stagedFile?'minus':'plus',stagedFile?'取消暂存':'加入本次提交'):''}</div>`
}
function fileList() {
  $('#list').innerHTML=`<h3>变更文件 <small>${listing.length}</small></h3>`+listing.map(f=>fileRow(f)).join('')
}
const foldedFolders=new Set()
function workTree(files,ready) {
  const group=ready?'unstageGroup':'stageGroup'
  const icon=ready?'minus':'plus'
  const label=ready?'全部取消暂存':'全部暂存'
  const makeDir=()=>({dirs:new Map(),files:[],count:0})
  const root=makeDir()
  for(const f of files) {
    let parent=root
    for(const part of f.name.split('/').slice(0,-1)) {
      if(!parent.dirs.has(part))parent.dirs.set(part,makeDir())
      parent=parent.dirs.get(part)
      parent.count++
    }
    parent.files.push(f)
  }
  function rows(node,prefix,depth) {
    let html=''
    for(const [part,dir] of node.dirs) {
      const path=prefix+part, key=group+':'+path
      const folded=foldedFolders.has(key)
      html+=`<div class="file folder" data-name="${esc(path)}" style="--depth:${Math.min(depth,8)}">
        <button data-act="foldFolder" data-key="${esc(key)}" aria-expanded="${!folded}" title="${esc(path)}">
          ${ico(folded?'chevron-right':'chevron-down',14)}${ico('folder',16)}<span>${esc(part)}</span><small>${dir.count}</small>
        </button>
        ${button(group,icon,(ready?'取消暂存文件夹：':'暂存文件夹：')+path)}
      </div>`
      if(!folded)html+=rows(dir,path+'/',depth+1)
    }
    return html+node.files.map(f=>fileRow(f,ready,depth)).join('')
  }
  return `<h3 data-name=".">${ready?'已暂存 · 本次提交':'未暂存'} <small>${files.length}</small>
    ${files.length?button(group,icon,label,'bulk',label):''}</h3>`+rows(root,'',0)
}
function work() {
  const ready=staged(), pending=stageable()
  if(!(state.staged?ready:pending).some(f=>f.name===state.file)) {
    state.staged=!pending.length
    state.file=(pending[0]||ready[0])?.name || ''
  }
  $('article').className='working '+(state.expanded?'expanded':'')
  $('article').innerHTML=`<div id="files">
  <div class="bar"><h1>工作区</h1><div class="spacer"></div>${button('put','archive','贮藏当前改动','','贮藏')}</div>
  <div id="list">${workTree(pending,false)}${workTree(ready,true)}</div>
  <div class="commit"><textarea placeholder="描述这次改动…" id="draft">${esc(draft)}</textarea>
  <button class="primary" data-act="commit" ${ready.length?'':'disabled'}>${ico('git-commit-horizontal')}提交到 ${esc(branchName())}</button></div></div>
  <div id="diff"></div>`
  preview()
}
function highlight(code) {
  return code.split(/('[^']*'|"[^"]*"|\b(?:const|function|let|return|import|export|from|default|class|if|async|await|def|true|false)\b)/g)
    .map((t,i)=>i%2?`<em class="${/^['"]/.test(t)?'string':'keyword'}">${esc(t)}</em>`:esc(t)).join('')
}
function diffRows() {
  let old=0, next=0
  const lines=raw.split('\n').map(line=>{
    const range=line.match(/^@@ -(\d+).*?\+(\d+)/)
    if(range) { old=+range[1];next=+range[2];return {type:'hunk',code:esc(line)} }
    if(!line || line.startsWith('\\')) return null
    const type=line[0]==='+'?'add':line[0]==='-'?'del':'same'
    return {type,old:type==='add'?'':old++,next:type==='del'?'':next++,code:highlight(line.slice(1)),sign:line[0]}
  }).filter(Boolean)
  const renderLine=(l,side='')=>!l?'<div class="blank"></div>':l.type==='hunk'?`<div class="hunk">${l.code}</div>`:
    `<div class="line ${l.type}">${side!=='right'?'<b>'+l.old+'</b>':''}${side!=='left'?'<b>'+l.next+'</b>':''}<b>${l.sign}</b><span>${l.code}</span></div>`
  if(!split) return lines.map(l=>renderLine(l)).join('')
  let html=''
  for(let i=0;i<lines.length;) {
    const left=[],right=[]
    while(lines[i]?.type==='del') left.push(lines[i++])
    while(lines[i]?.type==='add') right.push(lines[i++])
    if(!left.length&&!right.length) {left.push(lines[i]);right.push(lines[i++])}
    for(let k=0;k<Math.max(left.length,right.length);k++)
      html+=renderLine(left[k],'left')+renderLine(right[k],'right')
  }
  return html
}
function showDiff() {
  const added=raw.match(/^\+/gm)?.length||0, removed=raw.match(/^-/gm)?.length||0
  const noCode=!raw?'没有文本差异':raw.startsWith('Binary files')?'二进制文件':null
  $('#diff').innerHTML=`<div class="diffbar">${ico('file-code-2',16)}<strong title="${esc(state.file)}">${esc(state.file.split('/').pop())}</strong>
  <span class="pos">+${added}</span><span class="neg">−${removed}</span><div class="spacer"></div>
  <div class="seg">${button('unified','align-justify','统一视图',split?'':'on')}${button('split','columns-2','左右对比',split?'on':'')}</div>
  ${button('expand',state.expanded?'minimize-2':'maximize-2',state.expanded?'还原':'放大差异')}</div>
  ${noCode?empty(noCode,'file-text'):`<div class="code"><div class="${split?'pair':''}">${diffRows()}</div></div>`}`
}
async function preview() {
  const token=++seq
  const id=state.view==='work'?'':listing.find(f=>f.name===state.file)?.source || state.selected
  if(!state.file) { $('#diff').innerHTML=empty(id?'本次提交没有文件变更':'工作区干净','circle-check');return }
  $('#diff').innerHTML=''
  try {
    const result=await api('diff',{id,name:state.file,staged:state.staged})
    if(token!==seq)return
    raw=result
    showDiff()
  } catch(e) {
    if(token!==seq)return
    $('#diff').innerHTML=empty(e.message,'circle-alert')
    if(e.diagnostic)showError(e)
  }
}

function dialog(title,body,action,label) {
  modal.innerHTML=`<form><div class="modalhead"><h2>${esc(title)}</h2>${button('close','x','关闭')}</div>
    ${body}<p class="error" hidden></p>
    ${action?`<div class="actions">${button('close','','取消','','取消')}<button class="primary" data-act="${action}">${label}</button></div>`:''}</form>`
  if(!modal.open)modal.showModal()
  modal.querySelector('input')?.focus()
}
const field=(key,title,value='',placeholder='')=>`<label class="field">${title}<input id="${key}" value="${esc(value)}" placeholder="${esc(placeholder)}" autocomplete="off"></label>`
function openDialog() {
  dialog('打开本地仓库',`<p>仅打开你信任的项目。提交和切换分支时可能执行仓库中的 Git 钩子。</p>
    ${field('path','项目文件夹','','文件夹绝对路径')}
    <div class="options">${windows?button('browse','folder-open','浏览文件夹','','浏览文件夹'):''}${button('init','folder-plus','初始化新仓库','','初始化仓库')}</div>
    <h3>最近打开</h3>${recent().map((dir,i)=>`<button type="button" class="option" data-act="recent" data-i="${i}">${ico('folder-git-2')}<span>${esc(dir)}</span></button>`).join('')}
    ${button('demo','layers','打开练习仓库','option','练习仓库')}`,'choose','打开')
}
const diagnostic=$('#diagnostic')
let records=[],report=''
function showLogs(entries,index=0) {
  records=entries
  const record=entries[index]
  const date=r=>new Date(r.time).toLocaleString('zh-CN',{hour12:false})
  let body=empty('暂无错误记录','circle-check')
  if(record) {
    const {title,operation,command,code,steps,detail}=record
    const meta=[date(record),command?'git '+command:'系统操作','错误码 '+code].join(' · ')
    report=[operation+'：'+title,meta,detail,...steps].join('\n')
    body=`<h2>${ico('circle-alert',21)}${esc(operation)}：${esc(title)}</h2>
      <p>${esc(meta)}</p>
      <h3>处理建议</h3>
      <ol>${steps.map(s=>'<li>'+esc(s)+'</li>').join('')}</ol>
      <details open><summary>错误详情</summary><pre>${esc(detail)}</pre></details>
      <p>${record.unsaved?'无法写入本地日志，请检查 Data 目录权限。':'日志仅保存在本机。分享前请检查路径及敏感信息。'}</p>`
  }
  diagnostic.innerHTML=`<div class="log-body">
    <div class="modalhead"><strong id="diagnostic-title">错误日志</strong>${button('closeLog','x','关闭日志')}</div>
    ${entries.length>1?`<label class="field">最近记录<select id="log-index">${entries.map((r,i)=>`<option value="${i}" ${i===index?'selected':''}>${esc(date(r)+' · '+r.operation+' · '+r.title)}</option>`).join('')}</select></label>`:''}
    ${body}<div class="actions">${button('logFolder','folder-open','打开日志目录','','打开日志目录')}
    <div class="spacer"></div>${record?button('copyLog','copy','复制诊断信息','primary','复制诊断'):''}</div>
    <p id="log-feedback" role="status"></p></div>`
  if(!diagnostic.open)diagnostic.showModal()
}
function showError(e) {
  if(diagnostic.open){$('#log-feedback').textContent=e.message;return}
  if(e.diagnostic)return showLogs([e.diagnostic])
  const reason=e.message || '操作失败'
  if(modal.open) {
    $('.error').textContent=reason
    $('.error').hidden=false
  } else dialog('未能完成操作',`<p>${esc(reason)}</p>`)
}
function reset() {
  ++seq
  Object.assign(state,{selected:'',file:'',filter:'',query:'',limit:150,expanded:false})
  app.classList.remove('drawer')
}
async function open(cwd, op='open') {
  const result=await api(op,{cwd})
  foldedFolders.clear()
  repo=result
  windows=result.windows
  if(op==='demo') demo=repo.cwd
  else localStorage.recent=JSON.stringify([repo.cwd,...recent().filter(r=>r!==repo.cwd)].slice(0,5))
  draft=''
  reset()
  state.view=repo.history.length?'history':'work'
  modal.close()
  render()
}
async function refresh() {
  const top=$('#rows')?.scrollTop || 0
  const fileTop=$('.working #list')?.scrollTop || 0
  repo=await api('state',{limit:state.limit,filter:state.filter})
  render()
  if($('#rows'))$('#rows').scrollTop=top
  if($('.working #list'))$('#list').scrollTop=fileTop
}
async function mutate(action, data={},message='操作完成') {
  await api('change',{action,head:repo.head,branch:repo.branch,index:repo.index,...data})
  modal.close()
  if(['deleteBranch','forceDeleteBranch'].includes(action) && state.filter==='refs/heads/'+data.name) reset()
  if(['commit','create','switch','merge','pull'].includes(action)) {
    reset()
    state.view='history'
    if(action==='commit') draft=''
  }
  if(action==='apply'||action==='stash') { reset();state.view='work' }
  await refresh()
  toast(message)
}
let target, syncAction, gitInfo

function setupGit(info) {
  gitInfo=info
  const ready=info?.supported
  const title=ready?'已检测到 Git':info?'需要更新 Git':'未检测到 Git'
  app.innerHTML=`<div class="setup"><div class="setup-inner">
    <div class="brand"><img src="/logo.svg" width="36">GitLoom</div>
    <h1>${title}</h1>
    ${ready?'':'<p>请安装 Git for Windows 2.28 或更高版本，安装完成后重新检测。</p>'}
    ${info?`<div class="git-info">${ico(ready?'circle-check':'circle-alert',22)}
      <div><strong>Git ${esc(info.version)}</strong><code>${esc(info.file)}</code></div></div>`:''}
    <div class="setup-buttons">
      ${button('chooseGit','folder-open','手动选择可信的 git.exe','','选择 git.exe')}
      ${button('detectGit','refresh-cw','重新检测','','重新检测')}
      <div class="spacer"></div>
      ${ready?button('useGit','arrow-right','使用此 Git','primary','使用此 Git'):
        button('installGit','cloud-download','打开 Git 官方下载页面','primary','前往官网下载')}
    </div></div></div>`
}

async function enterGit() {
  await api('useGit')
  app.innerHTML='<div class="loading"><img src="/logo.svg" width="44">GitLoom<span>正在打开练习仓库…</span></div>'
  try { await open('','demo') }
  catch(e) { setupGit(gitInfo);throw e }
}

async function act(action,el) {
  const index=Number(el.dataset.i)
  const row=el.closest('.file')
  const val=key=>$('#'+key).value.trim()
  switch(action) {
    case 'logs':return showLogs(await api('logs'))
    case 'closeLog':return diagnostic.close()
    case 'copyLog':
      await api('copyLog',{text:report})
      $('#log-feedback').textContent='已复制诊断信息'
      break
    case 'logFolder':return api('logFolder')
    case 'detectGit': return setupGit((await api('detectGit')).info)
    case 'installGit': return api('installGit')
    case 'chooseGit': {
      const info=await api('chooseGit')
      if(!info)return
      if(!repo)return setupGit(info)
      if(!info.supported)throw Error('请选择 Git 2.28 或更高版本。')
      await api('useGit')
      gitInfo=info
      $('#current-git').textContent=info.file
      return
    }
    case 'useGit': return enterGit()
    case 'close': modal.close();break
    case 'sidebar': app.classList.toggle(innerWidth<=900?'drawer':'collapse');break
    case 'theme':
      theme=theme==='light'?'dark':'light'
      document.documentElement.dataset.theme=localStorage.theme=theme
      $('header').innerHTML=toolbar()
      break
    case 'open': openDialog();break
    case 'browse': {
      const path=await api('browse')
      if(path&&$('#path'))$('#path').value=path
      break
    }
    case 'demo': return open('','demo')
    case 'recent': return open(recent()[index])
    case 'choose': return open(val('path'))
    case 'init':
      target=val('path')
      if(!target) throw Error('请先选择一个已存在的文件夹。')
      dialog('初始化 Git 仓库',`<p>将在 ${esc(target)} 创建 .git 目录。已有文件不会自动提交。</p>`,'initialize','初始化')
      break
    case 'initialize': return open(target,'init')
    case 'identity':
      dialog('仓库设置',`<p>${esc(repo.cwd)}</p>${field('name','提交者姓名',repo.user)}${field('email','提交者邮箱',repo.email)}<p>仅在当前仓库中使用此身份。</p>
        <h3>GitLoom 使用的 Git</h3><p id="current-git">${esc(gitInfo.file)}</p>
        ${button('chooseGit','folder-open','更换所有仓库使用的 Git','','更换 git.exe')}`,'save','保存')
      break
    case 'save':return mutate('identity',{name:val('name'),email:val('email')},'提交身份已更新')
    case 'refresh': await refresh();toast('仓库已刷新');break
    case 'history':case 'stash':case 'work':
      reset();state.view=action;await refresh();break
    case 'fold': {
      const k=el.dataset.kind
      localStorage[k]=localStorage[k]?'':'1'
      $('aside').innerHTML=sidebar()
      break
    }
    case 'branches':
      dialog('切换分支',repo.refs.map((r,i)=>r.kind==='heads'?`<button type="button" class="option" data-act="ref" data-i="${i}">${ico('git-branch')}${esc(r.name)}${r.name===repo.branch?ico('check'):''}</button>`:'').join('')+button('create','plus','新建分支','option','新建分支'))
      break
    case 'ref': {
      const r=repo.refs[index]
      if(r.kind!=='heads'||r.name===repo.branch) {
        reset();state.view='history';state.filter=r.ref
        modal.close()
        return refresh()
      }
      target=r.name
      dialog(r.name,`<p>当前分支：${esc(branchName())}</p>${button('filterBy','history','仅查看历史','option','仅查看历史')}${button('switch','git-branch','切换到该分支','option','切换到该分支')}${button('merging','git-merge','快进合并','option','合并到当前分支…')}
        ${button('askDeleteBranch','trash-2','删除本地分支','option danger','删除本地分支…')}`)
      break
    }
    case 'askDeleteBranch': {
      const ref=repo.refs.find(r=>r.kind==='heads'&&r.name===target)
      dialog('删除本地分支？',`<p>分支：<strong>${esc(target)}</strong> · <code>${ref.id.slice(0,7)}</code></p>
        <p>普通删除仅适用于已合入 ${esc(branchName())} 的分支，不会删除远程分支。</p>
        ${button('askForceDelete','trash-2','强制删除本地分支','option danger','强制删除…')}`,'deleteBranch','普通删除')
      modal.querySelector('.primary').dataset.id=ref.id
      modal.querySelector('.actions [data-act=close]').focus()
      break
    }
    case 'deleteBranch': return mutate('deleteBranch',{name:target,id:el.dataset.id},'已删除本地分支 '+target)
    case 'askForceDelete': {
      const previous=modal.querySelector('[data-act=deleteBranch]')
      const id=previous.dataset.id
      const count=await api('change',{action:'previewDelete',name:target,id,head:repo.head,branch:repo.branch})
      if(!modal.open || !previous.isConnected)return
      dialog('强制删除本地分支？',`<p>分支：<strong>${esc(target)}</strong></p>
        <p>有 <strong>${count}</strong> 个提交未合入 ${esc(repo.branch)}。</p>
        <p class="warning">强制删除会跳过合并检查。若没有其他分支或标签保留这些提交，它们可能丢失。</p>
        <p>不会删除远程分支。</p>
        ${field('deleteHash','输入提交哈希 <code>'+id.slice(0,7)+'</code> 确认')}`,'forceDeleteBranch','强制删除')
      const confirm=modal.querySelector('.primary')
      confirm.disabled=true
      confirm.dataset.id=id
      $('#deleteHash').addEventListener('input',()=>{confirm.disabled=val('deleteHash')!==id.slice(0,7)})
      break
    }
    case 'forceDeleteBranch':
      return mutate('forceDeleteBranch',{name:target,id:el.dataset.id,confirmation:val('deleteHash')},'已强制删除本地分支 '+target)
    case 'filterBy':
      reset();state.view='history';state.filter='refs/heads/'+target
      modal.close()
      return refresh()
    case 'create':
      dialog('新建分支',`<p>基于 ${esc(branchName())} 创建并切换，保留未提交的改动。</p>${field('name','分支名称','','feature/new-page')}`,'new','创建并切换')
      break
    case 'new': return mutate('create',{name:val('name')},'已创建并切换分支')
    case 'switch': return mutate('switch',{name:target},'已切换分支')
    case 'merging':
      dialog('快进合并',`<p>将 ${esc(target)} 合并到 ${esc(repo.branch)}。若双方都有新提交，此操作会停止。</p>`,'merge','合并')
      break
    case 'merge': return mutate('merge',{name:target},'已完成快进合并')
    case 'file':
      state.file=row.dataset.name
      state.staged=row.dataset.staged==='true'
      $('.picked')?.classList.remove('picked')
      row.classList.add('picked')
      return preview()
    case 'foldFolder': {
      const key=el.dataset.key
      if(foldedFolders.has(key))foldedFolders.delete(key)
      else foldedFolders.add(key)
      const list=$('#list'), top=list.scrollTop
      list.innerHTML=workTree(stageable(),false)+workTree(staged(),true)
      list.scrollTop=top
      return
    }
    case 'stageGroup':case 'unstageGroup':
      return mutate(action,{name:el.closest('[data-name]').dataset.name},action==='stageGroup'?'已批量暂存':'已取消暂存，文件内容不变')
    case 'stage':case 'unstage': return mutate(action,{name:row.dataset.name},action==='stage'?'已加入本次提交':'已取消暂存，文件内容不变')
    case 'commit':
      if(!draft.trim())throw Error('请先填写提交说明。')
      if(!repo.email||!repo.user) return act('identity',el)
      dialog('确认本地提交',`<p>分支：${esc(branchName())} · ${esc(repo.user)}</p><p>${esc(draft)}</p>${staged().map(f=>'<p>'+esc(f.name)+'</p>').join('')}`,'confirmCommit','提交 '+staged().length+' 个文件')
      break
    case 'confirmCommit':return mutate('commit',{message:draft},'本地提交已完成')
    case 'put':
      if(!repo.files.length||!repo.head)throw Error('创建首次提交后，有未提交改动时才能贮藏。')
      dialog('贮藏改动',`<p>暂时收起当前改动，包括未跟踪文件，工作区回到上次提交的状态。</p>${field('message','备注（可选）')}`,'saveStash','确认贮藏')
      break
    case 'saveStash':return mutate('stash',{message:val('message')},'已贮藏改动')
    case 'apply':dialog('恢复贮藏','<p>将改动应用到当前工作区，并保留贮藏副本。不同分支可能产生冲突。</p>','restore','确认恢复');break
    case 'restore':return mutate('apply',{id:state.selected},'已恢复改动')
    case 'fetch':case 'pull':case 'push': {
      if(!repo.remotes.length)throw Error('当前仓库尚未关联远程地址。')
      syncAction=action
      const [label,explain]={fetch:['抓取','仅更新远程分支记录，不修改工作区。'],pull:['拉取','从远程同名分支快进更新本地文件。'],push:['推送','把本地提交发送到远程同名分支，并设置上游关联。']}[action]
      dialog(label,`<p>${explain}</p><p>当前分支：${esc(branchName())}</p><label class="field">远程仓库<select id="remote">${repo.remotes.map(r=>'<option>'+esc(r)+'</option>').join('')}</select></label>`,'sync','确认'+label)
      break
    }
    case 'sync':return mutate(syncAction,{remote:val('remote')},'同步操作完成')
    case 'select':
      state.selected=el.dataset.id
      $('.row.selected')?.classList.remove('selected')
      el.classList.add('selected')
      return details()
    case 'copy':await api('copy',{id:state.selected});toast('完整哈希已复制');break
    case 'expand':
      state.expanded=!state.expanded
      $('article').classList.toggle('expanded')
      showDiff();break
    case 'split':case 'unified':split=action==='split';localStorage.split=split;showDiff();break
    case 'more':state.limit+=150;return refresh()
  }
}
async function run(fn) {
  if(busy){toast('正在执行 Git 操作，请稍候');return}
  busy=true
  const t=setTimeout(()=>document.body.classList.add('busy'),180)
  try { await fn() } catch(e) { showError(e) }
  finally {busy=false;clearTimeout(t);document.body.classList.remove('busy')}
}
document.addEventListener('click',e=>{
  const el=e.target.closest('[data-act]')
  if(!el)return
  e.preventDefault()
  run(()=>act(el.dataset.act,el))
})
modal.addEventListener('submit',e=>{e.preventDefault();modal.querySelector('.primary')?.click()})
document.addEventListener('input',e=>{
  if(e.target.id==='query'){state.query=e.target.value;drawRows()}
  if(e.target.id==='draft')draft=e.target.value
})
document.addEventListener('change',e=>{
  if(e.target.id==='log-index')showLogs(records,Number(e.target.value))
  if(e.target.id==='filter')run(async()=>{
    reset();state.filter=e.target.value;await refresh()
  })
})
document.addEventListener('keydown',e=>{
  if(modal.open || diagnostic.open || busy || !repo)return
  if(e.ctrlKey && e.key.toLowerCase()==='o') { e.preventDefault();openDialog() }
  if(e.key==='F5') { e.preventDefault();run(refresh) }
})
run(async()=>{
  try {
    const {info,remembered}=await api('detectGit')
    gitInfo=info
    if(remembered) return enterGit()
    setupGit(info)
  } catch(e) { setupGit(null);throw e }
})
