// Each work keeps its own color as the exhibition grows or changes order.
const palette = [
  ['#ff5d35', '#241717'], ['#343de9', '#ffffff'], ['#ffcc00', '#221e10'],
  ['#b6f224', '#1e2616'], ['#ff76b2', '#341728'], ['#00d1ae', '#112b28'],
  ['#a284ff', '#201a37'], ['#04bfff', '#102838']
]
const cache = new Map()
export function workCover(work) {
  if (work.teacher && work.cover) return work.cover
  const name = (work.teacher ? work.title : work.author)?.trim() || '未署名'
  const cached = cache.get(work.id)
  if (cached?.name === name) return cached.image

  let hash = 0
  for (const char of work.id) hash = (hash * 31 + char.codePointAt(0)) >>> 0
  const [paper, ink] = palette[(work.colorIndex ?? hash) % palette.length]
  const canvas = document.createElement('canvas')
  canvas.width = 1080
  canvas.height = 500
  const ctx = canvas.getContext('2d')
  ctx.fillStyle = paper
  ctx.fillRect(0, 0, canvas.width, canvas.height)
  ctx.fillStyle = ink
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  const setSize = px => { ctx.font = '700 '+px+'px "Helvetica Neue", "PingFang SC", "Microsoft YaHei", sans-serif' }
  const available = canvas.width * .86
  setSize(180)
  let lines = [name]
  if (ctx.measureText(name).width > available * 1.7) {
    const chars = typeof Intl.Segmenter === 'function'
      ? [...new Intl.Segmenter(undefined, {granularity:'grapheme'}).segment(name)].map(part=>part.segment)
      : Array.from(name)
    const middle = Math.ceil(chars.length / 2)
    lines = [chars.slice(0,middle).join(''), chars.slice(middle).join('')]
  }
  const widest = Math.max(...lines.map(line => ctx.measureText(line).width))
  const size = Math.min(180, Math.floor(180 * available / Math.max(1,widest)))
  setSize(size)
  lines.forEach((line, i) => ctx.fillText(line, 540, 250 + (i - (lines.length-1)/2) * size * 1.14))
  const image = canvas.toDataURL('image/png')
  cache.set(work.id,{name,image})
  return image
}
