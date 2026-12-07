import fs from 'node:fs'
import path from 'node:path'

const uploadError = (status,message) => Object.assign(new Error(message),{status})
const genericFile = { kind:'file', mime:'application/octet-stream', extension:'.bin' }

function detectMedia(filename, header) {
  const extension = path.extname(filename).toLowerCase()
  const text = header.toString('latin1')
  const isoMedia = text.slice(4,8) === 'ftyp'
  const riff = text.startsWith('RIFF') && text.slice(8,12)
  const ogg = text.startsWith('OggS')
  let mime
  switch (extension) {
    case '.mov':
      if (isoMedia || /^(moov|mdat|wide|free)$/.test(text.slice(4,8))) mime = 'video/quicktime'
      break
    case '.mp4': case '.m4v': if (isoMedia) mime = 'video/mp4'; break
    case '.webm':
      if (header.readUInt32BE(0) === 0x1a45dfa3) mime = 'video/webm'
      break
    case '.ogv': if (ogg) mime = 'video/ogg'; break
    case '.m4a': if (isoMedia) mime = 'audio/mp4'; break
    case '.mp3':
      if (text.startsWith('ID3') || (header[0] === 255 && (header[1] & 0xe0) === 0xe0)) mime = 'audio/mpeg'
      break
    case '.aac': if (header[0] === 255 && (header[1] & 0xf6) === 0xf0) mime = 'audio/aac'; break
    case '.wav': if (riff === 'WAVE') mime = 'audio/wav'; break
    case '.oga': case '.ogg': case '.opus': if (ogg) mime = 'audio/ogg'; break
    case '.flac': if (text.startsWith('fLaC')) mime = 'audio/flac'; break
    case '.jpg': case '.jpeg': if (header.subarray(0,3).toString('hex') === 'ffd8ff') mime = 'image/jpeg'; break
    case '.png': if (header.subarray(0,8).toString('hex') === '89504e470d0a1a0a') mime = 'image/png'; break
    case '.webp': if (riff === 'WEBP') mime = 'image/webp'; break
    case '.gif': if (/^GIF8[79]a/.test(text)) mime = 'image/gif'; break
    case '.avif': if (isoMedia && /avif|avis/.test(text.slice(8))) mime = 'image/avif'; break
  }
  return mime ? {kind:mime.split('/')[0],mime,extension} : genericFile
}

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

export function uploadHeaders(work) {
  const disposition = work.kind === 'file' ? 'attachment' : 'inline'
  const encodedName = encodeURIComponent(work.filename).replace(/['()*]/g,c=>'%'+c.charCodeAt(0).toString(16))
  return {
    'Content-Type':work.mime,
    'Content-Disposition':disposition+'; filename="download"; filename*=UTF-8\'\''+encodedName,
    'Content-Security-Policy':"default-src 'none'; sandbox",
    'Cache-Control':'public, max-age=31536000, immutable'
  }
}
