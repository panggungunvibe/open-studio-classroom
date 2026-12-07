import { byteRange, handleFiles } from './files.mjs'
import { assertSameOrigin, ensureOwnerCookie, handleWorks } from './works.mjs'
import { durableFiles } from './durable-files.mjs'

const message = (error, status) => Response.json({error}, {
  status, headers: {'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'}
})

// Pages can return the entire bundled MP4 on a cold request for a byte range.
// Serve partial content for players that use ranges to start playback or seek.
async function sampleVideo(request,assets) {
  const full = await assets.fetch(new Request(request.url,{method:'GET'}))
  if (!full.ok) return full
  const data = await full.arrayBuffer()
  const range = byteRange(request.headers.get('Range'),data.byteLength)
  const headers = new Headers(full.headers)
  headers.set('Accept-Ranges','bytes')
  if (range === false) {
    headers.set('Content-Range','bytes */'+data.byteLength)
    headers.set('Content-Length','0')
    return new Response(null,{status:416,headers})
  }
  if (!range) return new Response(request.method==='HEAD' ? null : data,{headers})
  headers.set('Content-Range',`bytes ${range.offset}-${range.offset+range.length-1}/${data.byteLength}`)
  headers.set('Content-Length',String(range.length))
  return new Response(request.method==='HEAD' ? null : data.slice(range.offset,range.offset+range.length),{status:206,headers})
}

export default {
  async fetch(request, bindings, ctx) {
    try {
      const url = new URL(request.url)
      const pathname = url.pathname
      if (pathname.startsWith('/api/') || pathname.startsWith('/uploads/')) {
        assertSameOrigin(request)
        const env = {DB:bindings.DB, FILES:bindings.FILES || durableFiles(bindings.FILE_STORE)}
        return await handleFiles(request,env,url,ctx)
          || await handleWorks(request,env,url)
          || message('找不到这个接口。',404)
      }
      if (!['GET','HEAD'].includes(request.method)) return message('请求方式不受支持。',405)
      if (pathname === '/assets/teacher-digital-human.mp4' && request.headers.has('Range')) {
        return await sampleVideo(request,bindings.ASSETS)
      }
      const asset = await bindings.ASSETS.fetch(request)
      if (request.method !== 'GET' || !['/','/index.html'].includes(pathname) || !asset.ok) return asset
      const response = new Response(asset.body,asset)
      const cookie = ensureOwnerCookie(request)
      if (cookie) response.headers.set('Set-Cookie',cookie)
      response.headers.set('Cache-Control','private, no-store')
      return response
    } catch (error) {
      if (!error.status) console.error('课堂请求失败',error.name,error.message)
      return message(error.status ? error.message : '作品库暂时不可用，请稍后再试。',error.status || 500)
    }
  }
}
