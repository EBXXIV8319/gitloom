import { app, BrowserWindow, clipboard, dialog, ipcMain, Menu, protocol, session, shell } from 'electron'
import { mkdirSync } from 'node:fs'
import { readFile, writeFile } from 'node:fs/promises'
import { dirname, join, relative } from 'node:path'
import { openRepo, snapshot, filesFor, diff, change, detectGit, probeGit, useGit } from './git.js'
import { practice } from './practice.js'
import { diagnostics } from './diagnostics.js'

const data = join(dirname(process.execPath), 'Data')
const logDir = join(data,'Logs')
const logs = diagnostics(logDir)
app.commandLine.appendSwitch('lang', 'zh-CN')
const savedGit = join(data, 'git-path.txt')
let candidate
try {
  mkdirSync(data, { recursive:true })
  app.setPath('userData', data)
  app.setPath('sessionData', data)
  app.setPath('crashDumps', join(data, 'CrashDumps'))
  app.setAppLogsPath(logDir)
} catch {
  dialog.showErrorBox('GitLoom', '无法写入 Data，请将完整的 GitLoom 文件夹解压到可写位置。')
  app.exit(1)
}

const root = 'gitloom://app/'
protocol.registerSchemesAsPrivileged([{ scheme:'gitloom', privileges:{ standard:true, secure:true } }])
const repos = new Set()
let win

async function demo() {
  const marker = join(data, 'practice.json')
  const previous = await readFile(marker, 'utf8').catch(()=>'')
  if (previous) {
    const folder = JSON.parse(previous)
    if (/^practice-[a-zA-Z0-9]+[\\/]aurora-web$/.test(folder)) {
      const repo = await openRepo(join(data,folder)).catch(()=>null)
      if (repo) return repo
    }
  }
  const repo = await practice(data)
  await writeFile(marker, JSON.stringify(relative(data,repo)))
  return repo
}

async function request(payload) {
  const {op,cwd} = payload
  if (op==='logs') return logs.list()
  if (op==='logFolder') {
    if (await shell.openPath(logDir)) throw Error('无法打开日志目录')
    return true
  }
  if (op==='copyLog' && typeof payload.text==='string') {
    clipboard.writeText(payload.text.slice(0,12000))
    return true
  }
  if (op==='detectGit') {
    const preferred = (await readFile(savedGit,'utf8').catch(()=>'')).trim()
    candidate = await detectGit(preferred)
    return {info:candidate, remembered:!!candidate?.supported && candidate.file===preferred}
  }
  if (op==='chooseGit') {
    const {filePaths} = await dialog.showOpenDialog(win,{
      title:'选择可信的 git.exe',properties:['openFile','dontAddToRecent'],
      filters:[{name:'Git',extensions:['exe']}]
    })
    if (!filePaths.length) return null
    const info = await probeGit(filePaths[0])
    if (!info) throw Error('所选文件不是可用的 git.exe，请检查文件和版本。')
    candidate=info
    return info
  }
  if (op==='installGit') {
    await shell.openExternal('https://git-scm.com/install/windows')
    return true
  }
  if (op==='useGit') {
    if (!candidate?.supported) throw Error('请先检测 Git。')
    const file=candidate.file
    await writeFile(savedGit,file,'utf8')
    useGit(file)
    return true
  }
  if (op==='browse') {
    const result = await dialog.showOpenDialog(win,{
      title:'选择本地项目',properties:['openDirectory','createDirectory','dontAddToRecent']
    })
    return result.filePaths[0] || ''
  }
  if (op==='open' || op==='init' || op==='demo') {
    const dir = op==='demo' ? await demo() : await openRepo(cwd,op==='init')
    repos.add(dir)
    return {...await snapshot(dir),windows:true}
  }
  if (!repos.has(cwd)) throw Error('请重新打开仓库')
  if (op==='state') return snapshot(cwd,payload)
  if (op==='files') return filesFor(cwd,payload.id)
  if (op==='diff') return diff(cwd,payload)
  if (op==='copy' && /^[0-9a-f]{40,64}$/.test(payload.id)) {
    clipboard.writeText(payload.id)
    return true
  }
  if (op==='change') {
    if (payload.action==='previewDelete') return change(cwd,payload)
    await change(cwd,payload)
    return true
  }
  throw Error('未知操作')
}

async function launch() {
  await app.whenReady()
  Menu.setApplicationMenu(null)
  session.defaultSession.setPermissionRequestHandler((_,__,callback)=>callback(false))
  const assets = new Map([
    ['index.html','text/html'], ['app.js','text/javascript'], ['style.css','text/css'],
    ['icons.svg','image/svg+xml'], ['logo.svg','image/svg+xml'], ['ridge.svg','image/svg+xml']
  ])
  protocol.handle('gitloom',async ({url})=>{
    const name = new URL(url).pathname.slice(1)
    if (!url.startsWith(root) || !assets.has(name)) return new Response(null,{status:404})
    return new Response(await readFile(join(app.getAppPath(),'public',name)),{headers:{
      'Content-Type':assets.get(name)+'; charset=utf-8',
      'Content-Security-Policy':"default-src 'self'; connect-src 'none'; style-src 'self' 'unsafe-inline'; object-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'"
    }})
  })
  win = new BrowserWindow({
    width:1400,height:900,minWidth:850,minHeight:580,show:false,title:'GitLoom',
    backgroundColor:'#f6f8fa',icon:join(app.getAppPath(),'GitLoom.ico'),
    webPreferences:{
      preload:join(app.getAppPath(),'preload.cjs'),
      sandbox:true, nodeIntegration:false, contextIsolation:true
    }
  })
  win.webContents.setWindowOpenHandler(()=>({action:'deny'}))
  win.webContents.on('will-navigate',event=>event.preventDefault())
  ipcMain.handle('repository',async (event,payload)=>{
    if (event.senderFrame!==win.webContents.mainFrame || event.senderFrame.url!==root+'index.html')
      throw Error('非法请求')
    try { return {data:await request(payload)} }
    catch(error) {
      if (error.gitCommand || error.code) {
        const diagnostic=await logs.record(error,payload)
        return {error:diagnostic.title,diagnostic}
      }
      return {error:error.message}
    }
  })
  win.once('ready-to-show',()=>win.show())
  await win.loadURL(root+'index.html')
}

if (!app.requestSingleInstanceLock()) app.quit()
else {
  app.on('second-instance',()=>{
    if (!win) return
    if (win.isMinimized()) win.restore()
    win.show()
    win.focus()
  })
  app.on('window-all-closed',()=>app.quit())
  launch().catch(error=>{
    dialog.showErrorBox('GitLoom',error.message)
    app.quit()
  })
}
