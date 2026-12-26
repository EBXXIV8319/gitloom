import {forceSimulation,forceLink,forceManyBody,forceCollide,forceX,forceY} from '../vendor/d3-force.js'

const clamp=(n,min,max)=>Math.max(min,Math.min(max,n))

export function openMap({repo,esc,ico,select,filter}){
  const box=document.createElement('dialog')
  box.id='commit-map'
  box.setAttribute('aria-label','提交图谱')
  const tool=(key,icon,title)=>'<button type="button" data-map="'+key+'" title="'+title+'" aria-label="'+title+'">'+ico(icon)+'</button>'
  box.innerHTML='<div class="map-head">'+ico('git-fork',20)+'<strong>提交图谱</strong><span class="map-repo">'+esc(repo.name)+' / '+esc(filter||'所有分支')+'</span>'+
    '<div class="spacer"></div><label class="search">'+ico('search')+'<input type="search" placeholder="搜索提交、作者或哈希"></label>'+
    '<div class="map-results" hidden><b role="status"></b>'+tool('prev','arrow-up','上一个匹配项')+tool('next','arrow-down','下一个匹配项')+'</div>'+
    tool('close','x','关闭')+'</div><div class="map-field"><canvas tabindex="0" aria-label="提交图谱"></canvas><div class="map-tip" role="tooltip"></div>'+
    '<div class="map-tools">'+tool('out','minus','缩小')+'<output></output>'+tool('in','plus','放大')+tool('fit','maximize-2','适应窗口')+'</div>'+
    '<div class="map-legend"><span></span></div></div>'
  document.body.append(box)
  box.showModal()
  const find=s=>box.querySelector(s),canvas=find('canvas'),ctx=canvas.getContext('2d'),tip=find('.map-tip'),query=find('input')
  const dark=document.documentElement.dataset.theme==='dark'
  const palette=dark?['#4addb3','#9cafff','#ffb363','#ff86aa','#66d3f5','#c599ff']:['#00715c','#4856bc','#a4530b','#b93260','#106fa1','#8240b2']
  const ink=dark?'#edf4fa':'#243847',surface=dark?'#191e23':'#ffffff'
  const motion=!matchMedia('(prefers-reduced-motion: reduce)').matches
  const nodes=repo.history.map((c,i)=>({...c,refs:[],head:c.id===repo.head,group:-1,near:new Set(),i}))
  const byId=new Map(nodes.map(n=>[n.id,n])),links=[]
  for(const ref of repo.refs)byId.get(ref.id)?.refs.push(ref.name)
  let group=1
  for(const n of nodes){
    if(n.group<0)n.group=n.head?0:group++%palette.length
    n.color=palette[n.group]
    n.parents.forEach((id,i)=>{
      const parent=byId.get(id)
      if(!parent)return
      if(i===0&&parent.group<0)parent.group=n.group
      n.near.add(parent)
      parent.near.add(n)
      links.push({source:n,target:parent,merge:i>0})
    })
    n.radius=n.head?10:n.refs.length?8:n.parents.length>1?7:4.8
    n.text=(n.head?'HEAD  ·  ':'')+(n.refs[0]||n.title)
    n.search=[n.title,n.author,n.id,...n.refs,n.head?'HEAD':''].join(' ').toLowerCase()
    // Keep adjacent commits close in long histories before the forces settle.
    const angle=nodes.length>40?Math.sqrt(n.i)*3.5:n.i*2.4
    n.x=60*Math.cos(angle)*Math.sqrt(n.i)
    n.y=60*Math.sin(angle)*Math.sqrt(n.i)
  }
  const sim=forceSimulation(nodes).stop()
    .force('link',forceLink(links).distance(82).strength(.72))
    .force('repel',forceManyBody().strength(-620).distanceMax(520))
    .force('space',forceCollide(39))
    .force('x',forceX(0).strength(.033)).force('y',forceY(0).strength(.095))
  let remaining=nodes.length>650?28:96
  if(nodes.length<200||!motion){sim.tick(remaining);remaining=0}
  let width,height,scale=1,base=1,dx=0,dy=0,hover=null,drag=null,frame=0
  const results=find('.map-results')
  let hits=nodes,active=-1,hoverLabel=null
  const start=performance.now()
  const order=[...nodes].sort((a,b)=>Number(b.head)-Number(a.head)||b.refs.length-a.refs.length||b.near.size-a.near.size)
  function fit(){
    const xs=nodes.map(n=>n.x),ys=nodes.map(n=>n.y)
    const x0=Math.min(...xs),x1=Math.max(...xs),y0=Math.min(...ys),y1=Math.max(...ys)
    base=scale=Math.min(1.65,(width-150)/Math.max(1,x1-x0),(height-145)/Math.max(1,y1-y0))
    dx=width/2-(x0+x1)*scale/2
    dy=height/2-8-(y0+y1)*scale/2
    paint()
  }
  function size(){
    const ratio=devicePixelRatio
    width=canvas.clientWidth;height=canvas.clientHeight
    canvas.width=width*ratio;canvas.height=height*ratio
    ctx.setTransform(ratio,0,0,ratio,0,0)
    fit()
  }
  function circle(n,r,fill,stroke,line=1){
    ctx.beginPath();ctx.arc(n.sx,n.sy,r,0,2*Math.PI)
    if(fill){ctx.fillStyle=fill;ctx.fill()}
    if(stroke){ctx.lineWidth=line;ctx.strokeStyle=stroke;ctx.stroke()}
  }
  const related=n=>hover?(n===hover||hover.near.has(n)):n.match!==false
  function paint(){
    if(!frame)frame=requestAnimationFrame(draw)
  }
  function draw(now){
    frame=0
    if(remaining){
      const until=performance.now()+10
      do{sim.tick();remaining--}while(remaining&&performance.now()<until)
      fit()
    }
    const t=motion?clamp((now-start)/710,0,1):1
    const reveal=1-Math.pow(1-t,3)
    const k=clamp(Math.sqrt(scale),.33,1.5)
    ctx.clearRect(0,0,width,height)
    const percent=Math.round(scale/base*100)+'%'
    if(find('output').textContent!==percent)find('output').textContent=percent
    const animating=motion&&sim.alpha()>.02&&drag?.moved&&drag.node
    if(animating)sim.tick()
    for(const n of nodes){
      n.sx=width/2+(dx+n.x*scale-width/2)*(.7+.3*reveal)
      n.sy=height/2+(dy+n.y*scale-height/2)*(.7+.3*reveal)
      n.r=n.radius*k
      n.label=null
    }
    for(const {source:a,target:b,merge} of links){
      const hot=hover&&(a===hover||b===hover)
      ctx.globalAlpha=reveal*(hot?.96:related(a)&&related(b)?.48:.095)
      ctx.strokeStyle=merge?b.color:a.color
      ctx.lineWidth=hot?2.4:1.35
      ctx.beginPath();ctx.moveTo(a.sx,a.sy);ctx.lineTo(b.sx,b.sy);ctx.stroke()
      if(hot&&motion){
        const phase=(now%1450)/1450
        circle({sx:a.sx+(b.sx-a.sx)*phase,sy:a.sy+(b.sy-a.sy)*phase},2.6,ctx.strokeStyle)
      }
    }
    const busy=[]
    if(hover){
      const w=tip.offsetWidth,h=tip.offsetHeight
      const left=hover.sx+26+w>width?hover.sx-26-w:hover.sx+26
      const x=clamp(left,10,width-w-10),y=clamp(hover.sy-h/2,10,height-h-10)
      tip.style.left=x+'px'
      tip.style.top=y+'px'
      busy.push([x-4,y-4,x+w+4,y+h+4])
    }
    for(const n of nodes){
      if(n.sx<0||n.sy<0||n.sx>width||n.sy>height)continue
      ctx.globalAlpha=reveal*(related(n)?1:.22)
      const selected=n===hover||!hover&&query.value&&n.match
      if(selected||n.head){
        circle(n,n.r+9,n.color+'22')
        circle(n,n.r+4,null,n.color,1.4)
      }
      circle(n,n.r+(selected?2:0),n.color,surface,1.6)
      if(n.parents.length>1||n.head)circle(n,n.r*.4,surface)
      busy.push([n.sx-n.r-4,n.sy-n.r-4,n.sx+n.r+4,n.sy+n.r+4])
    }
    const overlaps=(a,b)=>a[0]<b[2]&&a[2]>b[0]&&a[1]<b[3]&&a[3]>b[1]
    for(const n of order){
      const key=n.head||n.refs.length
      if(n===hover||!related(n)||(!key&&scale<.58&&!hover)||n.sx<0||n.sy<0||n.sx>width||n.sy>height)continue
      ctx.font=(key?'600 13px ':'12px ')+'"Segoe UI","Microsoft YaHei UI",sans-serif'
      let s=n.text.slice(0,50)
      while(ctx.measureText(s).width>145)s=s.slice(0,-1)
      if(s!==n.text)s+='…'
      const w=ctx.measureText(s).width+18,h=key?26:20
      const x=clamp(n.sx-w/2,8,width-w-8),gap=n.r+10
      for(const y of [n.sy+gap,n.sy-gap-h]){
        const area=[x,y,x+w,y+h]
        if(y<5||y+h>height-52||busy.some(r=>overlaps(area,r)))continue
        busy.push(area);n.label=area
        ctx.globalAlpha=reveal
        ctx.beginPath();ctx.roundRect(x,y,w,h,6)
        ctx.fillStyle=surface;ctx.fill()
        if(key){ctx.fillStyle=n.color+'16';ctx.fill();ctx.lineWidth=1;ctx.strokeStyle=n.color+'55';ctx.stroke()}
        ctx.fillStyle=key?n.color:ink;ctx.textBaseline='middle';ctx.fillText(s,x+9,y+h/2)
        break
      }
    }
    ctx.globalAlpha=1
    if(t<1||motion&&hover||animating)paint()
  }
  function highlight(n){
    if(n===hover)return
    hoverLabel=n?.label
    hover=n
    canvas.style.cursor=n?'pointer':'grab'
    tip.classList.toggle('visible',!!n)
    if(n){
      tip.style.setProperty('--node',n.color)
      tip.innerHTML='<div><code>'+esc(n.id.slice(0,8))+'</code><time>'+new Date(n.time*1000).toLocaleString()+'</time></div><strong>'+esc(n.title)+'</strong><div>'+ico('user-round',14)+'<span class="map-author">'+esc(n.author)+'</span></div>'+
        (n.refs.length?'<footer>'+ico('git-branch',14)+esc(n.refs.join(' · '))+'</footer>':'')
    }
    paint()
  }
  function hit(x,y){
    // The card replaces the label. Keep its original hit area until the pointer leaves.
    const inside=r=>r&&x>=r[0]&&x<=r[2]&&y>=r[1]&&y<=r[3]
    if(inside(hoverLabel))return hover
    let closest=null,distance=Infinity
    for(const n of order){
      if(inside(n.label))return n
      const d=Math.hypot(n.sx-x,n.sy-y)
      if(d<Math.max(n.r+6,10)&&d<distance){closest=n;distance=d}
    }
    return closest
  }
  function zoom(f,x=width/2,y=height/2){
    remaining=0
    const next=clamp(scale*f,base/3,Math.max(5,base*5))
    dx=x+(dx-x)*next/scale;dy=y+(dy-y)*next/scale;scale=next
    highlight(null);paint()
  }
  function choose(n){
    if(!n)return
    box.close();select(n.id)
  }
  canvas.onwheel=e=>{e.preventDefault();zoom(Math.exp(-e.deltaY*.0015),e.offsetX,e.offsetY)}
  canvas.onpointerdown=e=>{
    if(e.button!==0)return
    remaining=0
    canvas.setPointerCapture(e.pointerId)
    drag={x:e.offsetX,y:e.offsetY,node:hit(e.offsetX,e.offsetY),dx,dy,moved:false}
  }
  canvas.onpointermove=e=>{
    const x=e.offsetX,y=e.offsetY
    if(!drag)return highlight(hit(x,y))
    if(!drag.moved&&Math.hypot(x-drag.x,y-drag.y)<4)return
    drag.moved=true;highlight(null);canvas.style.cursor='grabbing'
    if(drag.node){
      drag.node.fx=drag.node.x=(x-dx)/scale
      drag.node.fy=drag.node.y=(y-dy)/scale
      sim.alpha(.15)
    }else{dx=drag.dx+x-drag.x;dy=drag.dy+y-drag.y}
    paint()
  }
  canvas.onpointerleave=()=>{if(!drag)highlight(null)}
  canvas.onpointerup=e=>{
    if(drag&&!drag.moved)choose(drag.node)
    drag=null;canvas.style.cursor='grab'
  }
  canvas.onpointercancel=()=>{drag=null;highlight(null)}
  function locate(step){
    if(!hits.length)return
    if(active<0)active=step<0?hits.length-1:0
    else active=(active+step+hits.length)%hits.length
    const n=hits[active]
    results.querySelector('b').textContent=(active+1)+' / '+hits.length
    remaining=0
    scale=Math.max(scale,1);dx=width/2-n.x*scale;dy=height/2-n.y*scale
    highlight(n);paint()
  }
  query.oninput=()=>{
    const q=query.value.toLowerCase().trim()
    hits=nodes.filter(n=>(n.match=n.search.includes(q)))
    results.hidden=!q
    results.querySelector('b').textContent=q?'匹配 '+hits.length:''
    for(const button of results.querySelectorAll('button'))button.disabled=!hits.length
    active=-1;highlight(null);paint()
  }
  box.onkeydown=e=>{
    if(e.key==='Enter'&&e.target===query&&!e.isComposing){
      e.preventDefault()
      if(hits.length){locate(0);canvas.focus()}
      return
    }
    if(e.target!==canvas)return
    if(e.key==='Enter'){
      // Closing restores focus to the launcher. Do not let Enter activate it again.
      e.preventDefault()
      if(!e.repeat)choose(hover)
    }
    if(e.key==='+'||e.key==='-')zoom(e.key==='+'?1.3:1/1.3)
    if(e.key.startsWith('Arrow')&&hits.length){
      e.preventDefault();locate(['ArrowUp','ArrowLeft'].includes(e.key)?-1:1)
    }
  }
  box.onclick=e=>{
    const op=e.target.closest('[data-map]')?.dataset.map
    if(op==='close')box.close()
    if(op==='prev'||op==='next'){locate(op==='prev'?-1:1);canvas.focus()}
    if(op==='in'||op==='out')zoom(op==='in'?1.3:1/1.3)
    if(op==='fit'){highlight(null);fit()}
  }
  find('.map-legend span').textContent='已加载 · '+nodes.length+' 个提交'
  const observer=new ResizeObserver(size)
  observer.observe(canvas)
  box.onclose=()=>{observer.disconnect();cancelAnimationFrame(frame);sim.stop();box.remove()}
  canvas.focus()
}
