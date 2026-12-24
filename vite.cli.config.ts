import { defineConfig } from 'vite'

/** Bundles the CLI, with the app code it shares, into the single file that
 *  ships inside the app (see `extraResources` in electron-builder.yml). */
export default defineConfig({
  build: {
    ssr: 'cli/crow.mjs',
    outDir: 'out/cli',
    emptyOutDir: true,
    target: 'node22',
    minify: false,
    rollupOptions: { output: { entryFileNames: 'crow.mjs', inlineDynamicImports: true } }
  }
})
