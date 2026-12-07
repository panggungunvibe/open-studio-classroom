// This namespace is reachable only from service bindings. The deployment worker
// exposes no public file RPC routes. A manifest and its shards have distinct IDs.
const MiB=1024*1024
const blockSize=512*1024
const partsPerShard=8
const day=86400000
const lifetime=8*day
const fail=(status,message)=>Object.assign(new Error(message),{status})
const shardFor=number=>Math.floor((number-1)/partsPerShard)
const keyName=key=>'manifest:'+key
const shardName=(upload,group)=>'shard:'+upload+':'+group
const now=()=>Date.now()
const reply=(data,status=200)=>Response.json(data,{status})
const jsonBody=value=>JSON.stringify(value)

async function call(namespace,name,route,body,headers={}) {
  const stub=namespace.get(namespace.idFromName(name))
  const response=await stub.fetch('https://private.invalid/'+route,{method:'POST',body,headers})
  if (!response.ok) throw fail(response.status,await response.text())
  return response
}
const rpc=(ns,name,route,body)=>call(ns,name,route,jsonBody(body)).then(r=>r.json())
function descriptor(manifest) {
  return {size:manifest.size,etag:manifest.upload,httpEtag:'"'+manifest.upload+'"',
    customMetadata:manifest.customMetadata || {},httpMetadata:manifest.httpMetadata || {}}
}

export class ClassroomFileStore {
  constructor(ctx,env) { this.ctx=ctx;this.env=env;this.storage=ctx.storage;this.sql=ctx.storage.sql }
  manifest() {
    return this.sql.exec('SELECT value FROM meta WHERE name=\'manifest\'').toArray().map(row=>JSON.parse(row.value))[0]
  }
  set(name,value) {
    this.sql.exec('INSERT OR REPLACE INTO meta(name,value) VALUES(?,?)',name,JSON.stringify(value))
  }
  async fetch(request) {
    try {
      const route=new URL(request.url).pathname
      this.sql.exec('CREATE TABLE IF NOT EXISTS meta(name TEXT PRIMARY KEY,value TEXT NOT NULL)')
      if(route==='/write') return await this.write(request)
      if(route==='/read') return this.read(await request.json())
      if(route==='/wipe') {
        await this.storage.deleteAll()
        return reply(true)
      }
      return await this.dispatch(route,await request.json())
    } catch(error) {
      const full=/SQLITE_FULL|database or disk is full|storage limit exceeded|exceeded storage quota/i.test(error.message)
      const status=full?507:(error.status || 500)
      if(status===500) console.error('文件存储操作失败',error.message)
      return new Response(full?'展场存储空间不足，请联系老师。':(error.status?error.message:'文件存储暂时不可用。'),{status})
    }
  }
  async dispatch(route,input) {
    const m=this.manifest()
    if(route==='/begin') {
      if(m) {
        if(input.onlyIf && m.state==='complete') return reply(null)
        throw fail(409,'此作品文件已存在或正在写入。')
      }
      this.sql.exec('CREATE TABLE IF NOT EXISTS groups(n INTEGER PRIMARY KEY)')
      this.sql.exec('CREATE TABLE IF NOT EXISTS parts(n INTEGER PRIMARY KEY,tag TEXT NOT NULL,size INTEGER NOT NULL)')
      const manifest={key:input.key,upload:crypto.randomUUID(),state:'open',expires:now()+lifetime,customMetadata:input.customMetadata,httpMetadata:input.httpMetadata}
      this.set('manifest',manifest)
      await this.storage.setAlarm(manifest.expires)
      return reply({uploadId:manifest.upload})
    }
    if(route==='/head' || route==='/plan') {
      if(m?.state!=='complete') return reply(null)
      if(route==='/head') return reply(descriptor(m))
      return reply({object:descriptor(m),parts:this.sql.exec('SELECT n,tag,size FROM parts ORDER BY n').toArray()})
    }
    if(route==='/retain') {
      if(!m || m.upload!==input.upload || m.state==='deleting') return reply([])
      if(m.state==='open') return reply(null)
      return reply(this.sql.exec('SELECT tag FROM parts WHERE n BETWEEN ? AND ?',
        input.group*partsPerShard+1,(input.group+1)*partsPerShard).toArray().map(p=>p.tag))
    }
    if(route==='/delete' || route==='/abort') {
      if(!m || (route==='/abort' && (m.upload!==input.upload || m.state==='complete'))) return reply(true)
      await this.beginDelete(m)
      return reply(true)
    }
    if(!m || m.upload!==input.upload) throw fail(404,'上传会话不存在。')
    if(m.state==='complete' && route==='/complete') return reply(descriptor(m))
    if(m.state!=='open' || m.expires<now()) throw fail(409,'上传会话已结束。')
    if(route==='/reserve' || route==='/record') {
      if(!Number.isSafeInteger(input.n) || input.n<1 || input.n>10000) throw fail(400,'文件分片编号无效。')
      if(route==='/reserve') this.sql.exec('INSERT OR IGNORE INTO groups(n) VALUES(?)',shardFor(input.n))
      else this.sql.exec('INSERT OR REPLACE INTO parts(n,tag,size) VALUES(?,?,?)',input.n,input.etag,input.size)
      return reply(true)
    }
    if(route==='/complete') {
      const rows=this.sql.exec('SELECT n,tag,size FROM parts ORDER BY n').toArray()
      if(!rows.length || rows.length!==input.parts.length || rows.some((row,i)=>row.n!==i+1 || input.parts[i].partNumber!==row.n || input.parts[i].etag!==row.tag)) throw fail(409,'上传的分片清单已变更。')
      m.state='complete'
      m.size=rows.reduce((sum,row)=>sum+row.size,0)
      this.set('manifest',m)
      // The alarm can also recover objects stranded between storage completion
      // and D1 publication, provided both Workers have the same DB binding.
      await this.storage.setAlarm(now()+lifetime)
      return reply(descriptor(m))
    }
    throw fail(404,'未知存储操作。')
  }
  async write(request) {
    const meta=JSON.parse(request.headers.get('x-file-meta'))
    const etag=crypto.randomUUID()
    this.set('location',{key:meta.key,upload:meta.upload,group:meta.group})
    this.sql.exec('CREATE TABLE IF NOT EXISTS blocks(tag TEXT NOT NULL,n INTEGER NOT NULL,bytes BLOB NOT NULL,PRIMARY KEY(tag,n))')
    await this.storage.setAlarm(now()+lifetime+day)
    const reader=request.body?.getReader()
    if(!reader) throw fail(400,'请选择有内容的作品文件。')
    // Coalesce small network reads before inserting SQLite BLOB rows.
    let block=new Uint8Array(blockSize), used=0, n=0, size=0
    try {
      while(true) {
        const {value,done}=await reader.read()
        if(done) break
        size+=value.byteLength
        for(let pos=0;pos<value.byteLength;) {
          const length=Math.min(blockSize-used,value.byteLength-pos)
          block.set(value.subarray(pos,pos+length),used)
          used+=length;pos+=length
          if(used===blockSize) {
            this.sql.exec('INSERT INTO blocks VALUES(?,?,?)',etag,n++,block.buffer)
            used=0
          }
        }
      }
      if(used) this.sql.exec('INSERT INTO blocks VALUES(?,?,?)',etag,n++,block.buffer.slice(0,used))
      if(!size) throw fail(400,'请选择有内容的作品文件。')
      return reply({etag,size})
    } catch(error) {
      this.sql.exec('DELETE FROM blocks WHERE tag=?',etag)
      throw error
    } finally { reader.releaseLock() }
  }
  read(slices) {
    let i=0, pos=slices[0]?.offset || 0
    const sql=this.sql
    return new Response(new ReadableStream({
      pull(controller) {
        if(i>=slices.length) return controller.close()
        const slice=slices[i], block=Math.floor(pos/blockSize)
        const record=sql.exec('SELECT bytes FROM blocks WHERE tag=? AND n=?',slice.tag,block).toArray()[0]
        if(!record) throw Error('作品分片读取失败。')
        const offset=pos%blockSize
        const count=Math.min(record.bytes.byteLength-offset,slice.offset+slice.length-pos)
        if(count<=0) throw Error('作品分片长度无效。')
        controller.enqueue(new Uint8Array(record.bytes,offset,count))
        pos+=count
        if(pos===slice.offset+slice.length) { i++;pos=slices[i]?.offset || 0 }
      }
    }))
  }
  async beginDelete(m) {
    m.state='deleting'
    this.set('manifest',m)
    await this.storage.setAlarm(now()+1000)
  }
  async alarm() {
    // deleteAll() also drops SQL tables; a previously queued alarm may still fire.
    if(!this.sql.exec("SELECT name FROM sqlite_master WHERE name='meta'").toArray().length) return
    const m=this.manifest()
    if(!m) {
      const row=this.sql.exec("SELECT value FROM meta WHERE name='location'").toArray()[0]
      if(!row) return
      const loc=JSON.parse(row.value)
      const keep=await rpc(this.env.FILE_STORE,keyName(loc.key),'retain',loc)
      if(keep===null) return this.storage.setAlarm(now()+day)
      if(!keep.length) return this.storage.deleteAll()
      this.sql.exec('DELETE FROM blocks WHERE tag NOT IN (SELECT value FROM json_each(?))',JSON.stringify(keep))
      return
    }
    if(m.state==='complete') {
      if(!this.env.DB || !m.key.startsWith('uploads/')) return
      const work=await this.env.DB.prepare('SELECT id FROM works WHERE url=?1 LIMIT 1').bind('/'+m.key).first()
      if(work) return
      await this.beginDelete(m)
      return
    }
    if(m.state==='open') { await this.beginDelete(m);return }
    const groups=this.sql.exec('SELECT n FROM groups ORDER BY n LIMIT 6').toArray()
    for(const {n} of groups) {
      await rpc(this.env.FILE_STORE,shardName(m.upload,n),'wipe',{})
      this.sql.exec('DELETE FROM groups WHERE n=?',n)
    }
    if(groups.length===6) await this.storage.setAlarm(now()+1000)
    else await this.storage.deleteAll()
  }
}

function multipart(namespace,key,uploadId) {
  const name=keyName(key)
  return {
    key,uploadId,
    async uploadPart(n,body) {
      await rpc(namespace,name,'reserve',{upload:uploadId,n})
      const group=shardFor(n)
      const meta={key,upload:uploadId,group}
      const part=await (await call(namespace,shardName(uploadId,group),'write',body,{'x-file-meta':jsonBody(meta)})).json()
      await rpc(namespace,name,'record',{upload:uploadId,n,...part})
      return {partNumber:n,etag:part.etag}
    },
    complete:parts=>rpc(namespace,name,'complete',{upload:uploadId,parts}),
    abort:()=>rpc(namespace,name,'abort',{upload:uploadId})
  }
}
function groupedSlices(parts,offset,length) {
  const groups=[]
  let start=0
  for(const p of parts) {
    const end=start+p.size
    const left=Math.max(start,offset),right=Math.min(end,offset+length)
    if(right>left) {
      const n=shardFor(p.n)
      if(groups.at(-1)?.n!==n) groups.push({n,slices:[]})
      groups.at(-1).slices.push({tag:p.tag,offset:left-start,length:right-left})
    }
    if(end>=offset+length) break
    start=end
  }
  return groups
}
function rangeStream(namespace,upload,groups) {
  let index=0, reader=null, cancelled=false
  return new ReadableStream({
    async pull(controller) {
      while(!cancelled) {
        if(!reader) {
          if(index>=groups.length) return controller.close()
          const group=groups[index++]
          const response=await call(namespace,shardName(upload,group.n),'read',jsonBody(group.slices))
          if(cancelled) { await response.body.cancel();return }
          reader=response.body.getReader()
        }
        const {value,done}=await reader.read()
        if(cancelled) return
        if(!done) { controller.enqueue(value);return }
        reader.releaseLock()
        reader=null
      }
    },
    async cancel(reason) { cancelled=true;await reader?.cancel(reason) }
  })
}

export function durableFiles(namespace) {
  if(!namespace) throw Error('缺少 FILE_STORE 绑定。')
  async function begin(key,opts={}) {
    const meta=await rpc(namespace,keyName(key),'begin',{key,onlyIf:opts.onlyIf?.etagDoesNotMatch==='*',
      httpMetadata:opts.httpMetadata,customMetadata:opts.customMetadata})
    return meta ? multipart(namespace,key,meta.uploadId) : null
  }
  return {
    createMultipartUpload:begin,
    resumeMultipartUpload:(key,id)=>multipart(namespace,key,id),
    head:key=>rpc(namespace,keyName(key),'head',{}),
    delete:key=>rpc(namespace,keyName(key),'delete',{}),
    async get(key,{range}={}) {
      const plan=await rpc(namespace,keyName(key),'plan',{})
      if(!plan) return null
      const {object,parts}=plan
      const length=range?.length ?? object.size
      const groups=groupedSlices(parts,range?.offset ?? 0,length)
      let body=rangeStream(namespace,object.etag,groups)
      // workerd emits Content-Length for streams with a runtime-known size.
      // The Node migration client can consume the ordinary stream directly.
      if(typeof FixedLengthStream==='function') {
        const transfer=new FixedLengthStream(length)
        body.pipeTo(transfer.writable).catch(()=>{}) // pipeTo forwards errors and cancellation to the other endpoint.
        body=transfer.readable
      }
      return {...object,body,arrayBuffer:()=>new Response(body).arrayBuffer()}
    },
    async put(key,input,opts={}) {
      const upload=await begin(key,opts)
      if(!upload) return null
      const body=input?.getReader ? input : new Response(input).body
      if(!body) { await upload.abort();throw fail(400,'请选择有内容的作品文件。') }
      const reader=body.getReader(), parts=[]
      let buffer=new Uint8Array(16*MiB), used=0
      try {
        while(true) {
          const {value,done}=await reader.read()
          if(done) break
          for(let pos=0;pos<value.byteLength;) {
            const count=Math.min(buffer.byteLength-used,value.byteLength-pos)
            buffer.set(value.subarray(pos,pos+count),used)
            used+=count;pos+=count
            if(used===buffer.byteLength) {
              parts.push(await upload.uploadPart(parts.length+1,buffer))
              used=0
            }
          }
        }
        if(used) parts.push(await upload.uploadPart(parts.length+1,buffer.subarray(0,used)))
        if(!parts.length) throw fail(400,'请选择有内容的作品文件。')
        return await upload.complete(parts)
      } catch(error) {
        await upload.abort().catch(()=>{})
        throw error
      } finally { reader.releaseLock() }
    }
  }
}
