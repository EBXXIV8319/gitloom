import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, writeFile, readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { diagnose, diagnostics } from '../diagnostics.js'
import { git } from '../git.js'

test('local permissions, SSH and HTTPS get distinct guidance',()=>{
  const title=(gitCommand,message)=>diagnose({gitCommand,message},{action:gitCommand}).title
  assert.match(title('add',"error: open('a.txt'): Permission denied"),/本地/)
  assert.match(title('push','git@host: Permission denied (publickey).'),/SSH/)
  assert.match(title('push','fatal: Authentication failed'),/登录/)
  assert.match(title('fetch','fatal: cannot open .git/FETCH_HEAD: Permission denied'),/本地/)
  assert.match(title('pull','permission denied'),/尚未确定/)
  assert.match(title('push','! [rejected] main -> main (non-fast-forward)'),/快进/)
  assert.match(title('push','remote: GH006: Protected branch'),/受保护/)
  assert.match(title('fetch','fatal: unable to access: 403'),/远程拒绝/)
})

test('real locked index includes Git exit code but not command arguments',async()=>{
  const dir=await mkdtemp(join(tmpdir(),'gitloom-errors-'))
  await git(dir,['init','-b','main'])
  await writeFile(join(dir,'.git','index.lock'),'')
  await assert.rejects(git(dir,['add','--','secret-argument']),e=>{
    const r=diagnose(e,{action:'stage'})
    assert.match(r.title,/锁定/)
    assert.equal(r.command,'add')
    assert.ok(r.code>0)
    assert.doesNotMatch(r.detail,/secret-argument/)
    return true
  })
})

test('diagnostics are redacted on disk and after reopening, and limited to 50',async()=>{
  const dir=await mkdtemp(join(tmpdir(),'gitloom-logs-'))
  const log=diagnostics(dir)
  const message='fatal: Authentication failed for https://name:SECRET@example.org/a?key=SECRET\nAuthorization: Bearer SECRET\ntoken=SECRET'
  await Promise.all(Array.from({length:51},(_,i)=>log.record({message,gitCommand:'push',exitCode:i},{action:'push',message:'SECRET'})))
  const history=await diagnostics(dir).list()
  assert.equal(history.length,50)
  assert.equal(history[0].code,50)
  assert.doesNotMatch(await readFile(join(dir,'git-errors.json'),'utf8'),/SECRET/)
})
