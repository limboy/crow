#!/usr/bin/env node
// Entry point of the crow CLI; the CLI itself is main.mjs.
//
// Run from the repository, it reads the app's TypeScript directly, and some
// versions of Node announce on stderr that they can do that. Callers parse
// stderr as JSON, so that one warning is dropped — which has to be arranged
// before main.mjs, and the TypeScript with it, is loaded.
const printers = process.listeners('warning')
process.removeAllListeners('warning')
process.on('warning', (warning) => {
  if (warning.message.includes('Type Stripping')) return
  for (const print of printers) print.call(process, warning)
})

await import('./main.mjs')
