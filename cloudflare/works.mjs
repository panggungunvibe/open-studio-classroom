import { teacherWorks } from '../public/samples.js'

const publicColumns = 'id, url, title, author, cover, createdAt, updatedAt, kind, filename, mime, size'
const teacherIds = new Set(teacherWorks.map(work => work.id))
const cookieName = 'open_studio_owner'
const fail = (status,message) => Object.assign(new Error(message),{status})
const hex = bytes => [...new Uint8Array(bytes)].map(byte=>byte.toString(16).padStart(2,'0')).join('')

function tokenFrom(request) {
  const pair = (request.headers.get('Cookie') || '').split(';').map(part=>part.trim()).find(part=>part.startsWith(cookieName+'='))
  const token = pair?.slice(cookieName.length+1)
  return /^[a-f0-9]{64}$/.test(token || '') ? token : null
}
function newCookie(request,token) {
  const secure = new URL(request.url).protocol === 'https:' ? '; Secure' : ''
  return cookieName+'='+token+'; HttpOnly; Path=/; Max-Age=31536000; SameSite=Strict'+secure
}
export function ensureOwnerCookie(request) {
  return tokenFrom(request) ? null : newCookie(request,hex(crypto.getRandomValues(new Uint8Array(32))))
}
async function hashToken(token) {
  return hex(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(token)))
}
export async function readOwner(request) {
  const token = tokenFrom(request)
  return token ? hashToken(token) : null
}
async function ownerSession(request) {
  const existing = tokenFrom(request)
  const token = existing || hex(crypto.getRandomValues(new Uint8Array(32)))
  return {owner:await hashToken(token),cookie:existing ? null : newCookie(request,token)}
}
export function assertSameOrigin(request) {
  if (['GET','HEAD','OPTIONS'].includes(request.method)) return
  const origin = request.headers.get('Origin')
  const site = request.headers.get('Sec-Fetch-Site')
  if ((origin && origin !== new URL(request.url).origin) || (site && !['none','same-origin'].includes(site))) {
    throw fail(403,'请从当前展场提交。')
  }
}
function json(body,status=200,cookie=null) {
  const headers = {'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'}
  if (cookie) headers['Set-Cookie'] = cookie
  return Response.json(body,{status,headers})
}
function present(row) {
  return Object.fromEntries(Object.entries(row).filter(([key,value])=>key !== 'ownerHash' && value !== null))
}
function requiredText(input,label,limit) {
  const value = typeof input === 'string' ? input.trim() : ''
  if (!value) throw fail(400,'请填写'+label+'。')
  if (value.length > limit) throw fail(400,label+'最多可输入 '+limit+' 个字符。')
  return value
}
function names(author,title) {
  return {author:requiredText(author,'昵称',40),title:requiredText(title,'作品名称',80)}
}
async function payload(request) {
  if (!request.headers.get('Content-Type')?.startsWith('application/json')) throw fail(415,'请以 JSON 格式提交。')
  if (!request.body) throw fail(400,'提交内容格式有误。')
  const reader = request.body.getReader()
  const decoder = new TextDecoder()
  let bytes=0, content=''
  try {
    while (true) {
      const {done,value} = await reader.read()
      if (done) break
      bytes += value.byteLength
      if (bytes > 32768) {
        await reader.cancel()
        throw fail(413,'提交内容太长。')
      }
      content += decoder.decode(value,{stream:true})
    }
  } finally { reader.releaseLock() }
  try {
    const body=JSON.parse(content+decoder.decode())
    if (!body || typeof body !== 'object' || Array.isArray(body)) throw Error()
    return body
  } catch { throw fail(400,'提交内容格式有误。') }
}
async function link(env,input,base) {
  const raw=typeof input==='string' ? input.trim() : ''
  if (!raw || raw.length>4096 || /\s/.test(raw)) throw fail(400,'请输入完整的作品网页链接。')
  let local
  try { local=new URL(raw,base) } catch {}
  if (local?.origin===base.origin && local.pathname.startsWith('/uploads/')) {
    if (!await getUploadedWork(env,local.pathname)) throw fail(400,'找不到这份已上传的作品。')
    return local.pathname
  }
  try {
    const url = new URL(/^[a-z][a-z\d+.-]*:/i.test(raw) ? raw : 'https://'+raw)
    if (!['http:','https:'].includes(url.protocol) || !url.hostname.includes('.') || url.username || url.password) throw Error()
    return url.href
  } catch { throw fail(400,'请输入有效的 http 或 https 作品链接。') }
}
async function owned(env,id,owner) {
  const work=await env.DB.prepare('SELECT * FROM works WHERE id=?1').bind(id).first()
  if (!work) throw fail(404,'找不到这份作品。')
  if (!owner || work.ownerHash!==owner) throw fail(403,'请用提交作品时的浏览器修改。')
  return work
}
export async function getUploadedWork(env,pathname) {
  const work=await env.DB.prepare('SELECT '+publicColumns+' FROM works WHERE url=?1 AND filename IS NOT NULL').bind(pathname).first()
  return work ? present(work) : null
}
function byId(env,id,owner) {
  return env.DB.prepare('SELECT '+publicColumns+' FROM works WHERE id=?1 AND ownerHash=?2').bind(id,owner)
}
async function createLink(request,env,url) {
  const body=await payload(request)
  const {author,title}=names(body.author,body.title)
  const target=await link(env,body.url,url)
  const {owner,cookie}=await ownerSession(request)
  const id=crypto.randomUUID()
  const lookup=env.DB.prepare('SELECT '+publicColumns+' FROM works WHERE url=?1').bind(target)
  // Stored uploads are references to an existing work and can only be returned as duplicates.
  if (target.startsWith('/uploads/')) {
    const work=await lookup.first()
    if (!work) throw fail(409,'作品文件已变更，请刷新后再试。')
    return json({work:present(work),duplicate:true},200,cookie)
  }
  const insert=env.DB.prepare('INSERT INTO works(id,url,title,author,createdAt,ownerHash) VALUES(?1,?2,?3,?4,?5,?6) ON CONFLICT(url) DO NOTHING')
    .bind(id,target,title,author,new Date().toISOString(),owner)
  const [,selected]=await env.DB.batch([insert,lookup])
  const work=present(selected.results[0])
  const duplicate=work.id!==id
  return json({work,duplicate},duplicate?200:201,cookie)
}
async function cleanupReplaced(env,old,newWork) {
  if (old.filename && old.url!==newWork.url && old.url.startsWith('/uploads/')) {
    try { await env.FILES.delete(old.url.slice(1)) }
    catch (error) { console.error('无法清理已替换的文件',error.message) }
  }
}
async function patchWork(request,env,url,id) {
  const owner=await readOwner(request)
  await owned(env,id,owner)
  const body=await payload(request)
  const {author,title}=names(body.author,body.title)
  const target=Object.hasOwn(body,'url') ? await link(env,body.url,url) : null
  const query=byId(env,id,owner)
  const update=env.DB.prepare(`
    UPDATE OR IGNORE works SET title=?3,author=?4,
      url=COALESCE(?5,url),
      kind=CASE WHEN ?5 IS NULL OR url=?5 THEN kind END,
      filename=CASE WHEN ?5 IS NULL OR url=?5 THEN filename END,
      mime=CASE WHEN ?5 IS NULL OR url=?5 THEN mime END,
      size=CASE WHEN ?5 IS NULL OR url=?5 THEN size END, updatedAt=?6
    WHERE id=?1 AND ownerHash=?2 AND (title<>?3 OR author<>?4 OR (?5 IS NOT NULL AND url<>?5))
      AND (?5 IS NULL OR ?5 NOT LIKE '/uploads/%' OR url=?5)`)
    .bind(id,owner,title,author,target,new Date().toISOString())
  const [before,,after]=await env.DB.batch([query,update,query])
  const work=after.results[0]
  if (!work) throw fail(404,'找不到这份作品。')
  if (target && work.url!==target) throw fail(409,'这个链接已被占用或已变更。')
  await cleanupReplaced(env,before.results[0],work)
  return json({work:present(work)})
}
export async function prepareUpload(request,env,url,editId=null) {
  assertSameOrigin(request)
  const {owner,cookie}=editId ? {owner:await readOwner(request),cookie:null} : await ownerSession(request)
  const original=editId ? await owned(env,editId,owner) : null
  const {author,title}=names(url.searchParams.get('author'),url.searchParams.get('title'))
  const filename=requiredText(url.searchParams.get('name'),'文件名',255)
  if (/[\/\\\x00-\x1f\x7f]/.test(filename)) throw fail(400,'文件名含有无效字符。')
  return {id:editId || crypto.randomUUID(),editId,owner,cookie,title,author,filename,previousUrl:original?.url ?? null}
}
export async function saveUpload(env,prepared,file) {
  const {id,editId,previousUrl,owner,cookie,title,author,filename}=prepared
  const {url,kind,mime,size}=file
  const now=new Date().toISOString()
  const select=byId(env,id,owner)
  if (!editId) {
    const insert=env.DB.prepare(`
      INSERT INTO works(id,url,title,author,createdAt,ownerHash,kind,filename,mime,size)
      VALUES(?1,?2,?3,?4,?5,?6,?7,?8,?9,?10) ON CONFLICT DO NOTHING`)
      .bind(id,url,title,author,now,owner,kind,filename,mime,size)
    const [,after]=await env.DB.batch([insert,select])
    const work=after.results[0]
    if (!work || work.url!==url) throw fail(409,'作品文件已变更。')
    return json({work:present(work),duplicate:false},201,cookie)
  }
  const update=env.DB.prepare(`UPDATE OR IGNORE works SET url=?3,title=?4,author=?5,updatedAt=?6,
      kind=?7,filename=?8,mime=?9,size=?10 WHERE id=?1 AND ownerHash=?2 AND url=?11 AND url<>?3`)
    .bind(id,owner,url,title,author,now,kind,filename,mime,size,previousUrl)
  const [before,,after]=await env.DB.batch([select,update,select])
  const work=after.results[0]
  if (!work || work.url!==url) throw fail(409,'作品文件已变更，请刷新后再试。')
  await cleanupReplaced(env,before.results[0],work)
  return json({work:present(work)})
}
export async function handleWorks(request,env,url) {
  assertSameOrigin(request)
  const {pathname}=url
  if (pathname==='/api/works' && request.method==='POST') return createLink(request,env,url)
  if (request.method==='GET' && (pathname==='/api/works' || pathname==='/api/mine')) {
    const mine=pathname==='/api/mine'
    const session=mine ? await ownerSession(request) : null
    const select='SELECT '+publicColumns+' FROM works'
    const order=' ORDER BY createdAt DESC, rowid DESC'
    const query=mine ? env.DB.prepare(select+' WHERE ownerHash=?1'+order).bind(session.owner) : env.DB.prepare(select+order)
    const rows=await query.all()
    return json({works:rows.results.map(present)},200,session?.cookie)
  }
  const edit=/^\/api\/works\/([^/]+)$/.exec(pathname)
  if (edit && request.method==='PATCH') return patchWork(request,env,url,decodeURIComponent(edit[1]))
  if (pathname==='/api/tutorial-requests' && request.method==='GET') {
    const counts=Object.fromEntries([...teacherIds].map(id=>[id,0]))
    const rows=await env.DB.prepare('SELECT teacherId,count FROM tutorial_requests').all()
    for(const row of rows.results) if (teacherIds.has(row.teacherId)) counts[row.teacherId]=row.count
    return json({counts})
  }
  const tutorial=/^\/api\/tutorial-requests\/([^/]+)$/.exec(pathname)
  if (tutorial && request.method==='POST') {
    const id=decodeURIComponent(tutorial[1])
    if (!teacherIds.has(id)) throw fail(404,'找不到这份老师作品。')
    const row=await env.DB.prepare(`INSERT INTO tutorial_requests(teacherId,count) VALUES(?1,1)
      ON CONFLICT(teacherId) DO UPDATE SET count=count+1 WHERE count<9007199254740991 RETURNING count`).bind(id).first()
    if (!row) throw fail(409,'求教程次数已达上限。')
    return json({count:row.count})
  }
  return null
}
