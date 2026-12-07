const reduced = matchMedia('(prefers-reduced-motion: reduce)')
const wrap = (i,n) => ((i%n)+n)%n
const directions = [[.87,.64],[-.96,-.42],[.76,-.94],[-.67,.91],[-.36,-.89],[1,.28],[-1,.12],[.32,.93],[.35,-.86],[-.73,.83],[.99,-.44],[-.94,-.57],[.65,.89]]

export function mountField(host,{hover,change,openMedia}) {
  let works=[],tiles=[],position=0,target=0,active=-1,raf=0,lastTime=0,mx=0,my=0,px=0,py=0,drag=null,blockedUntil=0,live=true
  function draw(time) {
    raf=0
    if (!live || document.hidden || !works.length) return
    const dt=Math.min(40,time-lastTime || 16);lastTime=time
    const ease=reduced.matches?1:1-Math.exp(-dt/105)
    position+=(target-position)*ease
    mx+=(px-mx)*ease;my+=(py-my)*ease
    if (Math.abs(position-target)<.0007) position=target
    const base=Math.floor(position)
    const w=host.clientWidth,h=host.clientHeight
    const first=base-1
    const small=w<760
    tiles.forEach((button,slot)=>{
      const order=first+wrap(slot-first,tiles.length)
      const depth=order-position
      const wi=wrap(order,works.length),work=works[wi]
      const img=button.firstChild
      if (button.dataset.id!==work.id || button.dataset.version!==(work.updatedAt || '')){
        button.dataset.version=work.updatedAt || ''
        button.dataset.id=work.id
        img.src=work.cover
        button.href=work.url
        img.style.aspectRatio=work.coverRatio || 2.17
        button.setAttribute('aria-label',(work.teacher?'老师范例':work.author || '未署名')+'，《'+work.title+'》')
      }
      const k=Math.pow(2.8/Math.max(.65,2.8+depth),1.36)
      const [dx,dy]=directions[wrap(order,directions.length)]
      const size=(small?Math.min(w*.53,320):Math.min(w*.257,490))*k
      const X=w*.335*dx*k+mx*(small?11:29)*k
      const Y=(h*(small?.33:.35))*dy*k+my*20*k
      button.style.width=(size*Math.min(1,(work.coverRatio || 2.17)/1.6))+'px'
      button.style.transform='translate(-50%,-50%) translate3d('+X+'px,'+Y+'px,0)'
      button.style.zIndex=String(50+first-order)
      button.style.opacity=String(Math.min(1,Math.max(.64,1-depth*.027))*Math.min(1,Math.max(0,(tiles.length-1-depth)*1.4)))
      button.tabIndex=order===Math.round(position)?0:-1
    })
    const current=wrap(Math.round(position),works.length)
    if (current!==active){active=current;change(works[active],active,works.length)}
    if(Math.abs(position-target)>.0001 || Math.abs(mx-px)>.01 || Math.abs(my-py)>.01) schedule()
  }
  function schedule(){if(!raf && live && !document.hidden)raf=requestAnimationFrame(draw)}
  function move(delta){if(!works.length)return;hover('');target+=delta;schedule()}
  host.addEventListener('wheel',e=>{
    e.preventDefault()
    const d=Math.abs(e.deltaY)>=Math.abs(e.deltaX)?e.deltaY:e.deltaX
    move(Math.max(-2,Math.min(2,d*(e.deltaMode===1?16:1)/255)))
  },{passive:false})
  host.addEventListener('pointermove',e=>{
    if(drag && e.pointerId===drag.id){
      const a=e.clientX-drag.x,b=e.clientY-drag.y
      if(!drag.moved && Math.hypot(a,b)>7){drag.moved=true;host.setPointerCapture(e.pointerId)}
      if(drag.moved){target=drag.target-(Math.abs(a)>Math.abs(b)?a:b)/(host.clientWidth<760?140:225);hover('');schedule()}
    }else if(e.pointerType==='mouse'&&!reduced.matches){
      px=e.clientX/host.clientWidth*2-1;py=e.clientY/host.clientHeight*2-1;schedule()
    }
  })
  host.addEventListener('pointerdown',e=>{if(e.isPrimary && e.button===0)drag={id:e.pointerId,x:e.clientX,y:e.clientY,target,moved:false}})
  function release(){if(drag?.moved)blockedUntil=performance.now()+450;drag=null}
  window.addEventListener('pointerup',release);window.addEventListener('pointercancel',release)
  host.addEventListener('pointerleave',()=>{px=py=0;hover('');schedule()})
  host.addEventListener('click',e=>{
    const tile=e.target.closest('.tile')
    if(!tile)return
    if(performance.now()<blockedUntil){e.preventDefault();return}
    if(e.ctrlKey || e.metaKey || e.shiftKey || e.altKey)return
    const work=works.find(w=>w.id===tile.dataset.id)
    if(work && ['video','audio'].includes(work.kind)){
      e.preventDefault()
      openMedia(work)
    }
  })
  host.addEventListener('pointerover',e=>{const tile=e.target.closest('.tile');if(tile&&!drag&&e.pointerType==='mouse')hover(works.find(w=>w.id===tile.dataset.id)?.title||'')})
  host.addEventListener('pointerout',e=>{if(e.target.closest('.tile'))hover('')})
  const observer=new ResizeObserver(schedule);observer.observe(host)
  document.addEventListener('visibilitychange',schedule)
  return {
    setWorks(next,id){
      const chosen=id||works[wrap(Math.round(target),works.length)]?.id
      works=next;active=-1;target=position=Math.max(0,works.findIndex(w=>w.id===chosen))
      const count=works.length?16:0
      if(count!==tiles.length){
        tiles=Array.from({length:count},()=>{const b=document.createElement('a');b.className='tile';b.target='_blank';b.rel='noopener noreferrer';b.draggable=false;const img=new Image();img.alt='';img.draggable=false;b.append(img);return b})
        host.replaceChildren(...tiles)
      }
      schedule()
    },
    step(n){move(Math.round(target)+n-target)},
    visible(value){live=value;if(value)schedule();else{cancelAnimationFrame(raf);raf=0}}
  }
}

// Stamp a fixed screen-space grid against the recent pointer path. Cell size and
// density fall off across each dab, exposing the paper between the red marks.
export function mountTrail(canvas){
  const ctx=canvas.getContext('2d')
  if(!ctx)return
  let dots=new Map(),last=null,raf=0
  function resize(){
    const dpr=Math.min(devicePixelRatio,2)
    canvas.width=innerWidth*dpr;canvas.height=innerHeight*dpr;ctx.setTransform(dpr,0,0,dpr,0,0)
    dots.clear();last=null
  }
  function paint(now){
    raf=0;ctx.clearRect(0,0,innerWidth,innerHeight)
    if(reduced.matches||document.hidden){dots.clear();return}
    for(const [key,d] of dots){
      const k=1-(now-d.time)/d.life
      if(k<=0){dots.delete(key);continue}
      const size=d.size*Math.min(1,k*2.1)
      ctx.fillStyle=d.red?'rgba(230,62,36,'+(k*.80)+')':'rgba(86,82,77,'+(k*.27)+')'
      ctx.fillRect(d.x-size/2,d.y-size/2,size,size)
    }
    if(dots.size)raf=requestAnimationFrame(paint)
  }
  function stamp(x,y,now,speed){
    const radius=Math.min(62,21+speed*.42)
    const pitch=6
    for(let i=Math.floor((x-radius)/pitch);i<=(x+radius)/pitch;i++){
      for(let j=Math.floor((y-radius)/pitch);j<=(y+radius)/pitch;j++){
        const X=i*pitch,Y=j*pitch,dist=Math.hypot(X-x,Y-y)/radius
        if(dist>=1)continue
        const strength=1-dist
        if(Math.random()>.07+strength*.48)continue
        dots.set(i+','+j,{x:X,y:Y,time:now,size:1+strength*(1+Math.random()*3),life:210+Math.random()*350,red:Math.random()>.28})
      }
    }
  }
  window.addEventListener('pointermove',e=>{
    if(e.pointerType!=='mouse'||reduced.matches||document.querySelector('dialog[open]')||e.target.closest('form,header,footer,.gallery-nav')){last=null;return}
    const now=performance.now(),x=e.clientX,y=e.clientY
    if(!last || now-last.time>120){last={x,y,time:now};return}
    const dx=x-last.x,dy=y-last.y,dist=Math.hypot(dx,dy)
    if(dist<2)return
    const steps=Math.min(32,Math.ceil(dist/10))
    for(let n=1;n<=steps;n++)stamp(last.x+dx*n/steps,last.y+dy*n/steps,now,dist*16/Math.max(6,now-last.time))
    last={x,y,time:now};if(!raf)raf=requestAnimationFrame(paint)
  },{passive:true})
  window.addEventListener('resize',resize);resize()
}
