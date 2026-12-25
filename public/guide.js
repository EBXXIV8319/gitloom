export const topics={
  copyBranch:{title:'复制还是切换',command:'git branch -c backup',text:'复制当前分支及配置，仍留在原分支。要开始在新分支工作，请用 git switch -c topic。'},
  noTrack:{title:'只借用起点',command:'git switch --no-track -c topic origin/main',text:'从远程跟踪记录创建并切换分支，不设置上游。首次推送时请明确目标，需要持续同步时再设置上游。'},
  prune:{title:'清理失效引用',command:'git fetch --prune origin',text:'远程分支已删除时，清理本地对应的远程跟踪记录。不会删除本地开发分支。自定义抓取规则可能同时清理标签。'},
  applyStash:{title:'保留贮藏副本',command:'git stash apply',text:'恢复改动但保留贮藏，适合先检查结果。git stash pop 在应用成功后移除副本，冲突时仍会保留。'},
  stage:{title:'暂存',command:'git add',text:'把选中的改动放进下一次提交。比如同时改了文档和代码，只想先提交文档，就只暂存文档。之后再编辑的内容不会自动选入。'},
  unstage:{title:'取消暂存',command:'git restore --staged',text:'选错文件或想拆成多次提交时，把相应改动从本次提交移出。磁盘上的编辑仍然保留。'},
  commit:{title:'提交',command:'git commit',text:'给暂存区的内容创建一条本地历史记录。适合保存一个能独立描述的修改，例如修复一个错误。提交不会自动上传，其他人还看不到。'},
  stash:{title:'贮藏',command:'git stash',text:'任务没做完却要切换分支时，临时收起修改。恢复会保留副本，恢复并移除在应用成功后才删除副本。新文件需要选择包含未跟踪文件。'},
  create:{title:'分支',command:'git branch',text:'分支是指向提交的名字。尝试新功能时从稳定版本另建分支，后续提交只推进当前分支。创建分支不等于备份未提交的文件。'},
  track:{title:'上游',command:'git branch --set-upstream-to',text:'上游是本地分支通常用来比较和拉取的分支。想持续同步同一条远程分支时设置上游；只借用代码作为起点时可以不跟踪。'},
  fetch:{title:'抓取',command:'git fetch',text:'想知道同事提交了什么，但暂时不想改变手上的文件时，先抓取。它更新本地保存的远程分支记录，方便比较差异。'},
  pull:{title:'拉取',command:'git pull',text:'把远程更新接入当前分支。适合本地落后、准备继续开发时使用。快进拉取会更新文件；双方都有新提交时，先比较分支再决定如何合并。'},
  push:{title:'推送',command:'git push',text:'把本地提交发送到指定远程分支。适合把完成的修改交给同事查看。未提交的文件不会上传。推送前核对目标仓库和分支，尤其是同时使用个人与团队仓库时。'},
  log:{title:'找回提交',command:'git reflog',text:'这里记录本机分支指针和检出位置的移动。重置或变基后找不到提交时，按时间选择操作前的记录，再创建恢复分支。不会切换当前分支，也找不回未提交或已被清理的内容。'},
  tag:{title:'新建标签',command:'git tag',text:'标签为某个提交起一个固定的名字，例如发布版本。填写附注会记录说明、打标签的人和时间；留空则只创建一个指向提交的名字。标签不会随分支移动，也不会自动推送。'},
  amend:{title:'修改最近提交',command:'git commit --amend',text:'适合刚提交就发现漏了文件或写错说明。只改说明时先确认暂存区为空。执行后会用新提交替换原提交，哈希可能改变。别人已基于它开发时，建议另做一次提交。'},
  squash:{title:'压缩合并',command:'git merge --squash',text:'把目标分支的改动合在一起放入当前暂存区，适合把多个零散提交整理为一个。不会自动提交或记录合并关系。解决冲突并检查暂存区后，需要自己提交。'},
  merge:{title:'合并',command:'git merge',text:'将目标分支的改动带入当前分支，不会删除目标分支。双方都有新提交时可能产生合并提交或冲突；解决冲突后再继续。'},
  rebase:{title:'变基',command:'git rebase',text:'把当前分支的独有提交依次重放到目标之上。提交哈希会改变，冲突可能需要逐次处理。适合尚未共享的工作；共享历史优先考虑合并。'},
  cherry:{title:'拣选',command:'git cherry-pick',text:'只把选中提交的修改应用到当前分支，并生成新提交。不会带入整个分支。若它依赖更早的改动，可能冲突或无法正常运行。'},
  revert:{title:'反向提交',command:'git revert',text:'创建一个抵消目标修改的新提交，保留原记录。适合撤销已共享的改动。若后续又修改了相同行，可能需要解决冲突。'},
  detach:{title:'分离检出',command:'git switch --detach',text:'临时查看旧版本，不移动原分支。此时创建的新提交不属于原分支，离开前应新建分支保留它们。'},
  undo:{title:'撤销最近提交',command:'git reset --soft',text:'适合重新整理上一次提交。退回后可继续编辑、调整暂存内容再提交。已推送时优先选择反向提交。'},
  reset:{title:'重置',command:'git reset',text:'把当前分支移回选中的提交。之后的提交可能不再被分支引用。先核对目标哈希，再选择如何处理暂存区和磁盘文件。恢复点不能保护未提交内容。'},
  rename:{title:'重命名分支',command:'git branch -m',text:'只修改本地分支的名字。服务器上的旧名称不会自动改变；推送前请检查上游和目标。'},
  recover:{title:'创建恢复分支',command:'git branch',text:'从所选提交创建一条新的本地分支，不影响当前文件。创建后可先比较两个分支，确认找回的内容。'},
  branchAt:{title:'创建并切换分支',command:'git switch -c',text:'从所选提交开始一条新分支并切换过去。之后的提交会推进新分支。先检查工作区还有哪些未提交的修改。'},
  compare:{title:'比较版本',command:'git diff',text:'起点是对照版本，终点是当前选中的版本。新增和删除均按从起点到终点的方向计算，不会改动文件。'},
  pushTag:{title:'推送标签',command:'git push',text:'把这个标签和它指向的提交发送到所选远程，其他协作者也可以获取。推送标签不会创建发布说明。'}
}

export function showReference({dialog,esc,ico,manual}){
  dialog('Git 说明','<div id="reference"><label class="search">'+ico('search')+
    '<input type="search" id="reference-query" placeholder="搜索功能、场景或命令"></label><div id="reference-list"></div></div>')
  const search=document.getElementById('reference-query')
  const list=document.getElementById('reference-list')
  function filter(){
    const q=search.value.trim().toLowerCase()
    const results=Object.values(topics).filter(t=>[t.title,t.command,t.text].join(' ').toLowerCase().includes(q))
    list.innerHTML=results.map(({title,command,text})=>'<details'+(results.length===1?' open':'')+'><summary>'+esc(title)+
      '<code>'+esc(command)+'</code></summary><p>'+esc(text)+'</p><button type="button" data-example="'+esc(command)+'">'+ico('terminal')+'在终端编辑</button></details>').join('')||'<p>没有匹配的记录</p>'
    list.scrollTop=0
  }
  search.oninput=filter
  list.onclick=e=>{
    const example=e.target.closest('[data-example]')
    if(example)manual(example.dataset.example)
  }
  filter()
  search.focus()
}
