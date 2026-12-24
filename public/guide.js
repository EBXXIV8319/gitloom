const lessons=[
  ['认识提交历史','history','每一行都是一次提交，彩色连线表示分支关系。选中一行，下方就会显示它改过的文件和代码。','先试试查看最近五条提交。终端会先显示命令，点击「执行」才运行。左侧是短哈希，右侧是提交说明。退出码 0 代表成功。练习仓库的 origin 默认指向本机，不会把练习内容发到 GitHub。','git --no-pager log -5 --oneline','查看最近提交'],
  ['查看工作区','work','工作区是磁盘上的文件。选中文件查看差异：绿色是新增，红色是删除。','git status --short 用两列描述文件。左列指暂存区，右列指工作区，M 是修改、D 是删除，?? 是还没跟踪的新文件。点击文件旁的加号只选择这个文件，点击目录的加号会包含子目录。','git status --short','查看状态'],
  ['选择要提交的改动','work','暂存就是挑出要放进下一次提交的内容。先试着暂存 README.md，再观察它移动到哪个分组。','git add 保存的是执行时的内容。之后继续编辑，同一文件可能同时出现在已暂存和未暂存。选错文件就按减号取消暂存，工作区内容不丢失。全部暂存前先检查配置、密钥和生成文件。','git add -- README.md','暂存 README','stage'],
  ['核对暂存区','work','已暂存并不意味着已经提交。先检查下一次提交会包含哪些行。','git diff 查看尚未暂存的差异；加 --cached 后只比较暂存区和上次提交。若没有输出，请先暂存文件。两种比较都不会改动代码。','git --no-pager diff --cached','查看已暂存差异'],
  ['创建本地提交','work','提交给暂存区拍一张快照。说明应写清楚改动目的，未暂存的内容不会一起提交。','核对已暂存列表，在下方填写说明并点击提交。也可以用本课的示例说明，命令会提交当前所有已暂存的文件。完成后回到提交历史，查看新哈希。本地提交还没有推送到远程。','git commit -m "docs: 补充构建说明"','预览提交','commit'],
  ['用分支隔离工作','history','分支是指向提交的可移动标记。新建分支会保留当前改动，后续提交只推进新分支。','在左侧本地分支点击加号，输入不含空格的名称。git switch -c 同时创建和切换；切换已有分支不需要 -c。切换前先提交或贮藏。右键远程分支，独立创建只使用它的提交；选择「新建并跟踪」还会将它设为上游。右键本地分支可查看跟踪关系、修改上游或推送到同名分支。普通删除会检查是否合并，强制删除则可能使提交丢失。','git switch -c practice/first','新建练习分支','create'],
  ['暂时收起工作','work','需要临时切换任务时，可把未完成的改动放进贮藏区，之后再恢复。','git stash push -u 包括未跟踪文件。贮藏后用 git stash list 查看记录，选择「恢复」执行 stash apply，会保留一份副本。恢复出现冲突时，先检查文件，避免重复恢复。','git stash push -u -m "练习：暂时保存"','贮藏改动','stash'],
  ['恢复贮藏并合并','stash','恢复贮藏只会把内容应用到工作区。合并则是把另一个分支的提交接到当前分支。','在贮藏区选中或右键一条记录。「恢复」保留副本，「恢复并移除」只在成功后移除记录。可同时还原暂存状态，也可恢复到新分支。删除不会将改动带回工作区。要把练习分支合入 main，先切回 main，再选中练习分支，选择「合并到当前分支」。分叉时先比较分支，再选择普通合并或变基，不要盲目强推。','git --no-pager stash list','列出贮藏'],
  ['区分抓取、拉取与推送','history','抓取更新远程记录，拉取把远程更新合入本地，推送才会上传提交。','先查看远程地址，确认自己选对仓库。抓取默认清理失效的远程跟踪记录，预览清单后再执行。标记「远端已删除」的本地分支会保留；若本地仅落后，可 pull --ff-only。推送之前检查当前分支和目标账号。遇到认证失败，打开「历史 → 错误日志」查看具体建议。','git remote -v','检查远程地址'],
  ['撤销与解决冲突','work','未提交的修改、已提交的修改和冲突要分别处理。不要一开始就使用 reset --hard。','重置、变基前可在预览中创建恢复点，之后从「历史 → 恢复点」创建恢复分支。恢复点只保留提交，不能恢复未提交内容。仅取消暂存用 restore --staged。已发布的提交适合用 revert 创建反向提交。右键分支选择「分支比较」，核对双方独有提交。合并、变基或拣选发生冲突时，在工作区点「解决冲突」，逐块采用一侧或双方，也可编辑中间结果。变基的传入侧是正在重放的提交。预览并执行「保存并标记已解决」，全部处理后继续。若要放弃，先确认是哪种操作，再选择 merge --abort 或 rebase --abort。','git status','检查状态'],
  ['在终端进阶','history','在顶部「终端」搜索本机安装的 Git 命令，输入完整参数后预览，再决定是否执行。','可尝试 git tag --list、git worktree list 或 git blame README.md。git add -p 可逐段选择，按 y 暂存、n 跳过、q 退出。分页器通常用 q 退出。手动命令拥有真实权限，不要运行来源不明的别名或脚本。','git --help','查看 Git 帮助'],
  ['打开自己的仓库','history','完成练习后，点击左上角仓库名打开可信的本地项目。下次启动将恢复上次打开的仓库。','新建项目可先在打开窗口选择已有文件夹，再初始化仓库。私有项目可先在「账号与认证」的 GitHub 页登录，再从「打开仓库」选择「克隆仓库」，填写地址、空目录并选择 HTTPS 账号。预览并执行，成功后自动打开。已有仓库可在「连接」绑定账号。随时从「教程」返回练习仓库。','git init -b main','打开仓库','open']
]

export function createGuide({ico,esc,context,open,preview,navigate,run,openDialog,focusFile}){
  const menuBox=document.querySelector('#lessons')
  const coach=()=>document.querySelector('#coach')
  let current=-1,reading=0,success=false
  const ctl=(key,icon,title,text='',cls='')=>'<button type="button" class="'+cls+'" data-guide="'+key+'" title="'+title+'" aria-label="'+title+'">'+(icon?ico(icon):'')+text+'</button>'
  function task(){
    const {repo}=context()
    if(repo.lesson==='merged')return ['合并完成','两个分支的提交已保留。','project','打开自己的仓库']
    if(repo.lesson==='team'){
      if(repo.operation)return ['双人练习',repo.files.some(f=>f.conflict)?'解决 README.md 的冲突，或中止合并。':'文件已标记，继续合并才会创建提交。','menu','专题']
      return ['双人练习','两个分支修改了同一行。本次合并将产生冲突。','mergeDemo','预览合并']
    }
    const ready=repo.files.filter(f=>![' ','?'].includes(f.x))
    const wrong=ready.find(f=>f.name!=='README.md')
    const done=repo.lesson==='done'&&repo.files.length===2&&!ready.length&&['src/theme.ts','src/components/Footer.tsx'].every(n=>repo.files.some(f=>f.name===n))
    if(done)return ['练习完成','只有 README.md 已提交到本机，另两个文件仍在工作区。','project','打开自己的仓库']
    if(repo.lesson!=='start'||repo.operation||!repo.files.some(f=>f.name==='README.md'))
      return ['进度不匹配','新副本不会覆盖现有练习。','fresh','新建练习副本']
    if(wrong)return ['选多了',wrong.name+' 不属于这次提交。取消暂存会保留文件内容。','undoPick','取消暂存']
    if(ready.length)return ['核对并提交','只选中了 README.md · 检查差异后填写提交说明，或用示例说明。','try','预览提交']
    return ['第一次提交','只提交 README.md 的构建说明。主题和页脚还没做好。','pick','选入本次提交（暂存）']
  }
  function resume(){
    current=-2
    localStorage.intro='active'
    navigate(context().repo.lesson==='done'?'history':'work')
  }
  function render(){
    const box=coach()
    if(!box)return
    if(current===-2){
      const [title,copy,key,label]=task()
      box.innerHTML='<div class="coach-body"><div class="coach-title"><strong>'+title+'</strong></div><div class="coach-copy">'+esc(copy)+'</div></div><div class="coach-actions">'+
        ctl('menu','book-open','专题')+(key==='pick'?ctl('look','file-text','查看差异','查看差异'):'')+
        ctl(key,'arrow-right',label,label,'primary')+ctl('stop','x','跳过练习')+'</div>'
      return
    }
    if(current<0){box.innerHTML='';return}
    const [title,,summary,,,label]=lessons[current]
    box.innerHTML='<div class="coach-body"><div class="coach-title"><b>练习 '+(current+1)+' / '+lessons.length+'</b><strong>'+title+'</strong>'+
      (success?'<span>'+ico('check',15)+' 已执行</span>':'')+'</div><div class="coach-copy">'+summary+'</div></div>'+
      '<div class="coach-actions">'+ctl('menu','book-open','查看详细教程','详解')+
      (current?ctl('prev','chevron-left','上一步'):'')+ctl('try','terminal',label,label,'exercise')+
      ctl('next',current===lessons.length-1?'check':'arrow-right','下一步',current===lessons.length-1?'完成':'下一步','primary')+
      ctl('stop','x','退出教程')+'</div><div class="coach-progress" style="width:'+((current+1)*100/lessons.length)+'%"></div>'
  }
  function stop(skip=false){if(skip)localStorage.intro='paused';current=-1;render()}
  function start(i=0){
    current=i;success=false
    navigate(lessons[i][1])
  }
  function menu(i=Math.max(0,current)){
    reading=i
    const [title,,summary,details,cmd]=lessons[i]
    menuBox.innerHTML='<div class="modalhead"><h2>Git 练习教程</h2><div class="coach-actions">'+ctl('intro','play','第一次提交','第一次提交')+ctl('fresh','plus','新建练习副本','新建练习副本')+ctl('team','git-merge','双人练习','双人练习')+'</div>'+ctl('close','x','关闭教程目录')+'</div>'+
      '<div class="chapter-grid"><div class="chapter-list">'+lessons.map(([title],j)=>ctl(j,'',title,'<small>'+String(j+1).padStart(2,'0')+'</small>'+title,i===j?'chosen':'')).join('')+'</div>'+
      '<div class="chapter"><h2>'+title+'</h2><p>'+summary+'</p><pre>'+esc(cmd)+'</pre><p>'+details+'</p>'+
      '<div class="chapter-footer">'+(i?ctl('back','chevron-left','上一节'):'')+(i<lessons.length-1?ctl('forward','chevron-right','下一节'):'')+
      '<div class="spacer"></div>'+ctl('start','play','进入练习仓库','在练习仓库操作','primary')+'</div></div></div>'
    if(!menuBox.open)menuBox.showModal()
    menuBox.querySelector('.chosen').scrollIntoView({block:'nearest'})
  }
  async function exercise(){
    const {repo,demo}=context()
    if(repo.cwd!==demo)throw Error('练习只能在练习仓库中进行。')
    if(current===-2){
      if(task()[2]==='try')await preview('commit',{message:document.querySelector('#draft')?.value.trim()||'docs: 补充构建说明',guided:true})
      return
    }
    const [,,,,text,,action='manual']=lessons[current]
    if(action==='open'){stop();openDialog();return}
    if(action==='stage'&&!repo.files.some(f=>f.name==='README.md'&&f.y!==' '))throw Error('README.md 已暂存或没有改动，可直接进入下一步。')
    if(action==='commit'&&!repo.files.some(f=>![' ','?'].includes(f.x)))throw Error('请先暂存文件。若已完成练习，可直接进入下一步。')
    let name='practice/first'
    for(let k=2;repo.refs.some(r=>r.name===name);k++)name='practice/first-'+k
    const payload={manual:{text},stage:{name:'README.md'},create:{name},commit:{message:'docs: 补充构建说明'},stash:{message:'练习：暂时保存'}}
    await preview(action,{...payload[action],guided:true})
  }
  document.addEventListener('click',e=>{
    const key=e.target.closest('[data-guide]')?.dataset.guide
    if(key===undefined)return
    run(async()=>{
      switch(key){
        case 'stop':return stop(true)
        case 'project':stop(true);return openDialog()
        case 'intro':case 'fresh':{
          menuBox.close()
          if(key==='fresh'||context().repo.cwd!==context().demo)await open('','demo',false,key==='fresh'?'fresh':'')
          return resume()
        }
        case 'team':menuBox.close();await open('','demo',false,'team');return resume()
        case 'mergeDemo':{
          const ref=context().repo.refs.find(r=>r.ref==='refs/heads/team/docs')
          if(!ref)throw Error('进度不匹配')
          return preview('tool',{tool:'merge',id:ref.id,upstream:ref.ref,guided:true})
        }
        case 'look':return focusFile('README.md')
        case 'pick':return preview('stage',{name:'README.md',guided:true})
        case 'undoPick':{
          const f=context().repo.files.find(f=>f.name!=='README.md'&&![' ','?'].includes(f.x))
          if(f)return preview('unstage',{name:f.name,guided:true})
          break
        }
        case 'close':return menuBox.close()
        case 'menu':return menu()
        case 'prev':return start(current-1)
        case 'next':return current===lessons.length-1?stop():start(current+1)
        case 'back':return menu(reading-1)
        case 'forward':return menu(reading+1)
        case 'try':return exercise()
        case 'start':{
          const {repo,demo}=context()
          if(repo.cwd!==demo)await open('','demo')
          menuBox.close()
          start(reading)
          return
        }
        default:menu(Number(key))
      }
    })
  })
  return {render,menu,start,stop,resume,completed(action,data){
    if(current<0 || action!==(lessons[current][6]||'manual'))return
    if(action==='manual' && data.text!==lessons[current][4])return
    success=true
    render()
  }}
}
