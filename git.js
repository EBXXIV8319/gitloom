import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { realpath, stat } from 'node:fs/promises'
import path from 'node:path'
import { createHash } from 'node:crypto'

const run = promisify(execFile)
let executable = process.versions.electron ? null : 'git'

export function useGit(file) {
  executable = file
}

export async function probeGit(file) {
  if (!file || !path.isAbsolute(file) || path.basename(file).toLowerCase() !== 'git.exe') return null
  try {
    if (!(await stat(file)).isFile()) return null
    const {stdout} = await run(file, ['--version'], {windowsHide:true, timeout:4000, maxBuffer:4096})
    const match = /^git version ((\d+)\.(\d+)\.[\w.-]+)$/.exec(stdout.trim())
    if (!match) return null
    // git init -b requires Git 2.28 or later.
    return {file, version:match[1], supported:+match[2]>2 || (+match[2]===2 && +match[3]>=28)}
  } catch {
    return null
  }
}

export async function detectGit(preferred, env=process.env, checkVersion=probeGit) {
  const dirs = (env.PATH || env.Path || '').split(';').map(d=>d.trim().replace(/^"|"$/g,''))
  const roots = [env.ProgramFiles,env.ProgramW6432,env['ProgramFiles(x86)']]
  if (env.LOCALAPPDATA) roots.push(path.win32.join(env.LOCALAPPDATA,'Programs'))
  for (const root of roots.filter(Boolean)) dirs.push(path.win32.join(root,'Git','cmd'))
  const files = dirs.filter(d=>/^[a-z]:[\\/]/i.test(d)).map(d=>path.win32.join(d,'git.exe'))
  if (preferred) files.unshift(preferred)
  let outdated = null
  for (const file of new Set(files)) {
    const info = await checkVersion(file)
    if (info?.supported) return info
    if (info) outdated ??= info
  }
  return outdated
}

export async function git(cwd, args, extra = {}) {
  if (!executable) throw Error('请先选择可用的 Git。')
  try {
    // Global literal mode also changes path handling in stash's child commands.
    const literal = args.includes('--') && args.at(-1) !== '--' ? ['--literal-pathspecs'] : []
    return (await run(executable, [...literal, '-c', 'color.ui=false', ...args], {
      cwd, windowsHide: true, timeout: 90000, maxBuffer: 12 * 1024 * 1024,
      env: { ...process.env, GIT_TERMINAL_PROMPT: '0', GIT_PAGER: 'cat', ...extra }
    })).stdout
  } catch (e) {
    // Do not propagate execFile's message: it includes the entire command line.
    const message = e.code==='ENOENT' ? '未找到 Git 或项目目录。请确认已安装 Git。'
      : e.code==='ERR_CHILD_PROCESS_STDIO_MAXBUFFER' ? '内容超过 12 MB，请使用其他编辑器查看。'
      : e.stderr?.trim() || (e.killed?'Git 操作超时':'Git 未返回错误文本')
    throw Object.assign(Error(message),{gitCommand:args[0],exitCode:e.code ?? (e.killed?'TIMEOUT':e.signal)})
  }
}

const lines = s => s.trimEnd().split('\n').filter(Boolean)
const hash = s => /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(s)
const fileOK = s => typeof s === 'string' && s && !path.isAbsolute(s) && !s.split(/[\\/]/).includes('..')
function check(test, message = '操作参数无效') {
  if (!test) throw Error(message)
}
export async function openRepo(dir, init = false) {
  check(typeof dir === 'string' && path.isAbsolute(dir), '请输入文件夹的完整路径')
  const cwd = await realpath(dir)
  check((await stat(cwd)).isDirectory(), '请选择文件夹')
  if (init) {
    const existing = await git(cwd, ['rev-parse', '--git-dir']).catch(() => '')
    check(!existing, '该目录已经属于一个 Git 仓库，请直接打开。')
    await git(cwd, ['init', '-b', 'main'])
  }
  const root = await git(cwd, ['rev-parse', '--show-toplevel']).catch(e => {
    if (/not a git repository|不是一个 git 仓库/i.test(e.message)) return ''
    throw e
  })
  check(root, '这里不是 Git 仓库。新项目请先初始化。')
  return realpath(root.trimEnd())
}
async function status(cwd) {
  const out = await git(cwd, ['status', '-z', '--no-renames', '-uall'])
  return out.split('\0').filter(Boolean).map(s => ({
    x: s[0], y: s[1], name: s.slice(3), conflict: /^(DD|AU|UD|UA|DU|AA|UU)/.test(s)
  }))
}
async function indexVersion(cwd) {
  const index = await git(cwd, ['ls-files','--stage','-z'])
  return createHash('sha256').update(index).digest('hex')
}
export async function snapshot(cwd, { filter = '', limit = 150 } = {}) {
  const g = (...args) => git(cwd, args)
  const [index, files, current, head, raw, remotes, stashes, user, email] = await Promise.all([
    indexVersion(cwd),
    status(cwd), g('symbolic-ref', '--short', '-q', 'HEAD').catch(() => ''),
    g('rev-parse', '--verify', 'HEAD').catch(() => ''),
    g('for-each-ref', '--sort=-committerdate', '--format=%(refname)%09%(objectname)%09%(*objectname)%09%(upstream:short)%09%(symref)', 'refs/heads', 'refs/remotes', 'refs/tags'),
    g('remote'), g('stash', 'list', '--format=%H%x09%ct%x09%P%x09%s'),
    g('config', 'user.name').catch(() => ''), g('config', 'user.email').catch(() => '')
  ])
  const refs = lines(raw).map(s => {
    const [ref, oid, peeled, upstream, sym] = s.split('\t')
    return {ref, name: ref.split('/').slice(2).join('/'), kind: ref.split('/')[1], id: peeled || oid, upstream, sym}
  }).filter(r => !r.sym)
  const branch = current.trim()
  const tracking = refs.find(r => r.kind === 'heads' && r.name === branch)?.upstream
  const counts = tracking ? await g('rev-list', '--left-right', '--count', 'HEAD...@{u}').catch(() => '') : ''
  check(!filter || refs.some(r => r.ref === filter), '这个引用已不存在，请重新打开仓库')
  check(Number.isInteger(limit) && limit > 0 && limit <= 3000)
  const revisions = filter ? [filter] : [...(head ? ['HEAD'] : []), '--branches', '--tags', '--remotes']
  const log = await g('log', '--date-order', '-n', String(limit), '--format=%H%x09%P%x09%ct%x09%an%x09%s', ...revisions, '--')
  const history = lines(log).map(s => {
    const [id, parents, time, author, ...title] = s.split('\t')
    return { id, parents: parents.split(' ').filter(Boolean), time: +time, author, title: title.join(' ') }
  })
  return {cwd, index, name:path.basename(cwd), files, branch, tracking, counts:counts.trim().split(/\s+/).map(Number),
    user:user.trim(), email:email.trim(), refs, history, head:head.trim(), remotes:lines(remotes),
    stashes:lines(stashes).map(s => {
      const [id,time,parents,...rest] = s.split('\t')
      return { id, time:+time, extra:parents.split(' ')[2], title:rest.join(' ') }
    })}
}

// Compare merges to their first parent, including stash commits.
async function base(cwd, id) {
  check(hash(id))
  const parents = (await git(cwd, ['show', '-s', '--format=%P', id])).trim()
  return parents ? [parents.split(' ')[0], id] : ['--root', id]
}
export async function filesFor(cwd, id) {
  const out = await git(cwd, ['diff-tree', '--no-commit-id', '-r', '--no-renames', '-z', '--name-status', ...await base(cwd, id), '--'])
  const fields = out.split('\0')
  const files = []
  for (let i=0; i<fields.length-1; i+=2) files.push({ x:fields[i], name:fields[i+1] })
  return files
}
export async function diff(cwd, { id, name, staged }) {
  check(fileOK(name))
  const flags = ['--no-ext-diff', '--no-textconv', '--no-renames', '-U4']
  if (!id) {
    const file = (await status(cwd)).find(f => f.name === name)
    check(file, '文件状态已改变，请刷新')
    if (file.x === '?') {
      const filePath = path.resolve(cwd, name)
      check((await realpath(filePath)) === filePath && (await stat(filePath)).isFile(), '无法预览链接或子仓库')
      const { readFile } = await import('node:fs/promises')
      check((await stat(filePath)).size <= 512000, '新文件过大，暂不预览')
      const text = await readFile(filePath, 'utf8')
      if (text.includes('\0')) return 'Binary files differ'
      return text ? '@@ -0,0 +1 @@\n+' + text.replace(/\n$/, '').replaceAll('\n','\n+') : ''
    }
  }
  const args = id ? ['diff-tree', '-p', '-r', ...await base(cwd, id)] : ['diff', ...(staged ? ['--cached'] : [])]
  const raw = await git(cwd, [...args, ...flags, '--', name])
  const index = raw.search(/^@@/m)
  return index < 0 ? (/Binary files/.test(raw) ? 'Binary files differ' : '') : raw.slice(index, index + 512000)
}
export async function change(cwd, { action, name, message, head, branch, id, email, remote, index, confirmation }) {
  const g = (...args) => git(cwd, args)
  const current = (await g('symbolic-ref', '--short', '-q', 'HEAD').catch(() => '')).trim()
  const tip = (await g('rev-parse', '--verify', 'HEAD').catch(() => '')).trim()
  check(head === tip && current === branch, '当前分支已变化，请刷新后重试')
  switch (action) {
    case 'stageGroup':
    case 'unstageGroup': {
      const all = name==='.'
      check(all || (fileOK(name) && !name.includes('\\') && !name.split('/').some(s=>!s || s==='.')))
      const files = (await status(cwd)).filter(f=>all || f.name.startsWith(name+'/'))
      check(!files.some(f=>f.conflict), '所选范围包含冲突，请先解决冲突，或单独暂存其他文件。')
      const add = action==='stageGroup'
      check(files.some(f=>add ? f.y!==' ' : ![' ','?'].includes(f.x)), '文件状态已变化，请刷新后重试。')
      check(index===await indexVersion(cwd), '暂存区已变化，请刷新后重试。')
      if (add) return g('add','-A','--',name)
      return tip ? g('restore','--staged','--',name) : g('rm','-r','--cached','--',name)
    }
    case 'stage':
    case 'unstage': {
      check(fileOK(name))
      const f = (await status(cwd)).find(f => f.name === name)
      check(f && !f.conflict, '请刷新状态或先在编辑器解决冲突')
      if (action === 'stage') return g('add', '--', name)
      return tip ? g('restore','--staged','--',name) : g('rm','--cached','--',name)
    }
    case 'commit':
      check(current, '当前处于分离状态，请先新建分支。')
      check(message?.trim(), '请填写提交说明')
      check(!(await status(cwd)).some(f => f.conflict), '请先解决冲突')
      check(index === await indexVersion(cwd), '暂存区已变化，请刷新后重新确认本次提交。')
      return g('commit', '-m', message.trim())
    case 'identity':
      check(name?.trim() && email?.includes('@'), '请输入姓名和邮箱')
      await g('config','--local','user.name',name.trim())
      return g('config','--local','user.email',email.trim())
    case 'create':
    case 'switch':
    case 'previewDelete':
    case 'forceDeleteBranch':
    case 'deleteBranch':
    case 'merge':
      check(name && !name.startsWith('-') && !name.includes('@{'), '分支名称无效')
      await g('check-ref-format', 'refs/heads/' + name)
      if (action === 'create') return g('switch', '-c', name)
      if (['deleteBranch','forceDeleteBranch','previewDelete'].includes(action)) {
        check(current && tip, '请先切换到要保留的本地分支。')
        check(name!==current, '不能删除当前分支，请先切换分支。')
        check(hash(id),'目标分支提交无效。')
        const force=action==='forceDeleteBranch'
        const oid = await g('show-ref','--hash','--verify','refs/heads/'+name).catch(()=>'')
        check(oid.trim()===id, '目标分支已变化或不存在，请刷新后重新确认。')
        if (action==='previewDelete') return Number(await g('rev-list','--count',tip+'..'+id,'--'))
        if (force) {
          check(confirmation===id.slice(0,7),'请输入目标分支的 7 位提交哈希。')
        } else {
          // branch -d can check the upstream instead of HEAD. Check HEAD as well.
          const merged=await g('merge-base','--is-ancestor',id,tip).then(()=>true,()=>false)
          check(merged, '无法确认该分支已合入 '+current+'，未删除。请先检查提交历史。')
        }
        try {
          return await g('branch',force?'-D':'-d','--',name)
        } catch (e) {
          if (/worktree|checked out/i.test(e.message)) throw Error('该分支正被其他工作区使用，无法删除。')
          if (/not fully merged/i.test(e.message)) throw Error('该分支尚未合入上游，Git 已阻止删除。')
          throw e
        }
      }
      await g('show-ref','--verify','refs/heads/' + name)
      check(!(await status(cwd)).length, '请先提交或贮藏工作区改动，再切换或合并分支。')
      return action === 'switch' ? g('switch', '--no-guess', name) : g('merge','--ff-only','refs/heads/' + name)
    case 'stash':
      check((await status(cwd)).length, '没有可贮藏的改动。')
      return g('stash','push','-u','-m',message?.trim() || 'GitLoom')
    case 'apply':
      check(hash(id) && lines(await g('stash','list','--format=%H')).includes(id))
      check(!(await status(cwd)).length, '请在工作区干净时恢复贮藏。')
      return g('stash','apply',id)
    case 'fetch':
    case 'pull':
    case 'push':
      check(remote && !remote.startsWith('-') && lines(await g('remote')).includes(remote), '请先配置远程仓库')
      if (action === 'fetch') return g('fetch',remote)
      check(current && tip, '请先在本地分支创建提交')
      if (action === 'push') return g('push','-u',remote,'refs/heads/'+current+':refs/heads/'+current)
      check(!(await status(cwd)).length, '请先提交或贮藏工作区改动。')
      return g('pull','--ff-only',remote,'refs/heads/'+current)
    default: throw Error('未知操作')
  }
}
