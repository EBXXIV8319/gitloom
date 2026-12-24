export function createAccounts({preferences,api,context,git,ico,esc,button,dialog,field,mutate,openDialog}){
  const $=s=>document.querySelector(s)
  const val=id=>$('#'+id)?.value.trim()||''
  const btn=(key,icon,title,cls='',label=title)=>button('net-'+key,icon,title,cls,label)
  const option=(v,label=v,selected=false)=>'<option value="'+esc(v)+'" '+(selected?'selected':'')+'>'+esc(label)+'</option>'
  const select=(id,label,items)=>'<label class="field">'+label+'<select id="'+id+'">'+items+'</select></label>'
  const status=(text,good)=>'<span class="auth-status '+(good?'connected':'')+'">'+esc(text)+'</span>'
  const note=(text,warning=false)=>'<p class="'+(warning?'warning':'')+'">'+esc(text)+'</p>'
  let host='github.com',account='',info,remotes=[],tab='identity',selectedRemote='',scope='local',pendingClone
  const connect=(tool,data={})=>mutate('connection',{tool,host,...data},'')
  function feedback(text,warning=false){
    const out=$('#auth-result')
    if(!out)return
    out.className=warning?'warning':''
    out.textContent=text
  }
  function frame(title,body,action,label){
    dialog(title,body+'<p id="auth-result" role="status"></p>',action?'net-'+action:'',label)
  }
  function accountList(id,label,none){
    return select(id,label,(none?option('',none):'')+info.accounts.map(n=>option(n,n,n===account)).join(''))
  }
  const remoteSelect=()=>select('checkRemote','测试远程',remotes.map(r=>option(r.name,r.name,r.name===selectedRemote)).join(''))
  let committing=false
  function signatureForCommit(){
    committing=true
    scope='local'
    return show('identity')
  }
  function signature(){
    const global=scope==='global'
    return '<div class="auth-row">'+btn('local','folder','当前仓库',global?'':'active')+btn('global','user-round','全局',global?'active':'')+'</div>'+
      note('姓名和邮箱会写入提交，与登录 GitHub 无关。'+(global?'全局设置影响本机其他仓库，仓库级配置优先。':'当前有效身份：'+(context().user||'未设置')+' · '+(context().email||'未设置')))+
      field('name','提交者姓名',global?info.globalName:context().user)+field('email','提交者邮箱',global?info.globalEmail:context().email)+
      '<div class="auth-row">'+btn('save','check','保存署名','primary')+'</div><hr><strong>系统 Git</strong>'+note(git().file)+button('chooseGit','folder-open','更换 git.exe','','更换 git.exe')
  }
  function transport(){
    return '<div class="auth-row"><strong>Git Credential Manager</strong>'+status(!info.gcm?'未检测到':info.manager?'已启用':'未配置',info.gcm&&info.manager)+'</div>'+
      (!info.gcm?note('请安装包含 Git Credential Manager 的 Git for Windows。')+button('installGit','arrow-down','安装 Git','','安装 Git'):!info.manager?btn('helper','settings','为当前仓库启用'):'')+
      note('HTTPS · '+host+'\n仓库绑定：'+(info.bound||'未指定')+'　全局默认：'+(info.globalAccount||'未指定'))+
      accountList('bindUser','HTTPS 账号','自动选择')+'<div class="auth-row">'+btn('bind','git-branch','绑定当前仓库')+btn('default','user-round','设为全局默认')+btn('github','plus','添加账号')+'</div>'+
      '<hr><div class="auth-row"><strong>SSH Agent</strong>'+status(window.localMessage(info.agent),window.localMessage(info.agent).startsWith('已连接'))+'</div>'+
      note('本地公钥：'+(info.keys.join('、')||'未发现默认公钥'))+btn('ssh','terminal','测试 SSH · '+host)+
      (remotes.length?'<hr>'+remoteSelect()+btn('access','circle-check','检查仓库读取权限'):'')
  }
  function github(){
    return '<div class="auth-row host">'+field('authHost','GitHub / Enterprise 主机',host)+btn('host','refresh-cw','切换主机')+'</div>'+
      '<div class="auth-row"><strong>系统账号</strong>'+status(info.listOk?info.accounts.length+' 个账号':'GCM 不可用',info.listOk)+'</div>'+
      (!info.gcm?note('登录需要 Git Credential Manager，请安装包含该组件的 Git for Windows。')+button('installGit','arrow-down','安装 Git','','安装 Git'):
      '<div class="auth-row">'+btn('login','user-round','浏览器登录','primary')+btn('device','terminal','设备码登录')+btn('token','plus','令牌授权')+'</div>')+
      (info.accounts.length?accountList('apiUser','GitHub API 账号')+'<div class="auth-row">'+btn('api','circle-check','验证授权')+btn('renew','refresh-cw','重新授权')+btn('logout','x','注销','danger')+'</div>'+
        (remotes.length?'<hr>'+remoteSelect()+btn('permissions','git-branch','检查仓库权限与分支保护'):''):
        note('登录后可检测 API 授权。Git 传输账号在「连接」中绑定。'))
  }
  function remotePage(){
    return '<div class="auth-row"><strong>远程仓库 · '+remotes.length+'</strong><div class="spacer"></div>'+btn('addRemote','plus','添加远程','primary')+'</div>'+
      (remotes.length?remotes.map((r,i)=>'<div class="remote-entry" data-remote="'+i+'"><strong>'+esc(r.name)+'</strong>'+
        note('抓取：'+r.url.join('、')+'\n推送：'+(r.push.length?r.push:r.url).join('、'))+
        '<div class="auth-row">'+btn('access','circle-check','测试连接')+btn('editRemote','settings','修改')+btn('removeRemote','trash-2','移除','danger')+'</div></div>').join(''):note('尚未添加远程仓库。'))
  }
  async function show(key=tab){
    tab=key
    if(tab!=='remotes'&&tab!=='preferences'){
      info=await api('accounts',{host})
      if(!info.accounts.includes(account))account=info.bound||info.globalAccount||info.accounts[0]||''
    }
    if(tab!=='identity'&&tab!=='preferences')remotes=await api('remotes')
    const pages={preferences:['偏好设置'],identity:['署名',signature],transport:['连接',transport],github:['GitHub',github],remotes:['远程',remotePage]}
    const nav=Object.entries(pages).map(([key,[name]])=>btn(key,'',name,key===tab?'active':'')).join('')
    const tabs='<div class="auth-tabs settings-tabs">'+nav+'</div>'
    if(tab==='preferences')return preferences.show(tabs)
    frame('设置',tabs+'<div class="auth-page">'+pages[tab][1]()+'</div>'+(pendingClone?btn('clone','chevron-left','返回克隆'):''))
    if(tab==='transport')$('#bindUser').value=info.bound||info.globalAccount||''
  }
  async function clone(){
    info=await api('accounts',{host})
    frame('克隆仓库',note('克隆与推送使用 Git 传输账号。协作授权用于 API，能读取不代表能推送。')+field('cloneURL','仓库地址',pendingClone?.url||'','https://github.com/owner/project.git')+
      '<div class="auth-row host">'+field('clonePath','目标目录（新建或空目录）',pendingClone?.path||'','D:/projects/project')+btn('browse','folder-open','浏览')+'</div>'+
      accountList('cloneUser','HTTPS 账号 · '+host,'使用系统凭据')+
      '<div class="auth-row">'+btn('back','chevron-left','返回')+(context()?btn('cloneLogin','user-round','账号与授权'):'')+btn('test','circle-check','测试连接')+'</div>','startClone','预览克隆')
    pendingClone=null
    const picker=$('#cloneUser')
    picker.value=''
    const update=()=>{
      picker.disabled=!val('cloneURL').startsWith('https://'+host+'/')
      if(picker.disabled)picker.value=''
    }
    $('#cloneURL').oninput=update
    update()
  }
  function retry(){
    feedback('克隆未完成。请检查连接和目标目录后重试，已有文件不会被自动清除。',true)
    const b=$('[data-act=net-startClone]')
    if(b)b.textContent='重试克隆'
  }
  async function after(action,data){
    if(data.tool==='test')return
    if(action==='identity'){
      if(committing&&context().user&&context().email){
        committing=false
        $('#modal').close()
        $('#draft')?.focus()
        return
      }
      return show('identity')
    }
    if(['addRemote','editRemote','removeRemote'].includes(data.tool))return show('remotes')
    if(['login','logout'].includes(data.tool))return show('github')
    return show('transport')
  }
  async function run(key,el){
    const row=el.closest('[data-remote]')
    const remote=row?remotes[Number(row.dataset.remote)]:null
    if(val('apiUser'))account=val('apiUser')
    if(val('checkRemote'))selectedRemote=val('checkRemote')
    switch(key){
      case 'preferences':case 'identity':case 'transport':case 'github':case 'remotes':return show(key)
      case 'global':case 'local':scope=key;return show('identity')
      case 'save':return mutate('identity',{name:val('name'),email:val('email'),mode:scope},'署名已更新')
      case 'host':{
        const next=val('authHost').toLowerCase()
        if(!/^[a-z0-9][a-z0-9.-]*[a-z0-9]$/.test(next))throw Error('请输入主机名。')
        host=next;account='';return show('github')
      }
      case 'helper':return connect('helper')
      case 'login':case 'device':case 'renew':return connect('login',{mode:key==='device'?'device':'browser',account:key==='renew'?account:''})
      case 'logout':return frame('注销 '+account,note('将移除 '+host+' 在系统凭据管理器中的此账号，其他仓库也可能受影响。',true)+field('logoutName','输入账号名确认'),'logoutConfirm','预览注销')
      case 'logoutConfirm':return connect('logout',{account,confirmation:val('logoutName')})
      case 'bind':case 'default':{
        account=val('bindUser')
        return connect('bind',{account,mode:key==='default'?'global':'local'})
      }
      case 'token':return frame('个人访问令牌',note('仅发送至 '+host+' 的 API。验证后将使用系统 Git Credential Manager 保存，不写入便携目录。')+
        '<label class="field">令牌<input type="password" id="pat" autocomplete="off" spellcheck="false"></label>','authorize','验证并授权')
      case 'authorize':case 'api':case 'permissions':{
        const save=key==='authorize'
        const text=save?val('pat'):''
        if(save)$('#pat').value=''
        feedback('正在验证…')
        try{
          const result=await api('accountApi',{account,host,text,mode:save?'pat':'check',remote:key==='permissions'?selectedRemote:'',branch:context().branch})
          account=result.login
          if(save)await show('github')
          const permissions=result.permissions
          feedback('API 已授权：'+result.login+(permissions?'\n读取：'+(permissions.pull?'允许':'未授权')+'　推送：'+(permissions.push?'允许':'未授权')+'　当前分支保护：'+(result.protected===undefined?'未知':result.protected?'已启用':'未启用'):''))
        }catch(e){feedback(e.message,true)}
        return
      }
      case 'ssh':case 'access':{
        feedback('检查中…')
        try{feedback(window.localMessage(await api('access',{host,remote:remote?.name||selectedRemote,mode:key})))}
        catch(e){feedback(e.message,true);if(e.diagnostic)throw e}
        return
      }
      case 'clone':return clone()
      case 'cloneLogin':
        const url=val('cloneURL')
        if(url&& !/^(?:https:\/\/[\w.-]+\/|git@[\w.-]+:)[\w./-]+$/.test(url))throw Error('请使用不含凭据的仓库地址。')
        pendingClone={url,path:val('clonePath')}
        return show('github')
      case 'back':return openDialog()
      case 'browse':{
        const path=await api('browse')
        if(path&&$('#clonePath'))$('#clonePath').value=path
        return
      }
      case 'startClone':return connect('clone',{name:val('clonePath'),source:val('cloneURL'),account:val('cloneUser')})
      case 'test':return connect('test',{source:val('cloneURL')||val('remoteURL'),account:val('cloneUser')})
      case 'addRemote':case 'editRemote':{
        frame(remote?'修改远程':'添加远程',field('remoteName','名称',remote?.name||'origin')+
          field('remoteURL','抓取地址',remote?.url[0]||'')+field('pushURL','推送地址（留空使用抓取地址）',remote?.push[0]||'')+
          btn('test','circle-check','测试连接'),remote?'edit':'add','预览命令')
        if(remote)$('#remoteName').readOnly=true
        return
      }
      case 'add':case 'edit':return connect(key+'Remote',{remote:val('remoteName'),source:val('remoteURL'),text:val('pushURL')})
      case 'removeRemote':
        frame('移除远程 '+remote.name,note('移除本地配置及跟踪记录，不删除服务器上的仓库。',true)+field('confirmRemote','输入远程名确认'),'remove','预览移除')
        $('[data-act=net-remove]').dataset.name=remote.name
        return
      case 'remove':return connect('removeRemote',{remote:el.dataset.name,confirmation:val('confirmRemote')})
    }
  }
  $('#modal').addEventListener('close',()=>{committing=false;pendingClone=null})
  return {show,run,retry,after,signatureForCommit}
}
