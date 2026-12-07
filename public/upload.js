export function uploadFile(file,author,title,onProgress,editId){
  return new Promise((resolve,reject)=>{
    const query=new URLSearchParams({name:file.name,author,title})
    const request=new XMLHttpRequest()
    const endpoint=editId?'/api/works/'+encodeURIComponent(editId)+'/file':'/api/files'
    request.open(editId?'PUT':'POST',endpoint+'?'+query)
    request.responseType='json'
    request.setRequestHeader('Content-Type','application/octet-stream')
    request.upload.onprogress=event=>{
      if(event.lengthComputable)onProgress(Math.round(100*event.loaded/event.total))
    }
    request.onload=()=>{
      if(request.status>=200 && request.status<300 && request.response?.work)resolve(request.response)
      else reject(new Error(request.response?.error || '文件上传失败，请重试。'))
    }
    request.onerror=()=>reject(new Error('上传连接中断，请检查网络后重试。'))
    request.onabort=()=>reject(new Error('上传已取消。'))
    request.send(file)
  })
}
