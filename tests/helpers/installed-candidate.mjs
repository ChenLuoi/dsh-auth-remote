import assert from 'node:assert/strict'
import { lstat, mkdir, readFile, readdir, realpath, rm, writeFile } from 'node:fs/promises'
import { dirname, isAbsolute, join } from 'node:path'

/** Own package files exclude the installer's peer/dependency links. */
export async function installedFiles(directory, assertPrivate = false) {
  const files = new Map()
  async function visit(relative = '') {
    for (const name of await readdir(join(directory, relative))) {
      if (!relative && name === 'node_modules') continue
      const path = relative ? `${relative}/${name}` : name
      const entry = await lstat(join(directory, path))
      assert(!entry.isSymbolicLink(), `Unexpected package-owned symlink: ${path}`)
      if (entry.isDirectory()) await visit(path)
      else {
        assert(entry.isFile(), `Unexpected package-owned entry: ${path}`)
        if (assertPrivate) assert.equal(entry.nlink, 1, `Shared package hardlink: ${path}`)
        files.set(path, await readFile(join(directory, path)))
      }
    }
  }
  await visit()
  return files
}

export async function replaceInstalledPackage(directory, home, files) {
  const ownedHome = await realpath(home)
  const target = await realpath(directory)
  assert.equal(target, directory, 'Replacement requires the real installed package path')
  assert(target.startsWith(ownedHome + '/'), 'Installed package must belong to this isolated home')
  await installedFiles(target, true)
  for (const path of files.keys())
    assert(
      path &&
        !isAbsolute(path) &&
        !path.split('/').some((part) => ['..', 'node_modules', ''].includes(part)),
      'Unsafe package replacement path',
    )
  for (const name of await readdir(target))
    if (name !== 'node_modules') await rm(join(target, name), { recursive: true })
  for (const [path, bytes] of files) {
    await mkdir(dirname(join(target, path)), { recursive: true })
    await writeFile(join(target, path), bytes, { mode: path === 'dist/cli.js' ? 0o755 : 0o644 })
  }
  assert.deepEqual(
    await installedFiles(target, true),
    files,
    'Installed candidate differs in file set or bytes',
  )
}

export async function assertInstalledCandidate(directory, home, files) {
  assert.equal(await realpath(directory), directory, 'Installed candidate must use its real path')
  assert(
    directory.startsWith((await realpath(home)) + '/'),
    'Installed candidate must belong to its isolated home',
  )
  assert.deepEqual(
    await installedFiles(directory, true),
    files,
    'Installed candidate differs in file set or bytes',
  )
}
