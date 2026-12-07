import fs from 'node:fs'
import path from 'node:path'
import { detectMedia } from './media.mjs'
export { uploadHeaders } from './media.mjs'

const uploadError = (status,message) => Object.assign(new Error(message),{status})
export async function receiveFile(req, directory, id, filename) {
  await fs.promises.mkdir(directory,{recursive:true})
  const temp = path.join(directory,id+'.part')
  const handle = await fs.promises.open(temp,'wx',0o600)
  let size = 0
  let prefixSize = 0
  const header = Buffer.alloc(64)
  try {
    try {
      for await (const chunk of req.iterator({destroyOnReturn:false})) {
        size += chunk.length
        if (prefixSize < header.length) prefixSize += chunk.copy(header,prefixSize)
        await handle.writeFile(chunk)
      }
      if (!size) throw uploadError(400,'请选择有内容的作品文件。')
      await handle.sync()
    } finally {
      await handle.close()
    }
    const {kind,mime,extension} = detectMedia(filename,header)
    const basename = id + extension
    await fs.promises.rename(temp,path.join(directory,basename))
    return {kind,mime,size,filename,url:'/uploads/'+basename}
  } catch (error) {
    await fs.promises.rm(temp,{force:true})
    throw error
  }
}

export function sendFile(req,res,filename,headers) {
  const stat = fs.statSync(filename,{throwIfNoEntry:false})
  if (!stat?.isFile()) throw uploadError(404,'找不到这个文件。')
  let start = 0
  let end = stat.size - 1
  let status = 200
  const range = req.headers.range
  if (range && range.startsWith('bytes=')) {
    const match = /^bytes=(\d*)-(\d*)$/.exec(range)
    if (match && (match[1] || match[2])) {
      start = match[1] ? Number(match[1]) : Math.max(0,stat.size - Number(match[2]))
      end = match[1] && match[2] ? Math.min(end,Number(match[2])) : end
    }
    if (!match || (!match[1] && !match[2]) || start > end || start >= stat.size) {
      res.writeHead(416,{'Content-Range':'bytes */'+stat.size,'Accept-Ranges':'bytes','Content-Length':'0'})
      return res.end()
    }
    status = 206
    headers['Content-Range'] = 'bytes '+start+'-'+end+'/'+stat.size
  }
  res.writeHead(status,{...headers,'Content-Length':Math.max(0,end-start+1),'Accept-Ranges':'bytes'})
  if (req.method === 'HEAD' || !stat.size) return res.end()
  const stream = fs.createReadStream(filename,{start,end})
  res.on('close',()=>stream.destroy())
  stream.on('error',()=>res.destroy()).pipe(res)
}
