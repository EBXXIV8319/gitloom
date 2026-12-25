import {openMap} from './map.js'
import {createTerminal} from './terminal.js'
import {showReference} from './guide.js'
import {createBranches} from './branches.js'
import {createActions} from './actions.js'
import {createAccounts} from './accounts.js'
import {createIntegration} from './integration.js'
import {createCollaboration} from './collaboration.js'
import {preferences} from './preferences.js'
import {createJournal} from './journal.js'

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
const favorites=()=>JSON.parse(localStorage.favorites||'[]')
const tabs=[],drafts=new Map()
function workspaceTabs(){
  if(tabs.length<2)return ''
  return '<div class="repo-tabs" role="tablist">'+tabs.map((dir,i)=>
    '<div class="'+(dir===repo.cwd?'selected':'')+'"><button role="tab" aria-selected="'+(dir===repo.cwd)+'" data-act="tabRepo" data-i="'+i+'" title="'+esc(dir)+'">'+esc(dir.split(/[\\/]/).pop())+'</button>'+
    '<button title="关闭标签页" aria-label="关闭标签页" data-act="closeRepo" data-i="'+i+'">'+ico('x',14)+'</button></div>').join('')+'</div>'
}
function starred(){
  const saved=favorites()
  const groups=[...new Set(saved.map(v=>v.group))].sort()
  return button('favorite','tag',saved.some(v=>v.dir===repo.cwd)?'管理当前收藏':'收藏当前仓库','option',saved.some(v=>v.dir===repo.cwd)?'管理当前收藏':'收藏当前仓库')+
    groups.map(group=>'<h3>'+esc(group)+'</h3>'+saved.map((v,i)=>v.group!==group?'':'<button type="button" class="option" data-act="starred" data-i="'+i+'">'+ico('folder-git-2')+'<span>'+esc(v.dir)+'</span></button>').join('')).join('')
}
const branchName = () => repo.branch || repo.head.slice(0,7) || '未创建分支'
const entries = () => state.view==='stash' ? repo.stashes : state.search?.rows||repo.history
const entryKey = c => c.slot===undefined?c.id:c.slot+':'+c.id
const selected = () => entries().find(c=>entryKey(c)===state.selected)
const conflicts = () => repo.files.filter(f=>f.conflict)
const stageable = () => repo.files.filter(f=>!f.conflict&&f.y!==' ')
const staged = () => repo.files.filter(f=>!f.conflict&&![' ','?'].includes(f.x))
const operationLabel = () => ({merge:'合并',rebase:'变基','cherry-pick':'应用此提交',revert:'撤销提交'})[repo.operation]

function toast(msg) {
  clearTimeout(timer)
  $('#toast').textContent=msg
  $('#toast').hidden=false
  timer=setTimeout(()=>$('#toast').hidden=true,3600)
}
async function api(op, data={}) {
  const result=await window.__TAURI__.core.invoke('repository',{payload:{cwd:repo?.cwd,op,...data}})
  if (result.error) throw Object.assign(Error(window.localMessage(result.error)),{diagnostic:result.diagnostic})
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
const goneBadge=r=>r.gone?`<small class="gone" title="上游跟踪记录 ${esc(r.upstream)} 已不存在">远端已删除</small>`:''
function sidebar() {
  const nav=(view,icon,label,count)=>button(view,icon,label,'nav '+(state.view===view?'active':''),label+(count?`<small>${count}</small>`:''))
  function group(kind,label,icon) {
    const rows = repo.refs.map((r,i)=>({ ...r,i })).filter(r=>r.kind===kind)
    if(kind==='heads') rows.sort((a,b)=>Number(b.name===repo.branch)-Number(a.name===repo.branch))
    return `<section><div class="group"><button data-act="fold" data-kind="${kind}">${ico(localStorage[kind]?'chevron-right':'chevron-down',14)}${label}</button>${kind==='heads'?button('create','plus','新建分支'):''}</div>
    ${localStorage[kind]?'':rows.map(r=>{
      const active=kind==='heads'&&r.name===repo.branch
      return `<button class="ref ${active?'current':''}" data-act="ref" data-i="${r.i}" aria-haspopup="menu" title="${esc(r.name)}">${ico(icon,16)}<span>${esc(r.name)}</span>${goneBadge(r)}${active?ico('check',15):''}</button>`
    }).join('') || '<p class="muted">暂无</p>'}</section>`
  }
  return `<div class="brand"><img src="/logo.svg" width="32">GitLoom${button('sidebar','panel-left','收起侧栏')}</div>
    ${workspaceTabs()}
    <nav>${nav('work','layers','工作区',repo.files.length)}${nav('history','history','提交历史')}${nav('stash','archive','贮藏区',repo.stashes.length)}
    ${group('heads','本地分支','git-branch')}${group('remotes','远程分支','cloud')}${group('tags','标签','tag')}</nav>
    <div class="suite">${button('co-prs','git-pull-request','仓库协作','co-launch','仓库协作')}</div>
    <div class="scenery"></div>
    <div class="tools">${button('preferences','settings','设置','settings','设置')}${button('logs','history','操作历史与恢复','','历史')}</div>`
}
function toolbar() {
  const sync=(action,icon,title,desc,count=0)=>{
    const delta=action==='push'?'领先':'落后'
    const hint=count?' · '+delta+' '+repo.tracking+' '+count+' 个提交，基于本地跟踪记录。':''
    return button(action,icon,title+' · '+desc+hint,action==='push'?'push':'',`<span>${title}${count?' · '+delta+' '+count:''}</span>`)
  }
  return `${button('sidebar','panel-left','展开侧栏','hamburger')}
    ${button('open','folder-git-2','打开仓库 · '+repo.cwd,'selector',`<strong>${esc(repo.name)}</strong>${ico('chevron-down',14)}`)}
    <i></i>${button('branches','git-branch','切换分支','selector branch',`<strong>${esc(branchName())}</strong>${ico('chevron-down',14)}`)}
    <div class="spacer"></div>
    ${button('reference','book-open','Git 说明','','<span>Git 说明</span>')}${button('terminal','terminal','Git 终端','','<span>终端</span>')}<i></i>
    ${sync('fetch','cloud-download','抓取','更新远程分支记录')}${sync('pull','arrow-down','拉取','接收远程更新',repo.counts[1])}${sync('push','arrow-up','推送','将提交发送到远程',repo.counts[0])}
    <i></i>${button('refresh','refresh-cw','刷新仓库')}${button('theme',theme==='dark'?'sun':'moon','切换主题')}`
}
function render() {
  branches.hide()
  const scroll=$('nav')?.scrollTop || 0
  document.title=repo.name+' · GitLoom'
  app.innerHTML=`<aside>${sidebar()}</aside><div class="shade" data-act="sidebar"></div>
  <main><header>${toolbar()}</header><article></article></main>
  <footer>${ico('git-branch',14)}${esc(branchName())}<i></i>${ico('circle-check',14)}${repo.files.length?repo.files.length+' 个文件有改动':'工作区干净'}<div class="spacer"></div>${demo===repo.cwd?(!repo.localPractice?'练习环境已变化':'练习仓库 · 远端在本机'):'本地仓库'}<i></i>${ico('user-round',14)}${esc(repo.user || '未设置身份')}</footer>`
  $('nav').scrollTop=scroll
  if(state.view==='work') work()
  else history()
}
function history() {
  const stash=state.view==='stash'
  $('article').className=state.expanded?'expanded':''
  $('article').innerHTML=`<div class="timeline">
  <div class="bar ${stash?'stash-bar':''}"><h1>${stash?'贮藏区':'提交历史'}</h1>
  ${stash?`<div class="stash-tools">
    ${button('put','plus','收起当前改动','','新建')}
    ${button('apply','undo-2','恢复并保留贮藏','','恢复')}
    ${button('pop','arrow-down-to-line','恢复成功后移除贮藏','','恢复并移除')}
    ${button('stashBranch','git-branch','恢复到新分支','','新分支')}
    ${button('dropStash','trash-2','删除选中的贮藏','danger','删除')}
    ${button('clearStashes','archive','清空全部贮藏','danger','清空')}
  </div>`:`<div class="history-tools">${button('map','git-fork','提交图谱','','图谱')}${button('op-log','history','Reflog · 找回提交','','Reflog')}${button('op-newTag','tag','新建标签')}${button('op-amend','git-commit-horizontal','修改最近提交（Amend）')}${button('op-undo','undo-2','撤销最近提交并保留修改')}</div>`}<div class="spacer"></div>
  <label class="search">${ico('search',16)}<input type="search" id="query" placeholder="${innerWidth<760?'搜索':stash?'搜索贮藏':'搜索提交、作者或哈希'}" value="${esc(state.query)}"></label>
  ${stash?'':`<label class="filter">${ico('git-branch',16)}<select aria-label="筛选分支" id="filter"><option value="">所有分支</option>${repo.refs.map(r=>`<option value="${esc(r.ref)}" ${state.filter===r.ref?'selected':''}>${esc(r.name)}</option>`).join('')}</select>${ico('chevron-down',14)}</label>`}</div>
  <div id="rows"></div></div><div id="details"></div>`
  drawRows()
}
async function searchHistory(){
  const viewport=$('#rows')
  const job=state.search||{rows:[],offset:0,selected:state.selected,top:viewport.scrollTop}
  state.search=job
  job.pending=true
  drawRows()
  try{
    const limit=job.rows.length+100
    do{
      const page=await api('searchHistory',{text:state.query,filter:state.filter,offset:job.offset})
      if(state.search!==job)return
      job.rows.push(...page.rows)
      job.offset=page.next
      job.more=page.more
    }while(job.more&&job.rows.length<limit)
    job.pending=false
    drawRows()
  }catch(e){
    if(state.search===job){leaveSearch();showError(e)}
  }
}
function leaveSearch(){
  const job=state.search
  state.search=null
  if(job)state.selected=job.selected
  drawRows()
  if(job)$('#rows').scrollTop=job.top
}
function drawRows() {
  const q=state.query.toLowerCase(), stash=state.view==='stash'
  const pattern=q.trim()?new RegExp(state.query.replace(/[.*+?^${}()|[\]\\]/g,'\\$&'),'giu'):null
  const highlight=text=>{
    if(!pattern)return esc(text)
    let html='',start=0
    for(const match of text.matchAll(pattern)){
      html+=esc(text.slice(start,match.index))+'<mark>'+esc(match[0])+'</mark>'
      start=match.index+match[0].length
    }
    return html+esc(text.slice(start))
  }
  const search=state.search
  const rows=search?search.rows:entries().filter(c=>[c.title,c.author,c.id,stash?'stash@{'+c.slot+'}':''].join(' ').toLowerCase().includes(q))
  const {chart,width}=graph(stash?[]:repo.history)
  $('#rows').style.setProperty('--lanes', (q||stash?52:width)+'px')
  if(!rows.some(c=>entryKey(c)===state.selected)) state.selected=rows.length?entryKey(rows[0]):''
  if(stash)document.querySelectorAll('.stash-tools button').forEach(el=>{
    el.disabled=el.dataset.act==='put'?!repo.files.length||!repo.head:!rows.length
  })
  const viewport=$('#rows')
  const byId=new Map()
  for(const ref of repo.refs){
    if(!byId.has(ref.id))byId.set(ref.id,[])
    byId.get(ref.id).push(ref)
  }
  const header=`<div class="tr th"><span>${stash?'编号':q?'':'图谱'}</span><span>${stash?'贮藏说明':'提交信息'}</span><span>作者</span><span>${stash?'贮藏时间':'提交时间'}</span><span>哈希</span></div>`
  const marks=state.comparison?.revision===repo.revision&&!stash?state.comparison.labels:null
  const renderRow=c=>{
    const g=chart.get(c.id)
    const refs=byId.get(c.id)||[]
    const badges=refs.filter(r=>r.kind!=='remotes'||!refs.some(other=>other.upstream===r.name)).map(r=>{
      const tag=r.kind==='tags',color=tag?'#c08016':g?.color
      return `<span class="badge" style="--badge:${color}">${ico(tag?'tag':r.kind==='remotes'?'cloud':'git-branch',13)}${esc(r.name)}</span>`
    }).join('')
    return `<button class="tr row ${state.selected===entryKey(c)?'selected':''}" data-act="select" data-id="${entryKey(c)}" ${stash?`data-slot="${c.slot}" aria-haspopup="menu"`:''}>
    <span class="graph">${stash?`<code>stash@{${c.slot}}</code>`:q?ico('git-commit-horizontal'):`<svg width="${width}" height="42">${g.svg}</svg>`}</span>
    <span class="title" title="${esc(c.title)}">${!stash&&c.id===repo.head?'<span class="badge here">当前位置</span>':''}${marks?.has(c.id)?'<span class="badge here">'+esc(marks.get(c.id))+'</span>':''}${badges}<span>${highlight(c.title)}</span></span>
    <span class="author">${c.author?avatar(c.author):''}<span>${highlight(c.author || '本地')}</span></span>
    <time title="${new Date(c.time*1000).toLocaleString()}">${age(c.time)}</time><code>${highlight(c.id.slice(0,7))}</code></button>`
  }
  const searchBar=stash||!q.trim()?'':'<div class="search-scope">'+(search?
    (search.pending?'搜索中…':(state.filter?'所选分支':'全部历史')+' · '+rows.length+(search.more?'+':''))+button('leaveSearch','x',search.pending?'取消':'返回', '',search.pending?'取消':'返回'):
    '<strong>匹配 '+rows.length+'</strong> / 已加载 '+repo.history.length+button('searchHistory','search','搜索完整历史','','搜索完整历史'))+'</div>'
  const tail=(!rows.length&&!search?.pending?empty(q?(stash?'没有匹配的记录':search?(state.filter?'此分支无匹配':'全部历史无匹配'):'已加载范围内无匹配'):stash?'暂无贮藏':'暂无提交'):'')+
  (!stash&&(search?search.more&&!search.pending:repo.history.length===state.limit&&state.limit<3000)?button(search?'searchHistory':'more','chevron-down','加载更多','more','加载更多'):'')
  const paint=()=>{
    const first=Math.min(Math.max(0,rows.length-1),Math.max(0,Math.floor(viewport.scrollTop/42)-8))
    const last=Math.min(rows.length,first+Math.ceil(viewport.clientHeight/42)+17)
    const space=n=>'<div aria-hidden="true" style="height:'+n*42+'px"></div>'
    viewport.innerHTML=searchBar+header+space(first)+rows.slice(first,last).map(renderRow).join('')+space(rows.length-last)+tail
  }
  let scheduled=false
  viewport.onscroll=()=>{
    if(!scheduled)requestAnimationFrame(()=>{scheduled=false;if(viewport.isConnected)paint()})
    scheduled=true
  }
  paint()
  details()
}
function selectRow(row){
  state.selected=row.dataset.id
  $('.row.selected')?.classList.remove('selected')
  row.classList.add('selected')
  return details()
}
function stashMenu(row){
  selectRow(row)
  const c=selected()
  const item=(act,icon,label,cls='')=>button(act,icon,label,'option '+cls,label)
  return `<div class="menu-title">${ico('archive')}<strong>stash@{${c.slot}}</strong></div>
    <div class="menu-sub">${esc(c.title)}</div><hr>
    ${item('apply','undo-2','恢复并保留…')}${item('pop','arrow-down-to-line','恢复并移除…')}
    ${item('stashBranch','git-branch','恢复到新分支…')}${item('copy','copy','复制完整哈希')}<hr>
    ${item('dropStash','trash-2','删除此贮藏…','danger')}`
}
function askStash(action){
  const c=selected()
  if(!c||state.view!=='stash')throw Error('请先选择一条贮藏。')
  const [title,description]={
    apply:['恢复并保留','将改动应用到 '+branchName()+'，保留这条贮藏。'],
    pop:['恢复并移除','将改动应用到 '+branchName()+'，仅在恢复成功后移除贮藏。发生冲突时贮藏会保留。'],
    stashBranch:['恢复到新分支','从贮藏时的提交新建并切换分支，恢复工作区和暂存区。成功后移除这条贮藏。'],
    dropStash:['删除贮藏','只删除这条贮藏，不修改工作区。未另行保存的改动可能丢失。']
  }[action]
  const restore=['apply','pop'].includes(action)
  const options=restore?'<label class="prune-option"><input type="checkbox" id="restoreIndex">同时恢复原暂存状态</label>':
    action==='stashBranch'?field('rescueBranch','新分支名称','','rescue/work'):''
  dialog(title,`<p><strong>stash@{${c.slot}}</strong> · <code>${c.id.slice(0,7)}</code><br>${esc(c.title)}</p>
    <p class="${action==='dropStash'?'warning':''}">${esc(description)}</p>${options}`,'confirmStash','预览命令')
  $('#modal [data-act=confirmStash]').stashRequest={action,id:c.id,slot:c.slot}
}
async function details() {
  const token=++seq
  const c=selected()
  if(!c) { $('#details').innerHTML='';return }
  $('#details').innerHTML=`<div id="files"><div class="summary"><strong title="${esc(c.title)}">${esc(c.title)}</strong>
  <div>${c.author?avatar(c.author):''}${esc(c.author)} <code>${c.id.slice(0,7)}</code>${button('copy','copy','复制完整哈希')}</div></div>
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
    ${work&&f.conflict?button('mergeEditor','git-merge','打开合并编辑器')+button('resolve','check','标记已解决'):
      work?button(stagedFile?'unstage':'stage',stagedFile?'minus':'plus',stagedFile?'取消暂存':'加入本次提交'):''}</div>`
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
  return `<h3 data-name=".">${ready?'已暂存 · 本次提交':'未暂存 · 不会提交'} <small>${files.length}</small>
    ${files.length&&!conflicts().length?button(group,icon,label,'bulk',label):''}</h3>`+rows(root,'',0)
}
function workingList(){
  const unresolved=conflicts()
  const problem=unresolved.length?`<h3 class="unmerged">${ico('circle-alert',16)}待解决冲突 <small>${unresolved.length}</small></h3>${unresolved.map(f=>fileRow(f)).join('')}`:''
  return problem+workTree(stageable(),false)+workTree(staged(),true)
}
function operationPanel(count){
  const label=operationLabel()
  if(!label)return count?'<div class="op-panel">文件冲突 · 无可中止的操作<p>若为贮藏恢复冲突，贮藏副本仍保留。解决后请正常提交。</p></div>':''
  return `<div class="op-panel"><strong>${label}进行中 · ${count?'剩余 '+count+' 个冲突':'无未解决冲突'}</strong>
    <div><button class="primary" data-act="continueOp" ${count?'disabled':''}>${ico('play',15)}继续${label}</button>
    ${button('abortOp','square','中止'+label,'danger','中止')}</div></div>`
}
function work() {
  const unresolved=conflicts(), ready=staged(), pending=[...unresolved,...stageable()]
  if(!(state.staged?ready:pending).some(f=>f.name===state.file)) {
    state.staged=!pending.length
    state.file=(pending[0]||ready[0])?.name || ''
  }
  $('article').className='working '+(state.expanded?'expanded':'')
  $('article').innerHTML=`<div id="files">
  <div class="bar"><h1>工作区</h1><div class="spacer"></div>${button('op-ignore','file-text','编辑 .gitignore')}${repo.operation||unresolved.length?'':button('put','archive','贮藏当前改动','','收起改动')}</div>
  ${operationPanel(unresolved.length)}
  <div id="list">${workingList()}</div>
  ${repo.operation||unresolved.length?'':`<div class="commit">${ready.length?'':'<div class="commit-hint">尚未选择内容。先暂存要提交的改动。</div>'}<textarea placeholder="描述这次改动…" id="draft">${esc(draft)}</textarea>
  <button class="primary" data-act="commit" ${ready.length?'':'disabled'}>${ico('git-commit-horizontal')}提交到 ${esc(branchName())}</button></div>`}</div>
  <div id="diff"></div>`
  preview()
}
function highlight(code) {
  return code.split(/('[^']*'|"[^"]*"|\b(?:const|function|let|return|import|export|from|default|class|if|async|await|def|true|false)\b)/g)
    .map((t,i)=>i%2?`<em class="${/^['"]/.test(t)?'string':'keyword'}">${esc(t)}</em>`:esc(t)).join('')
}
let page={}
function pageControls(){
  if(!(page.pages>1))return ''
  return '<div class="pages">'+(page.page?button('prevPage','chevron-left','上一页'):'')+(page.page+1)+' / '+page.pages+(page.page+1<page.pages?button('nextPage','chevron-right','下一页'):'')+'</div>'
}
function diffRows() {
  let old=page.old||0, next=page.next||0
  const lines=raw.split('\n').map((line,index)=>{
    const range=line.match(/^@@ -(\d+).*?\+(\d+)/)
    if(range) { old=+range[1];next=+range[2];return {index,type:'hunk',code:esc(line)} }
    if(!line || line.startsWith('\\')) return null
    const type=line[0]==='+'?'add':line[0]==='-'?'del':'same'
    return {index,type,old:type==='add'?'':old++,next:type==='del'?'':next++,code:highlight(line.slice(1)),sign:line[0]}
  }).filter(Boolean)
  const renderLine=(l,side='')=>!l?'<div class="blank"></div>':l.type==='hunk'?`<div class="hunk" tabindex="0" data-line="${l.index}">${l.code}</div>`:
    `<div class="line ${l.type}" data-line="${l.index}" data-next="${l.next||l.old}" tabindex="0">${side!=='right'?'<b>'+l.old+'</b>':''}${side!=='left'?'<b>'+l.next+'</b>':''}<b>${l.sign}</b><span>${l.code}</span></div>`
  if(!split) return lines.map(l=>renderLine(l)).join('')
  const before=[],after=[]
  for(let i=0;i<lines.length;) {
    const left=[],right=[]
    while(lines[i]?.type==='del') left.push(lines[i++])
    while(lines[i]?.type==='add') right.push(lines[i++])
    if(!left.length&&!right.length) {left.push(lines[i]);right.push(lines[i++])}
    for(let k=0;k<Math.max(left.length,right.length);k++){
      before.push(renderLine(left[k],'left'))
      after.push(renderLine(right[k],'right'))
    }
  }
  const pane=rows=>'<div class="diff-pane" tabindex="0"><div>'+rows.join('')+'</div></div>'
  return pane(before)+'<div class="diff-handle" role="separator" aria-orientation="vertical" aria-valuemin="20" aria-valuemax="80" tabindex="0" aria-label="调整对比宽度" title="调整对比宽度"></div>'+pane(after)
}
function bindPanes(root){
  const [left,handle,right]=root.children
  const resize=value=>{
    const pct=Math.max(20,Math.min(80,value))
    root.style.setProperty('--left',pct+'%')
    handle.setAttribute('aria-valuenow',Math.round(pct))
    localStorage.diffRatio=pct
  }
  resize(Number(localStorage.diffRatio)||50)
  handle.onpointerdown=e=>{
    if(e.button!==0)return
    handle.setPointerCapture(e.pointerId)
    e.preventDefault()
  }
  handle.onpointermove=e=>{
    if(handle.hasPointerCapture(e.pointerId)){
      const box=root.getBoundingClientRect()
      resize((e.clientX-box.left)*100/box.width)
    }
  }
  handle.ondblclick=()=>resize(50)
  handle.onkeydown=e=>{
    if(!['ArrowLeft','ArrowRight','Home'].includes(e.key))return
    e.preventDefault()
    resize(e.key==='Home'?50:Number(localStorage.diffRatio)+(e.key==='ArrowLeft'?-5:5))
  }
  for(const [pane,other] of [[left,right],[right,left]]){
    pane.onscroll=()=>{if(other.scrollTop!==pane.scrollTop)other.scrollTop=pane.scrollTop}
  }
}
function showDiff() {
  actions.resetLines()
  $('#diff').classList.toggle('paged',page.pages>1)
  if(state.view==='work'&&conflicts().some(f=>f.name===state.file)){
    $('#diff').innerHTML=`<div class="diffbar conflict-bar">${ico('circle-alert',16)}<strong title="${esc(state.file)}">${esc(state.file)}</strong><div class="spacer"></div>
      ${pageControls()}${button('editConflict','file-text','使用记事本编辑')}${button('resolve','check','标记已解决','','标记已解决')}${button('mergeEditor','git-merge','打开合并编辑器','primary','解决冲突')}</div>
      ${raw?`<div class="code"><pre class="conflict-code">${esc(raw)}</pre></div>`:empty('文件已删除或没有文本差异','file-text')}`
    return
  }
  const both=state.view==='work'&&repo.files.some(f=>f.name===state.file&&![' ','?'].includes(f.x)&&f.y!==' ')
  const added=raw.match(/^\+/gm)?.length||0, removed=raw.match(/^-/gm)?.length||0
  const noCode=!raw?'没有文本差异':raw.startsWith('Binary files')?'二进制文件':null
  $('#diff').innerHTML=`<div class="diffbar">${ico('file-code-2',16)}<strong title="${esc(state.file)}">${esc(state.file.split('/').pop())}</strong>
  <span class="pos">+${added}</span><span class="neg">−${removed}</span><div class="spacer"></div>
  ${pageControls()}${state.view==='work'&&!noCode&&page.pages===1?`<button disabled data-act="op-selectedLines" title="${state.staged?'取消暂存选中行':'暂存选中行'}">${ico(state.staged?'minus':'plus',15)}${state.staged?'取消暂存':'暂存'} <span>0</span></button>`:''}
  <div class="seg">${button('unified','align-justify','统一视图',split?'':'on')}${button('split','columns-2','左右对比',split?'on':'')}</div>
  ${button('expand',state.expanded?'minimize-2':'maximize-2',state.expanded?'还原':'放大差异')}</div>
  ${both?'<div class="version-choice">'+button('toggleVersion','columns-2','切换比较版本','',state.staged?'查看之后的修改':'查看本次提交版本')+'<span>'+(state.staged?'已暂存 · 即将提交':'暂存后又修改 · 不会提交')+'</span></div>':''}
  ${noCode?empty(noCode,'file-text'):`<div class="code ${split?'pair':''}">${split?diffRows():'<div>'+diffRows()+'</div>'}</div>`}`
  if(split&&!noCode)bindPanes($('#diff .pair'))
}
async function preview() {
  const token=++seq
  const id=state.view==='work'?'':listing.find(f=>f.name===state.file)?.source || selected()?.id
  if(!state.file) { $('#diff').innerHTML=empty(id?'本次提交没有文件变更':'工作区干净','circle-check');return }
  $('#diff').innerHTML=''
  try {
    const result=await api('diff',{id,name:state.file,staged:state.staged})
    if(token!==seq)return
    page=result
    raw=result.text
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
  dialog('打开已有仓库',`${repo?'<p><code>'+esc(repo.cwd)+'</code> · '+esc(branchName())+'</p>':''}<p>仅打开你信任的项目。提交和切换分支时可能执行仓库中的 Git 钩子。</p>
    ${field('path','项目文件夹','','文件夹绝对路径')}
    <div class="options">${!repo||windows?button('browse','folder-open','浏览文件夹','','浏览'):''}${button('net-clone','cloud-download','克隆仓库','','从远程克隆')}${button('init','folder-plus','在此新建仓库','','在此新建仓库')}</div>
    ${repo?starred():''}${recent().length?'<h3>最近打开</h3>':''}${recent().map((dir,i)=>`<button type="button" class="option" data-act="recent" data-i="${i}">${ico('folder-git-2')}<span>${esc(dir)}</span></button>`).join('')}
    ${button('demo','layers','打开练习仓库','option','练习仓库')}`,'choose','打开')
}
const diagnostic=$('#diagnostic')
let records=[],report='',selectedLog=0
async function showLogs(entries,index=0) {
  const selected=entries[index]
  const saved=await api('logs').catch(()=>entries)
  records=selected?[selected,...saved.filter(r=>r.id!==selected.id)]:saved
  if(selected&&saved.some(r=>r.id===selected.id)){
    records=saved.map(r=>r.id===selected.id?selected:r)
    index=records.findIndex(r=>r.id===selected.id)
  }else index=0
  renderLog(index)
  if(!diagnostic.open)diagnostic.showModal()
}
function logTarget(record){
  if(!record.repoKey||record.repoKey!==repo?.repoKey)return false
  if(record.remedy!=='compare')return true
  return record.branch===repo.branch&&repo.refs.find(r=>r.ref===record.ref&&r.ref!=='refs/heads/'+repo.branch&&r.kind!=='tags')
}
function renderLog(index) {
  selectedLog=index
  let entries=records
  const local=window.localMessage
  entries=entries.map(r=>{
    const legacy=r.title.endsWith('\u5c1a\u672a\u786e\u5b9a')
    const line=r.detail.split(/\r?\n/).find(s=>s.trim())
    return {...r,operation:local(r.operation),title:legacy?line?.slice(0,180)||'命令执行失败':local(r.title),steps:r.steps.map(local)}
  })
  const record=entries[index]
  const date=r=>new Date(r.time).toLocaleString(document.documentElement.lang,{hour12:false})
  let body=empty('暂无错误记录','circle-check')
  if(record) {
    const {title,operation,command,code,steps,detail}=record
    const meta=[date(record),command?'git '+command:'系统操作','错误码 '+code].join(' · ')
    report=[operation+'：'+title,meta,detail,...steps].join('\n')
    const fix={refresh:'重新检查',compare:'比较两个分支',transport:'检查账号',identity:'设置署名'}[record.remedy]
    body=`<h2>${ico('circle-alert',21)}${esc(operation)}：${esc(title)}</h2>
      <p>${esc(meta)}</p>
      <pre class="log-excerpt">${esc(detail.slice(0,520))}${detail.length>520?'…':''}</pre>
      <h3>下一步</h3>
      ${!fix?'':logTarget(record)?button('remedy','arrow-right',fix,'primary',fix):'<p>无法确认原仓库或分支。请打开原仓库，重新选择操作目标。</p>'}
      <ol>${steps.map(s=>'<li>'+esc(s)+'</li>').join('')}</ol>
      <details><summary>错误详情</summary><pre>${esc(detail)}</pre></details>
      <details><summary>分享前预览</summary><pre>${esc(report)}</pre></details>
      <p>${record.unsaved?'无法写入本地日志，请检查 Data 目录权限。':'日志仅保存在本机。分享前请检查路径及敏感信息。'}</p>`
  }
  diagnostic.innerHTML=`<div class="log-body">
    <div class="modalhead"><strong id="diagnostic-title">错误日志</strong>${button('closeLog','x','关闭日志')}</div>
    <div class="log-grid"><div class="log-list"><strong>最近记录 · ${entries.length}</strong>
    ${entries.map((r,i)=>`<button type="button" data-act="logItem" data-i="${i}" aria-current="${i===index}"><small>${esc(date(r))}</small><b>${esc(r.operation)}</b><span>${esc(r.title)}</span></button>`).join('')}</div>
    <div class="log-detail">${body}</div></div><div class="actions">${button('logFolder','folder-open','打开日志目录','','打开日志目录')}
    <div class="spacer"></div>${record?button('copyLog','copy','复制诊断信息','primary','复制诊断'):''}</div>
    <p id="log-feedback" role="status"></p></div>`
  $('.log-list [aria-current=true]')?.scrollIntoView({block:'nearest'})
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
  state.search=null
  state.comparison=null
  ++seq
  Object.assign(state,{selected:'',file:'',filter:'',query:'',limit:150,expanded:false})
  app.classList.remove('drawer')
}
async function open(cwd, op='open', restoring=false) {
  const result=await api(op,{cwd,restoring})
  foldedFolders.clear()
  if(repo?.cwd)drafts.set(repo.cwd,draft)
  if(!tabs.includes(result.cwd))tabs.push(result.cwd)
  repo=result
  prefs.opened()
  windows=result.windows
  if(op==='demo'){
    demo=repo.cwd
    repo.localPractice=await api('localPractice')
  }
  else localStorage.recent=JSON.stringify([repo.cwd,...recent().filter(r=>r!==repo.cwd)].slice(0,5))
  draft=drafts.get(repo.cwd)||''
  reset()
  state.view=repo.history.length&&!repo.operation&&!conflicts().length?'history':'work'
  modal.close()
  render()
}
async function refresh(automatic=false) {
  const top=$('#rows')?.scrollTop || 0
  const fileTop=$('.working #list')?.scrollTop || 0
  const previous=repo
  const next=await api('state',{limit:state.limit,filter:state.filter,route:repo.revision})
  if(repo===previous&&repo.cwd===demo)next.localPractice=await api('localPractice')
  if(repo!==previous)return
  if(automatic&&(busy||$('dialog[open]')||document.activeElement?.matches('input,textarea,select')||$('.line.marked')))return false
  if(next.revision===repo.revision){
    next.history=repo.history
    if(automatic&&next.localPractice===repo.localPractice&&next.index===repo.index&&next.operation===repo.operation&&JSON.stringify(next.files)===JSON.stringify(repo.files)&&JSON.stringify(next.stashes)===JSON.stringify(repo.stashes)&&JSON.stringify(next.remotes)===JSON.stringify(repo.remotes)&&next.user===repo.user&&next.email===repo.email){
      if(state.view==='work'&&state.file)await preview()
      return
    }
  }
  if(next.revision!==repo.revision)state.search=null
  repo=next
  render()
  if($('#rows'))$('#rows').scrollTop=top
  if($('.working #list'))$('#list').scrollTop=fileTop
}
const prefs=preferences({api,dialog,button,esc,toast,context:()=>repo,refresh,run,idle:()=>!busy&&!$('dialog[open]')&&!$('#branch-menu:not([hidden])')&&!document.hidden&&!document.activeElement?.matches('input,textarea,select')&&!$('.line.marked')})
const terminal=createTerminal({api,ico,esc,context:()=>repo||{branch:'',head:'',index:''},complete,showLogs,viewCommit:()=>{reset();state.view='history';state.selected=repo.head;render()}})
const journal=createJournal({api,esc,dialog,field,button,showLogs,mutate})
const collaboration=createCollaboration({api,context:()=>repo,dialog,esc,button,field,mutate,open})
const integration=createIntegration({api,context:()=>repo,dialog,esc,ico,button,mutate,collaboration,showGraph:async(data,ref)=>{
  modal.close()
  const snapshot=repo.revision
  reset()
  state.view='history'
  const labels=new Map()
  data.local.forEach(c=>labels.set(c.id,'当前独有'))
  data.incoming.forEach(c=>labels.set(c.id,ref.name+' · 目标独有'))
  data.bases.forEach(id=>labels.set(id,'共同祖先'))
  state.comparison={revision:snapshot,labels}
  await refresh()
}})
const accounts=createAccounts({preferences:prefs,api,context:()=>repo,git:()=>gitInfo,ico,esc,button,dialog,field,mutate,openDialog})
const actions=createActions({collaboration,api,context:()=>({repo,state,raw}),dialog,button,field,esc,ico,toast,mutate,selectRow})
const branches=createBranches({context:()=>repo,button,ico,esc,dialog,field,stashMenu,api,actions})
function mutate(action,data={},message='操作完成'){
  return terminal.preview(action,data,message)
}
async function complete({action,data,message},ok) {
  if(action==='tool'&&['details','compare'].includes(data.tool)&&modal.open&&$('#branch-compare'))return
  if(action==='connection'&&data.tool==='test')return
  if(action==='connection'&&data.tool==='clone'){
    if(ok)return open(data.name)
    accounts.retry()
    return
  }
  if(action==='fetch' && state.filter.startsWith('refs/remotes/'+data.remote+'/'))reset()
  if(!ok){
    if(action!=='init')await refresh()
    if(repo.operation||conflicts().length){modal.close();reset();state.view='work';render()}
    return
  }
  // Refresh account panels in place so the terminal stays on top until dismissed.
  const accountPanel=action==='connection'||action==='identity'
  const coPanel=action==='collab'&&data.tool!=='checkoutPr'
  if(!accountPanel&&!coPanel)modal.close()
  if(action==='collab'&&!coPanel){reset();state.view='history'}
  if(action==='init')return open(data.name)
  if(action==='manual')reset()
  if(action==='tool'){
    if(!['details','compare','fileLog','fileDiff','blame','export','archive'].includes(data.tool))reset()
    if(['discard','remove','untrack','undo','reset','squash','stashPath'].includes(data.tool))state.view='work'
    if(data.tool==='amend')draft=''
  }
  if(['deleteBranch','forceDeleteBranch'].includes(action) && state.filter==='refs/heads/'+data.name) reset()
  if(['commit','create','createFrom','switch','merge','pull'].includes(action)) {
    reset()
    state.view='history'
    if(action==='commit') draft=''
  }
  if(['apply','pop','stashBranch'].includes(action)) { reset();state.view='work' }
  if(action==='stash'||action==='clearStashes')reset()
  if(['resolve','resolution','continueOp','abortOp'].includes(action)){reset();state.view='work'}
  await refresh()
  if(accountPanel)await accounts.after(action,data)
  if(coPanel)await collaboration.after()
  if(message)toast(message)
}
let target, gitInfo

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
  app.innerHTML='<div class="loading"><img src="/logo.svg" width="44">GitLoom<span>正在打开仓库…</span></div>'
  const last=await api('resume')
  function welcome(){
    const choice=(action,icon,title,hint)=>button(action,icon,title,'option',
      '<span><strong>'+title+'</strong><small>'+hint+'</small></span>'+ico('chevron-right'))
    app.innerHTML='<div class="setup"><div class="setup-inner welcome"><h1><img src="/logo.svg" alt="" width="42">GitLoom</h1>'+
      choice('open','folder-open','打开已有仓库','选择本地项目，也可以在文件夹里新建仓库')+
      choice('net-clone','cloud-download','克隆仓库','输入远程仓库地址，下载到本机')+
      choice('demo','book-open','进入练习仓库','试试图谱、提交和推送，所有操作都在本机完成')+'</div></div>'
  }
  if(last===null)return welcome()
  if(last){
    try {await open(last,'open',true);return}
    catch {
      welcome()
      openDialog()
      $('#path').value=last
      $('.error').hidden=false
      $('.error').textContent='上次的仓库无法打开，请检查路径或选择其他仓库。'
      return
    }
  }
  try {
    await open('','demo')
  }
  catch(e) { welcome();throw e }
}

async function act(action,el) {
  if(action==='searchHistory'){void searchHistory();return}
  if(action==='leaveSearch')return leaveSearch()
  if(action==='jr-reflog')return actions.run('log',el)
  if(action.startsWith('jr-'))return journal.run(action.slice(3),el)
  if(action==='co-login')return accounts.show('github')
  if(action==='co-manage')return accounts.show('remotes')
  if(action.startsWith('pref-'))return prefs.act(action.slice(5))
  if(action.startsWith('co-'))return collaboration.run(action.slice(3),el)
  if(action.startsWith('team-'))return integration.run(action.slice(5),el)
  if(action.startsWith('net-'))return accounts.run(action.slice(4),el)
  if(action.startsWith('op-'))return actions.run(action.slice(3),el)
  const index=Number(el.dataset.i)
  const ref=repo?.refs[index]
  const current=repo?.refs.find(r=>r.kind==='heads'&&r.name===repo.branch)
  if(el.dataset.branchMenu)target=ref.name
  const row=el.closest('.file')
  const val=key=>$('#'+key).value.trim()
  switch(action) {
    case 'map':{
      if(!repo.history.length)return toast('暂无提交')
      const current=repo
      const filter=repo.refs.find(r=>r.ref===state.filter)?.name||state.filter
      return openMap({repo,esc,ico,filter,select:id=>{
        if(repo!==current)return
        state.query='';state.search=null;state.selected=id
        $('#query').value=''
        const rows=$('#rows')
        drawRows()
        rows.scrollTop=Math.max(0,repo.history.findIndex(n=>n.id===id)*42-rows.clientHeight/2+44)
      }})
    }
    case 'terminal':return terminal.manual()
    case 'reference':return showReference({dialog,esc,ico,manual:text=>{modal.close();run(()=>terminal.manual(text))}})
    case 'logs':return journal.show()
    case 'logItem':return renderLog(index)
    case 'remedy':{
      const record=records[selectedLog]
      diagnostic.close()
      terminal.close()
      await refresh()
      const target=logTarget(record)
      if(!target)return toast('无法确认原仓库或分支。请打开原仓库，重新选择操作目标。')
      if(record.remedy==='compare'){
        return integration.compare(target)
      }
      if(record.remedy==='identity')return accounts.signatureForCommit()
      if(record.remedy==='transport')return accounts.show('transport')
      return toast('已重新读取仓库，未重试原操作。')
    }
    case 'recoverWork':modal.close();reset();state.view='work';return refresh()
    case 'recoverHistory':modal.close();reset();state.view='history';return refresh()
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
      return accounts.show('identity')
    }
    case 'useGit': return enterGit()
    case 'close': if(integration.discard())modal.close();break
    case 'branchCompare':return integration.compare(ref)
    case 'mergeEditor':return integration.editor(row?.dataset.name||el.dataset.file||state.file)
    case 'sidebar': app.classList.toggle(innerWidth<=900?'drawer':'collapse');break
    case 'theme':
      theme=theme==='light'?'dark':'light'
      document.documentElement.dataset.theme=localStorage.theme=theme
      $('header').innerHTML=toolbar()
      break
    case 'preferences':return accounts.show('preferences')
    case 'open': openDialog();break
    case 'tabRepo':return open(tabs[index])
    case 'closeRepo':{
      const dir=tabs[index]
      if(dir===repo.cwd)await open(tabs[index===0?1:index-1])
      tabs.splice(index,1)
      return render()
    }
    case 'favorite':{
      const saved=favorites().find(v=>v.dir===repo.cwd)
      return dialog('仓库收藏','<p>'+esc(repo.cwd)+'</p>'+field('starGroup','分组',saved?.group||'我的项目')+(saved?button('removeStar','trash-2','取消收藏','danger','取消收藏'):''),'saveStar','保存')
    }
    case 'saveStar':case 'removeStar':{
      const saved=favorites().filter(v=>v.dir!==repo.cwd)
      if(action==='saveStar')saved.push({dir:repo.cwd,group:val('starGroup')||'我的项目'})
      localStorage.favorites=JSON.stringify(saved)
      return openDialog()
    }
    case 'starred':return open(favorites()[index].dir)
    case 'browse': {
      const path=await api('browse')
      if(path&&$('#path'))$('#path').value=path
      break
    }
    case 'demo':return open('','demo')
    case 'recent': return open(recent()[index])
    case 'choose': return open(val('path'))
    case 'init':
      target=val('path')
      if(!target) throw Error('请先选择一个已存在的文件夹。')
      dialog('初始化 Git 仓库',`<p>将在 ${esc(target)} 创建 .git 目录。不会自动提交或上传。</p>
        <label class="prune-option"><input type="checkbox" id="readme">创建 README.md</label>
        ${field('mit','MIT 许可证署名（留空不创建）')}
        <label class="field">.gitignore 模板<select id="ignoreTemplate"><option value="">不创建</option><option value="node">Node.js</option><option value="python">Python</option><option value="rust">Rust</option></select></label>`,'initialize','初始化')
      break
    case 'initialize': return mutate('init',{name:target,message:val('mit'),templates:[$('#readme').checked?'readme':'',val('mit')?'mit':'',val('ignoreTemplate')].filter(Boolean)},'已初始化仓库')
    case 'identity':return accounts.show('identity')
    case 'refresh': return mutate('refresh',{},'仓库已刷新')
    case 'history':case 'stash':case 'work':
      reset();state.view=action;await refresh();break
    case 'fold': {
      const k=el.dataset.kind
      localStorage[k]=localStorage[k]?'':'1'
      $('aside').innerHTML=sidebar()
      break
    }
    case 'refHistory':
      modal.close();reset();state.view='history';state.filter=ref.ref
      return refresh()
    case 'independent':case 'tracked':return branches.createFrom(ref,action==='tracked')
    case 'createFrom':return mutate(action,{name:val('name'),source:ref.ref,id:ref.id,track:$('#track').checked},'已创建并切换分支')
    case 'tracking':return mutate(action,{},'')
    case 'chooseUpstream':return branches.chooseUpstream(ref)
    case 'trackCurrent':return branches.chooseUpstream(current,ref)
    case 'setUpstream': {
      const remote=repo.refs[Number(val('upstream'))]
      return mutate(action,{name:ref.name,source:remote.ref,id:remote.id,upstream:ref.upstreamRef},'已设置上游 '+remote.name)
    }
    case 'unsetUpstream':return mutate(action,{name:ref.name,upstream:ref.upstreamRef},'已取消上游跟踪')
    case 'branches':
      dialog('切换分支',repo.refs.map((r,i)=>r.kind==='heads'?`<button type="button" class="option" data-act="ref" data-i="${i}">${ico('git-branch')}<span>${esc(r.name)}</span>${goneBadge(r)}${r.name===repo.branch?ico('check'):''}</button>`:'').join('')+button('create','plus','新建分支','option','新建分支'))
      break
    case 'ref': {
      const r=repo.refs[index]
      if(r.kind==='heads' && r.name===repo.branch && r.gone){
        target=r.name
        dialog(r.name,`<p>上游 ${esc(r.upstream)} 的跟踪记录已不存在。当前本地分支已保留，如需删除，请先切换到其他分支。</p>${button('filterBy','history','仅查看历史','option','仅查看历史')}${button('branches','git-branch','切换分支','option','切换分支…')}`)
        break
      }
      if(r.kind==='remotes'){
        const entry=(key,icon,label)=>button(key,icon,label,'option',label).replace('<button','<button data-i="'+index+'"')
        dialog(r.name,'<p>本地记录的起点：'+r.id.slice(0,8)+'</p>'+
          entry('independent','git-fork','独立创建，不设上游')+entry('tracked','git-branch','新建并跟踪')+
          entry('branchCompare','columns-2','分支比较')+entry('refHistory','history','查看提交历史'))
        return
      }
      if(r.kind!=='heads'||r.name===repo.branch) {
        reset();state.view='history';state.filter=r.ref
        modal.close()
        return refresh()
      }
      target=r.name
      dialog(r.name,`${r.gone?`<p>上游 ${esc(r.upstream)} 的跟踪记录已不存在。本地分支及提交已保留。</p>`:''}<p>当前分支：${esc(branchName())}</p>${button('branchCompare','columns-2','分支比较','option','分支比较').replace('<button','<button data-i="'+index+'"')}${button('filterBy','history','仅查看历史','option','仅查看历史')}${button('switch','git-branch','切换到该分支','option','切换到该分支')}${button('merging','git-merge','快进合并','option','合并到当前分支…')}
        ${button('askDeleteBranch','trash-2','删除本地分支','option danger','删除本地分支…')}`)
      break
    }
    case 'askDeleteBranch': {
      const ref=repo.refs.find(r=>r.kind==='heads'&&r.name===target)
      dialog('删除本地分支？',`<p>分支：<strong>${esc(target)}</strong> · <code>${ref.id.slice(0,7)}</code></p>
        <p>普通删除仅适用于已合入 ${esc(branchName())} 的分支，不会删除远程分支。</p>
        ${button('branchCompare','columns-2','查看未合并提交','option','查看未合并提交').replace('<button','<button data-i="'+repo.refs.indexOf(ref)+'"')}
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
    case 'editConflict':return api('editConflict',{name:row?.dataset.name||state.file})
    case 'resolve':{
      const name=row?.dataset.name||state.file
      const check=await api('inspectConflict',{name})
      if(check.markers){
        dialog('仍有冲突标记',`<p>${esc(name)}</p><p>请删除冲突标记，保存文件后再标记已解决。</p>`)
        break
      }
      dialog('标记已解决',`<p>${esc(name)}</p><p>${check.deleted?'文件已删除，将保留删除结果。':'将暂存磁盘上已保存的文件内容。'}</p>`,'confirmResolve','预览命令')
      $('#modal [data-act=confirmResolve]').resolution={name,file_state:check.state,operation:repo.operation}
      break
    }
    case 'confirmResolve':return mutate('resolve',el.resolution,'已标记为已解决')
    case 'continueOp':return mutate(action,{operation:repo.operation,syncHint:'使用 Git 当前的提交说明继续'+operationLabel()+'。'},'已继续'+operationLabel())
    case 'abortOp':{
      dialog('中止'+operationLabel()+'？','<p class="warning">将尝试恢复到操作前的状态，冲突处理期间的修改可能丢失。</p>','confirmAbort','预览中止命令')
      break
    }
    case 'confirmAbort':return mutate('abortOp',{operation:repo.operation,syncHint:'中止操作可能丢弃已编辑的冲突解决结果。'},'已中止操作')
    case 'toggleVersion':state.staged=!state.staged;$('#list').innerHTML=workingList();return preview()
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
      list.innerHTML=workingList()
      list.scrollTop=top
      return
    }
    case 'stageGroup':case 'unstageGroup':
      return mutate(action,{name:el.closest('[data-name]').dataset.name},action==='stageGroup'?'已批量暂存':'已取消暂存，文件内容不变')
    case 'stage':case 'unstage': return mutate(action,{name:row.dataset.name},action==='stage'?'已加入本次提交':'已取消暂存，文件内容不变')
    case 'commit':
      if(!draft.trim())throw Error('请先填写提交说明。')
      if(!repo.email||!repo.user) return accounts.signatureForCommit()
      return mutate('commit',{message:draft},'本地提交已完成')
    case 'put':
      if(!repo.files.length||!repo.head)throw Error('创建首次提交后，有未提交改动时才能贮藏。')
      dialog('贮藏改动',`${field('message','备注（可选）')}<label class="prune-option"><input type="checkbox" id="includeUntracked" checked>包括未跟踪文件</label>`,'saveStash','预览命令')
      break
    case 'saveStash':return mutate('stash',{message:val('message'),tracked_only:!$('#includeUntracked').checked},'已贮藏改动')
    case 'apply':case 'pop':case 'stashBranch':case 'dropStash':return askStash(action)
    case 'confirmStash':{
      const {action:operation,id,slot}=el.stashRequest
      const name=operation==='stashBranch'?val('rescueBranch'):''
      if(operation==='stashBranch'&&!name)throw Error('请填写新分支名称。')
      return mutate(operation,{id,slot,name,restore_index:Boolean($('#restoreIndex')?.checked)},operation==='dropStash'?'已删除所选贮藏':'已恢复改动')
    }
    case 'clearStashes':{
      dialog('清空全部贮藏？',`<p class="warning">将删除本仓库全部 ${repo.stashes.length} 条贮藏，包括搜索结果以外的记录。此操作无法直接撤销。</p>
        ${field('confirmClear','输入「清空」确认')}`,'confirmClear','预览清空命令')
      const confirm=$('#modal [data-act=confirmClear]')
      confirm.disabled=true
      $('#confirmClear').oninput=()=>{confirm.disabled=val('confirmClear')!==(localStorage.language==='en'?'CLEAR':'清空')}
      break
    }
    case 'confirmClear':return mutate('clearStashes',{confirmation:val('confirmClear'),stash_ids:repo.stashes.map(c=>c.id)},'已清空贮藏区')
    case 'pushAs':return branches.sync(ref,false,false,true)
    case 'pull':case 'push':case 'publish':return branches.sync(action==='publish'?ref:current,action==='pull',action==='publish')
    case 'confirmSync': {
      const request=el.request()
      return mutate(request.action,request.data,'同步操作完成')
    }
    case 'fetch': {
      if(!repo.remotes.length)throw Error('当前仓库尚未关联远程地址。')
      const preferred=ref?branches.remoteOf(ref):current?.upstreamRemote
      dialog('抓取',`<p>从服务器更新本地跟踪记录，不修改工作区。</p><p>当前分支：${esc(branchName())}</p>
        <label class="field">远程仓库<select id="remote">${repo.remotes.map(r=>`<option ${r===preferred?'selected':''}>${esc(r)}</option>`).join('')}</select></label>
        <label class="prune-option"><input type="checkbox" id="prune" checked>清理远端已删除的分支</label>
        <p>仅清理本地的远程跟踪记录，保留本地分支和标签。</p>`,'sync','预览抓取')
      break
    }
    case 'sync': {
      const remote=val('remote')
      const prune=$('#prune').checked
      const controls=[el,$('#prune'),$('#remote')]
      controls.forEach(node=>node.disabled=true)
      el.textContent=prune?'检查远端中…':'准备中…'
      try {await mutate('fetch',{remote,prune},'')}
      finally {
        controls.forEach(node=>node.disabled=false)
        el.textContent='预览抓取'
      }
      break
    }
    case 'select':return selectRow(el)
    case 'copy':await api('copy',{id:selected().id});toast('完整哈希已复制');break
    case 'expand':
      state.expanded=!state.expanded
      $('article').classList.toggle('expanded')
      showDiff();break
    case 'split':case 'unified':split=action==='split';localStorage.split=split;showDiff();break
    case 'prevPage':case 'nextPage':{
      const token=seq
      const result=await api('diffPage',{ticket:page.ticket,slot:page.page+(action==='nextPage'?1:-1)})
      if(token===seq){page=result;raw=result.text;showDiff()}
      return
    }
    case 'more':state.limit=Math.min(3000,state.limit+150);return refresh()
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
  const line=e.target.closest('.working .line.add,.working .line.del')
  if(line&&!line.closest('.paged')&&!window.getSelection().toString()){actions.toggleLine(line,e);return}
  const el=e.target.closest('[data-act]')
  if(!el)return
  e.preventDefault()
  run(()=>act(el.dataset.act,el))
})
modal.addEventListener('submit',e=>{e.preventDefault();modal.querySelector('.primary')?.click()})
document.addEventListener('input',e=>{
  if(e.target.id==='query'){state.search=null;state.query=e.target.value;$('#rows').scrollTop=0;drawRows()}
  if(e.target.id==='draft')draft=e.target.value
})
document.addEventListener('change',e=>{
  if(['prTarget','prUser'].includes(e.target.id)&&$('#pr-results'))run(()=>collaboration.run('reload',e.target))
  if(e.target.id==='compare-target')run(()=>integration.compare(repo.refs.find(r=>r.ref===e.target.value)))
  if(e.target.id==='filter')run(async()=>{
    reset();state.filter=e.target.value;await refresh()
  })
})
document.addEventListener('keydown',e=>{
  if($('dialog[open]') || busy || !repo)return
  if(e.ctrlKey && e.key.toLowerCase()==='o') { e.preventDefault();openDialog() }
  if(e.key==='F5') { e.preventDefault();run(refresh) }
})
run(async()=>{
  try {
    const {info,remembered}=await api('detectGit')
    gitInfo=info
    if(remembered||info?.supported) return enterGit()
    setupGit(info)
  } catch(e) { setupGit(null);throw e }
})
