import { cp, mkdir, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { createRequire } from 'node:module'

const { build } = createRequire(import.meta.url)('esbuild')
const root = fileURLToPath(new URL('../',import.meta.url))
const out = path.join(root,'.cloudflare-dist')
await mkdir(out,{recursive:true})
await cp(path.join(root,'public'),out,{recursive:true})
await build({
  entryPoints:[path.join(root,'cloudflare/worker.mjs')],outfile:path.join(out,'_worker.js'),
  bundle:true,format:'esm',target:'es2022',external:['cloudflare:*']
})
await writeFile(path.join(out,'_routes.json'),JSON.stringify({
  version:1,include:['/','/index.html','/api/*','/uploads/*','/assets/teacher-digital-human.mp4'],exclude:[]
}))
