// Optional Windows smoke test. Close other GitLoom instances before running.
const { chromium } = require(process.env.GITLOOM_PLAYWRIGHT || 'playwright-core')
const { spawn, execFileSync } = require('node:child_process')
const { copyFileSync, mkdtempSync, readFileSync } = require('node:fs')
const { join } = require('node:path')
const { tmpdir } = require('node:os')
const { setTimeout: delay } = require('node:timers/promises')
const assert = require('node:assert/strict')

async function test(executable) {
  const base = mkdtempSync(join(tmpdir(), 'gitloom-smoke-'))
  const exe = join(base, 'GitLoom.exe')
  copyFileSync(executable, exe)
  const port = 20000 + Math.floor(Math.random() * 20000)
  const url = 'http://127.0.0.1:' + port
  const child = spawn(exe, [], {
    cwd: base,
    env: {
      ...process.env,
      GIT_CONFIG_GLOBAL: join(base, 'testconfig'),
      GIT_CONFIG_NOSYSTEM: '1',
      WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: '--remote-debugging-port=' + port
    }
  })
  let browser
  try {
    for (let i = 0; i < 150; i++) {
      assert.equal(child.exitCode, null, 'GitLoom exited. Close other instances first.')
      if (await fetch(url + '/json/version').then(r => r.ok, () => false)) break
      await delay(150)
    }
    browser = await chromium.connectOverCDP(url, { timeout: 5000 })
    const ctx = browser.contexts()[0]
    const page = ctx.pages()[0] || await ctx.waitForEvent('page')
    const errors=[]
    page.on('pageerror',e=>errors.push(e.message))
    page.setDefaultTimeout(15000)
    const cmd = key => page.click('.term-actions [data-cmd=' + key + ']')
    const git = (...args) => execFileSync('git', args, {
      cwd: join(base, 'Data', JSON.parse(readFileSync(join(base, 'Data/practice.json')))),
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
    assert.equal(require('node:fs').existsSync(join(base,'Data/practice.json')),false)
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
    assert.deepEqual(errors,[])
    console.log('Reference and staging passed:', base)
  } finally {
    await browser?.close()
    child.kill()
  }
}

test(process.argv[2]).catch(err => { console.error(err); process.exitCode = 1 })
