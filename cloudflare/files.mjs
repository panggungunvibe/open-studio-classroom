import { detectMedia, uploadHeaders } from '../media.mjs'
import { prepareUpload, readOwner, saveUpload, getUploadedWork } from './works.mjs'

const MiB = 1024 * 1024
const sessionLifetime = 7 * 86400
const now = () => Math.floor(Date.now() / 1000)
const fail = (status,message) => Object.assign(new Error(message),{status})
const keyFor = sessionId => 'uploads/' + sessionId

function json(value,status = 200,cookie) {
  const headers = {'Cache-Control':'no-store'}
  if (cookie) headers['Set-Cookie'] = cookie
  return Response.json(value,{status,headers})
}

function partSizeFor(size) {
  if (!Number.isSafeInteger(size) || size < 1) throw fail(400,'请选择有内容的作品文件。')
  // Keep requests below the 100 MB ingress limit and within R2's 10,000 parts.
  const partSize = Math.max(16 * MiB,Math.ceil(size / 10000))
  if (partSize > 99_000_000) throw fail(413,'文件超出此服务的单文件分片容量。')
  return partSize
}

async function startUpload(request,env,url) {
  const prepared = await prepareUpload(request,env,url,url.searchParams.get('editId') || null)
  const total = Number(url.searchParams.get('size'))
  const partSize = partSizeFor(total)
  const id = crypto.randomUUID()
  const upload = await env.FILES.createMultipartUpload(keyFor(id))
  const {cookie,...state} = prepared
  try {
    await env.DB.batch([
      env.DB.prepare('DELETE FROM upload_sessions WHERE expires_at < ?').bind(now()),
      env.DB.prepare('INSERT INTO upload_sessions (id,owner,prepared,upload_id,total_size,part_size,expires_at) VALUES(?,?,?,?,?,?,?)')
        .bind(id,state.owner,JSON.stringify(state),upload.uploadId,total,partSize,now() + sessionLifetime)
    ])
  } catch (error) {
    await upload.abort().catch(() => {})
    throw error
  }
  return json({id,partSize},201,cookie)
}

async function findSession(request,env,id) {
  const owner = await readOwner(request)
  const session = owner && await env.DB.prepare('SELECT * FROM upload_sessions WHERE id=? AND owner=? AND expires_at>=?')
    .bind(id,owner,now()).first()
  if (!session) throw fail(404,'上传已过期或不属于当前浏览器，请重新选择文件。')
  return session
}

async function addPart(request,env,session,number) {
  if (session.phase !== 'open') throw fail(409,'上传已在合并或已完成。')
  const count = Math.ceil(session.total_size / session.part_size)
  if (!Number.isInteger(number) || number < 1 || number > count) throw fail(400,'文件分片编号无效。')
  const expected = Math.min(session.part_size,session.total_size - (number-1) * session.part_size)
  const length = request.headers.get('Content-Length')
  if (!request.body || (length !== null && Number(length) !== expected)) throw fail(400,'文件分片大小不正确。')
  const upload = env.FILES.resumeMultipartUpload(keyFor(session.id),session.upload_id)
  let part
  if (length !== null) {
    part = await upload.uploadPart(number,request.body)
  } else {
    const stream = new FixedLengthStream(expected)
    const result = await Promise.all([upload.uploadPart(number,stream.readable),request.body.pipeTo(stream.writable)])
    part = result[0]
  }
  return json({partNumber:part.partNumber,etag:part.etag})
}

async function inspectFile(env,key,filename,size) {
  const sample = await env.FILES.get(key,{range:{offset:0,length:Math.min(64,size)}})
  if (!sample?.body) throw fail(404,'找不到上传的文件。')
  const {kind,mime} = detectMedia(filename,new Uint8Array(await sample.arrayBuffer()))
  return {kind,mime,filename,size,url:'/'+key}
}

async function readParts(request,session) {
  // R2 part ETags are opaque and can be longer than standard MD5 object ETags.
  const reader = request.body?.getReader()
  if (!reader) throw fail(400,'缺少文件分片清单。')
  const decoder = new TextDecoder()
  let text = '', length = 0
  while (true) {
    const {value,done} = await reader.read()
    if (done) break
    length += value.byteLength
    if (length > 8 * MiB) {
      await reader.cancel()
      throw fail(413,'文件分片清单过大。')
    }
    text += decoder.decode(value,{stream:true})
  }
  let parts
  try { parts = JSON.parse(text+decoder.decode()).parts } catch {}
  if (!Array.isArray(parts) || parts.length !== Math.ceil(session.total_size / session.part_size) ||
    !parts.every((p,index) => p?.partNumber === index+1 && typeof p.etag === 'string' && p.etag.length > 0)) {
    throw fail(400,'文件分片尚未完整上传。')
  }
  return parts.map(({partNumber,etag}) => ({partNumber,etag}))
}

async function finishUpload(request,env,session) {
  if (session.phase === 'done') return json(JSON.parse(session.result))
  const parts = await readParts(request,session)
  const lease = now() + 300
  const change = await env.DB.prepare("UPDATE upload_sessions SET phase='finishing',lock_until=? WHERE id=? AND (phase='open' OR (phase='finishing' AND lock_until<?))")
    .bind(lease,session.id,now()).run()
  if (!change.meta.changes) throw fail(409,'文件正在合并，请稍后重试。')
  try {
    const key = keyFor(session.id)
    // After an interrupted final request the object may already be complete.
    let object = await env.FILES.head(key)
    if (!object) {
      const upload = env.FILES.resumeMultipartUpload(key,session.upload_id)
      object = await upload.complete(parts)
    }
    if (object.size !== session.total_size) throw fail(400,'文件大小与上传声明不符。')
    const state = JSON.parse(session.prepared)
    const file = await inspectFile(env,key,state.filename,object.size)
    const saved = await saveUpload(env,state,file)
    if (!saved.ok) throw fail(saved.status,'保存文件作品失败。')
    const result = await saved.json()
    await env.DB.prepare("UPDATE upload_sessions SET phase='done',result=?,lock_until=0 WHERE id=? AND lock_until=?")
      .bind(JSON.stringify(result),session.id,lease).run()
    return json(result,saved.status)
  } catch (error) {
    // The D1 commit may already have succeeded. Retain the object for an idempotent retry.
    await env.DB.prepare("UPDATE upload_sessions SET phase='open',lock_until=0 WHERE id=? AND lock_until=?")
      .bind(session.id,lease).run()
    throw error
  }
}

async function cancelUpload(env,session) {
  const deleted = await env.DB.prepare("DELETE FROM upload_sessions WHERE id=? AND phase='open'").bind(session.id).run()
  if (deleted.meta.changes) {
    // R2 abort only discards unfinished parts. It never deletes a published object.
    await env.FILES.resumeMultipartUpload(keyFor(session.id),session.upload_id).abort().catch(() => {})
  }
  return new Response(null,{status:204})
}

export function byteRange(header,size) {
  if (!header || !header.startsWith('bytes=')) return null
  const match = /^bytes=(\d*)-(\d*)$/.exec(header)
  if (!match || !(match[1] || match[2])) return false
  const start = match[1] ? Number(match[1]) : Math.max(0,size - Number(match[2]))
  const end = match[1] && match[2] ? Math.min(size-1,Number(match[2])) : size-1
  return start > end || start >= size ? false : {offset:start,length:end-start+1}
}

async function serveUpload(request,env,pathname) {
  const work = await getUploadedWork(env,pathname)
  if (!work) throw fail(404,'找不到这份作品文件。')
  const key = pathname.slice(1)
  const range = byteRange(request.headers.get('Range'),work.size)
  const headers = new Headers(uploadHeaders(work))
  headers.set('X-Content-Type-Options','nosniff')
  headers.set('Accept-Ranges','bytes')
  if (range === false) {
    headers.set('Content-Range','bytes */'+work.size)
    headers.set('Content-Length','0')
    return new Response(null,{status:416,headers})
  }
  const head = request.method === 'HEAD'
  const object = head ? await env.FILES.head(key) : await env.FILES.get(key,range ? {range} : {})
  if (!object) throw fail(404,'找不到这份作品文件。')
  headers.set('Content-Length',String(range?.length ?? object.size))
  headers.set('ETag',object.httpEtag)
  if (range) headers.set('Content-Range','bytes '+range.offset+'-'+(range.offset+range.length-1)+'/'+object.size)
  return new Response(head ? null : object.body,{status:range ? 206 : 200,headers})
}

async function directUpload(request,env,url,editId) {
  const state = await prepareUpload(request,env,url,editId)
  if (!request.body || !Number(request.headers.get('Content-Length'))) throw fail(411,'请提供文件长度或使用分片上传。')
  const key = keyFor(crypto.randomUUID())
  const object = await env.FILES.put(key,request.body)
  const file = await inspectFile(env,key,state.filename,object.size)
  return saveUpload(env,state,file)
}

export async function handleFiles(request,env,url) {
  const path = url.pathname
  if (path === '/api/upload-capabilities' && request.method === 'GET') return json({multipart:true})
  if (path.startsWith('/uploads/') && ['HEAD','GET'].includes(request.method)) return serveUpload(request,env,path)
  if (path === '/api/files' && request.method === 'POST') return directUpload(request,env,url,null)
  const edit = /^\/api\/works\/([^/]+)\/file$/.exec(path)
  if (edit && request.method === 'PUT') return directUpload(request,env,url,edit[1])
  if (path === '/api/file-uploads' && request.method === 'POST') return startUpload(request,env,url)
  const route = /^\/api\/file-uploads\/([a-f0-9-]{36})(?:\/(?:parts\/(\d+)|(complete)))?$/.exec(path)
  if (!route) return null
  const session = await findSession(request,env,route[1])
  if (route[2] && request.method === 'PUT') return addPart(request,env,session,Number(route[2]))
  if (route[3] && request.method === 'POST') return finishUpload(request,env,session)
  if (!route[2] && !route[3] && request.method === 'DELETE') return cancelUpload(env,session)
  throw fail(405,'请求方式不受支持。')
}
