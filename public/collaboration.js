export function createCollaboration({api,context,dialog,esc,button,field,mutate,open}){
  const $=id=>document.getElementById(id)
  const val=id=>$(id)?.value.trim()||''
  const btn=(key,icon,title,cls='',label=title)=>button('co-'+key,icon,title,cls,label)
  const option=(value,title,selected)=>'<option value="'+esc(value)+'" '+(selected?'selected':'')+'>'+esc(title)+'</option>'
  const select=(id,title,options)=>'<label class="field">'+title+'<select id="'+id+'">'+options+'</select></label>'
  const row=(...parts)=>'<div class="co-row">'+parts.join('')+'</div>'
  const gap='<div class="spacer"></div>'
  const note=text=>'<p>'+esc(text)+'</p>'
  const info=tool=>api('collaboration',{tool})
  const change=(tool,data={},syncHint='')=>mutate('collab',{tool,...data,syncHint},'操作完成')
  const tabs={prs:'PR',routes:'Fork',trees:'工作树',lfs:'Git LFS',modules:'子模块'}
  let tab,routes,from,to,account,users,source,base,linked,page,pr,trees,picked,post,part,detailPage
  const remote=name=>routes.remotes.find(r=>r.name===name)
  const github=()=>routes.remotes.filter(r=>r.slug)
  const remotes=(selected,all=false)=>(all?routes.remotes:github()).map(r=>option(r.name,r.name+(r.slug?' · '+r.slug:''),selected===r.name)).join('')
  const branches=()=>context().refs.filter(r=>r.kind!=='tags')
  const remoteOf=ref=>routes.remotes.filter(r=>ref?.kind==='remotes'&&ref.name.startsWith(r.name+'/')).sort((a,b)=>b.name.length-a.name.length)[0]?.name
  function frame(body){
    const nav=Object.entries(tabs).map(([k,title])=>btn(k,'',title,k===tab?'active':'')).join('')
    dialog('仓库协作','<div id="collaboration"><div class="auth-tabs">'+nav+'</div><div class="co-body">'+body+'</div></div>')
  }
  function treeForm(ref){
    frame('<h3>新建工作树</h3>'+select('treeBase','起点',branches().map(r=>option(r.ref,r.name,r.ref===(ref?.ref||'refs/heads/'+context().branch))).join(''))+
      field('treeBranch','新分支名（留空使用已有本地分支）')+field('treePath','新目录的绝对路径')+row(btn('trees','chevron-left','返回'),gap,btn('addTree','plus','预览创建','primary')))
  }
  async function local(key,ref){
    tab=key
    if(key==='trees'){
      if(ref)return treeForm(ref)
      trees=await info(key)
      return frame(row('<strong>工作树 · '+trees.length+'</strong>',gap,btn('newTree','folder-plus','新建工作树','primary'))+
        trees.map((t,i)=>'<section data-index="'+i+'">'+row('<strong>'+esc(t.branch||'分离 HEAD')+'</strong>',esc(t.id?.slice(0,8)),t.main?'主工作树':'',t.locked?'已锁定':'',gap,
          t.current?'当前':btn('openTree','folder-open','打开'),
          t.main||t.current?'':btn(t.locked?'unlock':'lock','settings',t.locked?'解锁':'锁定')+(t.locked?'':btn('removeForm','trash-2','移除','danger')))+note(t.path)+'</section>').join(''))
    }
    if(key==='lfs'){
      const data=await info(key)
      if(!data)return frame(note('未检测到 Git LFS，请安装 Git LFS 后重试。')+btn('lfs','refresh-cw','重新检测'))
      return frame(row('<strong>'+esc(data.version)+'</strong>',gap,btn('lfsInstall','settings',data.enabled?'重新初始化':'当前仓库初始化'))+
        '<pre>'+esc(data.rules||'暂无跟踪规则')+'</pre>'+field('lfsPattern','跟踪规则','','*.psd')+
        row(btn('lfsUntrack','minus','取消跟踪规则'),gap,btn('lfsTrack','plus','添加规则','primary'))+note('规则变更会修改 .gitattributes；不会迁移已提交的历史文件。'))
    }
    if(key==='modules'){
      const lines=(await info(key)).split('\n').filter(Boolean)
      return frame(row('<strong>子模块 · '+lines.length+'</strong>',gap,btn('modules','refresh-cw','检查状态'))+
        (lines.map(line=>'<section><strong>'+esc(({'-':'未初始化','+':'与记录不符','U':'冲突',' ':'已同步'})[line[0]]||'未知')+'</strong>'+note(line.slice(1))+'</section>').join('')||note('当前仓库没有子模块。'))+
        (lines.length?note('更新会按记录的提交递归检出子模块，请确认来源可信。')+row(btn('subInit','settings','初始化'),btn('subUpdate','cloud-download','初始化并更新','primary')):''))
    }
    const repo=context()
    const current=branches().find(r=>r.ref==='refs/heads/'+repo.branch)
    const refs=branches().filter(r=>r.kind==='remotes')
    frame(row('<strong>当前分支 · '+esc(repo.branch||'分离 HEAD')+'</strong>',gap,btn('manage','settings','管理远程'))+
      routes.remotes.map(r=>'<section>'+row('<strong>'+esc(r.name)+'</strong>',r.name===routes.push?'推送目标':'',current?.upstreamRemote===r.name?'拉取来源':'')+note(r.slug||r.name)+(r.push&&r.push!==r.slug?note('推送至 '+r.push):'')+'</section>').join('')+
      (current&&refs.length?row(select('pullRef','拉取来源 · 团队分支',refs.map(r=>option(r.ref,r.name,r.ref===current.upstreamRef)).join('')),
        select('pushName','推送目标 · 个人远程',remotes(routes.push||'origin',true)))+row(btn('prs','git-pull-request','查看 PR'),gap,btn('route','check','预览设置','primary')):note('请先切换本地分支并抓取远程分支。')))
  }
  function request(tool,extra={}){
    return api('pulls',{tool,account,remote:to,route:remote(to)?.slug,filter:from,file_state:remote(from)?.slug,...extra})
  }
  const web=()=>btn('web','cloud','在浏览器中打开')
  const accountField=()=>select('prUser','GitHub 账号',option('','公开访问',!account)+users.map(u=>option(u,u,u===account)).join(''))
  function paging(num,more){
    return num>1||more?row(num>1?btn('prev','chevron-left','上一页'):'',gap,'第 '+num+' 页',gap,more?btn('next','chevron-right','下一页'):''):''
  }
  function defaults(target){
    const repo=context()
    const choices=github()
    from=remoteOf(target)||choices.find(r=>r.name===routes.push)?.name||choices.find(r=>r.name==='origin')?.name||choices[0]?.name
    to=choices.find(r=>r.name==='upstream')?.name||from
    const src=remoteOf(target)
    source=src?target.name.slice(src.length+1):target?.name||repo.branch
    const local=repo.refs.find(r=>r.ref==='refs/heads/'+source)
    if(local?.upstreamRemote===from&&local.upstreamBranch)source=local.upstreamBranch.replace(/^refs\/heads\//,'')
    base=remote(to)?.default||branches().find(r=>r.name===to+'/main'||r.name===to+'/master')?.name.slice(to.length+1)||'main'
  }
  async function list(){
    tab='prs';pr=null
    if(!github().length)return frame(note('当前没有 GitHub.com 远程。请先在远程管理中添加 GitHub 仓库。')+btn('manage','settings','管理远程'))
    const header=row(select('prTarget','目标仓库',remotes(to)),accountField())+
      row(btn('all','list','开放 PR',linked?'':'active'),source?btn('linked','git-branch','关联 · '+esc(source),linked?'active':''):'',gap,btn('reload','refresh-cw','刷新','',''),web(),btn('createForm','plus','新建 PR','primary'))
    frame(header+'<div id="pr-results">'+note('正在读取 PR…')+'</div>')
    const out=$('pr-results')
    try{
      const rows=await request('list',{source:linked?source:'',limit:page})
      out.innerHTML=(rows.map(v=>'<button type="button" class="pr-item" data-act="co-detail" data-number="'+v.number+'"><strong>#'+v.number+' · '+esc(v.title)+'</strong><small>'+esc([state(v.state),v.author,v.from+' → '+v.to].join('　'))+'</small></button>').join('')||note(linked?'没有找到该源分支的关联 PR。':'没有开放的 PR。'))+paging(page,rows.length===30)
    }catch(e){out.innerHTML=note(e.message)+btn('login','user-round','账号与认证')}
  }
  const state=v=>({open:'开放',closed:'已关闭',merged:'已合并',draft:'草稿',APPROVED:'已通过',CHANGES_REQUESTED:'要求修改',COMMENTED:'已评论',DISMISSED:'已撤销',success:'成功',failure:'失败',pending:'等待中',in_progress:'运行中',skipped:'已跳过',cancelled:'已取消'})[v]||v
  async function detail(key='body'){
    part=key
    const nav={body:'说明',ci:'CI',reviews:'审核',comments:'评论',inline:'行内评论'}
    frame(row(btn('back','chevron-left','返回'),'<strong>#'+pr.number+' '+esc(pr.title)+'</strong>',gap,web(),btn('checkout','git-branch','检出 PR','primary'))+
      note([state(pr.state),pr.author,pr.from+' → '+pr.to,pr.sha?.slice(0,8)].join('　'))+
      row(...Object.entries(nav).map(([k,v])=>btn(k,'',v,k===key?'active':'')))+'<div id="pr-details">'+note('读取中…')+'</div>')
    const out=$('pr-details')
    if(key==='body'){out.innerHTML=note(pr.body||'暂无说明');return}
    try{
      const data=await request(key,{slot:pr.number,id:pr.sha,limit:detailPage})
      if(key==='ci'){
        const statuses=[...(data.checks||[]),...(data.statuses||[])]
        out.innerHTML=statuses.map(v=>'<section>'+row('<strong>'+esc(v.name||v.context)+'</strong>',gap,esc(state(v.conclusion||v.state||v.status)))+'</section>').join('')||note('暂无检查结果。')
        if(!data.checks||!data.statuses)out.innerHTML+=note('部分检查不可用，请检查权限。')
      }else out.innerHTML=(data.map(v=>'<section><strong>'+esc(v.user?.login)+' · '+esc(state(v.state)||v.path||v.created_at)+'</strong>'+note(v.body||'')+'</section>').join('')||note('暂无记录。'))+paging(detailPage,data.length===30)
    }catch(e){out.innerHTML=note(e.message)}
  }
  function createForm(data={}){
    pr=null
    frame('<h3>创建 Pull Request</h3>'+row(select('prFrom','源仓库',remotes(from)),field('prSource','源分支',source))+
      row(select('prTo','目标仓库',remotes(to)),field('prBase','目标分支',base))+
      accountField()+field('prTitle','标题',data.name||'')+'<textarea class="op-text" id="prMessage" placeholder="说明">'+esc(data.message||'')+'</textarea>'+
      row(btn('back','chevron-left','返回'),btn('login','user-round','账号与认证'),gap,btn('review','check','核对 PR','primary')))
  }
  async function show(key='prs',ref,target){
    routes=await api('collaboration',{tool:'routes',name:ref?.kind==='heads'?ref.name:''})
    if(!['prs','linked','createForm'].includes(key))return local(key,ref)
    tab='prs';page=1;linked=key==='linked';pr=null
    defaults(ref)
    if(!github().length)return list()
    if(target){
      const r=remoteOf(target)
      if(r&&remote(r)?.slug)to=r
      base=r?target.name.slice(r.length+1):target.name
    }
    const auth=await api('accounts',{host:'github.com'})
    users=auth.accounts
    account=auth.bound||auth.globalAccount||users[0]||''
    if(!users.includes(account))account=''
    return key==='createForm'?createForm():list()
  }
  async function run(key,el){
    if(key in tabs)return show(key)
    const tree=trees?.[el.closest('[data-index]')?.dataset.index]
    if(val('prTarget'))to=val('prTarget')
    if($('prUser'))account=val('prUser')
    switch(key){
      case 'newTree':return treeForm()
      case 'openTree':return open(tree.path)
      case 'addTree':{
        const ref=branches().find(r=>r.ref===val('treeBase'))
        if(!ref)throw Error('请先创建提交。')
        return change(key,{name:val('treePath'),upstream:ref.ref,id:ref.id,source:val('treeBranch')})
      }
      case 'removeForm':
        picked=tree
        return frame('<h3>移除工作树</h3>'+note(tree.path)+field('treeConfirm','输入上方完整路径确认')+row(btn('trees','chevron-left','返回'),gap,btn('removeTree','trash-2','预览移除','danger')))
      case 'removeTree':return change(key,{name:picked.path,id:picked.id,confirmation:val('treeConfirm')},'将删除此工作树目录，保留分支。')
      case 'lock':case 'unlock':return change(key,{name:tree.path,id:tree.id})
      case 'lfsInstall':case 'subInit':case 'subUpdate':return change(key)
      case 'lfsTrack':case 'lfsUntrack':return change(key,{name:val('lfsPattern')})
      case 'route':{
        const ref=branches().find(r=>r.ref===val('pullRef'))
        return change(key,{upstream:ref.ref,id:ref.id,remote:val('pushName')},'仅修改当前分支的上游和默认推送远程。')
      }
      case 'reload':case 'all':case 'linked':case 'back':
        if(key==='all'||key==='linked')linked=key==='linked'
        if(key!=='back')page=1
        return list()
      case 'next':case 'prev':{
        const n=key==='next'?1:-1
        if(pr){detailPage+=n;return detail(part)}
        page+=n;return list()
      }
      case 'detail':pr=await request('detail',{slot:Number(el.dataset.number)});return detail()
      case 'comments':case 'body':case 'reviews':case 'ci':case 'inline':detailPage=1;return detail(key)
      case 'web':return request('web',{slot:pr?.number,source:linked&&!pr?source:''})
      case 'checkout':return frame('<h3>检出 PR #'+pr.number+'</h3>'+note(pr.from+' · '+pr.sha)+field('prBranch','新本地分支','pr/'+pr.number)+row(btn('body','chevron-left','返回'),gap,btn('checkoutPr','git-branch','预览检出','primary')))
      case 'checkoutPr':return change(key,{slot:pr.number,id:pr.sha,route:remote(to).slug,remote:to,name:val('prBranch')},'检出审核时的提交，不自动跟踪他人分支。')
      case 'createForm':return createForm()
      case 'editPost':return createForm(post)
      case 'review':
        from=val('prFrom');to=val('prTo');source=val('prSource');base=val('prBase')
        post={source,upstream:base,name:val('prTitle'),message:val('prMessage'),confirmation:remote(to).slug}
        if(!account||!source||!base||!post.name)throw Error('请选择已授权账号并填写标题、源分支和目标分支。')
        const review=await request('review',post)
        post.head=review.head
        post.id=review.id
        const items=review.commits.map(c=>esc(c.id.slice(0,8)+' '+c.title)).join('<br>')
        const files=review.files.map(f=>esc(f.status+' '+f.path)).join('<br>')
        return frame('<h3>确认发布 PR</h3>'+note('账号：'+account+'\n'+remote(from).slug+':'+source+' → '+remote(to).slug+':'+base)+
          note('仅使用已推送的分支。创建请求不会推送本地改动，也不会自动合并。')+
          '<details open><summary>提交 · '+review.commits.length+' / '+esc(review.total)+'</summary><p>'+items+'</p></details>'+
          '<details open><summary>文件 · '+review.files.length+'</summary><p>'+files+'</p></details>'+
          (review.files.length>=300||review.total>review.commits.length?note('列表可能不完整，请在网页复核。'):'')+
          '<strong>'+esc(post.name)+'</strong>'+note(post.message)+row(btn('editPost','chevron-left','返回编辑'),gap,btn('publish','git-pull-request','发布至 GitHub','primary')))
      case 'publish':pr=await request('create',post);return detail()
    }
  }
  return {run,show,after:()=>show(tab)}
}
