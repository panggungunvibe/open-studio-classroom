const genericFile = { kind:'file', mime:'application/octet-stream', extension:'.bin' }

export function detectMedia(filename, header) {
  const dot = filename.lastIndexOf('.')
  const extension = dot > 0 ? filename.slice(dot).toLowerCase() : ''
  const text = String.fromCharCode(...header.subarray(0,64))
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
      if (text.startsWith('\x1a\x45\xdf\xa3')) mime = 'video/webm'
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
    case '.jpg': case '.jpeg': if (text.startsWith('\xff\xd8\xff')) mime = 'image/jpeg'; break
    case '.png': if (text.startsWith('\x89PNG\r\n\x1a\n')) mime = 'image/png'; break
    case '.webp': if (riff === 'WEBP') mime = 'image/webp'; break
    case '.gif': if (/^GIF8[79]a/.test(text)) mime = 'image/gif'; break
    case '.avif': if (isoMedia && /avif|avis/.test(text.slice(8))) mime = 'image/avif'; break
  }
  return mime ? {kind:mime.split('/')[0],mime,extension} : genericFile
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
