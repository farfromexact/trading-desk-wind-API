import {defineConfig} from 'vite'
import {fileURLToPath} from 'node:url'
import {existsSync} from 'node:fs'

const topology=fileURLToPath(new URL('./topology/index.html',import.meta.url))
const hasTopology=existsSync(topology)
export default defineConfig({
  root:fileURLToPath(new URL('.',import.meta.url)),
  base:'./', publicDir:false,
  define:{'import.meta.env.HAS_TOPOLOGY':JSON.stringify(hasTopology)},
  build:{
    outDir:fileURLToPath(new URL('../../data/terrain/site/',import.meta.url)),emptyOutDir:false,
    rollupOptions:{input:{
      terrain:fileURLToPath(new URL('./index.html',import.meta.url)),
      ...(hasTopology?{topology}:{}),
    }},
  },
})
