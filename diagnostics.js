import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'

const operations = {
  forceDeleteBranch:'强制删除本地分支',previewDelete:'检查未合入提交',
  stage:'暂存文件',stageGroup:'批量暂存',unstage:'取消暂存',unstageGroup:'批量取消暂存',
  commit:'提交',push:'推送',pull:'拉取',fetch:'抓取',switch:'切换分支',create:'创建分支',
  deleteBranch:'删除分支',merge:'合并',stash:'贮藏',apply:'恢复贮藏',identity:'设置身份',
  open:'打开仓库',init:'初始化仓库',demo:'打开练习仓库',state:'刷新仓库',files:'查看文件',diff:'查看差异'
}

export function redact(text) {
  return text
    .replace(/\x1b\[[0-9;]*m/g,'')
    .replace(/(?:proxy-)?authorization\s*:[^\r\n]*/gi,'Authorization: ***')
    .replace(/([a-z][\w+.-]*:\/\/)[^/\s'"]*@/gi,'$1***@')
    .replace(/(https?:\/\/[^\s?'"]+)\?[^'"\s]*/gi,'$1?***')
    .replace(/\b(?:gh[pousr]_|github_pat_|glpat-|gitea_)[\w-]+/gi,'***')
    .replace(/\b(password|passwd|token|access_token|api[_-]?key|secret)\s*[:=]\s*\S+/gi,'$1=***')
    .replace(/([a-z]:[\\/]Users[\\/])[^\\/\r\n]+/gi,'$1***')
}

function advice(text,command,code) {
  const remote=['fetch','push','pull'].includes(command)
  if (/index\.lock.*(?:file exists|已存在)|another git process/i.test(text))
    return ['暂存区被锁定','等待其他 Git 操作结束，关闭正在提交的编辑器窗口。','刷新后重试。如果仍然失败，先确认没有 Git 进程在操作这个仓库，再检查残留的 .git/index.lock。']
  if (/permission denied\s*\([^)]*(?:publickey|keyboard-interactive)|no supported authentication methods/i.test(text))
    return ['SSH 身份验证失败','确认使用的是托管平台账号对应的 SSH 密钥，并检查密钥是否已加载。','在平台的 SSH 密钥设置中核对公钥，再检查该账号是否有仓库权限。']
  if (/host key verification failed|remote host identification has changed/i.test(text))
    return ['SSH 主机身份无法确认','先向托管平台或管理员核对主机地址和指纹。','确认无误后再更新本机的主机记录，不要跳过身份校验。']
  if (/authentication failed|terminal prompts disabled|could not read (?:username|password)|invalid username or (?:password|token)|\b401\b|身份验证失败/i.test(text))
    return ['远程登录未通过','在浏览器中用预期账号打开远程仓库，确认能访问该项目。','用 Git 凭据管理器重新登录对应站点；若平台要求令牌，请核对有效期和仓库权限。']
  if (/protected branch|GH006|GH013|分支保护/i.test(text))
    return ['远程分支受保护','新建一个本地分支并推送到同名远程分支。','在托管平台创建合并请求，按仓库规则完成审核。']
  if (/403\b|write access to repository not granted|permission to .+ denied to|remote:.*(?:permission denied|not allowed to push)/i.test(text))
    return ['远程拒绝访问','核对远程仓库地址，以及 Git 当前使用的账号。','请仓库管理员确认该账号的读写权限；推送时还需检查分支保护规则。']
  if (/repository .*not found|does not appear to be a git repository|couldn.t find remote ref/i.test(text))
    return ['找不到远程仓库或分支','核对远程地址、分支名称及仓库是否仍然存在。','私有仓库也可能对未授权账号显示不存在，请确认当前账号有读取权限。']
  if (/non-fast-forward|fetch first|not possible to fast-forward|diverg|无法快进/i.test(text))
    return ['分支无法直接快进','先抓取并查看本地和远程的提交历史。','仅远程领先时可拉取；双方都有新提交时需先合并或变基，避免强制推送。']
  if (/could not resolve|failed to connect|connection (?:refused|reset|timed out)|network is unreachable/i.test(text) || code==='TIMEOUT')
    return ['连接或操作超时、未完成',remote?'检查网络、远程地址、代理及公司 VPN。':'检查 Git 是否仍在运行，或有提交钩子在等待输入。','先刷新并确认操作是否已生效，再决定是否重试。']
  if (/dubious ownership/i.test(text))
    return ['仓库所有者与当前用户不一致','核对仓库来源、文件夹所有者和当前 Windows 账号。','仅在确认可信后处理这个目录的所有权或信任设置。']
  if (/permission denied|access is denied|unable to unlink|sharing violation|拒绝访问|权限不够/i.test(text) || ['EPERM','EACCES','EBUSY'].includes(code)) {
    if (remote && !/unable to (?:open|create|unlink)|could not open|\.git[\\/]|error: open/i.test(text))
      return ['访问被拒绝，来源尚未确定','展开日志，确认是远程服务拒绝登录，还是本机路径无法读写。','远程错误请核对账号和仓库权限；本地错误请关闭占用文件的程序并检查目录权限。']
    return ['本地文件访问被拒绝','查看下方报错中的路径，关闭可能独占文件的编辑器、构建或同步进程。',
      command==='add'?'确认文件可读、.git 目录可写。可先单独暂存其他文件；若是无需提交的临时文件，再考虑加入 .gitignore。':'检查当前账号对该文件和 .git 目录的读写权限，再刷新仓库。']
  }
  if (/already exists/i.test(text)) return ['名称或文件已存在','查看日志中的冲突名称，确认是否已经创建。','已有分支可直接切换，否则换用新名称。']
  if (/author identity unknown|unable to auto-detect email/i.test(text))
    return ['未设置提交身份','打开「仓库设置」，填写提交者姓名和邮箱。','保存后重新提交。']
  return ['操作未完成，原因尚未确定','先刷新仓库，检查改动和提交状态。','查看下方日志中的 error 或 fatal 信息；需要协助时可复制诊断信息。']
}

export function diagnose(error,payload) {
  const code=error.exitCode ?? error.code ?? '未知'
  const command=error.gitCommand || ''
  const message=redact(error.message || '没有错误输出')
  const [title,...steps]=advice(message,command,code)
  const operation=operations[payload.action || payload.op] || 'Git 操作'
  const detail=message.length>8000 ? message.slice(0,4000)+'\n… 中间内容已截断 …\n'+message.slice(-4000) : message
  return {id:randomUUID(),time:new Date().toISOString(),operation,command,code,title,steps,detail}
}

// Serialize concurrent failures so each record reaches the same bounded history.
export function diagnostics(folder) {
  const path=join(folder,'git-errors.json')
  let queue=Promise.resolve()
  async function list() {
    const records=await readFile(path,'utf8').then(JSON.parse).catch(()=>[])
    return Array.isArray(records) ? records.slice(0,50) : []
  }
  return {
    list,
    record(error,payload) {
      const entry=diagnose(error,payload)
      queue=queue.then(async()=>{
        await mkdir(folder,{recursive:true})
        const entries=[entry,...await list()].slice(0,50)
        await writeFile(path,JSON.stringify(entries,null,2),'utf8')
      }).catch(()=>{entry.unsaved=true})
      return queue.then(()=>entry)
    }
  }
}
