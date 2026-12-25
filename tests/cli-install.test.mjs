import assert from 'node:assert/strict'
import { chmodSync, lstatSync, mkdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { loadApp, tempFolder } from './support/app.mjs'

const dir = tempFolder()
const [{ candidateCliDirs, findShadowingCli, installWrapper, isDirWritable, parsePathEntries }] =
  await loadApp('/src/main/cli.ts')

test('parsePathEntries normalizes, expands ~, skips relative/empty, and dedupes preserving order', () => {
  assert.deepEqual(
    parsePathEntries(':/usr/local/bin/:./bin:.:~/.local/bin:/usr/local/bin:~:/opt/homebrew/bin', '/Users/test'),
    ['/usr/local/bin', '/Users/test/.local/bin', '/Users/test', '/opt/homebrew/bin']
  )
  assert.deepEqual(parsePathEntries(undefined, '/Users/test'), [])
  assert.deepEqual(parsePathEntries('', '/Users/test'), [])
})

test('candidateCliDirs prefers ~/.local/bin, then /opt/homebrew/bin, then /usr/local/bin', () => {
  assert.deepEqual(candidateCliDirs('/Users/test'), [
    '/Users/test/.local/bin',
    '/opt/homebrew/bin',
    '/usr/local/bin'
  ])
})

test('isDirWritable handles existing dirs, missing dirs under writable parents, and files', async () => {
  const existing = join(dir, 'writable-dir')
  mkdirSync(existing)
  assert.equal(await isDirWritable(existing), true)

  const nestedMissing = join(dir, 'missing-parent', 'bin')
  assert.equal(await isDirWritable(nestedMissing), true)

  const notADir = join(dir, 'regular-file')
  writeFileSync(notADir, 'x')
  assert.equal(await isDirWritable(notADir), false)
  assert.equal(await isDirWritable(join(notADir, 'bin')), false)
})

test('installWrapper prefers ~/.local/bin without elevation when on PATH and writable', async () => {
  const localBin = '/Users/test/.local/bin'
  const brewBin = '/opt/homebrew/bin'
  const usrLocalBin = '/usr/local/bin'
  const written = []
  let elevated = 0

  const target = await installWrapper(
    [usrLocalBin, brewBin, localBin],
    (t) => `script:${t}`,
    {
      candidates: [localBin, brewBin, usrLocalBin],
      isWritable: async () => true,
      writeDirect: async (t, s) => { written.push([t, s]) },
      writeElevated: async () => { elevated++ }
    }
  )

  assert.equal(target, join(localBin, 'crow'))
  assert.deepEqual(written, [[join(localBin, 'crow'), `script:${join(localBin, 'crow')}`]])
  assert.equal(elevated, 0)
})

test('installWrapper skips candidates not on PATH or not writable', async () => {
  const localBin = '/Users/test/.local/bin'
  const brewBin = '/opt/homebrew/bin'
  const usrLocalBin = '/usr/local/bin'
  let elevated = 0

  const target = await installWrapper(
    [usrLocalBin, brewBin],
    (t) => `script:${t}`,
    {
      candidates: [localBin, brewBin, usrLocalBin],
      isWritable: async (d) => d !== usrLocalBin,
      writeDirect: async () => {},
      writeElevated: async () => { elevated++ }
    }
  )

  assert.equal(target, join(brewBin, 'crow'))
  assert.equal(elevated, 0)
})

test('installWrapper falls back to elevated /usr/local/bin/crow when no candidate is writable', async () => {
  const localBin = '/Users/test/.local/bin'
  const brewBin = '/opt/homebrew/bin'
  const usrLocalBin = '/usr/local/bin'
  const elevated = []

  const target = await installWrapper(
    [usrLocalBin],
    (t) => `script:${t}`,
    {
      candidates: [localBin, brewBin, usrLocalBin],
      isWritable: async (d) => d !== usrLocalBin,
      writeDirect: async () => { throw new Error('should not be called') },
      writeElevated: async (t, s) => { elevated.push([t, s]) }
    }
  )

  assert.equal(target, '/usr/local/bin/crow')
  assert.deepEqual(elevated, [['/usr/local/bin/crow', 'script:/usr/local/bin/crow']])
})

test('installWrapper retries next candidate on EACCES/EPERM instead of elevating ~/.local/bin', async () => {
  const localBin = '/Users/test/.local/bin'
  const brewBin = '/opt/homebrew/bin'
  const usrLocalBin = '/usr/local/bin'
  const attempts = []
  let elevated = 0

  const target = await installWrapper(
    [localBin, brewBin, usrLocalBin],
    (t) => `script:${t}`,
    {
      candidates: [localBin, brewBin, usrLocalBin],
      isWritable: async () => true,
      writeDirect: async (t) => {
        attempts.push(t)
        if (t === join(localBin, 'crow')) {
          const err = new Error('permission denied')
          err.code = 'EACCES'
          throw err
        }
      },
      writeElevated: async () => { elevated++ }
    }
  )

  assert.equal(target, join(brewBin, 'crow'))
  assert.deepEqual(attempts, [join(localBin, 'crow'), join(brewBin, 'crow')])
  assert.equal(elevated, 0)
})

test('installWrapper rethrows non-permission errors', async () => {
  await assert.rejects(
    () =>
      installWrapper(['/Users/test/.local/bin'], () => 'x', {
        candidates: ['/Users/test/.local/bin'],
        isWritable: async () => true,
        writeDirect: async () => {
          const err = new Error('no space left')
          err.code = 'ENOSPC'
          throw err
        },
        writeElevated: async () => { throw new Error('should not elevate') }
      }),
    /no space left/
  )
})

test('installWrapper writes atomically, makes executable, and replaces symlink without editing its target', async () => {
  const binDir = join(dir, 'real-home', '.local', 'bin')
  mkdirSync(binDir, { recursive: true })
  const external = join(dir, 'external-target')
  writeFileSync(external, 'keep-me')
  const crowPath = join(binDir, 'crow')
  symlinkSync(external, crowPath)

  const installed = await installWrapper(
    [binDir],
    () => '#!/bin/sh\necho ok\n',
    {
      candidates: [binDir],
      writeElevated: async () => { throw new Error('should not elevate') }
    }
  )

  assert.equal(installed, crowPath)
  assert.equal(lstatSync(crowPath).isSymbolicLink(), false)
  assert.equal(readFileSync(crowPath, 'utf8'), '#!/bin/sh\necho ok\n')
  assert.equal(lstatSync(crowPath).mode & 0o111, 0o111)
  assert.equal(readFileSync(external, 'utf8'), 'keep-me')
})

test('installWrapper matches symlinked PATH directory via realpath', async () => {
  const realBin = join(dir, 'real-bin')
  const linkBin = join(dir, 'link-bin')
  mkdirSync(realBin)
  symlinkSync(realBin, linkBin)

  const target = await installWrapper(
    [linkBin],
    () => '#!/bin/sh\n',
    {
      candidates: [realBin],
      writeElevated: async () => { throw new Error('should not elevate') }
    }
  )

  assert.equal(target, join(realBin, 'crow'))
})

test('findShadowingCli detects earlier executable file and ignores dirs or non-executable files', async () => {
  const first = join(dir, 'path-1')
  const second = join(dir, 'path-2')
  const third = join(dir, 'path-3')
  mkdirSync(first)
  mkdirSync(second)
  mkdirSync(third)

  // Directory named crow -> ignored
  mkdirSync(join(first, 'crow'))
  // Non-executable file -> ignored
  const nonExec = join(second, 'crow')
  writeFileSync(nonExec, 'nope')
  chmodSync(nonExec, 0o644)

  assert.equal(await findShadowingCli([first, second, third], join(third, 'crow')), null)

  // Executable file earlier in PATH -> detected
  chmodSync(nonExec, 0o755)
  assert.equal(await findShadowingCli([first, second, third], join(third, 'crow')), nonExec)

  // Executable file after target -> ignored
  assert.equal(await findShadowingCli([first, third, second], join(third, 'crow')), null)
})
