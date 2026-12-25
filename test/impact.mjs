import test from 'node:test'
import assert from 'node:assert/strict'
import {explain} from '../public/impact.js'

test('read-only and dry runs do not claim writes',()=>{
  for(const line of ['clean -n','clean -fdn','add -n -- f','commit --dry-run','branch -v','branch -avv','remote -v','tag --list','push --dry-run -u origin main']){
    const {branch,work,index,upstream,risk}=explain(line.split(' '),'manual')
    assert.deepEqual([branch,work,index,upstream,risk],['不变','不变','不变','不变',1],line)
  }
})

test('options depend on command, value and path boundary',()=>{
  const check=line=>explain(line.split(' '),'manual')
  assert.equal(check('branch -M new').risk,3)
  assert.match(check('branch -u origin/dev').upstream,/origin\/dev/)
  assert.match(check('push --delete origin old').remote,/删除.*old/)
  assert.equal(check('restore -SW -- f').index,'更新所选内容')
  assert.equal(check('restore -SW -- f').risk,3)
  assert.equal(check('commit -n -m --dry-run').branch,'新增提交')
  assert.equal(check('clean -f -- -n').risk,3)
  assert.equal(check('clean -e -n -f').risk,3)
})

test('switch identifies the start point, tracking policy and new branch',()=>{
  const result=explain(['switch','--no-track','-c','feature_a','origin/indoor_dev'],'manual',{},'main')
  assert.deepEqual(result.parts.map(pair=>pair[1]),['切换分支','不建立上游','创建分支','新分支名','起点'])
  assert.equal(result.upstream,'新分支无上游')
  assert.match(result.branch,/main → feature_a/)
})

test('reset distinguishes a trailing separator from a pathspec',()=>{
  const reset=mode=>explain(['reset',mode,'HEAD~1','--'],'tool')
  assert.equal(reset('--soft').branch,'移动当前分支指针')
  assert.equal(reset('--soft').index,'保留')
  assert.equal(reset('--mixed').index,'重置')
  assert.match(reset('--hard').work,/覆盖/)
  assert.equal(explain(['reset','HEAD','--','a.txt'],'manual').branch,'不移动 HEAD')
})

test('remote writes, upstream changes, branch deletion and unknown commands',()=>{
  assert.equal(explain(['fetch','origin'],'fetch').remote,'仅读取')
  assert.equal(explain(['push','origin','main'],'push').upstream,'不变')
  assert.match(explain(['push','-u','origin','main'],'push').upstream,/设置/)
  assert.equal(explain(['branch','-D','--','old'],'forceDeleteBranch').risk,3)
  assert.equal(explain(['custom-alias'],'manual').remote,'未知')
})

test('branch copies do not switch, and overwriting a branch is high risk',()=>{
  const copy=explain(['branch','-c','backup'],'manual',{},'main')
  assert.match(copy.parts[1][1],/复制/)
  assert.equal(copy.work,'不变')
  assert.equal(explain(['branch','-C','backup'],'manual',{},'main').risk,3)
  assert.equal(explain(['branch','-a'],'manual',{},'main').branch,'不变')
})
