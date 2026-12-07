import http from 'node:http'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { networkInterfaces } from 'node:os'
import { receiveFile, sendFile, uploadHeaders } from './file-storage.mjs'
import { teacherWorks } from './public/samples.js'

const root = path.dirname(fileURLToPath(import.meta.url))
const assets = path.join(root, 'public')
const store = path.resolve(process.env.DATA_DIR || path.join(root, 'data'))
const db = path.join(store, 'works.json')
const uploads = path.join(store, 'uploads')
fs.mkdirSync(store, { recursive: true })
let works = fs.existsSync(db) ? JSON.parse(fs.readFileSync(db, 'utf8')) : []
const tutorialDb = path.join(store, 'tutorial-requests.json')
const savedCounts = fs.existsSync(tutorialDb) ? JSON.parse(fs.readFileSync(tutorialDb,'utf8')) : {}
let tutorialCounts = Object.fromEntries(teacherWorks.map(({id}) => {
  const count = savedCounts[id] ?? 0
  if (!Number.isSafeInteger(count) || count < 0) throw Error('老师作品计数无效：'+id)
  return [id,count]
}))
const types = { '.html':'text/html; charset=utf-8', '.js':'text/javascript; charset=utf-8', '.css':'text/css; charset=utf-8', '.webp':'image/webp', '.jpg':'image/jpeg', '.png':'image/png', '.svg':'image/svg+xml', '.mp4':'video/mp4' }
const fail = (status, message) => Object.assign(new Error(message), { status })
function json(res, status, body) {
  res.writeHead(status, {'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store'})
  res.end(JSON.stringify(body))
}
async function payload(req) {
  if (!(req.headers['content-type'] || '').startsWith('application/json')) throw fail(415,'请以 JSON 格式提交。')
  const chunks = []
  let size = 0
  for await (const chunk of req) {
    size += chunk.length
    if (size > 32768) throw fail(413,'提交内容太长。')
    chunks.push(chunk)
  }
  try {
    const body = JSON.parse(Buffer.concat(chunks).toString())
    if (!body || typeof body !== 'object' || Array.isArray(body)) throw Error()
    return body
  } catch { throw fail(400,'提交内容格式有误。') }
}
function normalize(input) {
  const raw = typeof input === 'string' && input.trim()
  if (!raw || raw.length > 4096 || /\s/.test(raw)) throw fail(400,'请输入完整的作品网页链接。')
  try {
    const url = new URL(/^[a-z][a-z\d+.-]*:/i.test(raw) ? raw : 'https://' + raw)
    if (!['http:', 'https:'].includes(url.protocol) || !url.hostname.includes('.') || url.username || url.password) throw Error()
    return url
  } catch { throw fail(400,'请输入有效的 http 或 https 作品链接。') }
}
function requiredText(input, label, limit) {
  const value = typeof input === 'string' ? input.trim() : ''
  if (!value) throw fail(400,'请填写'+label+'。')
  if (value.length > limit) throw fail(400,label+'最多可输入 '+limit+' 个字符。')
  return value
}
const cookieName = 'open_studio_owner'
const publicKeys = ['id','url','title','author','cover','createdAt','updatedAt','kind','filename','mime','size']
function publicWork(work) {
  return Object.fromEntries(publicKeys.filter(key => Object.hasOwn(work,key)).map(key => [key,work[key]]))
}
function ownerHash(req,res,issue = false) {
  let token = (req.headers.cookie || '').split(';').map(value=>value.trim()).find(value=>value.startsWith(cookieName+'='))?.slice(cookieName.length+1)
  if (!/^[a-f0-9]{64}$/.test(token || '')) {
    if (!issue) return null
    token = randomBytes(32).toString('hex')
    res.setHeader('Set-Cookie',cookieName+'='+token+'; HttpOnly; Path=/; Max-Age=31536000; SameSite=Strict')
  }
  return createHash('sha256').update(token).digest('hex')
}
function findOwned(id,owner) {
  const work = works.find(item=>item.id === id)
  if (!work) throw fail(404,'找不到这份作品。')
  if (!owner || work.ownerHash !== owner) throw fail(403,'请用提交作品时的浏览器修改。')
  return work
}
function workLink(input,host) {
  if (typeof input === 'string' && URL.canParse(input,'http://'+host)) {
    const local = new URL(input,'http://'+host)
    if (local.host === host && local.pathname.startsWith('/uploads/')) {
      if (!works.some(item=>item.url === local.pathname)) throw fail(400,'找不到这份已上传的作品。')
      return local.pathname
    }
  }
  return normalize(input).href
}
function names(author,title) {
  return {author:requiredText(author,'昵称',40),title:requiredText(title,'作品名称',80)}
}
function createWork(body,host,owner) {
  const fields = names(body.author,body.title)
  const url = workLink(body.url,host)
  const existing = works.find(item=>item.url === url)
  if (existing) return {work:publicWork(existing),duplicate:true}
  const work = newWork(owner,{...fields,url})
  persist([work,...works])
  return {work:publicWork(work),duplicate:false}
}
function newWork(owner,fields) {
  return {id:randomUUID(),ownerHash:owner,cover:'',createdAt:new Date().toISOString(),...fields}
}
function writeJson(file,value) {
  const handle = fs.openSync(file+'.tmp','w',0o600)
  try {
    fs.writeFileSync(handle,JSON.stringify(value))
    fs.fsyncSync(handle)
  } finally {
    fs.closeSync(handle)
  }
  fs.renameSync(file+'.tmp',file)
}
function persist(updated) {
  writeJson(db,updated)
  works = updated
}
function requestTutorial(id) {
  if (!Object.hasOwn(tutorialCounts,id)) throw fail(404,'找不到这份老师作品。')
  const count = tutorialCounts[id]+1
  if (!Number.isSafeInteger(count)) throw fail(409,'求教程次数已达上限。')
  const updated = {...tutorialCounts,[id]:count}
  writeJson(tutorialDb,updated)
  tutorialCounts = updated
  return {count}
}
function discardUpload(url) {
  if (!url.startsWith('/uploads/')) return
  try {
    fs.rmSync(path.join(uploads,path.basename(url)),{force:true})
  } catch (error) {
    console.error('未能清理作品文件',error.message)
  }
}
function updateWork(current,fields) {
  if (Object.entries(fields).every(([key,value])=>current[key] === value)) return publicWork(current)
  const updated = {...current,...fields,updatedAt:new Date().toISOString()}
  if (fields.url && fields.url !== current.url && !fields.filename) {
    for (const key of ['kind','filename','size','mime']) delete updated[key]
  }
  persist(works.map(item=>item.id === current.id ? updated : item))
  if (current.filename && current.url !== updated.url) discardUpload(current.url)
  return publicWork(updated)
}
function editDetails(current,body,host) {
  const fields = names(body.author,body.title)
  if (Object.hasOwn(body,'url')) {
    fields.url = workLink(body.url,host)
    if (works.some(item=>item.id !== current.id && item.url === fields.url)) throw fail(409,'这个链接已经属于另一份作品。')
  }
  return updateWork(current,fields)
}
async function receiveWork(req,params,owner,editId) {
  const fields = names(params.get('author'),params.get('title'))
  const filename = requiredText(params.get('name'),'文件名',255)
  if (/[\/\\\x00-\x1f\x7f]/.test(filename)) throw fail(400,'文件名含有无效字符。')
  const file = await receiveFile(req,uploads,randomUUID(),filename)
  try {
    if (editId) return {work:updateWork(findOwned(editId,owner),{...fields,...file})}
    const work = newWork(owner,{...fields,...file})
    persist([work,...works])
    return {work:publicWork(work),duplicate:false}
  } catch (error) {
    discardUpload(file.url)
    throw error
  }
}
function serve(req,res,pathname) {
  if (pathname.startsWith('/uploads/')) {
    const work = works.find(item=>item.url === pathname && item.filename)
    if (!work) throw fail(404,'找不到这份作品文件。')
    return sendFile(req,res,path.join(uploads,path.basename(pathname)),uploadHeaders(work))
  }
  const cover = pathname.startsWith('/covers/')
  if (cover && !/^\/covers\/[a-f0-9-]+\.(webp|png|jpg)$/.test(pathname)) throw fail(404,'找不到封面。')
  const base = cover ? store : assets
  const file = path.resolve(base,'.'+(pathname==='/' ? '/index.html' : pathname))
  if (!file.startsWith(base+path.sep)) throw fail(404,'页面不存在。')
  return sendFile(req,res,file,{'Content-Type':types[path.extname(file)] || 'application/octet-stream','Cache-Control':cover ? 'public, max-age=31536000, immutable' : 'no-cache'})
}
const server=http.createServer({requestTimeout:0,headersTimeout:60000},async (req,res) => {
  res.setHeader('X-Content-Type-Options','nosniff')
  res.setHeader('Referrer-Policy','no-referrer')
  try {
    const address=new URL(req.url,'http://localhost')
    const pathname=decodeURIComponent(address.pathname)
    const mutating = ['POST','PUT','PATCH'].includes(req.method)
    if (mutating) {
      const origin=req.headers.origin
      const fetchSite=req.headers['sec-fetch-site']
      if ((origin && (!URL.canParse(origin) || new URL(origin).host !== req.headers.host)) ||
          (fetchSite && !['same-origin','none'].includes(fetchSite))) throw fail(403,'请从当前展场提交。')
    }
    if (pathname==='/api/upload-capabilities' && req.method==='GET') return json(res,200,{multipart:false})
    if (pathname==='/api/tutorial-requests' && req.method==='GET') return json(res,200,{counts:tutorialCounts})
    const tutorial = /^\/api\/tutorial-requests\/([^/]+)$/.exec(pathname)
    if (tutorial && req.method==='POST') return json(res,200,requestTutorial(tutorial[1]))
    if (pathname==='/api/files' && req.method==='POST') {
      return json(res,201,await receiveWork(req,address.searchParams,ownerHash(req,res,true)))
    }
    if (pathname==='/api/mine' && req.method==='GET') {
      const owner=ownerHash(req,res,true)
      return json(res,200,{works:works.filter(item=>item.ownerHash === owner).map(publicWork)})
    }
    if (pathname==='/api/works') {
      if (req.method==='GET') return json(res,200,{works:works.map(publicWork)})
      if (req.method==='POST') {
        const result=createWork(await payload(req),req.headers.host,ownerHash(req,res,true))
        return json(res,result.duplicate?200:201,result)
      }
    }
    const edit = /^\/api\/works\/([^/]+)(\/file)?$/.exec(pathname)
    if (edit && ((req.method==='PATCH' && !edit[2]) || (req.method==='PUT' && edit[2]))) {
      const owner=ownerHash(req,res)
      findOwned(edit[1],owner)
      if (edit[2]) return json(res,200,await receiveWork(req,address.searchParams,owner,edit[1]))
      const body=await payload(req)
      return json(res,200,{work:editDetails(findOwned(edit[1],owner),body,req.headers.host)})
    }
    if (req.method==='GET' && (pathname==='/' || pathname==='/index.html')) ownerHash(req,res,true)
    if (['GET','HEAD'].includes(req.method)) return serve(req,res,pathname)
    throw fail(405,'请求方式不受支持。')
  } catch(error) {
    if (error.code === 'ENOSPC' || error.code === 'EDQUOT') return json(res,507,{error:'展场存储空间不足，请联系老师腾出空间后再试。'})
    if (!error.status) console.error(error.message)
    json(res,error.status || 500,{error:error.status ? error.message : '作品库暂时不可用，请稍后再试。'})
  }
})
const port=Number(process.env.PORT || 4178)
server.listen(port,process.env.HOST || '0.0.0.0',()=>{
  console.log('Open Studio   http://localhost:'+port)
  for(const iface of Object.values(networkInterfaces()).flat()) if(iface?.family==='IPv4'&&!iface.internal) console.log('LAN   http://'+iface.address+':'+port)
})
