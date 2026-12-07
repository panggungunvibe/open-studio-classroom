import { cp, mkdtemp, readFile, rename, rm, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { createRequire } from 'node:module'

const {build, transform} = createRequire(import.meta.url)('esbuild')
const root = fileURLToPath(new URL('../', import.meta.url))
const source = path.join(root, 'public')
const out = path.join(root, '.cloudflare-dist')
const stylesheets = ['style.css','work-index.css','manager.css']

function replaceOne(html, pattern, name, render) {
  let found = 0
  const result = html.replace(pattern, (...args) => {
    found++
    // Returning the replacement keeps esbuild output containing $ or $& literal.
    return render(...args)
  })
  if (found !== 1) throw new Error('Expected one '+name+' in public/index.html, found '+found)
  return result
}

async function inlineDocument() {
  let html = await readFile(path.join(source,'index.html'), 'utf8')
  const logo = 'data:image/svg+xml;base64,'+(await readFile(path.join(source,'assets/mark.svg'))).toString('base64')
  for (const attr of ['href','src']) {
    const pattern = new RegExp('\\b'+attr+'=(["\'])(?:\\.?/)?assets/mark\\.svg\\1','g')
    html = replaceOne(html,pattern,attr+' for mark.svg',() => attr+'="'+logo+'"')
  }
  for (const name of stylesheets) {
    const css = await readFile(path.join(source,name), 'utf8')
    const {code} = await transform(css,{loader:'css',sourcefile:name,minify:true,charset:'utf8',supported:{'inline-style':true}})
    if (/<\/style\b/i.test(code)) throw new Error('Unescaped HTML closing tag in '+name)
    const filename = name.replaceAll('.', '\\.')
    const tag = new RegExp('<link\\b(?=[^>]*\\brel=["\']stylesheet["\'])(?=[^>]*\\bhref=["\'](?:\\.?/)?'+filename+'["\'])[^>]*>','gi')
    html = replaceOne(html,tag,name+' stylesheet',() => '<style>\n'+code+'</style>')
  }
  const app = await build({
    entryPoints:[path.join(source,'app.js')], bundle:true,write:false,platform:'browser',
    format:'iife',target:'es2022',minify:true,charset:'utf8',supported:{'inline-script':true}
  })
  if (app.outputFiles.length !== 1) throw new Error('Expected a single JavaScript bundle for app.js')
  const js = app.outputFiles[0].text
  if (/<\/script\b/i.test(js)) throw new Error('Unescaped HTML closing tag in app bundle')
  const tag = /<script\b(?=[^>]*\bid=["']classroom-app["'])[^>]*>[\s\S]*?<\/script\s*>/gi
  return replaceOne(html,tag,'classroom-app entry',() => '<script id="classroom-app">\nif (location.protocol !== "file:") {\n'+js+'\n}\n</script>')
}

const html = await inlineDocument()
const staging = await mkdtemp(path.join(root,'.cloudflare-dist-build-'))
try {
  await build({
    entryPoints:[path.join(root,'cloudflare/worker.mjs')],outfile:path.join(staging,'_worker.js'),
    bundle:true,format:'esm',target:'es2022',external:['cloudflare:*']
  })
  // Older copies of the page can still finish loading their separate styles and modules.
  await cp(source,staging,{recursive:true})
  await writeFile(path.join(staging,'index.html'),html)
  await writeFile(path.join(staging,'_routes.json'),JSON.stringify({
    version:1,include:['/','/index.html','/api/*','/uploads/*','/assets/teacher-digital-human.mp4'],exclude:[]
  }))
  // Publish only a completed build.
  await rm(out,{recursive:true,force:true})
  await rename(staging,out)
} finally {
  await rm(staging,{recursive:true,force:true})
}
