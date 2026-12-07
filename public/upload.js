function sendBytes(method,endpoint,blob,onProgress) {
  return new Promise((resolve,reject)=>{
    const request = new XMLHttpRequest()
    request.open(method,endpoint)
    request.responseType = 'json'
    request.setRequestHeader('Content-Type','application/octet-stream')
    request.upload.onprogress = event => onProgress(event.loaded)
    request.onload = () => {
      if (request.status >= 200 && request.status < 300 && request.response) resolve(request.response)
      else reject(Object.assign(new Error(request.response?.error || '文件上传失败，请重试。'),{status:request.status}))
    }
    request.onerror = () => reject(new TypeError('上传连接中断。'))
    request.onabort = () => reject(new Error('上传已取消。'))
    request.send(blob)
  })
}

async function requestJson(url,options) {
  const response = await fetch(url,options)
  const result = await response.json()
  if (!response.ok) throw Object.assign(new Error(result.error || '作品库暂时无法连接。'),{status:response.status})
  return result
}

// Sending the same part number or completing the same session twice is safe.
async function retry(operation) {
  for (let attempt = 0;;attempt++) {
    try { return await operation() }
    catch (error) {
      if (attempt >= 2 || !(error instanceof TypeError || error.status === 429 || error.status >= 500)) throw error
      await new Promise(resolve=>setTimeout(resolve,500 * (attempt+1)))
    }
  }
}

export async function uploadFile(file,author,title,onProgress,editId) {
  const query = new URLSearchParams({name:file.name,author,title})
  const percent = loaded => onProgress(Math.min(100,Math.round(100*loaded/file.size)))
  const capabilities = await requestJson('/api/upload-capabilities',{cache:'no-store'})
  if (!capabilities.multipart) {
    const endpoint = editId ? '/api/works/'+encodeURIComponent(editId)+'/file' : '/api/files'
    return sendBytes(editId ? 'PUT' : 'POST',endpoint+'?'+query,file,percent)
  }
  if (editId) query.set('editId',editId)
  query.set('size',String(file.size))
  const {id,partSize} = await requestJson('/api/file-uploads?'+query,{method:'POST'})
  const base = '/api/file-uploads/'+encodeURIComponent(id)
  const parts = []
  try {
    for (let offset=0;offset<file.size;offset+=partSize) {
      const blob = file.slice(offset,offset+partSize)
      const endpoint = base+'/parts/'+(parts.length+1)
      const part = await retry(()=>sendBytes('PUT',endpoint,blob,loaded=>percent(offset+loaded)))
      parts.push(part)
    }
  } catch (error) {
    await fetch(base,{method:'DELETE'}).catch(()=>{})
    throw error
  }
  onProgress(100)
  return retry(()=>requestJson(base+'/complete',{
    method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({parts})
  }))
}
