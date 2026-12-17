import { mkdir, mkdtemp, writeFile } from 'node:fs/promises'
import { join, dirname } from 'node:path'
import { git } from './git.js'

export async function practice(dir) {
  await mkdir(dir, { recursive: true })
  const root = await mkdtemp(join(dir, 'practice-'))
  const cwd = join(root, 'aurora-web')
  const bare = join(root, 'origin.git')
  await mkdir(cwd)
  const g = (...args) => git(cwd, args)
  await g('init', '-b','main')
  await g('init','--bare','-b','main',bare)
  await g('config','user.name','Alex Chen')
  await g('config','user.email','alex@example.com')
  await g('config','commit.gpgsign','false')
  await g('config','core.autocrlf','false')
  const write = async (file, text) => {
    await mkdir(dirname(join(cwd,file)),{recursive:true})
    await writeFile(join(cwd,file),text+'\n')
  }
  const authors = ['Alex Chen','Mia Lin','Kevin Wu','Luna Xu']
  async function commit(mins, person, title, file, text) {
    if (file) await write(file,text)
    await g('add','.')
    const date = new Date(Date.now()-mins*60000).toISOString()
    await git(cwd,['commit','-m',title],{GIT_AUTHOR_NAME:authors[person], GIT_AUTHOR_DATE:date,GIT_COMMITTER_DATE:date})
  }
  const navbar = `import { useState } from 'react'
import { Logo } from './Logo'

export function Navbar() {
  const [isOpen, setIsOpen] = useState(false)

  return (
    <nav className="navbar">
      <Logo />
      <Menu open={isOpen} />
    </nav>
  )
}`
  const nav = 'src/components/Navbar.tsx'
  await write('src/styles/navbar.css','.navbar { display: flex; }')
  await write('README.md','# Aurora Web')
  await commit(8500,0,'chore: 初始化 Aurora Web 项目',nav,navbar)
  await commit(5400,1,'feat: 添加全局主题和基础布局','src/theme.ts','export const accent = "#029579"')
  await g('tag','v1.0.0')
  await g('switch','-c','develop')
  await commit(4050,2,'refactor: 提取公共请求方法','src/api.ts','export const get = (url: string) => fetch(url)')
  await g('switch','-c','feature/search')
  await commit(3100,3,'feat: 新增全局搜索组件','src/Search.tsx','export const Search = () => <input type="search" />')
  await g('switch','develop')
  await commit(2090,1,'style: 调整侧边栏间距和图标大小','src/styles/menu.css','.menu { gap: 12px; }')
  await g('switch','main')
  await commit(1470,0,'docs: 更新本地开发指南','README.md','# Aurora Web\n\n## 本地开发\n\nnpm run dev')
  await g('tag','v1.1.0')
  await g('switch','feature/search')
  await commit(1280,3,'perf: 为搜索输入添加防抖处理','src/search.ts','export const delay = 250')
  await g('switch','develop')
  await g('merge','--no-ff','--no-commit','feature/search')
  await commit(930,2,'Merge branch \'feature/search\' into develop')
  await g('switch','-c','feature/auth')
  await commit(380,1,'feat: 支持邮箱验证码登录','src/auth.ts','export function verify(code: string) {\n  return code.length === 6\n}')
  await g('switch','main')
  await g('merge','--no-ff','--no-commit','develop')
  await commit(245,0,'Merge branch \'develop\' into main')
  await g('tag','v1.2.0')
  await g('switch','develop')
  await commit(135,2,'fix: 修复请求超时后重复重试的问题','src/api.ts','export const get = (url: string) => fetch(url, { signal: AbortSignal.timeout(5000) })')
  await g('switch','feature/auth')
  await commit(52,1,'feat: 添加登录状态与路由守卫','src/guard.ts','export const canVisit = (user: User) => !!user')
  await g('switch','main')
  await write('src/styles/navbar.css','.navbar { display: flex; gap: 16px; }\n@media (max-width: 768px) {\n  .navbar { gap: 8px; }\n}')
  await write('src/hooks/useMobile.ts','export const useMobile = () => matchMedia("(max-width: 768px)").matches')
  await commit(12,0,'feat: 优化导航栏在移动端的交互体验',nav,navbar.replace("import { Logo }", "import { useMobile } from '../hooks/useMobile'\nimport { Logo }").replace('  const [isOpen','  const isMobile = useMobile()\n  const [isOpen').replace('    <nav className="navbar">','    <nav className={isMobile ? "navbar mobile" : "navbar"}>\n      {isMobile && <Toggle onClick={() => setIsOpen(!isOpen)} />}'))
  await g('remote','add','origin','../origin.git')
  await g('push','-u','origin','main','develop')
  await write('src/theme.ts','export const accent = "#00a885"')
  await write('src/components/Footer.tsx','export const Footer = () => <footer>Aurora Web</footer>')
  await write('README.md','# Aurora Web\n\n## 本地开发\n\nnpm run dev\n\n## 构建\n\nnpm run build')
  return cwd
}
