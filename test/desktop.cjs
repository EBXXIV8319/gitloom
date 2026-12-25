// Optional Windows smoke test. Close other GitLoom instances before running.
const { chromium } = require(process.env.GITLOOM_PLAYWRIGHT || 'playwright-core')
const { spawn, execFileSync } = require('node:child_process')
const { copyFileSync, existsSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } = require('node:fs')
const { join } = require('node:path')
const { tmpdir } = require('node:os')
const { setTimeout: delay } = require('node:timers/promises')
const assert = require('node:assert/strict')

async function test(executable) {
  const base = mkdtempSync(join(process.env.RUNNER_TEMP || tmpdir(), 'gitloom-smoke-'))
  const exe = join(base, 'GitLoom.exe')
  copyFileSync(executable, exe)
  const port = 20000 + Math.floor(Math.random() * 20000)
  const url = 'http://127.0.0.1:' + port
  const webviewArgs = ['--remote-debugging-port=' + port]
  if (process.env.GITHUB_ACTIONS) {
    webviewArgs.push('--disable-gpu', '--disable-backgrounding-occluded-windows', '--disable-renderer-backgrounding')
  }
  const child = spawn(exe, [], {
    cwd: base,
    windowsHide: true,
    env: {
      ...process.env,
      GIT_CONFIG_GLOBAL: join(base, 'testconfig'),
      GIT_CONFIG_NOSYSTEM: '1',
      WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: webviewArgs.join(' ')
    }
  })
  let browser
  try {
    const deadline = Date.now() + 60000
    for (;;) {
      assert.equal(child.exitCode, null, 'GitLoom exited. Close other instances first.')
      if (await fetch(url + '/json/version', {signal:AbortSignal.timeout(1500)}).then(r => r.ok, () => false)) break
      if (Date.now() >= deadline) {
        const profile = join(base, 'Data', 'WebView2')
        if (process.env.GITHUB_ACTIONS) {
          if(existsSync(profile))console.error('WebView profile entries:', readdirSync(profile))
          execFileSync('powershell.exe',['-NoProfile','-Command',
            'Add-Type -AssemblyName UIAutomationClient; '+
            '$p=Get-Process -Id '+child.pid+'; $p | Select-Object MainWindowTitle,Responding,SessionId | Format-List; '+
            'if($p.MainWindowHandle){$w=[System.Windows.Automation.AutomationElement]::FromHandle($p.MainWindowHandle); '+
            '$w.FindAll([System.Windows.Automation.TreeScope]::Children,[System.Windows.Automation.Condition]::TrueCondition) | ForEach-Object { $_.Current.Name }}; '+
            'Get-Process msedgewebview2 -ErrorAction SilentlyContinue | Measure-Object | Select-Object Count | Format-List'
          ],{stdio:'inherit',windowsHide:true})
        }
        throw Error('WebView2 did not start within 60s. Profile created: ' + existsSync(profile))
      }
      await delay(150)
    }
    browser = await chromium.connectOverCDP(url, { timeout: 5000 })
    const ctx = browser.contexts()[0]
    const page = ctx.pages()[0] || await ctx.waitForEvent('page')
    await page.setViewportSize({width:1280,height:800})
    const errors=[]
    page.on('pageerror',e=>errors.push(e.message))
    page.setDefaultTimeout(15000)
    const cmd = key => page.click('.term-actions [data-cmd=' + key + ']')
    const practice = () => join(base, 'Data', JSON.parse(readFileSync(join(base, 'Data/practice.json'))))
    const git = (...args) => execFileSync('git', args, {
      cwd: practice(),
      env: { ...process.env, GIT_CONFIG_GLOBAL: join(base, 'testconfig'), GIT_CONFIG_NOSYSTEM: '1' },
      encoding: 'utf8'
    }).trim()
    const execute = async action => {
      await action()
      await cmd('execute')
      await page.waitForSelector('#terminal[data-mode=done]')
      assert.match(await page.innerText('.term-actions'), /退出码 0/)
      await cmd('close')
    }

    const chinese = page.locator('[data-lang="zh-CN"]')
    await chinese.waitFor()
    await page.keyboard.press('Tab')
    const contrast = async () => {
      const ratio = await chinese.evaluate(el => {
        const style = getComputedStyle(el)
        const luminance = color => color.match(/\d+/g).map(x => +x / 255)
          .map(x => x <= .04045 ? x / 12.92 : ((x + .055) / 1.055) ** 2.4)
          .reduce((sum, x, i) => sum + x * [.2126, .7152, .0722][i], .05)
        const r = luminance(style.color) / luminance(style.backgroundColor)
        return Math.max(r, 1 / r)
      })
      assert.ok(ratio >= 4.5, 'Language button contrast ' + ratio)
    }
    await contrast()
    await chinese.hover()
    await delay(180)
    await contrast()
    await page.mouse.down()
    await contrast()
    await page.mouse.up()
    await page.waitForSelector('.welcome')
    assert.equal(existsSync(join(base,'Data/practice.json')),false)
    await page.click('.welcome [data-act=demo]')
    const click = action => page.click('[data-act=' + action + ']')
    await page.waitForSelector('.row')
    await page.fill('#query','no-commits-with-this-title')
    await page.click('[data-act=searchHistory]')
    await page.getByText('全部历史无匹配').waitFor()
    await page.click('[data-act=leaveSearch]')
    await page.fill('#query','')
    await click('reference')
    await page.fill('#reference-query', 'merge --squash')
    await page.waitForSelector('#reference-list details[open]')
    assert.match(await page.innerText('#reference-list'), /压缩合并/)
    await page.click('#reference-list details[open] [data-example]')
    assert.equal(await page.inputValue('#cmdline'),'git merge --squash')
    await cmd('preview')
    await page.waitForSelector('#terminal[data-mode=preview]')
    await page.click('.meaning summary')
    await cmd('close')
    await click('work')
    await page.click('.folder[data-name="src"]',{button:'right'})
    await page.click('#branch-menu [data-act=op-stageFile]')
    await page.waitForSelector('#terminal[data-mode=preview]')
    assert.match(await page.innerText('.pending-lines'),/· 2 ·/)
    assert.equal(await page.locator('.meaning').getAttribute('open'),'')
    await cmd('close')
    const initial = git('rev-parse', 'HEAD')
    const bulk = () => page.click('[data-name="."] [data-act=stageGroup]')
    await bulk()
    await page.waitForSelector('#terminal[data-mode=preview]')
    assert.match(await page.innerText('.pending-lines'), /· 3 ·/)
    git('archive', '--format=zip', '--output=late.zip', 'HEAD')
    await cmd('execute')
    await page.waitForSelector('#terminal[data-mode=done]')
    assert.match(await page.innerText('#terminal'), /late\.zip/)
    assert.equal(git('diff', '--cached', '--name-only'), '')
    await cmd('close')
    await execute(bulk)
    assert.equal(git('diff', '--cached', '--name-only').split('\n').length, 4)
    await execute(() => page.click('[data-name="."] [data-act=unstageGroup]'))
    assert.equal(git('diff', '--cached', '--name-only'), '')
    await execute(() => page.click('[data-name="src/theme.ts"] [data-act=stage]'))
    await execute(() => page.click('[data-name="src/theme.ts"] [data-act=unstage]'))
    await execute(() => page.click('[data-name="README.md"] [data-act=stage]'))
    await page.fill('#draft','Update README')
    await click('commit')
    await cmd('close')
    assert.equal(git('rev-parse', 'HEAD'), initial)
    await page.reload()
    await page.waitForSelector('.row')
    await click('work')
    await page.fill('#draft','Update README')
    await execute(() => click('commit'))
    await page.waitForSelector('.row')
    const hint = await page.getAttribute('[data-act=push]','title')
    assert.match(hint,/领先 origin\/main 1 个提交/)
    assert.doesNotMatch(hint,/实际传输数量/)
    assert.equal(git('diff', '--name-only', 'HEAD^', 'HEAD'), 'README.md')
    assert.equal(git('rev-parse', 'origin/main'), initial)
    assert.match(git('status', '--porcelain'), /src\/theme\.ts/)
    assert.match(git('status', '--porcelain'), /Footer\.tsx/)
    await click('push')
    await page.click('[data-act=confirmSync]')
    await page.waitForSelector('#terminal[data-mode=preview]')
    assert.match(await page.innerText('.sync-preview'),/待推送 · 1/)
    await page.click('.sync-preview summary')
    assert.match(await page.innerText('.sync-preview'),/Update README/)
    await cmd('close')
    assert.equal(git('rev-parse','origin/main'),initial)
    await page.keyboard.press('Escape')
    await click('preferences')
    assert.equal(await page.inputValue('#updateAccount'), '')
    if(process.env.GITLOOM_CHECK_RELEASE){
      await click('pref-check')
      await page.waitForFunction(()=>!/^(正在检查更新…)?$/.test(document.querySelector('#version-status').textContent),null,{timeout:25000})
      console.log('Anonymous update check:',await page.innerText('#version-status'))
    }
    await page.uncheck('#autoWatch')
    await page.uncheck('#autoUpdate')
    await click('pref-save')
    // Only local tracking refs are created. No network operation or GitHub page is opened.
    git('remote','add','fork','git@github.com:demo/gitloom.git')
    git('update-ref','refs/remotes/fork/main',initial)
    const head = git('rev-parse','HEAD')
    const contextMenu = id => page.click('.row[data-id="'+id+'"]',{button:'right'})
    await contextMenu(initial)
    await page.waitForSelector('#branch-menu [data-act=op-web]:enabled[data-remote=fork]')
    await page.keyboard.press('Escape')
    await contextMenu(head)
    await page.locator('#branch-menu [data-act=op-web]:disabled').getByText('未在远程跟踪记录中找到此提交').waitFor()
    await page.keyboard.press('Escape')
    await page.setViewportSize({width:850,height:580})
    const shot = async name => {
      if(process.env.GITLOOM_SHOTS) await page.screenshot({path:join(process.env.GITLOOM_SHOTS,name+'.png')})
    }
    await shot('history')
    await click('map')
    await page.waitForSelector('#commit-map canvas')
    await delay(850)
    await shot('graph')
    await page.click('[data-map=in]')
    await page.getByText('130%',{exact:true}).waitFor()
    await page.click('[data-map=fit]')
    await page.getByText('100%',{exact:true}).waitFor()
    await page.fill('#commit-map input',initial.slice(0,10))
    await page.keyboard.press('Enter')
    await page.waitForSelector('.map-tip.visible')
    // Wait for the canvas to repaint at the search target before sending pointer events.
    await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve()))))
    assert.equal(await page.innerText('.map-tip code'),initial.slice(0,8))
    const canvas = await page.locator('#commit-map canvas').boundingBox()
    const x=canvas.x+canvas.width/2, y=canvas.y+canvas.height/2
    await page.mouse.move(x,y)
    await delay(250)
    assert.match(await page.innerText('.map-tip'),new RegExp(initial.slice(0,8)))
    await shot('graph-hover')
    await page.mouse.down()
    await page.mouse.move(x+60,y+60,{steps:8})
    await page.mouse.up()
    await delay(100)
    await page.mouse.click(x+60,y+60)
    await page.waitForSelector('.row.selected[data-id="'+initial+'"]')
    await page.waitForSelector('#commit-map',{state:'detached'})
    const lines = prefix => Array.from({length:60},(_,i)=>prefix+i+' '+prefix.repeat(100)).join('\n')+'\n'
    const file=join(practice(),'wide.txt')
    writeFileSync(file,lines('left'))
    git('add','wide.txt')
    writeFileSync(file,lines('right'))
    await page.setViewportSize({width:1200,height:720})
    await page.reload()
    await page.waitForSelector('.row')
    await click('work')
    await page.click('.file[data-name="wide.txt"][data-staged=false] button:first-child')
    await page.waitForSelector('.code .del')
    await page.setViewportSize({width:850,height:580})
    await click('split')
    await page.waitForSelector('.diff-pane .del')
    const panes=page.locator('.diff-pane')
    const bounds=await panes.evaluateAll(els=>els.map(el=>el.getBoundingClientRect().toJSON()))
    assert.equal(bounds.length,2)
    assert.ok(bounds[0].width>150 && bounds[1].width>150 && Math.round(bounds[1].right)<=850)
    await panes.first().evaluate(el=>{el.scrollLeft=80;el.scrollTop=120})
    await page.waitForFunction(()=>document.querySelectorAll('.diff-pane')[1].scrollTop===120)
    await panes.last().evaluate(el=>el.scrollLeft=160)
    assert.deepEqual(await panes.evaluateAll(els=>els.map(el=>el.scrollLeft)),[80,160])
    const handle=page.locator('.diff-handle')
    await handle.hover()
    await page.mouse.down()
    await page.mouse.move(bounds[0].right+65,240,{steps:6})
    await page.mouse.up()
    assert.ok((await panes.first().boundingBox()).width>bounds[0].width+40)
    await handle.dblclick()
    assert.equal(await handle.getAttribute('aria-valuenow'),'50')
    await shot('split')
    await page.evaluate(()=>{localStorage.language='en';localStorage.theme='dark'})
    await page.reload()
    await page.waitForSelector('.row')
    await click('map')
    await page.getByText('Commit graph',{exact:true}).waitFor()
    await delay(850)
    await shot('graph-dark')
    await page.fill('#commit-map input',initial.slice(0,10))
    await page.keyboard.press('Enter')
    await page.waitForSelector('.map-tip.visible')
    await page.keyboard.press('Enter')
    await page.waitForSelector('.row.selected[data-id="'+initial+'"]')
    await page.waitForSelector('#commit-map',{state:'detached'})
    await click('map')
    await page.waitForSelector('#commit-map[open]')
    await page.keyboard.press('Escape')
    await page.waitForSelector('#commit-map',{state:'detached'})
    assert.deepEqual(errors,[])
    console.log('Desktop smoke tests passed:', base)
  } finally {
    await browser?.close()
    child.kill()
  }
}

test(process.argv[2]).catch(err => { console.error(err); process.exitCode = 1 })
