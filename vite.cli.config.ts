import { readFileSync } from 'node:fs'
import { defineConfig } from 'vite'

const { version } = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8')) as {
  version: string
}

/** Bundles the CLI, with the app code it shares, into the single file that
 *  ships inside the app (see `extraResources` in electron-builder.yml). */
export default defineConfig({
  define: {
    __CROW_VERSION__: JSON.stringify(version)
  },
  build: {
    ssr: 'cli/crow.mjs',
    outDir: 'out/cli',
    emptyOutDir: true,
    target: 'node22',
    minify: false,
    rollupOptions: { output: { entryFileNames: 'crow.mjs', inlineDynamicImports: true } }
  }
})
