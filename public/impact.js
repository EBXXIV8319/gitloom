const titles={
  status:'查看工作区状态',diff:'比较内容差异',log:'查看提交历史',blame:'追溯每行来源',show:'查看对象详情',
  add:'暂存文件',restore:'还原文件',rm:'移除文件',commit:'记录提交',switch:'切换分支',checkout:'检出版本',
  branch:'管理本地分支',merge:'合并提交',rebase:'以目标分支为起点重新应用本地提交','cherry-pick':'应用指定提交',
  revert:'用新提交撤销改动',reset:'重置版本',clean:'清理未跟踪文件',stash:'管理贮藏',apply:'应用补丁',
  init:'初始化仓库',clone:'克隆仓库',pull:'拉取并整合远端提交',fetch:'抓取远程引用',push:'推送引用',
  'ls-remote':'读取远程引用',config:'读写 Git 配置',remote:'管理远程配置',worktree:'管理工作树',
  tag:'管理标签',lfs:'管理大文件',submodule:'管理子模块',mergetool:'启动外部合并工具',
  'credential-manager':'管理系统凭据','update-ref':'修改本地引用',archive:'导出源码','format-patch':'导出补丁',
  reflog:'查看引用历史','rev-parse':'解析版本','ls-files':'列出文件',grep:'查找内容'
}
const options={
  '--no-track':'不建立上游','--track':'建立上游跟踪','--no-guess':'不猜测远程分支','--detach':'分离 HEAD',
  '--soft':'不重置暂存区或工作区','--mixed':'重置暂存区，保留文件','--hard':'覆盖暂存区与工作区',
  '--cached':'仅操作暂存区','--staged':'更新暂存区','--worktree':'修改工作区','--amend':'替换最近提交',
  '--ff-only':'仅允许快进','--squash':'合并改动但不提交','--abort':'中止当前操作','--continue':'继续当前操作',
  '--prune':'清理已失效的跟踪引用','--no-prune':'保留旧跟踪引用','--no-prune-tags':'不额外清理标签',
  '--force':'强制执行','--force-with-lease':'先核对远端旧值再强推','--no-edit':'沿用提交说明',
  '--set-upstream-to':'指定上游','--unset-upstream':'取消上游','--set-upstream':'推送成功后跟踪目标',
  '--global':'影响当前用户的所有仓库','--local':'配置仅在此仓库生效','--reverse':'反向应用',
  '--recursive':'递归处理','--init':'初始化缺失的子模块','--index':'尝试还原暂存状态',
  '--':'后续按路径或名称处理','-A':'包括新增、修改和删除','-D':'强制删除本地分支','-f':'强制执行'
}
const readonly=['status','diff','log','show','blame','ls-remote','ls-files','rev-parse','grep']
// Only split switches recognized for this verb. Option arguments can themselves look like flags.
function parseOptions(cmd,rest){
  const values={
    clean:['-e','--exclude'],commit:['-m','-F','-C','-c','--message','--file','--author','--date','--trailer','--cleanup','--fixup','--squash'],
    branch:['-u','--set-upstream-to','--format','--sort'],restore:['-s','--source'],
    push:['-o','--push-option','--repo','--receive-pack','--exec'],tag:['-m','-F','--message','--file','--format','--sort'],
    add:['--pathspec-from-file','--chmod']
  }
  const clusters={clean:'dfinqxX',restore:'SWpq',branch:'avvrdDfmMclC',commit:'ansvq',push:'nufdqv',add:'nfAvup',tag:'lnvd'}
  const flags=[],operands=[],argumentsAt=new Set(),params=new Map()
  for(let i=0;i<rest.length;i++){
    const arg=rest[i]
    if(arg==='--'){operands.push(...rest.slice(i+1));break}
    if(!arg.startsWith('-')){operands.push(arg);continue}
    const opt=values[cmd]?.find(v=>arg===v||arg.startsWith(v.length===2?v:v+'='))
    if(opt){
      flags.push(opt)
      if(arg===opt)argumentsAt.add(++i)
      params.set(opt,arg===opt?rest[i]:arg.slice(opt.length).replace(/^=/,''))
    }else if(/^-[^-].+/.test(arg)&&[...arg.slice(1)].every(c=>clusters[cmd]?.includes(c))){
      flags.push(...[...arg.slice(1)].map(c=>'-'+c))
    }else flags.push(arg)
  }
  return {flags,operands,argumentsAt,params}
}

export function explain(args,action,data={},current=''){
  let at=0
  while(['--literal-pathspecs','--no-pager','-c'].includes(args[at]))at+=args[at]==='-c'?2:1
  const cmd=args[at],rest=args.slice(at+1)
  const {flags,operands,argumentsAt,params}=parseOptions(cmd,rest)
  const has=(...keys)=>keys.some(k=>flags.some(s=>s===k||s.startsWith(k+'=')))
  const sub=rest[0],last=rest.at(-1)||'',isSwitch=cmd==='switch'||cmd==='checkout'
  const creating=isSwitch&&has('-c','-C','-b','-B','--create','--force-create')
  const parts=[[cmd,titles[cmd]||'无法可靠分析此命令']]
  const dry=has('--dry-run')&&['commit','push','add','rm','clean','fetch'].includes(cmd)||
    has('-n')&&['clean','add','rm','push'].includes(cmd)
  for(const [i,arg] of rest.entries()){
    if(argumentsAt.has(i)||rest.indexOf('--')>=0&&i>rest.indexOf('--'))continue
    let label=options[arg.split('=')[0]]
    if(isSwitch){
      if(['-c','-b','--create'].includes(arg))label='创建分支'
      else if(['-C','-B','--force-create'].includes(arg))label='创建或重置分支'
      else if(['-c','-C','-b','-B','--create','--force-create'].includes(rest[i-1]))label='新分支名'
      else if(!arg.startsWith('-'))label=has('--ours','--theirs')?'冲突路径':creating?'起点':'目标版本'
      else if(arg==='--ours'||arg==='--theirs')label=arg==='--ours'?'采用当前一侧':'采用传入一侧'
    }
    if(arg==='-m')label=cmd==='branch'?'重命名分支':cmd==='cherry-pick'||cmd==='revert'?'指定主线父提交':'指定说明'
    if(arg==='-u')label=cmd==='push'?'推送成功后设置上游':cmd==='stash'?'包括未跟踪文件':'更新已跟踪文件'
    if(arg==='-d'&&['branch','tag','push'].includes(cmd))label='删除指定引用'
    if(arg==='-n'&&cmd==='commit')label='跳过提交检查钩子'
    if(arg==='-M'&&cmd==='branch')label='重命名，可覆盖同名分支'
    if(dry&&(arg==='--dry-run'||arg==='-n'))label='仅演练'
    if(cmd==='branch'){
      if(arg==='-c'||arg==='--copy')label='复制分支及配置，不切换'
      if(arg==='-C')label='强制复制，可覆盖同名分支'
      if(arg==='-D')label='强制删除，可能丢失提交'
      if(arg==='-u')label='指定上游'
    }
    if(arg==='--force-with-lease'||arg.startsWith('--force-with-lease='))label=options['--force-with-lease']
    if(!label&&i===rest.length-1&&['merge','rebase','reset','cherry-pick','revert'].includes(cmd)&&!arg.startsWith('-'))label='目标版本'
    if(label)parts.push([arg,label])
  }
  const impact={parts,branch:'不变',work:'不变',index:'不变',remote:'不修改',upstream:'不变',risk:1}
  const set=(values)=>Object.assign(impact,values)
  if(dry){
    parts[0][1]='仅演练'
    if(['push','fetch'].includes(cmd))impact.remote='仅读取'
    return impact
  }
  const writes=()=>set({work:'更新文件',index:'同步更新',risk:2})
  if(!readonly.includes(cmd))impact.risk=2
  if(isSwitch){
    if(cmd==='checkout'&&rest.includes('--')&&rest.indexOf('--')!==rest.length-1){
      set({work:'替换指定文件',index:has('--ours','--theirs')?'不变':'可能更新',risk:3})
    }else{
      writes()
      const name=parts.find(p=>p[1]==='新分支名')?.[0]||last
      impact.branch=(current||'HEAD')+' → '+(has('--detach')?'分离 HEAD':name)+(creating?'（新建）':'')
      impact.work='切换文件，可能携带本地改动'
      if(creating)impact.upstream=has('--no-track')?'新分支无上游':has('--track')?'跟踪 '+last:'按 Git 配置决定'
      else impact.upstream=has('--no-guess')?'沿用目标设置':'可能自动跟踪远程分支'
      if(has('-C','-B','--force-create','--discard-changes','-f','--force'))impact.risk=3
    }
  }else if(cmd==='branch'){
    if(has('-c','-C','--copy'))set({branch:'复制分支及配置，不切换',upstream:'复制原分支配置',risk:has('-C','-f','--force')?3:2})
    else if(has('-u','--set-upstream-to','--unset-upstream'))impact.upstream=has('--unset-upstream')?'取消跟踪':'设置为 '+(data.source||data.upstream||params.get('-u')||params.get('--set-upstream-to')||'未知')
    else if(has('-d','-D','--delete'))set({branch:'删除 '+last,upstream:'移除该分支跟踪设置',risk:has('-D','-f','--force')?3:2})
    else if(has('-m','-M','--move'))set({branch:'重命名为 '+last,risk:has('-M','-f','--force')?3:2})
    else if(has('--list','-l','--show-current','--merged','--no-merged','--contains')||!operands.length&&flags.every(v=>['-a','-r','-v','--verbose','--all','--remotes','--format','--sort'].includes(v)))impact.risk=1
    else set({branch:'新建或更新分支',upstream:has('--no-track')?'不建立跟踪':'按 Git 配置决定'})
  }else if(cmd==='reset'){
    const paths=rest.includes('--')&&rest.indexOf('--')<rest.length-1||has('-p','--patch')
    set({branch:paths?'不移动 HEAD':'移动当前分支指针',index:has('--soft')?'保留':'重置',work:has('--hard')?'覆盖文件，可能移除阻挡检出的未跟踪文件':has('--keep','--merge')?'可能更新':'保留',risk:3})
  }else if(['merge','rebase','revert','cherry-pick','pull'].includes(cmd)){
    writes()
    impact.branch=has('--abort')?'尝试返回操作前':has('--squash','--no-commit')?'暂不提交':cmd==='rebase'||has('--rebase')?'重写提交历史':'推进当前分支'
    if(has('--abort')||cmd==='rebase'||has('--rebase'))impact.risk=3
    if(cmd==='pull')impact.remote='仅读取'
  }else if(cmd==='push'){
    set({remote:has('--dry-run','-n')?'仅演练':'更新服务器引用',upstream:has('-u','--set-upstream')?'设置推送目标为上游':action==='manual'?'取决于推送配置':'不变',risk:3})
  }else if(cmd==='fetch'||cmd==='ls-remote'){
    impact.remote='仅读取'
    if(cmd==='fetch')impact.branch=has('--prune')?'更新并清理远程跟踪引用':'更新远程跟踪引用'
  }else if(cmd==='commit')set({branch:has('--amend')?'替换最近提交':'新增提交',index:'提交暂存内容',risk:has('--amend')?3:2})
  else if(cmd==='add')impact.index='暂存文件改动'
  else if(['restore','rm','apply'].includes(cmd)){
    const staged=has('--staged','--cached','-S')
    if(staged||cmd==='rm'||has('--index'))impact.index=cmd==='rm'?'移出跟踪':'更新所选内容'
    if(!staged||has('--worktree','-W'))set({work:cmd==='rm'?'删除文件':'覆盖所选内容',risk:3})
  }else if(cmd==='stash'){
    if(['drop','clear'].includes(sub))set({risk:3,branch:'删除贮藏记录'})
    else if(!['list','show'].includes(sub)){writes();if(sub==='branch')impact.branch='创建并切换分支'}
  }else if(cmd==='clean')set({risk:3,work:'清除未跟踪内容'})
  else if(cmd==='worktree')set({work:'操作独立工作树',branch:has('-b')?'创建分支':'不变',risk:sub==='remove'?3:2})
  else if(cmd==='config')impact.upstream=data.tool==='route'?'修改默认推送远程':action==='manual'?'可能更新配置':'不变'
  else if(cmd==='remote'){
    if(!operands.length||['get-url','show'].includes(operands[0]))impact.risk=1
    else set({branch:'修改远程配置与跟踪引用',upstream:'可能影响跟踪关系'})
  }
  else if(cmd==='submodule'||cmd==='clone')set({work:'写入其他目录',remote:'仅读取',upstream:cmd==='clone'?'新仓库跟踪默认分支':'不变'})
  else if(cmd==='lfs')set({work:'修改属性或钩子',remote:['push','lock','unlock'].includes(sub)?'可能修改':'不修改'})
  else if(cmd==='init')set({branch:'初始化 main',work:'初始化本地仓库'})
  else if(cmd==='mergetool')writes()
  else if(cmd==='update-ref'&&action==='removePoint')set({branch:'删除恢复引用',risk:3})
  else if(cmd==='tag'){
    if(!operands.length||has('-l','--list','-v','--verify'))impact.risk=1
    else impact.branch='更新标签'
  }
  else if(cmd==='archive'||cmd==='format-patch')impact.work='写入导出文件'
  else if(action==='manual'&&!readonly.includes(cmd))set({branch:'未知',work:'未知',index:'未知',remote:'未知',upstream:'未知',risk:3})
  if(action==='manual'&&at>0&&args.includes('-c'))set({risk:3,remote:'取决于临时配置'})
  if(cmd==='push'&&(has('--delete','-d')||operands.some(v=>v.startsWith(':')&&v.length>1)))impact.remote='删除远端引用：'+operands.join(' ')
  if(cmd==='push'&&has('--mirror'))impact.remote='镜像所有引用，可能上传本地恢复点或删除远端引用'
  if(cmd==='stash'&&sub==='push')impact.index=has('--keep-index','-k')?'保留暂存内容':'收起暂存内容'
  if(cmd==='stash'&&['apply','pop'].includes(sub))impact.index=has('--index')?'尝试恢复暂存状态':'可能产生冲突'
  if(cmd==='tag'&&has('-d','--delete'))set({branch:'删除本地标签',risk:3})
  if(cmd==='credential-manager')set({remote:'联系授权服务',risk:2})
  if(cmd==='init'&&data.templates?.length)impact.work='写入项目模板'
  if(cmd==='config'&&data.tool==='bind')impact.remote='仅改变本地认证选择'
  if(cmd==='remote'&&sub==='add')impact.upstream='不变'
  if(data.tool==='deleteRemote')impact.remote='删除远程分支 '+data.name
  if(data.tool==='deleteRemoteTag')impact.remote='删除远程标签 '+data.name
  if(data.tool==='discardLines'||data.tool==='discard'||data.tool==='remove')impact.risk=3
  if(action==='resolution')set({work:'写入最终处理结果',index:'标记已解决',risk:3})
  return impact
}

export function impactHTML(plan,action,data,ctx,esc,help=''){
  const changes=plan.args.map(args=>explain(args,action,data,ctx.branch))
  const risk=Math.max(...changes.map(c=>c.risk))
  const fields={branch:'分支',work:'工作区',index:'暂存区',remote:'远端',upstream:'上游'}
  const summary=Object.entries(fields).map(([key,label])=>{
    const unique=[...new Set(changes.map(c=>c[key]))]
    const changed=unique.filter(v=>v!=='不变'&&v!=='不修改')
    return changed.length?'<div><dt>'+label+'</dt><dd>'+esc(changed.join('；'))+'</dd></div>':''
  }).join('')
  return '<section class="impact"><div class="impact-title"><strong>操作影响</strong><b class="level-'+risk+'">'+['','低','中','高'][risk]+'风险</b></div>'+
    '<dl>'+(summary||'<div>不修改仓库内容</div>')+'</dl><details class="meaning" '+(localStorage.commandHelp==='open'?'open':'')+'><summary>命令与参数说明</summary>'+
    (help?'<div>'+esc(help)+'</div>':'')+changes.map(c=>'<div>'+c.parts.map(([arg,label])=>'<span><code>'+esc(arg)+'</code>'+esc(label)+'</span>').join('')+'</div>').join('')+'</details>'+
    (plan.point?'<label class="point-toggle"><input id="makePoint" type="checkbox" checked>执行前创建本地恢复点 · '+esc(plan.point.id.slice(0,10))+'</label>':'')+
    (risk===3||plan.point?'<p>恢复点只保留提交，不能找回未提交或未跟踪的文件，也不会撤销服务器上的修改。</p>':'')+'</section>'
}
