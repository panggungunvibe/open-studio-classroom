// Run from a local machine. No route in the deployed Worker imports this module.
import { createReadStream, openAsBlob } from 'node:fs'
import { readFile, stat, realpath, mkdtemp, writeFile, rm } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { createRequire } from 'node:module'
import { execFileSync } from 'node:child_process'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'

const project = fileURLToPath(new URL('../', import.meta.url))
const {values: options} = parseArgs({options: {
  data: {type:'string',default:process.env.DATA_DIR || path.join(project,'data')},
  config: {type:'string',default:path.join(project,'wrangler.jsonc')},
  local: {type:'boolean'}, remote: {type:'boolean'}, 'dry-run': {type:'boolean'},
  'persist-to': {type:'string'}, help: {type:'boolean'}
}})

const help = `在已启动的作品库上迁移前，请先停止本地写入或使用数据目录的完整备份。
  node cloudflare/import-data.mjs --dry-run
  node cloudflare/import-data.mjs --local --config wrangler.jsonc
  node cloudflare/import-data.mjs --remote --config wrangler.jsonc
--data PATH 指定源目录；--persist-to PATH 与 wrangler dev 的本地状态目录对应。
默认仅检查源数据。执行导入需要先初始化目标 D1 表并安装 Wrangler 4。
--remote 使用 Wrangler 登录身份及配置中的 DB 数据库 ID。迁移上传文件需要 FILES（R2）绑定。
本工具只导入缺少的作品、上传文件和计数。老师范例的 public/ 静态资源由部署上传。`
const columns = ['id','url','title','author','cover','createdAt','updatedAt','kind','filename','mime','size','ownerHash']
const required = ['id','url','title','createdAt']

async function jsonFile(dir, name, fallback) {
  try { return JSON.parse(await readFile(path.join(dir,name),'utf8')) }
  catch (error) { if (error.code === 'ENOENT') return fallback; throw error }
}

async function inventory() {
  const dir = await realpath(options.data)
  const records = await jsonFile(dir,'works.json',[])
  const counts = await jsonFile(dir,'tutorial-requests.json',{})
  if (!Array.isArray(records) || !counts || typeof counts !== 'object' || Array.isArray(counts)) throw Error('作品库格式无效')
  const uploads = new Map()
  const ids = new Set(), urls = new Set()
  for (const [index, work] of records.entries()) {
    const fail = reason => { throw Error('第 '+(index+1)+' 件作品：'+reason) }
    if (!work || required.some(k => typeof work[k] !== 'string' || !work[k])) fail('缺少作品标识、地址、名称或日期')
    if (ids.has(work.id) || urls.has(work.url)) fail('源作品库有重复标识或链接')
    ids.add(work.id); urls.add(work.url)
    if (!work.url.startsWith('/uploads/')) continue
    if (!/^\/uploads\/[a-zA-Z0-9_-]+(?:\.[a-zA-Z0-9]+)?$/.test(work.url)) fail('不支持的本地文件路径')
    const file = await realpath(path.join(dir,work.url.slice(1)))
    if (!file.startsWith(dir+path.sep)) fail('文件位于源目录之外')
    const info = await stat(file)
    if (!info.isFile() || !info.size || (work.size != null && work.size !== info.size)) fail('文件缺失或与记录大小不符')
    uploads.set(work.id, {file, size:info.size, key:work.url.slice(1)})
  }
  for (const count of Object.values(counts)) {
    if (!Number.isSafeInteger(count) || count < 0) throw Error('求教程次数必须是非负整数')
  }
  return {records,counts,uploads}
}

async function digest(stream) {
  const hash = createHash('sha256')
  for await (const chunk of stream) hash.update(chunk)
  return hash.digest('hex')
}

async function storeFile(bucket, upload, mime) {
  const {file,key,size} = upload
  const sha256 = await digest(createReadStream(file))
  let existing = await bucket.head(key)
  if (!existing) {
    // The conditional create also protects against simultaneous imports.
    const object = await bucket.put(key, await openAsBlob(file), {
      onlyIf:{etagDoesNotMatch:'*'}, sha256, httpMetadata:{contentType:mime || 'application/octet-stream'},
      customMetadata:{migrationSha256:sha256}
    })
    if (object) return
    existing = await bucket.head(key)
  }
  if (existing?.size === size) {
    if (existing.customMetadata?.migrationSha256 === sha256) return
    const object = await bucket.get(key)
    if (object && await digest(object.body) === sha256) return
  }
  throw Error('目标 R2 同名对象内容不同，已保留目标对象。')
}

async function importTo({DB,FILES}, {records,counts,uploads}) {
  const exists = DB.prepare('SELECT id,url,filename,size FROM works WHERE id=?1 OR url=?2 LIMIT 1')
  const insert = DB.prepare('INSERT INTO works ('+columns.join(',')+') VALUES ('+columns.map(()=>'?').join(',')+') ON CONFLICT DO NOTHING')
  let inserted = 0, counters = 0
  for (const work of records) {
    const existing = await exists.bind(work.id,work.url).first()
    const upload = uploads.get(work.id)
    if (existing) {
      // Recover a missing object for the same stored upload, without touching an edited row.
      if (upload && existing.id === work.id && existing.url === work.url &&
          existing.filename === work.filename && existing.size === upload.size) {
        await storeFile(FILES, upload, work.mime)
      }
      continue
    }
    if (upload) await storeFile(FILES, upload, work.mime)
    const normalized = {...work,author:work.author || '未署名',cover:work.cover || ''}
    const result = await insert.bind(...columns.map(k=>normalized[k] ?? null)).run()
    inserted += result.meta.changes
  }
  for (const [id,count] of Object.entries(counts)) {
    const result = await DB.prepare('INSERT INTO tutorial_requests(teacherId,count) VALUES(?1,?2) ON CONFLICT(teacherId) DO NOTHING').bind(id,count).run()
    counters += result.meta.changes
  }
  console.log('已新增 '+inserted+' 件作品、'+counters+' 项求教程计数。')
}

function sqlValue(value) {
  if (value == null) return 'NULL'
  if (typeof value === 'number' && Number.isSafeInteger(value)) return String(value)
  // Hex encoding preserves quotes, line breaks and Unicode while keeping private data out of argv.
  return "CAST(X'" + Buffer.from(String(value),'utf8').toString('hex') + "' AS TEXT)"
}

async function importDatabaseOnly(source, cli, configPath, directory) {
  const queries = []
  for (const work of source.records) {
    const normalized = {...work,author:work.author || '未署名',cover:work.cover || ''}
    const values = columns.map(key=>sqlValue(normalized[key])).join(',')
    queries.push('INSERT INTO works ('+columns.join(',')+') VALUES ('+values+') ON CONFLICT DO NOTHING;')
  }
  for (const [id,count] of Object.entries(source.counts)) {
    queries.push('INSERT INTO tutorial_requests(teacherId,count) VALUES('+sqlValue(id)+','+count+') ON CONFLICT(teacherId) DO NOTHING;')
  }
  if (!queries.length) { console.log('没有需要迁移的数据。'); return }
  const file = path.join(directory,'import.sql')
  await writeFile(file,queries.join('\n'),{mode:0o600})
  const target = options.remote ? ['--remote'] : ['--local','--persist-to',
    options['persist-to'] || path.join(path.dirname(path.resolve(options.config)),'.wrangler/state')]
  // D1's authenticated import API also works on accounts without a workers.dev preview subdomain.
  execFileSync(process.execPath,[cli,'d1','execute','DB','--config',configPath,'--file',file,'--yes',...target],{stdio:'inherit'})
  console.log('D1 导入已经完成，重复的作品和计数保持原值。')
}

async function main() {
  if (options.help) { console.log(help); return }
  if (options.remote && options.local) throw Error('请选择一个迁移目标')
  if (options.remote && options['persist-to']) throw Error('--persist-to 仅用于本地迁移')
  const source = await inventory()
  console.log('源目录共有 '+source.records.length+' 件作品、'+source.uploads.size+' 个上传文件、'+Object.keys(source.counts).length+' 项求教程计数。')
  if (options['dry-run'] || !(options.remote || options.local)) { console.log('预演结束，未写入目标。'); return }

  const configPath = path.resolve(options.config)
  const require = createRequire(import.meta.url)
  const {getPlatformProxy,unstable_readConfig} = require('wrangler')
  const config = unstable_readConfig({config:configPath})
  const db = config.d1_databases?.find(b => b.binding === 'DB')
  const files = config.r2_buckets?.find(b => b.binding === 'FILES')
  if (!db?.database_id) throw Error('配置必须指定 DB 的 D1 数据库 ID')
  if (source.uploads.size && !files?.bucket_name) throw Error(
    '此源目录包含上传文件。自动导入文件需要 FILES（R2）绑定；当前目标使用其他存储，请通过展场上传原文件并核对记录。本次未写入任何数据。')
  if (options.remote && !/^[a-f\d]{8}(-[a-f\d]{4}){3}-[a-f\d]{12}$/i.test(db.database_id)) throw Error('请先将 DB 绑定配置为实际 D1 数据库 ID')
  console.log((options.remote ? '远端' : '本地')+'目标：DB '+db.database_id+(source.uploads.size ? '，R2 '+files.bucket_name : ''))
  const dir = await mkdtemp(path.join(tmpdir(),'open-studio-import-'))
  let platform
  try {
    // Limit the proxy to storage bindings. The site's public Worker never exposes the importer.
    const minimal = {name:'open-studio-import',compatibility_date:config.compatibility_date,
      account_id:config.account_id,
      d1_databases:[{binding:'DB',database_id:db.database_id,database_name:db.database_name,remote:!!options.remote}],
      r2_buckets:source.uploads.size ? [{binding:'FILES',bucket_name:files.bucket_name, jurisdiction:files.jurisdiction,remote:!!options.remote}] : []}
    const proxyConfig = path.join(dir,'wrangler.json')
    await writeFile(proxyConfig,JSON.stringify(minimal))
    if (!source.uploads.size) {
      const installed = require('wrangler/package.json')
      const cli = path.resolve(path.dirname(require.resolve('wrangler/package.json')),installed.bin.wrangler)
      await importDatabaseOnly(source,cli,proxyConfig,dir)
      return
    }
    const state = options['persist-to'] || path.join(path.dirname(configPath),'.wrangler/state')
    platform = await getPlatformProxy({configPath:proxyConfig,remoteBindings:!!options.remote,
      persist:options.remote ? false : {path:path.resolve(state,'v3')}})
    await importTo(platform.env,source)
  } finally {
    try { await platform?.dispose() }
    finally { await rm(dir,{recursive:true,force:true}) }
  }
}

main().catch(error => { console.error(error.message); process.exitCode=1 })
