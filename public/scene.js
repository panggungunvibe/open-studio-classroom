const reduced = matchMedia('(prefers-reduced-motion: reduce)')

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
    if(e.pointerType!=='mouse'||reduced.matches||document.body.classList.contains('viewing')||document.querySelector('dialog[open]')||e.target.closest('form,header,footer')){last=null;return}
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
