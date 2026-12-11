/* eslint-disable no-unused-vars */
import { app, ipcMain, dialog, shell, BrowserWindow, safeStorage } from 'electron'
import { exec, execFile } from 'child_process'
import { promisify } from 'util'
import { basename, isAbsolute, join } from 'path'
import { existsSync, mkdirSync, readFileSync, unlinkSync, writeFileSync } from 'fs'
import { createTranslator, isSupportedLanguage, DEFAULT_LANGUAGE } from '../shared/i18n/core'
import { dictionaries } from '../shared/i18n/dictionaries'

// Language for messages built in the main process; the renderer pushes its
// current choice via 'git:setLanguage' (see renderer/src/shared/i18n).
let currentLanguage = DEFAULT_LANGUAGE
const tm = (key, params) => createTranslator(dictionaries, currentLanguage)(key, params)

const execAsync = promisify(exec)
const execFileAsync = promisify(execFile)
let pendingGithubDevice = null
const GITHUB_OAUTH_CLIENT_ID = 'Ov23liKL5YCgq2hUwvIA'

const githubTokenPath = () => join(app.getPath('userData'), 'github-auth.bin')
const readGithubToken = () => {
  try {
    if (!safeStorage.isEncryptionAvailable()) return null
    return safeStorage.decryptString(readFileSync(githubTokenPath()))
  } catch {
    return null
  }
}
const saveGithubToken = (token) => {
  if (!safeStorage.isEncryptionAvailable()) throw new Error(tm('err.secureStorage'))
  writeFileSync(githubTokenPath(), safeStorage.encryptString(token))
}
const githubRequest = async (url, token, options = {}) => {
  const response = await fetch(url, {
    ...options,
    headers: {
      Accept: 'application/vnd.github+json',
      'User-Agent': 'git-ui',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...options.headers
    }
  })
  return response
}

const ensureGitAuthorFromGithub = async (token) => {
  const readGlobal = async (key) => {
    try {
      const { stdout } = await execFileAsync('git', ['config', '--global', '--get', key])
      return stdout.trim()
    } catch {
      return ''
    }
  }
  const [existingName, existingEmail] = await Promise.all([
    readGlobal('user.name'),
    readGlobal('user.email')
  ])
  if (existingName && existingEmail)
    return { name: existingName, email: existingEmail, created: false }

  const profileResponse = await githubRequest('https://api.github.com/user', token)
  if (!profileResponse.ok) throw new Error(tm('err.githubProfile'))
  const profile = await profileResponse.json()
  let email = profile.email || ''
  try {
    const emailsResponse = await githubRequest('https://api.github.com/user/emails', token)
    if (emailsResponse.ok) {
      const emails = await emailsResponse.json()
      email = emails.find((item) => item.primary && item.verified)?.email || email
    }
  } catch {
    // A private email is normal; use GitHub's account-specific noreply address.
  }
  const name = existingName || profile.name || profile.login
  email = existingEmail || email || `${profile.id}+${profile.login}@users.noreply.github.com`
  if (!existingName) await execFileAsync('git', ['config', '--global', 'user.name', name])
  if (!existingEmail) await execFileAsync('git', ['config', '--global', 'user.email', email])
  return { name, email, created: true }
}

// Extension → MIME type for inline image previews of binary blobs.
const IMAGE_MIME_BY_EXT = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  bmp: 'image/bmp',
  ico: 'image/x-icon',
  webp: 'image/webp',
  avif: 'image/avif'
}

// Increase maxBuffer to handle large git outputs (50MB)
const execOptions = { maxBuffer: 50 * 1024 * 1024 }

// Repository validation does not need a shell. On Windows, running it through
// cmd.exe can produce Big5/legacy-code-page diagnostics which Node decodes as
// UTF-8, resulting in mojibake when Git is missing from PATH.
const verifyGitRepository = async (cwd) => {
  try {
    const { stdout } = await execFileAsync('git', ['rev-parse', '--is-inside-work-tree'], {
      cwd,
      ...execOptions
    })
    if (stdout.trim() !== 'true') {
      throw new Error(tm('err.notGitRepo'))
    }
  } catch (error) {
    if (error?.code === 'ENOENT') {
      throw new Error(tm('err.gitNotFound'))
    }
    throw error
  }
}

// Helper function to execute git commands with proper options
const execGit = async (command, cwd = currentRepoPath) => {
  return execAsync(command, { cwd, ...execOptions })
}

// Helper function to escape file names for git commands
const escapeFileName = (fileName) => {
  // Remove existing quotes if present
  let cleanFile = fileName
  if (fileName.startsWith('"') && fileName.endsWith('"')) {
    cleanFile = fileName.slice(1, -1)
  }

  // Escape special characters that could be interpreted by shell or git
  return cleanFile
    .replace(/\\/g, '\\\\') // Escape backslashes first
    .replace(/"/g, '\\"') // Escape double quotes
    .replace(/\$/g, '\\$') // Escape dollar signs
    .replace(/`/g, '\\`') // Escape backticks
    .replace(/!/g, '\\!') // Escape exclamation marks
}

let currentRepoPath = null
let commandHistory = []
const success = (data, message = 'ok') => ({ success: true, data, message })
const fail = (message) => ({ success: false, data: null, message })

// Returns a user-facing error string when there's no usable repo — none
// selected, or the folder was deleted/moved after opening — else null. Clears a
// stale path so git never runs in a missing cwd (which throws the cryptic
// "spawn /bin/sh ENOENT"). Use at the top of repo-scoped handlers.
const repoUnavailable = () => {
  if (!currentRepoPath) return 'No repository selected'
  if (!existsSync(currentRepoPath)) {
    currentRepoPath = null
    return 'Repository folder not found'
  }
  return null
}
// A linked worktree can't be opened when its folder is gone, or the folder is
// still there but no longer linked to the repo (its `.git` file was deleted —
// git calls this "prunable"). Opening either one just fails.
const isWorktreeStale = (wtPath, { prunable = false, bare = false } = {}) =>
  prunable || !existsSync(wtPath) || (!bare && !existsSync(join(wtPath, '.git')))
// Names of the configured remotes ([] for a purely local repo).
const listRemoteNames = async (cwd = currentRepoPath) => {
  try {
    const { stdout } = await execFileAsync('git', ['remote'], { cwd, ...execOptions })
    return stdout
      .split('\n')
      .map((s) => s.trim())
      .filter(Boolean)
  } catch {
    return []
  }
}

export function setupGitHandlers() {
  ipcMain.handle('git:exec', async (_, rawCommand) => {
    if (!currentRepoPath) {
      return fail('Repository path not set')
    }

    try {
      commandHistory.push(rawCommand)
      const { stdout, stderr } = await execAsync(rawCommand, {
        cwd: currentRepoPath
      })

      return success(stdout || stderr)
    } catch (err) {
      return fail(err.message)
    }
  })

  ipcMain.handle('git:getCachedDiff', async () => {
    if (!currentRepoPath) {
      return fail('No repository selected')
    }

    try {
      const command = 'git diff --cached'
      commandHistory.push(command)
      const { stdout, stderr } = await execAsync(command, { cwd: currentRepoPath, ...execOptions })
      return success(stdout || stderr || '')
    } catch (err) {
      return fail(err.message)
    }
  })

  ipcMain.handle('git:getFileDiff', async (_, file, isStaged) => {
    if (!currentRepoPath) {
      return fail('No repository selected')
    }

    try {
      const cleanFile = file.startsWith('"') && file.endsWith('"') ? file.slice(1, -1) : file

      // Use -- to separate options from file paths
      const args = isStaged ? ['diff', '--cached', '--', cleanFile] : ['diff', '--', cleanFile]
      const command = `git ${args.map((arg) => JSON.stringify(arg)).join(' ')}`

      commandHistory.push(command)
      const { stdout, stderr } = await execFileAsync('git', args, {
        cwd: currentRepoPath,
        ...execOptions
      })

      // If git diff returns content, use it
      if (stdout || stderr) {
        return success(stdout || stderr)
      }

      // For new files or files with no diff, try to read the full content
      if (!isStaged) {
        try {
          const fs = require('fs').promises
          const filePath = join(currentRepoPath, cleanFile)
          const fileContent = await fs.readFile(filePath, 'utf8')

          // Format as a new file diff
          const formattedDiff = `--- /dev/null
+++ a/${cleanFile}
@@ -0,0 +1,${fileContent.split('\n').length} @@
${fileContent
  .split('\n')
  .map((line) => '+' + line)
  .join('\n')}`

          return success(formattedDiff)
        } catch (readErr) {
          // If we can't read the file, return the original empty result
          return success('')
        }
      }

      return success(stdout || stderr || '')
    } catch (err) {
      // If git diff fails, try to read the file content for new files
      if (!isStaged && err.message.includes('did not match any file')) {
        try {
          const fs = require('fs').promises
          const filePath = join(currentRepoPath, file.replace(/"/g, ''))
          const fileContent = await fs.readFile(filePath, 'utf8')

          // Format as a new file diff
          const formattedDiff = `--- /dev/null
+++ a/${file.replace(/"/g, '')}
@@ -0,0 +1,${fileContent.split('\n').length} @@
${fileContent
  .split('\n')
  .map((line) => '+' + line)
  .join('\n')}`

          return success(formattedDiff)
        } catch (readErr) {
          return fail(err.message)
        }
      }

      return fail(err.message)
    }
  })

  // Return an image file's bytes as a data URL so the diff panel can render a
  // real preview instead of the "binary — no diff" placeholder. Tries the
  // working-tree copy first (covers newly added / modified images in the
  // staging area), then falls back to the git object store (staged-only or
  // deleted files) via `git show`.
  ipcMain.handle('git:getImagePreview', async (_, file, isStaged) => {
    if (!currentRepoPath) {
      return fail('No repository selected')
    }
    const cleanFile = file.startsWith('"') && file.endsWith('"') ? file.slice(1, -1) : file
    const ext = cleanFile.split('.').pop()?.toLowerCase()
    const mime = ext && IMAGE_MIME_BY_EXT[ext]
    if (!mime) {
      return fail('Not a previewable image')
    }

    const toDataUrl = (buf) => `data:${mime};base64,${buf.toString('base64')}`

    // 1) Working-tree file on disk — the common case for the staging area.
    try {
      const fs = require('fs').promises
      const buf = await fs.readFile(join(currentRepoPath, cleanFile))
      return success({ dataUrl: toDataUrl(buf), source: 'worktree' })
    } catch (diskErr) {
      // fall through to git object store
    }

    // 2) Git object store: staged (`:path`) → HEAD (`HEAD:path`). Use execFile
    //    with a buffer encoding so binary bytes survive intact (no shell, no
    //    escaping issues with unusual paths).
    for (const rev of isStaged ? [`:${cleanFile}`, `HEAD:${cleanFile}`] : [`HEAD:${cleanFile}`]) {
      try {
        const { stdout } = await execFileAsync('git', ['show', rev], {
          cwd: currentRepoPath,
          encoding: 'buffer',
          maxBuffer: 50 * 1024 * 1024
        })
        if (stdout && stdout.length > 0) {
          return success({ dataUrl: toDataUrl(stdout), source: rev })
        }
      } catch (showErr) {
        // try next rev
      }
    }

    return fail('Could not load image preview')
  })

  // Return an image blob AT a specific git ref (commit/branch/HEAD) as a data
  // URL, for previewing images inside a commit/range diff. Loads lazily — the
  // diff view only calls this for the one file the user has selected.
  ipcMain.handle('git:getBlobImage', async (_, ref, file) => {
    if (!currentRepoPath) return fail('No repository selected')
    if (!ref || !file) return fail('ref and file are required')
    const clean = file.startsWith('"') && file.endsWith('"') ? file.slice(1, -1) : file
    const ext = clean.split('.').pop()?.toLowerCase()
    const mime = ext && IMAGE_MIME_BY_EXT[ext]
    if (!mime) return fail('Not a previewable image')
    try {
      const { stdout } = await execFileAsync('git', ['show', `${ref}:${clean}`], {
        cwd: currentRepoPath,
        encoding: 'buffer',
        maxBuffer: 50 * 1024 * 1024
      })
      if (!stdout || stdout.length === 0) return fail('Empty blob')
      return success({ dataUrl: `data:${mime};base64,${stdout.toString('base64')}` })
    } catch (error) {
      return fail(error.message)
    }
  })

  // Return on-disk sizes (bytes) for a batch of files so the list can show
  // per-item file sizes. Prefers the working-tree copy; falls back to the
  // git object store (`cat-file -s`) for staged-only or deleted files.
  ipcMain.handle('git:getFileSizes', async (_, files) => {
    if (!currentRepoPath) {
      return fail('No repository selected')
    }
    if (!Array.isArray(files)) {
      return fail('files must be an array')
    }
    const fs = require('fs').promises
    const sizes = {}
    await Promise.all(
      files.map(async (raw) => {
        const file = raw?.startsWith('"') && raw?.endsWith('"') ? raw.slice(1, -1) : raw
        if (!file) return
        try {
          const st = await fs.stat(join(currentRepoPath, file))
          sizes[raw] = st.size
          return
        } catch (diskErr) {
          // fall through to git object store
        }
        for (const rev of [`:${file}`, `HEAD:${file}`]) {
          try {
            const { stdout } = await execFileAsync('git', ['cat-file', '-s', rev], {
              cwd: currentRepoPath
            })
            const n = parseInt(stdout.trim(), 10)
            if (!Number.isNaN(n)) {
              sizes[raw] = n
              return
            }
          } catch (catErr) {
            // try next rev
          }
        }
        sizes[raw] = null
      })
    )
    return success({ sizes })
  })

  ipcMain.handle('git:openRepository', async (_, path) => {
    // Guard first: running git in a non-existent cwd fails with a cryptic
    // "spawn /bin/sh ENOENT" instead of a useful message.
    if (!path || !existsSync(path)) {
      currentRepoPath = null
      return fail('Repository folder not found: ' + (path || '(none)'))
    }
    const previousRepoPath = currentRepoPath
    try {
      // Verify before switching, so a folder that turns out not to be a usable
      // repo (e.g. a worktree whose gitdir is broken) can't wipe the repo the
      // user is currently working in.
      const command = 'git rev-parse --is-inside-work-tree'
      commandHistory.push(command)
      await verifyGitRepository(path)
      currentRepoPath = path
      return success({
        repoPath: currentRepoPath,
        command: command
      })
    } catch (error) {
      currentRepoPath = previousRepoPath
      return fail(error.message || tm('err.openRepoFailed'))
    }
  })

  ipcMain.handle('git:setLanguage', (_, code) => {
    if (isSupportedLanguage(code)) currentLanguage = code
    return success({ language: currentLanguage })
  })

  // Which of the saved project paths no longer exist on disk (folder moved,
  // renamed, deleted, or an unmounted drive). Used to grey those entries out.
  ipcMain.handle('git:checkPathsExist', async (_, paths) => {
    const list = Array.isArray(paths) ? paths : []
    const missing = list.filter((p) => typeof p === 'string' && !existsSync(p))
    return success({ missing })
  })

  // Pick a new folder for a project whose old path is gone. Only returns the
  // chosen path (after checking it is a git repo) — it does NOT open it or touch
  // the currently open repository.
  ipcMain.handle('git:relocateProjectPath', async (_, oldPath) => {
    try {
      const { dirname } = require('path')
      // Start the dialog in the nearest ancestor of the old path that still exists.
      let startDir = typeof oldPath === 'string' ? dirname(oldPath) : undefined
      while (startDir && !existsSync(startDir) && dirname(startDir) !== startDir) {
        startDir = dirname(startDir)
      }
      const result = await dialog.showOpenDialog({
        title: tm('err.relocateDialogTitle', { name: oldPath ? basename(oldPath) : '' }),
        properties: ['openDirectory'],
        defaultPath: startDir && existsSync(startDir) ? startDir : undefined
      })
      if (result.canceled || !result.filePaths[0]) return success({ canceled: true })
      const newPath = result.filePaths[0]
      await verifyGitRepository(newPath)
      return success({ canceled: false, path: newPath })
    } catch (error) {
      return fail(error.message || tm('err.notGitRepo'))
    }
  })

  ipcMain.handle('git:openInExplorer', async (_, path) => {
    const pathToOpen = path || currentRepoPath
    if (!pathToOpen) return fail('No path provided')
    try {
      await shell.openPath(pathToOpen)
      return success()
    } catch (error) {
      return fail(error.message)
    }
  })

  // Reveal a repo-relative file in the OS file manager (Finder / Explorer /
  // Linux file manager). Uses shell.showItemInFolder — which opens the
  // containing folder AND selects the file — so it's inherently cross-platform.
  // If the file no longer exists on disk (historical commit, deleted file),
  // falls back to opening the nearest existing parent directory.
  ipcMain.handle('git:revealInFolder', async (_, file) => {
    if (!currentRepoPath) return fail('No repository selected')
    if (!file) return fail('No file provided')
    const nodePath = require('path')
    const fs = require('fs')
    const clean = file.startsWith('"') && file.endsWith('"') ? file.slice(1, -1) : file
    const absPath = nodePath.join(currentRepoPath, clean)
    try {
      if (fs.existsSync(absPath)) {
        shell.showItemInFolder(absPath)
        return success({ revealed: absPath })
      }
      // File gone — open the nearest existing ancestor directory instead.
      let dir = nodePath.dirname(absPath)
      while (dir.startsWith(currentRepoPath) && !fs.existsSync(dir)) {
        dir = nodePath.dirname(dir)
      }
      const target = fs.existsSync(dir) ? dir : currentRepoPath
      const err = await shell.openPath(target)
      if (err) return fail(err)
      return success({ opened: target })
    } catch (error) {
      return fail(error.message)
    }
  })

  ipcMain.handle('git:selectRepository', async () => {
    try {
      const result = await dialog.showOpenDialog({
        properties: ['openDirectory'],
        title: 'Select Git Repository'
      })
      if (!result.canceled && result.filePaths.length > 0) {
        currentRepoPath = result.filePaths[0]
        // Verify if it's a git repository
        const command = 'git rev-parse --is-inside-work-tree'
        commandHistory.push(command)
        await verifyGitRepository(currentRepoPath)
        return success({
          repoPath: currentRepoPath,
          command: command
        })
      } else {
        if (currentRepoPath) {
          return success({
            repoPath: currentRepoPath,
            message: 'No change'
          })
        }
        return fail('No repository selected')
      }
    } catch (error) {
      currentRepoPath = null
      return fail(error.message || tm('err.openRepoFailed'))
    }
  })

  ipcMain.handle('git:cloneRepository', async (_, remoteUrl, parentPath) => {
    const url = remoteUrl?.trim()
    const parent = parentPath?.trim()
    if (!url) return fail(tm('err.cloneUrlRequired'))
    if (!parent || !isAbsolute(parent)) {
      return fail(tm('err.cloneDestInvalid'))
    }
    // Allow typing a brand-new destination folder — create it (and any missing
    // parents) instead of forcing the user to make it in the native picker.
    if (!existsSync(parent)) {
      try {
        mkdirSync(parent, { recursive: true })
      } catch (err) {
        return fail(tm('err.cloneMkdirFailed', { message: err.message }))
      }
    }

    // Let git handle HTTPS/SSH authentication through the user's configured
    // credential helper. Tokens and passwords are never sent to the renderer.
    const projectName = basename(url.replace(/[\\/]$/, '')).replace(/\.git$/i, '')
    if (!projectName || projectName === '.' || projectName === '..') {
      return fail(tm('err.cloneNameUnknown'))
    }
    const destination = join(parent, projectName)
    if (existsSync(destination)) {
      try {
        const { stdout } = await execFileAsync('git', ['remote', 'get-url', 'origin'], {
          cwd: destination,
          ...execOptions
        })
        const normalizeRemote = (value) => {
          const clean = value
            .trim()
            .replace(/\.git$/i, '')
            .replace(/[\\/]$/, '')
          const githubMatch = clean.match(
            /^(?:https?:\/\/github\.com\/|ssh:\/\/git@github\.com\/|git@github\.com:)([^/]+)\/(.+)$/i
          )
          return githubMatch
            ? `github.com/${githubMatch[1]}/${githubMatch[2]}`.toLowerCase()
            : clean.toLowerCase()
        }
        if (normalizeRemote(stdout) === normalizeRemote(url)) {
          currentRepoPath = destination
          return success({ repoPath: destination, projectName, reused: true })
        }
        return fail(tm('err.cloneDestOtherRemote', { path: destination }))
      } catch {
        return fail(tm('err.cloneDestNotRepo', { path: destination }))
      }
    }

    const command = `git clone ${url} ${destination}`
    commandHistory.push(command)
    try {
      const token = readGithubToken()
      const authEnv =
        token && /^https:\/\/github\.com\//i.test(url)
          ? {
              GIT_CONFIG_COUNT: '1',
              GIT_CONFIG_KEY_0: 'http.extraHeader',
              GIT_CONFIG_VALUE_0: `Authorization: Basic ${Buffer.from(`x-access-token:${token}`).toString('base64')}`
            }
          : {}
      await execFileAsync('git', ['clone', url, destination], {
        cwd: parent,
        ...execOptions,
        env: { ...process.env, ...authEnv }
      })
      currentRepoPath = destination
      return success({ repoPath: destination, projectName })
    } catch (error) {
      if (error?.code === 'ENOENT') {
        return fail(tm('err.gitNotFound'))
      }
      return fail(error.stderr?.trim() || error.message || tm('err.cloneFailed'))
    }
  })

  // Attach a remote to a repo (typically a freshly created local one).
  ipcMain.handle('git:addRemote', async (_, options = {}) => {
    const repoErr = repoUnavailable()
    if (repoErr) return fail(repoErr)
    const name = (options.name || 'origin').trim()
    const url = options.url?.trim()
    if (!url || url.startsWith('-')) return fail(tm('err.remoteUrlInvalid'))
    if (!/^[A-Za-z0-9._-]+$/.test(name) || name.startsWith('-')) {
      return fail(tm('err.remoteNameInvalid'))
    }
    try {
      const existing = await listRemoteNames()
      if (existing.includes(name)) return fail(tm('err.remoteExists', { name }))
      commandHistory.push(`git remote add ${name} ${url}`)
      await execFileAsync('git', ['remote', 'add', name, url], {
        cwd: currentRepoPath,
        ...execOptions
      })
      return success({ name, url, remotes: await listRemoteNames() })
    } catch (error) {
      return fail(error.stderr?.trim() || error.message)
    }
  })

  ipcMain.handle('git:getRemotes', async () => {
    const repoErr = repoUnavailable()
    if (repoErr) return fail(repoErr)
    return success({ remotes: await listRemoteNames() })
  })

  // Pick any folder (used by "Create local repository" for the parent location).
  ipcMain.handle('git:selectDirectory', async (_, title) => {
    const result = await dialog.showOpenDialog({
      title: typeof title === 'string' && title ? title : tm('err.selectFolderTitle'),
      properties: ['openDirectory', 'createDirectory']
    })
    if (result.canceled || !result.filePaths[0]) return success({ canceled: true })
    return success({ canceled: false, path: result.filePaths[0] })
  })

  // Create a brand-new local repository (`git init`) — no remote required.
  //   parent + name → <parent>/<name>, created if missing. An existing folder
  //   is initialised in place; one that is already a repo is simply opened.
  ipcMain.handle('git:initRepository', async (_, options = {}) => {
    // `path` IS the repository folder — `git init` runs right there, no sub-folder.
    const destination = options.path?.trim()
    const branch = (options.branch || '').trim() || 'main'
    if (!destination || !isAbsolute(destination)) return fail(tm('err.initPathInvalid'))
    if (!/^[A-Za-z0-9._/-]+$/.test(branch) || branch.startsWith('-') || branch.endsWith('/')) {
      return fail(tm('err.initBranchInvalid'))
    }
    const name = basename(destination.replace(/[\\/]+$/, '')) || destination
    try {
      // Typing a not-yet-existing folder is fine — create it.
      mkdirSync(destination, { recursive: true })
    } catch (err) {
      return fail(tm('err.cloneMkdirFailed', { message: err.message }))
    }

    try {
      // Already the root of a repo (has its own .git)? Then just open it.
      const alreadyRepo = existsSync(join(destination, '.git'))

      if (!alreadyRepo) {
        await execFileAsync('git', ['init'], { cwd: destination, ...execOptions })
        // `git init -b` needs git >= 2.28; pointing HEAD at the name works everywhere.
        await execFileAsync('git', ['symbolic-ref', 'HEAD', `refs/heads/${branch}`], {
          cwd: destination,
          ...execOptions
        })
      }

      let initialCommit = false
      let commitSkipped = ''
      if (!alreadyRepo && options.readme) {
        // Never let git guess an author from the hostname: only commit when an
        // identity is configured, otherwise leave the repo empty (UI prompts for it).
        const configured = async (key) => {
          try {
            const { stdout } = await execFileAsync('git', ['config', '--get', key], {
              cwd: destination,
              ...execOptions
            })
            return stdout.trim().length > 0
          } catch {
            return false
          }
        }
        if (!(await configured('user.name')) || !(await configured('user.email'))) {
          commitSkipped = 'author'
        }
      }
      if (!alreadyRepo && options.readme && !commitSkipped) {
        try {
          writeFileSync(join(destination, 'README.md'), `# ${name}\n`, { flag: 'wx' })
        } catch {
          // README already exists in the folder — commit whatever is there below.
        }
        try {
          // Only README.md: the folder may already hold a project's files.
          await execFileAsync('git', ['add', '--', 'README.md'], {
            cwd: destination,
            ...execOptions
          })
          await execFileAsync('git', ['commit', '-m', 'Initial commit'], {
            cwd: destination,
            ...execOptions
          })
          initialCommit = true
        } catch (err) {
          // Usually "Author identity unknown": leave the repo empty and let the UI
          // ask for the author; the user can make the first commit afterwards.
          commitSkipped = (err.stderr || err.message || '').toString().trim()
        }
      }

      currentRepoPath = destination
      commandHistory.push('git init')
      return success({
        repoPath: destination,
        projectName: name,
        reused: alreadyRepo,
        initialCommit,
        commitSkipped
      })
    } catch (error) {
      if (error?.code === 'ENOENT') return fail(tm('err.gitNotFound'))
      return fail(error.stderr?.trim() || error.message || tm('err.initFailed'))
    }
  })

  ipcMain.handle('git:selectCloneDirectory', async () => {
    const result = await dialog.showOpenDialog({
      title: 'Select Clone Destination',
      properties: ['openDirectory', 'createDirectory']
    })
    if (result.canceled || !result.filePaths[0]) return success({ canceled: true })
    return success({ canceled: false, path: result.filePaths[0] })
  })

  ipcMain.handle('git:listRemoteRepositories', async (_, account, cloneParent) => {
    const token = readGithubToken()
    try {
      if (!token) return fail(tm('err.githubConnectFirst'))
      const response = await githubRequest(
        'https://api.github.com/user/repos?per_page=100&sort=updated&affiliation=owner',
        token
      )
      if (!response.ok)
        throw new Error(
          response.status === 401 ? tm('err.githubExpired') : `GitHub API ${response.status}`
        )
      const repositories = (await response.json()).map((repo) => ({
        name: repo.name,
        description: repo.description,
        url: repo.clone_url,
        webUrl: repo.html_url,
        isPrivate: repo.private,
        localExists: Boolean(cloneParent && existsSync(join(cloneParent, repo.name))),
        updatedAt: repo.updated_at
      }))
      return success({ repositories, authenticated: true })
    } catch (error) {
      return fail(error.message || tm('err.remoteLoadFailed'))
    }
  })

  // Create a new repository on the authenticated user's GitHub account.
  ipcMain.handle('git:createRemoteRepository', async (_, options = {}) => {
    const token = readGithubToken()
    if (!token) return fail(tm('err.githubConnectFirst'))
    const name = options.name?.trim()
    if (!name) return fail(tm('err.repoNameRequired'))
    // GitHub repo names allow letters, digits, hyphen, underscore and dot.
    if (!/^[A-Za-z0-9._-]+$/.test(name)) {
      return fail(tm('err.repoNameInvalid'))
    }
    try {
      const response = await githubRequest('https://api.github.com/user/repos', token, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name,
          description: options.description?.trim() || '',
          private: Boolean(options.isPrivate),
          // Seed an initial commit so the repo can be cloned/used immediately.
          auto_init: options.autoInit !== false
        })
      })
      if (!response.ok) {
        let message = `GitHub API ${response.status}`
        try {
          const body = await response.json()
          if (response.status === 422 && body.errors?.some((e) => e.message?.includes('exists'))) {
            message = tm('err.repoExists', { name })
          } else if (body.message) {
            message = body.message
          }
        } catch {
          // keep the generic message
        }
        if (response.status === 401) message = tm('err.githubExpired')
        return fail(message)
      }
      const repo = await response.json()
      return success({
        repository: {
          name: repo.name,
          description: repo.description,
          url: repo.clone_url,
          webUrl: repo.html_url,
          isPrivate: repo.private,
          updatedAt: repo.updated_at
        }
      })
    } catch (error) {
      return fail(error.message || tm('err.repoCreateFailed'))
    }
  })

  ipcMain.handle('git:githubAuthStatus', async () => {
    const token = readGithubToken()
    if (!token) return success({ connected: false })
    try {
      const response = await githubRequest('https://api.github.com/user', token)
      if (!response.ok) return success({ connected: false })
      const user = await response.json()
      return success({ connected: true, login: user.login, avatarUrl: user.avatar_url })
    } catch {
      return success({ connected: false })
    }
  })

  ipcMain.handle('git:githubAuthStart', async (_, clientId) => {
    const oauthClientId = clientId?.trim() || GITHUB_OAUTH_CLIENT_ID
    try {
      const response = await githubRequest('https://github.com/login/device/code', null, {
        method: 'POST',
        headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
        body: JSON.stringify({ client_id: oauthClientId, scope: 'repo read:user user:email' })
      })
      const data = await response.json()
      if (!response.ok || !data.device_code)
        throw new Error(data.error_description || tm('err.githubStartFailed'))
      pendingGithubDevice = { deviceCode: data.device_code, clientId: oauthClientId }
      await shell.openExternal(data.verification_uri)
      return success({
        userCode: data.user_code,
        verificationUri: data.verification_uri,
        interval: data.interval || 5
      })
    } catch (error) {
      return fail(error.message)
    }
  })

  ipcMain.handle('git:githubAuthPoll', async () => {
    if (!pendingGithubDevice) return fail(tm('err.githubNoPending'))
    const response = await githubRequest('https://github.com/login/oauth/access_token', null, {
      method: 'POST',
      headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
      body: JSON.stringify({
        client_id: pendingGithubDevice.clientId,
        device_code: pendingGithubDevice.deviceCode,
        grant_type: 'urn:ietf:params:oauth:grant-type:device_code'
      })
    })
    const data = await response.json()
    if (data.access_token) {
      saveGithubToken(data.access_token)
      const author = await ensureGitAuthorFromGithub(data.access_token)
      pendingGithubDevice = null
      return success({ connected: true, author })
    }
    if (data.error === 'authorization_pending' || data.error === 'slow_down') {
      return success({ connected: false, pending: true })
    }
    pendingGithubDevice = null
    return fail(data.error_description || tm('err.githubFailed'))
  })

  ipcMain.handle('git:githubLogout', () => {
    try {
      if (existsSync(githubTokenPath())) unlinkSync(githubTokenPath())
      return success()
    } catch (error) {
      return fail(error.message)
    }
  })

  ipcMain.handle('git:loadBranches', async () => {
    if (!currentRepoPath) {
      return fail('No repository selected')
    }
    // The repo folder may have been deleted/moved after it was opened; running
    // git there yields a cryptic "spawn /bin/sh ENOENT". Detect it and clear
    // the stale path so the UI can fall back to repo selection.
    if (!existsSync(currentRepoPath)) {
      const missing = currentRepoPath
      currentRepoPath = null
      return fail('Repository folder not found: ' + missing)
    }
    try {
      const command = 'git branch -vv'
      const remoteCommand = 'git branch -r'
      commandHistory.push(command)
      commandHistory.push(remoteCommand)

      const [{ stdout: localOutput }, { stdout: remoteOutput }] = await Promise.all([
        execAsync(command, { cwd: currentRepoPath }),
        execAsync(remoteCommand, { cwd: currentRepoPath })
      ])

      // Build a map of commitHash → tag names from LOCAL refs only. Remote
      // tag info (remoteOnly / divergent detection) is fetched separately via
      // `git:loadRemoteTagInfo` to keep this handler fast (ls-remote does a
      // network round-trip).
      const tagsByCommit = {}

      const addTagToMap = (commitHash, tagName) => {
        if (!commitHash || !tagName) return
        const shortHash = commitHash.substring(0, 7)
        for (const key of [commitHash, shortHash]) {
          if (!tagsByCommit[key]) tagsByCommit[key] = []
          if (!tagsByCommit[key].includes(tagName)) tagsByCommit[key].push(tagName)
        }
      }

      const localTagsCommand = 'git show-ref --tags -d'
      commandHistory.push(localTagsCommand)
      try {
        const { stdout } = await execAsync(localTagsCommand, { cwd: currentRepoPath })
        stdout.split('\n').forEach((line) => {
          if (!line.trim()) return
          const [fullCommitHash, ref] = line.split(' ')
          if (!ref) return
          let tagName = ref.replace('refs/tags/', '')
          if (tagName.endsWith('^{}')) tagName = tagName.slice(0, -3)
          addTagToMap(fullCommitHash, tagName)
        })
      } catch (err) {
        // No local tags or error, continue
      }

      // Map each branch to the worktree that currently has it checked out.
      // A branch can only be checked out in one worktree at a time, so any
      // branch occupied by a *different* worktree than the current repo cannot
      // be checked out here — the UI marks these so users know why.
      const worktreeByBranch = {}
      const prunableWorktrees = new Set()
      try {
        const worktreeCommand = 'git worktree list --porcelain'
        commandHistory.push(worktreeCommand)
        const { stdout: worktreeOutput } = await execAsync(worktreeCommand, {
          cwd: currentRepoPath
        })
        let currentWtPath = null
        worktreeOutput.split('\n').forEach((line) => {
          if (line.startsWith('worktree ')) {
            currentWtPath = line.slice('worktree '.length).trim()
          } else if (line.startsWith('branch ')) {
            const branchRef = line.slice('branch '.length).trim()
            const branchName = branchRef.replace('refs/heads/', '')
            if (branchName && currentWtPath) worktreeByBranch[branchName] = currentWtPath
          } else if ((line === 'prunable' || line.startsWith('prunable ')) && currentWtPath) {
            prunableWorktrees.add(currentWtPath)
          }
        })
      } catch (err) {
        // Older git without `worktree list`, or none configured — skip markers.
      }

      const localBranches = localOutput
        .split('\n')
        .filter((line) => line.trim().length > 0)
        .map((line) => {
          const isCurrent = line.startsWith('*')
          const cleanLine = line.substring(2).trim()

          // Handle detached HEAD: "(HEAD detached at <hash>)" / "(HEAD detached from <hash>)"
          const detachedMatch = cleanLine.match(/^\(HEAD detached (?:at|from) ([^)]+)\)/)
          if (detachedMatch) {
            const ref = detachedMatch[1].trim()
            const commitMatch = cleanLine.match(/\)\s+([a-f0-9]{7,40})/)
            const commitHash = commitMatch ? commitMatch[1] : null
            const tags = commitHash && tagsByCommit[commitHash] ? tagsByCommit[commitHash] : []
            return {
              name: ref,
              isCurrent,
              isDetached: true,
              upstream: null,
              ahead: 0,
              behind: 0,
              tags
            }
          }

          const nameMatch = cleanLine.match(/^([^\s]+)/)
          const name = nameMatch ? nameMatch[1] : ''

          // Extract commit hash (7-40 characters hex)
          const commitMatch = cleanLine.match(/^[^\s]+\s+([a-f0-9]{7,40})/)
          const commitHash = commitMatch ? commitMatch[1] : null

          const bracketsMatch = line.match(/\[([^\]]+)\]/)
          let upstream = null
          let ahead = 0
          let behind = 0

          if (bracketsMatch) {
            const content = bracketsMatch[1]
            const [uName, ...statsParts] = content.split(':')
            upstream = uName.trim()

            if (statsParts.length > 0) {
              const stats = statsParts.join(':')
              const aheadMatch = stats.match(/ahead (\d+)/)
              const behindMatch = stats.match(/behind (\d+)/)
              if (aheadMatch) ahead = parseInt(aheadMatch[1], 10)
              if (behindMatch) behind = parseInt(behindMatch[1], 10)
            }
          }

          // Get tags for this branch's commit
          const tags = commitHash && tagsByCommit[commitHash] ? tagsByCommit[commitHash] : []

          // Flag branches checked out in *another* worktree (not this repo's own
          // path) — those can't be checked out here.
          const wtPath = worktreeByBranch[name]
          const worktreePath = wtPath && wtPath !== currentRepoPath ? wtPath : null

          return {
            name,
            isCurrent,
            upstream,
            ahead,
            behind,
            tags,
            worktreePath,
            // Folder gone or unlinked from the repo — can't be opened until pruned.
            worktreeMissing:
              !!worktreePath &&
              isWorktreeStale(worktreePath, { prunable: prunableWorktrees.has(worktreePath) })
          }
        })

      const remoteBranches = remoteOutput
        .split('\n')
        .map((branch) => branch.trim())
        .filter((branch) => branch.length > 0)
        .map((branch) => {
          if (branch.includes('HEAD ->')) {
            return 'origin/HEAD'
          }
          return branch.replace('origin/', '')
        })

      const currentBranchResult = await execAsync('git branch --show-current', {
        cwd: currentRepoPath
      })
      const currentBranch = currentBranchResult.stdout.trim()

      return success({
        currentBranch,
        branches: localBranches,
        remoteBranches,
        command: { output: localOutput }
      })
    } catch (error) {
      return fail('Error listing branches:' + error.message)
    }
  })

  // List all worktrees attached to this repo so the UI can offer a switcher.
  // Each worktree is a separate working directory checked out on its own
  // branch; switching to one is just opening that folder as the repo path.
  ipcMain.handle('git:listWorktrees', async () => {
    const repoErr = repoUnavailable()
    if (repoErr) return fail(repoErr)
    try {
      const command = 'git worktree list --porcelain'
      commandHistory.push(command)
      const { stdout } = await execAsync(command, { cwd: currentRepoPath })

      // Porcelain output: blank-line-separated blocks. Keys we care about:
      //   worktree <path>
      //   HEAD <sha>
      //   branch refs/heads/<name>   (absent when detached)
      //   detached                   (flag line)
      //   bare                       (flag line)
      const worktrees = []
      let current = null
      const flush = () => {
        if (current && current.path) worktrees.push(current)
        current = null
      }
      stdout.split('\n').forEach((raw) => {
        const line = raw.trim()
        if (line === '') {
          flush()
          return
        }
        if (line.startsWith('worktree ')) {
          flush()
          current = {
            path: line.slice('worktree '.length),
            head: null,
            branch: null,
            isDetached: false,
            isBare: false,
            isPrunable: false
          }
        } else if (!current) {
          // ignore stray lines
        } else if (line.startsWith('HEAD ')) {
          current.head = line.slice('HEAD '.length)
        } else if (line.startsWith('branch ')) {
          current.branch = line.slice('branch '.length).replace('refs/heads/', '')
        } else if (line === 'detached') {
          current.isDetached = true
        } else if (line === 'bare') {
          current.isBare = true
        } else if (line === 'prunable' || line.startsWith('prunable ')) {
          current.isPrunable = true
        }
      })
      flush()

      // The first entry is always the main worktree. Mark which one the app is
      // currently pointed at so the UI can highlight / disable it. A worktree
      // whose folder no longer exists can't be switched to — flag it so the UI
      // disables it instead of failing on click.
      const enriched = worktrees.map((w, i) => ({
        ...w,
        isMain: i === 0,
        isCurrent: w.path === currentRepoPath,
        isMissing: isWorktreeStale(w.path, { prunable: w.isPrunable, bare: w.isBare })
      }))

      return success({ worktrees: enriched })
    } catch (error) {
      return fail('Error listing worktrees: ' + error.message)
    }
  })

  // Background-only handler used to enrich the UI with remote tag info
  // (remote-only tags and divergent tags) without blocking the initial
  // branch list render. Performs one network round-trip (`ls-remote`).
  ipcMain.handle('git:loadRemoteTagInfo', async () => {
    if (!currentRepoPath) {
      return fail('No repository selected')
    }
    // Purely local repo: nothing to compare against, skip the ls-remote.
    if (!(await listRemoteNames()).length) {
      return success({ remoteOnlyTags: [], divergentTags: [], divergentTagDetails: [] })
    }
    try {
      // Compare raw REF values (matches `git fetch`'s clobber check).
      const localTagRef = {}
      const remoteTagRef = {}
      const localTagNames = new Set()
      const remoteOnlyTagNames = new Set()
      const divergentTagNames = new Set()

      try {
        const { stdout } = await execAsync('git show-ref --tags', {
          cwd: currentRepoPath
        })
        stdout.split('\n').forEach((line) => {
          if (!line.trim()) return
          const [refValue, ref] = line.split(' ')
          if (!ref) return
          const tagName = ref.replace('refs/tags/', '')
          localTagNames.add(tagName)
          localTagRef[tagName] = refValue
        })
      } catch (err) {
        // No local tags
      }

      const remoteCmd = 'git ls-remote --tags origin'
      commandHistory.push(remoteCmd)
      try {
        const { stdout } = await execAsync(remoteCmd, { cwd: currentRepoPath })
        stdout.split('\n').forEach((line) => {
          if (!line.trim()) return
          const parts = line.split(/\s+/)
          const refValue = parts[0]
          const ref = parts[1]
          if (!ref) return
          const tagName = ref.replace('refs/tags/', '')
          if (tagName.endsWith('^{}')) return
          remoteTagRef[tagName] = refValue
          if (!localTagNames.has(tagName)) remoteOnlyTagNames.add(tagName)
        })
      } catch (err) {
        return fail(err.message)
      }

      Object.keys(localTagRef).forEach((tagName) => {
        if (remoteTagRef[tagName] && localTagRef[tagName] !== remoteTagRef[tagName]) {
          divergentTagNames.add(tagName)
        }
      })

      // Include per-tag hashes for divergent tags so the UI can list them
      // without re-running ls-remote. Caller pattern: `divergentTagDetails`
      // is an array of `{ name, localHash, remoteHash }` for each divergent
      // tag — local/remote SHAs straight out of show-ref / ls-remote.
      const divergentTagDetails = Array.from(divergentTagNames).map((name) => ({
        name,
        localHash: localTagRef[name],
        remoteHash: remoteTagRef[name]
      }))

      return success({
        remoteOnlyTags: Array.from(remoteOnlyTagNames),
        divergentTags: Array.from(divergentTagNames),
        divergentTagDetails
      })
    } catch (error) {
      return fail(error.message)
    }
  })

  ipcMain.handle('git:createBranch', async (_, branchName) => {
    if (!currentRepoPath) {
      return fail('No repository selected')
    }
    try {
      const command = `git branch ${branchName}`
      commandHistory.push(command)
      await execAsync(command, { cwd: currentRepoPath })
      return success({ command })
    } catch (error) {
      console.error('Error creating branch:', error)
      return fail(error.message)
    }
  })

  ipcMain.handle('git:checkoutBranch', async (_, branchName) => {
    if (!currentRepoPath) {
      return fail('No repository selected')
    }
    try {
      // 如果是 origin/HEAD，直接檢出它指向的提交
      if (branchName === 'origin/HEAD') {
        const command = 'git checkout origin/HEAD'
        commandHistory.push(command)
        await execAsync(command, { cwd: currentRepoPath })
      }
      // 如果是其他遠程分支，使用 git checkout -b 創建本地分支
      else if (branchName.includes('origin/')) {
        const localBranchName = branchName.replace('origin/', '')
        const command = `git checkout -b ${localBranchName} ${branchName}`
        commandHistory.push(command)
        await execAsync(command, { cwd: currentRepoPath })
      } else {
        const command = `git checkout ${branchName}`
        commandHistory.push(command)
        await execAsync(command, { cwd: currentRepoPath })
      }
      return success()
    } catch (error) {
      return fail('Error checking out branch:' + error.message)
    }
  })

  ipcMain.handle('git:deleteBranch', async (_, branchName, force = false) => {
    if (!currentRepoPath) {
      return fail('No repository selected')
    }
    try {
      const flag = force ? '-D' : '-d'
      const command = `git branch ${flag} ${branchName}`
      commandHistory.push(command)
      await execAsync(command, { cwd: currentRepoPath })
      return success()
    } catch (error) {
      console.error('Error deleting branch:', error)
      return fail(error.message)
    }
  })

  ipcMain.handle('git:renameBranch', async (_, oldName, newName) => {
    if (!currentRepoPath) {
      return fail('No repository selected')
    }
    try {
      const command = oldName
        ? `git branch -m "${oldName}" "${newName}"`
        : `git branch -m "${newName}"`
      commandHistory.push(command)
      await execAsync(command, { cwd: currentRepoPath })
      return success({ command })
    } catch (error) {
      console.error('Error renaming branch:', error)
      return fail(error.message)
    }
  })

  ipcMain.handle('git:deleteRemoteBranch', async (_, branchName) => {
    if (!currentRepoPath) {
      return fail('No repository selected')
    }
    if (!(await listRemoteNames()).length) return fail(tm('err.noRemote'))
    try {
      // 不允許刪除 origin/HEAD
      if (branchName === 'origin/HEAD') {
        throw new Error('Cannot delete origin/HEAD reference')
      }
      // 移除可能的 "origin/" 前綴
      const cleanBranchName = branchName.replace('origin/', '')
      const command = `git push origin --delete ${cleanBranchName}`
      commandHistory.push(command)
      const { stdout, stderr } = await execAsync(command, { cwd: currentRepoPath })
      return success({ output: stdout || stderr })
    } catch (error) {
      console.error('Error deleting remote branch:', error)
      return fail(error.message)
    }
  })

  // Notify pop-out history windows (only) that the history changed, so they
  // re-fetch. Targeting only popouts — never the main window — avoids a
  // fetch → broadcast → fetch feedback loop between windows.
  const notifyHistoryPopouts = (excludeSenderId) => {
    BrowserWindow.getAllWindows().forEach((w) => {
      if (
        w.isHistoryPopout &&
        !w.isDestroyed() &&
        !w.webContents.isDestroyed() &&
        w.webContents.id !== excludeSenderId
      ) {
        w.webContents.send('git:commandHistoryChanged')
      }
    })
  }

  ipcMain.handle('git:getCommandHistory', (event) => {
    // The main window refreshes history after every op — piggyback on that to
    // keep any open popout in sync.
    notifyHistoryPopouts(event.sender.id)
    return success(commandHistory)
  })

  ipcMain.handle('git:clearCommandHistory', (event) => {
    commandHistory = []
    notifyHistoryPopouts(event.sender.id)
    return success()
  })

  ipcMain.handle('git:fetch', async (event, prune) => {
    if (!currentRepoPath) {
      return fail('No repository selected')
    }
    if (!(await listRemoteNames()).length) return fail(tm('err.noRemote'))
    try {
      const command = prune ? 'git fetch --prune' : 'git fetch'
      commandHistory.push(command)
      const { stdout, stderr } = await execAsync(command, { cwd: currentRepoPath })
      return success({ output: stdout || stderr })
    } catch (error) {
      console.error('Error fetching:', error)
      return fail(error.message)
    }
  })

  // Fast-forward a LOCAL branch to its upstream without checking it out:
  //   git fetch <remote> <remote-ref>:refs/heads/<branch>
  // The refspec has no leading "+", so git only accepts a fast-forward and
  // refuses anything that would discard local commits.
  ipcMain.handle('git:updateBranchFromRemote', async (_, branchName) => {
    const repoErr = repoUnavailable()
    if (repoErr) return fail(repoErr)
    if (!branchName || typeof branchName !== 'string' || branchName.startsWith('-')) {
      return fail('Invalid branch name')
    }
    try {
      const { stdout: refOut } = await execFileAsync(
        'git',
        [
          'for-each-ref',
          '--format=%(upstream:remotename)|%(upstream:remoteref)',
          `refs/heads/${branchName}`
        ],
        { cwd: currentRepoPath }
      )
      const [remote, remoteRef] = refOut.trim().split('|')
      if (!remote || !remoteRef) {
        return fail(tm('err.noUpstream', { branch: branchName }))
      }
      const refspec = `${remoteRef}:refs/heads/${branchName}`
      commandHistory.push(`git fetch ${remote} ${refspec}`)
      const { stdout, stderr } = await execFileAsync('git', ['fetch', remote, refspec], {
        cwd: currentRepoPath
      })
      return success({ output: stdout || stderr, remote, refspec })
    } catch (error) {
      const output = `${error.stderr || ''}\n${error.message || ''}`
      if (/refusing to fetch into (the )?current branch|checked out at/i.test(output)) {
        return fail(tm('err.updateCheckedOut', { branch: branchName }))
      }
      if (/non-fast-forward|rejected/i.test(output)) {
        return fail(tm('err.updateDiverged', { branch: branchName }))
      }
      return fail(
        tm('err.updateFailed', {
          branch: branchName,
          message: (error.stderr || error.message || '').trim()
        })
      )
    }
  })

  ipcMain.handle('git:branchPull', async (_, strategy) => {
    if (!currentRepoPath) {
      return fail('No repository selected')
    }
    // Let the caller pick how divergent branches reconcile:
    //   merge   → --no-rebase (merge commit; safest for shared branches)
    //   rebase  → --rebase    (replay local commits for a linear history)
    //   ff-only → --ff-only   (only fast-forward; abort if diverged)
    const flagByStrategy = { merge: '--no-rebase', rebase: '--rebase', 'ff-only': '--ff-only' }
    const flag = flagByStrategy[strategy] || '--no-rebase'
    if (!(await listRemoteNames()).length) return fail(tm('err.noRemote'))
    try {
      const command = `git pull ${flag}`
      commandHistory.push(command)
      const { stdout, stderr } = await execAsync(command, { cwd: currentRepoPath })
      return success({ output: stdout || stderr })
    } catch (error) {
      const output = `${error.stdout || ''}\n${error.stderr || ''}`
      // A merge/rebase conflict leaves the operation in progress — surface it
      // clearly so the user resolves it in the Files tab.
      if (/CONFLICT|Automatic merge failed|could not apply/i.test(output)) {
        return fail(
          strategy === 'rebase' ? tm('err.pullRebaseConflict') : tm('err.pullMergeConflict')
        )
      }
      // Uncommitted/staged changes overlap files the pull would touch, so git
      // refuses before merging anything. Keep git's file list for context.
      if (/would be overwritten by (merge|checkout)|cannot pull with rebase/i.test(output)) {
        return fail(tm('err.pullOverlap') + '\n\n' + (error.stderr?.trim() || ''))
      }
      // --ff-only refuses when the branch has diverged.
      if (strategy === 'ff-only' && /not possible to fast-forward|diverg/i.test(output)) {
        return fail(tm('err.pullNoFf'))
      }
      console.error('Error pulling:', error)
      return fail(error.stderr?.trim() || error.message)
    }
  })

  ipcMain.handle('git:branchPush', async (event, force) => {
    if (!currentRepoPath) {
      return fail('No repository selected')
    }
    if (!(await listRemoteNames()).length) return fail(tm('err.noRemote'))
    try {
      // 先嘗試獲取當前分支名稱
      const { stdout: currentBranch } = await execAsync('git rev-parse --abbrev-ref HEAD', {
        cwd: currentRepoPath
      })

      const branchName = currentBranch.trim()

      // 檢查分支是否有上游分支
      try {
        await execAsync(`git rev-parse --abbrev-ref ${branchName}@{upstream}`, {
          cwd: currentRepoPath
        })
        // 如果有上游分支，使用普通的 push
        const command = force ? 'git push -f' : 'git push'
        commandHistory.push(command)
        const { stdout, stderr } = await execAsync(command, { cwd: currentRepoPath })
        return success({ output: stdout || stderr })
      } catch (upstreamError) {
        // 如果沒有上游分支，設置上游分支並推送
        const remotes = await listRemoteNames()
        const remote = remotes.includes('origin') ? 'origin' : remotes[0]
        const command = `git push --set-upstream ${remote} ${branchName}${force ? ' -f' : ''}`
        commandHistory.push(command)
        const { stdout, stderr } = await execAsync(command, { cwd: currentRepoPath })
        return success({ output: stdout || stderr })
      }
    } catch (error) {
      console.error('Error pushing:', error)
      return fail(error.message)
    }
  })

  ipcMain.handle('git:loadTags', async () => {
    const repoErr = repoUnavailable()
    if (repoErr) return fail(repoErr)
    try {
      // For divergence detection we compare the actual REF VALUE (what the
      // tag points to directly) — that's what `git fetch` checks when it
      // says "would clobber existing tag". The peeled commit is NOT enough:
      // a lightweight tag (ref = commit) and an annotated tag (ref = tag
      // object, peeled = commit) can both point to the same commit yet have
      // different ref values, which fetch still considers a clobber.
      const localTagRef = {} // tagName → ref value (tag-object hash for annotated, commit for lightweight)
      const localTagNames = new Set()
      try {
        // for-each-ref gives `<ref-value> <refname>` — more reliable than show-ref
        // for tags stored in packed-refs.
        const { stdout } = await execAsync(
          "git for-each-ref --format='%(objectname) %(refname)' refs/tags/",
          { cwd: currentRepoPath }
        )
        stdout.split('\n').forEach((line) => {
          if (!line.trim()) return
          const parts = line.split(/\s+/)
          const refValue = parts[0]
          const ref = parts[1]
          if (!refValue || !ref) return
          const tagName = ref.replace('refs/tags/', '')
          localTagNames.add(tagName)
          localTagRef[tagName] = refValue
        })
      } catch (err) {
        // No local tags
      }

      const remoteTagRef = {}
      const remoteTagNames = new Set()
      const remoteTagsCommand = 'git ls-remote --tags origin'
      commandHistory.push(remoteTagsCommand)
      try {
        const { stdout } = await execAsync(remoteTagsCommand, {
          cwd: currentRepoPath
        })
        stdout.split('\n').forEach((line) => {
          if (!line.trim()) return
          const parts = line.split(/\s+/)
          const refValue = parts[0]
          const ref = parts[1]
          if (!refValue || !ref) return
          const tagName = ref.replace('refs/tags/', '')
          // Skip peeled "^{}" entries — we only want the primary ref value.
          if (tagName.endsWith('^{}')) return
          remoteTagNames.add(tagName)
          remoteTagRef[tagName] = refValue
        })
      } catch (err) {
        // Offline / no remote — treat all local tags as local-only
      }

      const localOnlyTags = []
      const remoteOnlyTags = []
      const divergentTags = []
      const commonTags = []

      localTagNames.forEach((tagName) => {
        if (!remoteTagNames.has(tagName)) {
          localOnlyTags.push(tagName)
        } else if (localTagRef[tagName] !== remoteTagRef[tagName]) {
          divergentTags.push(tagName)
        } else {
          commonTags.push(tagName)
        }
      })
      remoteTagNames.forEach((tagName) => {
        if (!localTagNames.has(tagName)) remoteOnlyTags.push(tagName)
      })

      const divergentTagDetails = divergentTags.map((name) => ({
        name,
        localHash: localTagRef[name],
        remoteHash: remoteTagRef[name]
      }))

      return success({
        localTags: [...commonTags, ...divergentTags, ...localOnlyTags],
        remoteTags: remoteOnlyTags,
        localOnlyTags,
        remoteOnlyTags,
        divergentTags,
        divergentTagDetails,
        commonTags
      })
    } catch (error) {
      console.error('Error loading tags:', error)
      return fail(error.message)
    }
  })

  ipcMain.handle('git:deleteTag', async (_, tagName, mode) => {
    if (!currentRepoPath) {
      return fail('No repository selected')
    }
    // Backward compat: old callers passed boolean isRemote → translate to mode
    let resolvedMode = mode
    if (typeof mode === 'boolean') {
      resolvedMode = mode ? 'remote' : 'both'
    }
    if (!['local', 'remote', 'both'].includes(resolvedMode)) {
      resolvedMode = 'both'
    }

    if (resolvedMode !== 'local' && !(await listRemoteNames()).length) {
      return fail(tm('err.noRemote'))
    }

    try {
      const commands = []

      if (resolvedMode === 'local' || resolvedMode === 'both') {
        const localCommand = `git tag -d ${tagName}`
        commands.push(localCommand)
        commandHistory.push(localCommand)
        await execAsync(localCommand, { cwd: currentRepoPath })
      }

      if (resolvedMode === 'remote' || resolvedMode === 'both') {
        const remoteCommand = `git push origin --delete refs/tags/${tagName}`
        commands.push(remoteCommand)
        commandHistory.push(remoteCommand)
        await execAsync(remoteCommand, { cwd: currentRepoPath })
      }

      return success({ commands })
    } catch (error) {
      console.error('Error deleting tag:', error)
      return fail(error.message)
    }
  })

  ipcMain.handle('git:createTag', async (_, { tagName, branchName, message }) => {
    if (!currentRepoPath) {
      return fail('No repository selected')
    }
    try {
      // Create tag on the specified branch
      let command
      if (message) {
        // Annotated tag with message
        command = `git tag -a "${tagName}" -m "${message}" ${branchName}`
      } else {
        // Lightweight tag
        command = `git tag "${tagName}" ${branchName}`
      }
      commandHistory.push(command)
      await execAsync(command, { cwd: currentRepoPath })
      return success({ tagName, branchName, command })
    } catch (error) {
      console.error('Error creating tag:', error)
      return fail(error.message)
    }
  })

  ipcMain.handle('git:pushTag', async (_, tagName) => {
    if (!currentRepoPath) {
      return fail('No repository selected')
    }
    if (!(await listRemoteNames()).length) return fail(tm('err.noRemote'))
    try {
      const command = `git push origin ${tagName}`
      commandHistory.push(command)
      await execAsync(command, { cwd: currentRepoPath })
      return success({ tagName, command })
    } catch (error) {
      console.error('Error pushing tag:', error)
      return fail(error.message)
    }
  })

  ipcMain.handle('git:getBranchCommits', async (_, branchName, limit = 10) => {
    if (!currentRepoPath) {
      return fail('No repository selected')
    }
    try {
      // --decorate=full → refs come back as `refs/heads/<name>` / `refs/remotes/<r>/<n>` / `tag: refs/tags/<n>`
      // For a local branch that tracks a remote, also walk the upstream ref so
      // commits that exist on the remote but haven't been pulled yet still show
      // up in the list (like other Git UIs). Remote refs / branches without an
      // upstream just log themselves.
      const quote = (v) => JSON.stringify(v)
      const hashSet = (out) =>
        new Set(
          out
            .split('\n')
            .filter(Boolean)
            .map((h) => h.trim())
        )

      // Round 1 — one for-each-ref tells us whether this is a local branch,
      // its upstream, and (via upstream:track) whether that upstream is gone.
      let upstream = ''
      let isLocalBranch = false
      try {
        const { stdout: refOut } = await execAsync(
          `git for-each-ref --format="%(refname)|%(upstream:short)|%(upstream:track)" ${quote(`refs/heads/${branchName}`)}`,
          { cwd: currentRepoPath }
        )
        const [refname, up, track] = refOut.trim().split('|')
        isLocalBranch = !!refname
        // "[gone]" = upstream branch was deleted on the remote
        upstream = up && !(track || '').includes('gone') ? up : ''
      } catch {
        // not a local branch
      }

      // Round 2 — the log and both marker queries are independent of each
      // other, so run them at the same time instead of one after another.
      const revs = upstream ? `${quote(branchName)} ${quote(upstream)}` : quote(branchName)
      const command = `git log ${revs} --decorate=full --pretty=format:"%H|%h|%an|%ae|%ad|%s|%D" --date=iso -n ${limit}`
      commandHistory.push(command)

      // Markers are cosmetic: a failure leaves the set empty instead of failing the list.
      const markerSet = async (cmd) => {
        try {
          const { stdout: out } = await execAsync(cmd, { cwd: currentRepoPath })
          return hashSet(out)
        } catch {
          return new Set()
        }
      }

      const hasRemote = (await listRemoteNames()).length > 0

      const [{ stdout }, unpushedHashes, unpulledHashes] = await Promise.all([
        execAsync(command, { cwd: currentRepoPath }),
        // Not pushed: ahead of upstream, or (no upstream) not on any remote ref.
        // A repo without any remote has nowhere to push to, so nothing is "unpushed".
        isLocalBranch && hasRemote
          ? markerSet(
              `git rev-list ${quote(branchName)} --not ${upstream ? quote(upstream) : '--remotes'} -n 1000`
            )
          : Promise.resolve(new Set()),
        // On the remote but not pulled yet.
        isLocalBranch && upstream
          ? markerSet(`git rev-list ${quote(upstream)} --not ${quote(branchName)} -n 1000`)
          : Promise.resolve(new Set())
      ])

      const commits = stdout
        .trim()
        .split('\n')
        .filter((line) => line.trim())
        .map((line) => {
          const [hash, shortHash, author, email, date, message, refs] = line.split('|')
          const tokens = refs
            ? refs
                .split(',')
                .map((r) => r.trim())
                .filter(Boolean)
            : []
          const tags = []
          const localBranches = []
          const remoteBranches = []
          let isHead = false
          let isUpstreamTip = false
          for (const tok of tokens) {
            // strip leading "HEAD -> "
            if (tok === 'HEAD' || tok.startsWith('HEAD -> ')) isHead = true
            const cleaned = tok.startsWith('HEAD -> ') ? tok.slice(8) : tok
            if (cleaned === 'HEAD') continue
            if (cleaned.startsWith('tag: ')) {
              tags.push(cleaned.slice(5).replace(/^refs\/tags\//, ''))
              continue
            }
            const localMatch = cleaned.match(/^refs\/heads\/(.+)$/)
            if (localMatch) {
              localBranches.push(localMatch[1])
              continue
            }
            const remoteMatch = cleaned.match(/^refs\/remotes\/(.+)$/)
            if (remoteMatch && remoteMatch[1] !== 'origin/HEAD') {
              if (upstream && remoteMatch[1] === upstream) isUpstreamTip = true
              remoteBranches.push(remoteMatch[1])
              continue
            }
          }
          return {
            hash,
            shortHash,
            author,
            email,
            date,
            message,
            tags,
            isHead,
            isUpstreamTip,
            unpushed: unpushedHashes.has(hash),
            unpulled: unpulledHashes.has(hash),
            branches: { local: localBranches, remote: remoteBranches }
          }
        })

      return success(commits)
    } catch (error) {
      console.error('Error getting branch commits:', error)
      return fail(error.message)
    }
  })

  ipcMain.handle('git:getCommitDiff', async (_, commitHash) => {
    if (!currentRepoPath) {
      return fail('No repository selected')
    }
    if (!commitHash) {
      return fail('Commit hash required')
    }
    try {
      // Files changed in this commit (M/A/D/R/C status + path).
      // `--first-parent -m` makes merge commits show the changes they brought
      // in relative to the target branch (the first parent). Without it, git's
      // default combined (--cc) diff for a merge lists almost nothing, so the
      // UI showed an empty file list for merge commits. Harmless for normal
      // (single-parent) commits.
      const nameStatusCmd = `git show --first-parent -m --name-status --pretty=format: ${commitHash}`
      // Full diff output for display. Same --first-parent -m so a merge shows
      // its actual introduced changes instead of an empty combined diff.
      const diffCmd = `git show --first-parent -m --format=fuller ${commitHash}`
      commandHistory.push(nameStatusCmd)
      commandHistory.push(diffCmd)

      // Run both git invocations concurrently — they're independent, so this
      // roughly halves the time to open the diff.
      const [{ stdout: nameStatusOut }, { stdout: diffOut }] = await Promise.all([
        execAsync(nameStatusCmd, { cwd: currentRepoPath, ...execOptions }),
        execAsync(diffCmd, { cwd: currentRepoPath, ...execOptions })
      ])

      const files = nameStatusOut
        .split('\n')
        .map((line) => line.trim())
        .filter(Boolean)
        .map((line) => {
          const parts = line.split('\t')
          const status = parts[0]
          // Renames/copies: "R100\told\tnew" — show new path
          const file = parts[parts.length - 1]
          const oldFile = status?.startsWith('R') || status?.startsWith('C') ? parts[1] : null
          return { status, file, oldFile }
        })

      return success({ files, diff: diffOut })
    } catch (error) {
      console.error('Error getting commit diff:', error)
      return fail(error.message)
    }
  })

  // History of a single file (like SourceTree's "Log Selected"). `--follow`
  // keeps tracking the file across renames; each entry carries the path the
  // file had at that commit so the diff can be fetched with the right name.
  ipcMain.handle('git:getFileHistory', async (_, file) => {
    const repoErr = repoUnavailable()
    if (repoErr) return fail(repoErr)
    if (!file || typeof file !== 'string') return fail('File required')
    try {
      const cleanFile = file.startsWith('"') && file.endsWith('"') ? file.slice(1, -1) : file
      const args = [
        'log',
        '--follow',
        '-n',
        '500',
        '--name-status',
        '--date=iso-strict',
        '--format=%x1e%H%x1f%h%x1f%an%x1f%ad%x1f%s',
        '--',
        cleanFile
      ]
      commandHistory.push(`git ${args.map((a) => JSON.stringify(a)).join(' ')}`)
      const { stdout } = await execFileAsync('git', args, { cwd: currentRepoPath, ...execOptions })
      const commits = stdout
        .split('\x1e')
        .map((rec) => rec.trim())
        .filter(Boolean)
        .map((rec) => {
          const [head, ...rest] = rec.split('\n')
          const [hash, shortHash, author, date, message] = head.split('\x1f')
          const line = rest.map((l) => l.trim()).find(Boolean) || ''
          const parts = line.split('\t')
          const status = parts[0] || 'M'
          const path = parts[parts.length - 1] || cleanFile
          const oldPath = /^[RC]/.test(status) ? parts[1] : null
          return { hash, shortHash, author, date, message, status, path, oldPath }
        })
      return success(commits)
    } catch (error) {
      return fail(error.message)
    }
  })

  // The diff one commit made to one file (paths include the pre-rename name so
  // a rename commit shows as a rename, not as a brand-new file).
  ipcMain.handle('git:getFileCommitDiff', async (_, commitHash, paths) => {
    const repoErr = repoUnavailable()
    if (repoErr) return fail(repoErr)
    if (!commitHash || typeof commitHash !== 'string' || commitHash.startsWith('-')) {
      return fail('Commit hash required')
    }
    const list = (Array.isArray(paths) ? paths : [paths]).filter((p) => p && typeof p === 'string')
    if (list.length === 0) return fail('File required')
    try {
      const args = ['show', '-M', '--format=fuller', commitHash, '--', ...list]
      commandHistory.push(`git ${args.map((a) => JSON.stringify(a)).join(' ')}`)
      const { stdout } = await execFileAsync('git', args, { cwd: currentRepoPath, ...execOptions })
      return success({ files: [], diff: stdout })
    } catch (error) {
      return fail(error.message)
    }
  })

  // Cumulative diff between two refs — e.g. the current branch tip (HEAD) and a
  // commit the user clicked. `git diff <from> <to>` shows everything needed to
  // go from `from` to `to`, i.e. all changes accumulated across the commits in
  // between.
  ipcMain.handle('git:getRangeDiff', async (_, fromRef, toRef) => {
    if (!currentRepoPath) {
      return fail('No repository selected')
    }
    if (!fromRef || !toRef) {
      return fail('Both refs are required')
    }
    try {
      const nameStatusCmd = `git diff --name-status ${fromRef} ${toRef}`
      const diffCmd = `git diff ${fromRef} ${toRef}`
      commandHistory.push(nameStatusCmd)
      commandHistory.push(diffCmd)

      const [{ stdout: nameStatusOut }, { stdout: diffOut }] = await Promise.all([
        execAsync(nameStatusCmd, { cwd: currentRepoPath, ...execOptions }),
        execAsync(diffCmd, { cwd: currentRepoPath, ...execOptions })
      ])

      const files = nameStatusOut
        .split('\n')
        .map((line) => line.trim())
        .filter(Boolean)
        .map((line) => {
          const parts = line.split('\t')
          const status = parts[0]
          const file = parts[parts.length - 1]
          const oldFile = status?.startsWith('R') || status?.startsWith('C') ? parts[1] : null
          return { status, file, oldFile }
        })

      return success({ files, diff: diffOut })
    } catch (error) {
      console.error('Error getting range diff:', error)
      return fail(error.message)
    }
  })

  ipcMain.handle('git:refreshTags', async () => {
    if (!currentRepoPath) {
      return fail('No repository selected')
    }
    try {
      // Clear local tags
      const clearTagsCommand = 'git tag -l | xargs git tag -d'
      commandHistory.push(clearTagsCommand)
      await execAsync(clearTagsCommand, { cwd: currentRepoPath })

      // Fetch latest tags from remote
      const fetchTagsCommand = 'git fetch --tags'
      commandHistory.push(fetchTagsCommand)
      await execAsync(fetchTagsCommand, { cwd: currentRepoPath })

      return success({ commands: [clearTagsCommand, fetchTagsCommand] })
    } catch (error) {
      console.error('Error refreshing tags:', error)
      return fail(error.message)
    }
  })

  ipcMain.handle('git:getStatus', async () => {
    const repoErr = repoUnavailable()
    if (repoErr) return fail(repoErr)
    try {
      // Return non-ASCII paths as UTF-8 instead of Git's quoted octal form.
      const command = 'git -c core.quotepath=false status --porcelain'
      commandHistory.push(command)
      const { stdout } = await execAsync(command, { cwd: currentRepoPath, ...execOptions })

      const files = stdout
        .split('\n')
        .filter((line) => line.trim())
        .map((line) => {
          const status = line.substring(0, 2)
          const file = line.substring(3)

          // 處理重命名和複製的情況
          if (status[0] === 'R' || status[0] === 'C') {
            const [oldFile, newFile] = file.split(' -> ')
            return {
              status,
              file: newFile,
              oldFile,
              isStaged: true,
              isModified: false,
              statusType: {
                staged: status[0],
                working: ' '
              }
            }
          }

          // 創建兩個條目：一個用於暫存區，一個用於工作目錄
          const entries = []

          // 如果有暫存的更改
          if (status[0] !== ' ' && status[0] !== '?') {
            entries.push({
              status,
              file,
              isStaged: true,
              isModified: false,
              statusType: {
                staged: status[0],
                working: ' '
              }
            })
          }

          // 如果有工作目錄的更改
          if (status[1] !== ' ' && status[1] !== '?') {
            entries.push({
              status,
              file,
              isStaged: false,
              isModified: true,
              statusType: {
                staged: ' ',
                working: status[1]
              }
            })
          }

          return entries
        })
        .flat() // flatten nested arrays

      // 添加未追蹤的檔案
      const untrackedCommand = 'git -c core.quotepath=false ls-files --others --exclude-standard'
      const { stdout: untrackedOutput } = await execAsync(untrackedCommand, {
        cwd: currentRepoPath,
        ...execOptions
      })
      const untrackedFiles = untrackedOutput
        .split('\n')
        .filter((line) => line.trim())
        .map((file) => ({
          status: '??',
          file,
          isStaged: false,
          isModified: true,
          statusType: {
            staged: '?',
            working: '?'
          }
        }))

      return success({ files: [...files, ...untrackedFiles] })
    } catch (error) {
      console.error('Error getting status:', error)
      return fail(error.message)
    }
  })

  ipcMain.handle('git:stageFile', async (_, files) => {
    if (!currentRepoPath) {
      return fail('No repository selected')
    }
    try {
      const fileList = Array.isArray(files) ? files : [files]
      if (fileList.length === 0) return success()

      // Pass paths as argv entries so cmd.exe cannot expand names such as
      // "%ProgramData%/..." into an absolute path outside the repository.
      for (const file of fileList) {
        const cleanFile = file.startsWith('"') && file.endsWith('"') ? file.slice(1, -1) : file
        const command = `git add -- ${JSON.stringify(cleanFile)}`
        commandHistory.push(command)
        await execFileAsync('git', ['add', '--', cleanFile], {
          cwd: currentRepoPath,
          ...execOptions
        })
      }
      return success()
    } catch (error) {
      console.error('Error staging file:', error)
      return fail(error.message)
    }
  })

  ipcMain.handle('git:unstageFile', async (_, files) => {
    if (!currentRepoPath) {
      return fail('No repository selected')
    }
    try {
      const fileList = Array.isArray(files) ? files : [files]
      if (fileList.length === 0) return success()

      // Keep file names out of the shell for %, $, quotes and other special
      // characters on both Windows and macOS.
      for (const file of fileList) {
        const cleanFile = file.startsWith('"') && file.endsWith('"') ? file.slice(1, -1) : file
        const command = `git reset HEAD -- ${JSON.stringify(cleanFile)}`
        commandHistory.push(command)
        await execFileAsync('git', ['reset', 'HEAD', '--', cleanFile], {
          cwd: currentRepoPath,
          ...execOptions
        })
      }
      return success()
    } catch (error) {
      console.error('Error unstaging file:', error)
      return fail(error.message)
    }
  })

  ipcMain.handle('git:discardFileChanges', async (_, files) => {
    if (!currentRepoPath) {
      return fail('No repository selected')
    }

    if (!Array.isArray(files)) {
      files = [files] // Support both single file and array of files
    }

    try {
      // Process each file individually to avoid path parsing issues
      for (const file of files) {
        const cleanFile = file.startsWith('"') && file.endsWith('"') ? file.slice(1, -1) : file
        const unstageCmd = `git reset HEAD -- ${JSON.stringify(cleanFile)}`
        const discardCmd = `git checkout -- ${JSON.stringify(cleanFile)}`

        commandHistory.push(unstageCmd)
        commandHistory.push(discardCmd)

        try {
          // Check if file is untracked (new file)
          const statusResult = await execFileAsync(
            'git',
            ['status', '--porcelain', '--', cleanFile],
            { cwd: currentRepoPath, ...execOptions }
          )
          const isUntracked = statusResult.stdout.startsWith('??')

          if (isUntracked) {
            // For untracked files, just delete them from file system
            const fs = require('fs')
            const path = require('path')
            const fullPath = path.join(currentRepoPath, cleanFile)

            try {
              await fs.promises.unlink(fullPath)
              console.log(`Removed untracked file: ${fullPath}`)
            } catch (unlinkError) {
              console.error(`Error deleting file ${fullPath}:`, unlinkError)
            }
          } else {
            // For tracked files, use git commands
            await execFileAsync('git', ['reset', 'HEAD', '--', cleanFile], {
              cwd: currentRepoPath,
              ...execOptions
            })
            await execFileAsync('git', ['checkout', '--', cleanFile], {
              cwd: currentRepoPath,
              ...execOptions
            })
          }
        } catch (error) {
          // If unstage fails, still try to discard changes
          if (!error.message.includes('fatal: ambiguous argument')) {
            console.error(`Error processing file ${file}:`, error)
            // Continue with next file even if one fails
            continue
          }
        }
      }

      return success({ count: files.length })
    } catch (error) {
      console.error('Error discarding file changes:', error)
      return fail(error.message)
    }
  })

  ipcMain.handle('git:commit', async (_, message) => {
    if (!currentRepoPath) {
      return fail('No repository selected')
    }
    try {
      // Pass the AI-generated multi-line message as one argument. Avoiding the
      // shell prevents quotes, backticks and dollar signs from being altered.
      commandHistory.push('git commit -m <message>')
      const { stdout, stderr } = await execFileAsync('git', ['commit', '-m', message], {
        cwd: currentRepoPath,
        ...execOptions
      })
      return success({ output: stdout || stderr })
    } catch (error) {
      console.error('Error committing:', error)
      return fail(error.message)
    }
  })

  ipcMain.handle('git:loadCommitHistory', async () => {
    if (!currentRepoPath) {
      return fail('No repository selected')
    }

    try {
      // 1️⃣ 取得當前 HEAD — a freshly `git init`ed repo has no commit yet (unborn
      // branch), so rev-parse fails; report an empty history instead of an error.
      let head
      try {
        const { stdout: headHash } = await execAsync('git rev-parse --verify HEAD', {
          cwd: currentRepoPath
        })
        head = headHash.trim()
      } catch {
        const { stdout: unborn } = await execAsync('git symbolic-ref --short HEAD', {
          cwd: currentRepoPath
        }).catch(() => ({ stdout: '' }))
        return success({
          commits: [],
          currentHead: '',
          currentBranch: unborn.trim(),
          unpushedCount: 0
        })
      }

      // 2️⃣ 取得當前分支名稱
      const { stdout: currentBranchRaw } = await execAsync('git rev-parse --abbrev-ref HEAD', {
        cwd: currentRepoPath
      })
      const currentBranch = currentBranchRaw.trim()
      const isDetached = currentBranch === 'HEAD'

      // 3️⃣ 取得未 push commit 的 hash
      let unpushedHashes = []
      try {
        const { stdout: unpushedOutput } = await execAsync('git rev-list @{push}..HEAD', {
          cwd: currentRepoPath
        })
        unpushedHashes = unpushedOutput.split('\n').filter(Boolean)
      } catch (e) {
        // 尚未設定 upstream
        unpushedHashes = []
      }

      // 4️⃣ 取得所有 commit
      const { stdout } = await execAsync(
        'git log --pretty=format:"%H|%an|%ad|%s|%d" --date=iso --all',
        { cwd: currentRepoPath, ...execOptions }
      )

      const commits = stdout
        .split('\n')
        .filter((line) => line.trim())
        .map((line) => {
          const parts = line.split('|')
          if (parts.length < 4) return null

          const hash = parts[0].trim()
          const author = parts[1].trim()
          const date = parts[2].trim()
          const message = parts
            .slice(3, parts.length - 1)
            .join('|')
            .trim() // avoid a '|' inside the message
          const refsRaw = parts[parts.length - 1].trim()
          const branches = refsRaw
            ? refsRaw
                .replace(/[()]/g, '')
                .split(',')
                .map((r) => r.trim())
                .filter(Boolean)
            : []

          const isCurrent = hash === head
          const isUnpushed = unpushedHashes.includes(hash)

          return {
            hash,
            author,
            date,
            message,
            branches,
            isCurrent,
            currentBranch: isDetached ? `HEAD -> ${hash.substring(0, 7)}` : currentBranch,
            isUnpushed
          }
        })
        .filter(Boolean)

      return success({
        commits,
        currentHead: head,
        currentBranch,
        unpushedCount: unpushedHashes.length
      })
    } catch (error) {
      return fail(error.message)
    }
  })

  ipcMain.handle('git:checkoutCommit', async (_, commitHash) => {
    if (!currentRepoPath) {
      return fail('No repository selected')
    }
    try {
      const command = `git checkout ${commitHash}`
      commandHistory.push(command)
      const { stdout, stderr } = await execAsync(command, { cwd: currentRepoPath })
      return success({ output: stdout || stderr })
    } catch (error) {
      console.error('Error checking out commit:', error)
      return fail(error.message)
    }
  })

  ipcMain.handle('git:mergeBranch', async (_, sourceBranch) => {
    if (!currentRepoPath) {
      return fail('No repository selected')
    }
    try {
      const command = `git merge "${sourceBranch}"`
      commandHistory.push(command)
      const { stdout, stderr } = await execAsync(command, { cwd: currentRepoPath })
      return success({ output: stdout || stderr })
    } catch (error) {
      console.error('Error merging branch:', error)

      // git writes conflict/failure details to stdout (e.g. "CONFLICT (content): ...")
      // and a short error to stderr. error.message alone is just "Command failed: ...".
      const reason =
        [error.stdout, error.stderr]
          .map((s) => (s || '').trim())
          .filter(Boolean)
          .join('\n') || error.message

      // Detect whether the failure is a conflict (MERGE_HEAD exists) so the UI
      // can jump to the file-status view and let the user resolve conflicts.
      let hasConflict = false
      try {
        const { stdout: mergeHead } = await execAsync('git rev-parse -q --verify MERGE_HEAD', {
          cwd: currentRepoPath
        }).catch(() => ({ stdout: '' }))
        hasConflict = mergeHead.trim().length > 0
      } catch (e) {
        hasConflict = false
      }

      return { success: false, data: { hasConflict }, message: reason }
    }
  })

  // Finish an in-progress merge after the user has resolved conflicts.
  // Equivalent to running `git commit` to conclude the merge. `core.editor=true`
  // points git at the `true` shell command so it doesn't try to launch an
  // interactive editor — git uses the prepared `.git/MERGE_MSG` as-is.
  ipcMain.handle('git:mergeContinue', async () => {
    if (!currentRepoPath) {
      return fail('No repository selected')
    }
    try {
      const command = 'git -c core.editor=true merge --continue'
      commandHistory.push(command)
      const { stdout, stderr } = await execAsync(command, { cwd: currentRepoPath })
      return success({ output: stdout || stderr })
    } catch (error) {
      console.error('Error continuing merge:', error)
      return fail(error.stderr || error.message)
    }
  })

  ipcMain.handle('git:mergeAbort', async () => {
    if (!currentRepoPath) {
      return fail('No repository selected')
    }
    try {
      const command = 'git merge --abort'
      commandHistory.push(command)
      const { stdout, stderr } = await execAsync(command, { cwd: currentRepoPath })
      return success({ output: stdout || stderr })
    } catch (error) {
      console.error('Error aborting merge:', error)
      return fail(error.message)
    }
  })

  // Folder an author query/update should run in: an explicit `repoPath` (used by
  // the "new project" prompt, where the repo may not be the open one yet) or the
  // currently open repository.
  const resolveAuthorCwd = (repoPath) => {
    if (repoPath) {
      if (typeof repoPath !== 'string' || !isAbsolute(repoPath) || !existsSync(repoPath)) {
        return { error: 'Repository folder not found' }
      }
      return { cwd: repoPath }
    }
    if (!currentRepoPath) return { error: 'No repository selected' }
    return { cwd: currentRepoPath }
  }

  // Get the repo's effective `user.name` / `user.email` (local override, else
  // global). `scope` says where the identity comes from: 'local' = set on this
  // repo, 'global' = inherited from the user-level config, 'none' = not set.
  ipcMain.handle('git:getUserConfig', async (_, repoPath) => {
    const target = resolveAuthorCwd(repoPath)
    if (target.error) return fail(target.error)
    try {
      const readKey = async (args, key) => {
        const cmd = `git config ${args}--get ${key}`
        commandHistory.push(cmd)
        try {
          const { stdout } = await execAsync(cmd, { cwd: target.cwd })
          return stdout.trim()
        } catch {
          return ''
        }
      }
      const [name, email, localName, localEmail] = await Promise.all([
        readKey('', 'user.name'),
        readKey('', 'user.email'),
        readKey('--local ', 'user.name'),
        readKey('--local ', 'user.email')
      ])
      const scope = localName || localEmail ? 'local' : name || email ? 'global' : 'none'
      return success({ name, email, scope })
    } catch (error) {
      return fail(error.message)
    }
  })

  // Every author identity configured on this machine: the global one plus the
  // repo-local override of each given project. Used by the author picker so a
  // previously used identity can be re-applied with one click.
  ipcMain.handle('git:listKnownAuthors', async (_, repoPaths) => {
    try {
      const paths = (Array.isArray(repoPaths) ? repoPaths : []).filter(
        (p) => typeof p === 'string' && isAbsolute(p) && existsSync(p)
      )
      const read = async (args, cwd) => {
        try {
          const { stdout } = await execFileAsync('git', ['config', ...args], { cwd })
          return stdout.trim()
        } catch {
          return ''
        }
      }
      const found = new Map()
      const add = (name, email, source) => {
        if (!name && !email) return
        const key = `${name}\u0000${email.toLowerCase()}`
        const entry = found.get(key) || { name, email, sources: [] }
        if (!entry.sources.includes(source)) entry.sources.push(source)
        found.set(key, entry)
      }
      const [gName, gEmail] = await Promise.all([
        read(['--global', '--get', 'user.name']),
        read(['--global', '--get', 'user.email'])
      ])
      add(gName, gEmail, tm('err.sourceGlobal'))
      const locals = await Promise.all(
        paths.map(async (dir) => {
          const [name, email] = await Promise.all([
            read(['--local', '--get', 'user.name'], dir),
            read(['--local', '--get', 'user.email'], dir)
          ])
          return { dir, name, email }
        })
      )
      locals.forEach(({ dir, name, email }) => add(name, email, basename(dir)))
      return success({ authors: [...found.values()] })
    } catch (error) {
      return fail(error.message)
    }
  })

  // Set local repo `user.name` / `user.email`. Empty string unsets the key.
  ipcMain.handle('git:setUserConfig', async (_, { name, email }, repoPath) => {
    const target = resolveAuthorCwd(repoPath)
    if (target.error) return fail(target.error)
    try {
      // execFile (no shell) so names with quotes / `$` are stored verbatim.
      const writeKey = async (key, value) => {
        if (value === undefined || value === null) return
        const trimmed = String(value).trim()
        if (trimmed === '') {
          commandHistory.push(`git config --unset ${key}`)
          try {
            await execFileAsync('git', ['config', '--unset', key], { cwd: target.cwd })
          } catch {
            // key may not exist — ignore
          }
        } else {
          commandHistory.push(`git config ${key} ${JSON.stringify(trimmed)}`)
          await execFileAsync('git', ['config', key, trimmed], { cwd: target.cwd })
        }
      }
      await writeKey('user.name', name)
      await writeKey('user.email', email)
      return success({ name: (name || '').trim(), email: (email || '').trim() })
    } catch (error) {
      return fail(error.message)
    }
  })

  ipcMain.handle('git:checkMergeInProgress', async () => {
    const repoErr = repoUnavailable()
    if (repoErr) return fail(repoErr)
    try {
      // Check for .git/MERGE_HEAD file
      const { stdout = '', stderr } = await execAsync('git rev-parse -q --verify MERGE_HEAD', {
        cwd: currentRepoPath
      }).catch(() => ({ stdout: '', stderr: '' })) // Ignore error if MERGE_HEAD doesn't exist

      const mergeHeadHash = stdout.trim()
      const hasMergeInProgress = mergeHeadHash.length > 0
      return success({
        hasMergeInProgress,
        output: hasMergeInProgress
          ? `Merge in progress (${mergeHeadHash})`
          : 'No merge in progress',
        mergeHeadHash: hasMergeInProgress ? mergeHeadHash : null
      })
    } catch (error) {
      console.error('Error checking merge status:', error)
      return fail(error.message)
    }
  })

  // ── Stash handlers ──────────────────────────────────────────────────────────

  ipcMain.handle('git:stashList', async () => {
    if (!currentRepoPath) return fail('No repository selected')
    try {
      const command = 'git stash list --pretty=format:"%gd|%s|%cr|%H"'
      commandHistory.push(command)
      const { stdout } = await execAsync(command, { cwd: currentRepoPath })
      const stashes = stdout
        .split('\n')
        .filter((line) => line.trim())
        .map((line) => {
          const parts = line.split('|')
          return {
            index: parts[0]?.trim() || '',
            message: parts[1]?.trim() || '',
            date: parts[2]?.trim() || '',
            hash: parts[3]?.trim() || ''
          }
        })
      return success(stashes)
    } catch (error) {
      return fail(error.message)
    }
  })

  const runGit = (args) =>
    new Promise((resolve) => {
      const { spawn } = require('child_process')
      const git = spawn('git', args, { cwd: currentRepoPath })
      let stdout = ''
      let stderr = ''
      git.stdout.on('data', (data) => (stdout += data))
      git.stderr.on('data', (data) => (stderr += data))
      git.on('close', (code) => {
        resolve({ code, stdout, stderr })
      })
    })

  // Stash only the target files without including other files' staged changes.
  // Workaround for git stash being inherently index-aware:
  //   1. `git stash push --staged` parks every staged change into a temp stash
  //   2. `git stash push -- <files>` stashes the target files (their WT diff)
  //   3. `git stash pop --index stash@{1}` restores the parked staged content
  // Result: the user stash contains only the target file(s), other staged
  // files are returned to the index intact.
  // Requires git 2.35+ for `--staged`.
  const stashUnstagedOnly = async (message, fileList) => {
    const tempLabel = '__git_ui_keep_staged_park__'

    const parkArgs = ['stash', 'push', '--staged', '-m', tempLabel]
    commandHistory.push(`git ${parkArgs.join(' ')}`)
    const park = await runGit(parkArgs)
    const stagedParked = park.code === 0

    const stashArgs = ['stash', 'push']
    if (message) stashArgs.push('-m', message)
    stashArgs.push('--', ...fileList)
    commandHistory.push(`git ${stashArgs.join(' ')}`)
    const stashStep = await runGit(stashArgs)

    if (stashStep.code !== 0) {
      if (stagedParked) {
        const rollback = await runGit(['stash', 'pop', '--index'])
        if (rollback.code !== 0) {
          return fail(
            `No unstaged changes for selected files. Could not auto-restore staged content; it is preserved at stash@{0}.`
          )
        }
      }
      return fail(
        stashStep.stderr ||
          stashStep.stdout ||
          'No unstaged changes to stash for the selected files'
      )
    }

    if (stagedParked) {
      const restoreArgs = ['stash', 'pop', '--index', 'stash@{1}']
      commandHistory.push(`git ${restoreArgs.join(' ')}`)
      const restore = await runGit(restoreArgs)
      if (restore.code !== 0) {
        return fail(
          `Your stash is at stash@{0}; the parked staged content remains at stash@{1} because auto-restore failed: ${
            restore.stderr || restore.stdout
          }`
        )
      }
    }

    return success({ output: stashStep.stdout || stashStep.stderr })
  }

  ipcMain.handle('git:stashPush', async (_, message, files, keepIndex) => {
    if (!currentRepoPath) return fail('No repository selected')
    try {
      const fileList = files && files.length > 0 ? (Array.isArray(files) ? files : [files]) : null

      if (keepIndex && fileList) {
        return await stashUnstagedOnly(message, fileList)
      }

      const args = ['stash', 'push']
      if (message) {
        args.push('-m', message)
      }
      if (keepIndex) {
        args.push('--keep-index')
      }
      if (fileList) {
        args.push('--', ...fileList)
      }

      const command = `git ${args.map((a) => (a.includes(' ') || a === '' ? `"${a}"` : a)).join(' ')}`
      commandHistory.push(command)

      const result = await runGit(args)
      if (result.code === 0) {
        return success({ output: result.stdout || result.stderr })
      }
      return fail(result.stderr || result.stdout || `Git exit code ${result.code}`)
    } catch (error) {
      return fail(error.message)
    }
  })

  // Stash unstaged changes only, preserving the index (staged state).
  // Sequence requested by the user:
  //   1. git commit -m "__temp__" — park staged changes as a temp commit so
  //      the working tree's only remaining diff is the unstaged delta.
  //   2. git stash push -m <msg>  — stash that unstaged delta.
  //   3. git reset --soft HEAD~1  — unwind the temp commit, restoring the
  //      parked content back into the index (staged again).
  // --soft is required: a default `git reset HEAD~1` (--mixed) would move the
  // parked content into the working tree as *unstaged*, defeating the goal
  // of "keep staged state intact."
  ipcMain.handle('git:stashExcludeStaged', async (_, message) => {
    if (!currentRepoPath) return fail('No repository selected')
    try {
      const staged = await runGit(['diff', '--cached', '--name-only'])
      const hasStaged = staged.code === 0 && staged.stdout.trim().length > 0

      // No staged content → no need for the park/unwind dance; fall through
      // to a plain `git stash push`.
      if (!hasStaged) {
        const args = ['stash', 'push']
        if (message) args.push('-m', message)
        commandHistory.push(`git ${args.join(' ')}`)
        const r = await runGit(args)
        if (r.code === 0) return success({ output: r.stdout || r.stderr })
        return fail(r.stderr || r.stdout || `Git exit code ${r.code}`)
      }

      const tempLabel = '__git_ui_stash_park__'
      const commitArgs = ['commit', '-m', tempLabel]
      commandHistory.push(`git ${commitArgs.join(' ')}`)
      const commit = await runGit(commitArgs)
      if (commit.code !== 0) {
        return fail(commit.stderr || commit.stdout || 'Failed to park staged changes')
      }

      const stashArgs = ['stash', 'push']
      if (message) stashArgs.push('-m', message)
      commandHistory.push(`git ${stashArgs.join(' ')}`)
      const stash = await runGit(stashArgs)

      if (stash.code !== 0) {
        // Stash failed (e.g. nothing unstaged). Always unwind the temp commit
        // so the repo doesn't end up with a stray "__temp__" commit on HEAD.
        const rollback = await runGit(['reset', '--soft', 'HEAD~1'])
        const stashErr = stash.stderr || stash.stdout || 'No unstaged changes to stash'
        if (rollback.code !== 0) {
          return fail(
            `${stashErr}. Failed to unwind temp commit — run \`git reset --soft HEAD~1\` manually.`
          )
        }
        return fail(stashErr)
      }

      const resetArgs = ['reset', '--soft', 'HEAD~1']
      commandHistory.push(`git ${resetArgs.join(' ')}`)
      const reset = await runGit(resetArgs)
      if (reset.code !== 0) {
        return fail(
          `Stashed unstaged changes, but failed to unwind temp commit: ${
            reset.stderr || reset.stdout
          }. Run \`git reset --soft HEAD~1\` manually.`
        )
      }

      return success({ output: stash.stdout || stash.stderr })
    } catch (error) {
      return fail(error.message)
    }
  })

  ipcMain.handle('git:stashApply', async (_, stashIndex) => {
    if (!currentRepoPath) return fail('No repository selected')
    try {
      const command = `git stash apply ${stashIndex}`
      commandHistory.push(command)
      const { stdout, stderr } = await execAsync(command, { cwd: currentRepoPath })
      return success({ output: stdout || stderr })
    } catch (error) {
      return fail(error.message)
    }
  })

  ipcMain.handle('git:stashPop', async (_, stashIndex) => {
    if (!currentRepoPath) return fail('No repository selected')
    try {
      const command = `git stash pop ${stashIndex}`
      commandHistory.push(command)
      const { stdout, stderr } = await execAsync(command, { cwd: currentRepoPath })
      return success({ output: stdout || stderr })
    } catch (error) {
      return fail(error.message)
    }
  })

  ipcMain.handle('git:stashDrop', async (_, stashIndex) => {
    if (!currentRepoPath) return fail('No repository selected')
    try {
      const command = `git stash drop ${stashIndex}`
      commandHistory.push(command)
      const { stdout, stderr } = await execAsync(command, { cwd: currentRepoPath })
      return success({ output: stdout || stderr })
    } catch (error) {
      return fail(error.message)
    }
  })

  ipcMain.handle('git:getStashDiff', async (_, stashIndex) => {
    if (!currentRepoPath) return fail('No repository selected')
    try {
      // 使用 -p 參數來獲取完整 patch (diff)
      const command = `git stash show -p ${stashIndex}`
      commandHistory.push(command)
      const { stdout } = await execAsync(command, { cwd: currentRepoPath })
      return success(stdout)
    } catch (error) {
      return fail(error.message)
    }
  })

  ipcMain.handle('git:renameStash', async (_, stashRef, newMessage) => {
    if (!currentRepoPath) return fail('No repository selected')

    try {
      // 1️⃣ normalize stash index
      let stashIndex = stashRef
      if (typeof stashRef === 'string' && stashRef.includes('stash@{')) {
        const match = stashRef.match(/stash@\{(\d+)\}/)
        if (match) stashIndex = parseInt(match[1])
      }

      // 2️⃣ get stash commit hash
      const { stdout: hashOutput } = await execAsync(`git rev-parse stash@{${stashIndex}}`, {
        cwd: currentRepoPath
      })

      const stashHash = hashOutput.trim()

      // 3️⃣ create NEW stash commit (NO working tree change)
      const { stdout: newCommit } = await execAsync(
        `git commit-tree ${stashHash}^{tree} -p ${stashHash}^1 -p ${stashHash}^2 -m "${newMessage.replace(/"/g, '\\"')}"`,
        { cwd: currentRepoPath }
      )

      const newHash = newCommit.trim()

      // 4️⃣ replace stash ref (safe rewrite, no reorder explosion)5
      await execAsync(`git update-ref refs/stash ${newHash}`, { cwd: currentRepoPath })

      commandHistory.push('git update-ref refs/stash ' + newHash)

      // 5️⃣ delete old stash
      await execAsync(`git stash drop ${stashIndex + 1}`, { cwd: currentRepoPath })
      commandHistory.push('git stash drop ' + (stashIndex + 1))

      return success({
        output: `Stash renamed to: ${newMessage}`,
        stash: newHash
      })
    } catch (error) {
      return fail(error.message)
    }
  })

  // --- Commit → Branches map: for each commit hash, which branches contain it ---
  // Strategy: list all local + remote branch refs, run `git log --pretty=%H -n LIMIT`
  // in parallel for each, then invert the (branch → commits) lists into
  // (commit → branches[]). Cheaper than `git branch --contains` per commit.
  ipcMain.handle('git:getCommitBranchMap', async (_, options = {}) => {
    if (!currentRepoPath) return fail('No repository selected')
    const limitPerBranch = options.limitPerBranch ?? 2000
    try {
      const { stdout: refsOut } = await execAsync(
        `git for-each-ref --format='%(refname:short)|%(refname)' refs/heads refs/remotes`,
        { cwd: currentRepoPath }
      )
      const refs = refsOut
        .split('\n')
        .map((l) => l.trim())
        .filter(Boolean)
        .map((l) => {
          const [short, full] = l.split('|')
          return {
            name: short,
            full,
            isRemote: full?.startsWith('refs/remotes/')
          }
        })
        .filter((r) => r.full !== 'refs/remotes/origin/HEAD')

      const results = await Promise.all(
        refs.map(async (ref) => {
          try {
            const { stdout } = await execAsync(
              `git log --pretty=%H -n ${limitPerBranch} ${JSON.stringify(ref.name)}`,
              { cwd: currentRepoPath, ...execOptions }
            )
            return {
              ref,
              hashes: stdout.split('\n').filter(Boolean)
            }
          } catch {
            return { ref, hashes: [] }
          }
        })
      )

      const map = Object.create(null)
      for (const { ref, hashes } of results) {
        for (const h of hashes) {
          let entry = map[h]
          if (!entry) {
            entry = { local: [], remote: [] }
            map[h] = entry
          }
          if (ref.isRemote) entry.remote.push(ref.name)
          else entry.local.push(ref.name)
        }
      }
      return success({ map, branchCount: refs.length })
    } catch (error) {
      return fail(error.message)
    }
  })

  // --- Reset HEAD to a specific commit (soft / mixed / hard) ---
  ipcMain.handle('git:resetToCommit', async (_, { commitHash, mode = 'mixed' } = {}) => {
    if (!currentRepoPath) return fail('No repository selected')
    if (!commitHash) return fail('Commit hash required')
    const flag = { soft: '--soft', mixed: '--mixed', hard: '--hard' }[mode]
    if (!flag) return fail(`Invalid reset mode: ${mode}`)
    try {
      const cmd = `git reset ${flag} ${commitHash}`
      commandHistory.push(cmd)
      const { stdout, stderr } = await execAsync(cmd, { cwd: currentRepoPath })
      return success({ output: stdout || stderr, mode })
    } catch (error) {
      return fail(error.message)
    }
  })

  // --- Git Graph: parse `git log --all --topo-order` into rows with lane assignments ---
  ipcMain.handle('git:graphLog', async (_, options = {}) => {
    if (!currentRepoPath) return fail('No repository selected')
    const limit = options.limit ?? 5000
    return new Promise((resolve) => {
      const { spawn } = require('child_process')
      const args = [
        'log',
        '--all',
        '--topo-order',
        `--max-count=${limit}`,
        '--date=iso-strict',
        '--decorate=full',
        '--pretty=format:%x01%H%x1f%h%x1f%P%x1f%an%x1f%ae%x1f%aI%x1f%D%x1f%s',
        '-z'
      ]
      const child = spawn('git', args, { cwd: currentRepoPath })
      let buf = ''
      const commits = []
      child.stdout.setEncoding('utf8')
      child.stdout.on('data', (chunk) => {
        buf += chunk
        let nul
        while ((nul = buf.indexOf('\0')) !== -1) {
          const rec = buf.slice(0, nul)
          buf = buf.slice(nul + 1)
          const c = parseGraphRecord(rec)
          if (c) commits.push(c)
        }
      })
      let stderr = ''
      child.stderr.on('data', (c) => (stderr += c))
      child.on('error', (err) => resolve(fail(err.message)))
      child.on('close', (code) => {
        if (code !== 0) return resolve(fail(stderr || `git exited ${code}`))
        if (buf.trim()) {
          const c = parseGraphRecord(buf)
          if (c) commits.push(c)
        }
        try {
          const rows = buildGraphRows(commits)
          resolve(success({ rows, total: rows.length }))
        } catch (e) {
          resolve(fail(e.message))
        }
      })
    })
  })
}

// === Graph helpers (pure functions, no shared state) ===
function parseGraphRecord(rec) {
  const start = rec.indexOf('\x01')
  if (start === -1) return null
  const body = rec.slice(start + 1)
  const f = body.split('\x1f')
  if (f.length < 8) return null
  const [hash, shortHash, parentStr, an, ae, aI, decorate, ...rest] = f
  const subject = rest.join('\x1f')
  return {
    hash,
    shortHash,
    parents: parentStr ? parentStr.split(' ').filter(Boolean) : [],
    author: an,
    email: ae,
    date: aI,
    subject,
    refs: parseGraphDecorate(decorate)
  }
}

function parseGraphDecorate(raw) {
  if (!raw) return []
  return raw
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean)
    .map((token) => {
      if (token.startsWith('HEAD -> ')) {
        const t = token.slice(8).replace(/^refs\/heads\//, '')
        return { kind: 'head', target: t }
      }
      if (token === 'HEAD') return { kind: 'head' }
      if (token.startsWith('tag: ')) {
        return { kind: 'tag', name: token.slice(5).replace(/^refs\/tags\//, '') }
      }
      let m
      if ((m = token.match(/^refs\/heads\/(.+)$/))) return { kind: 'local', name: m[1] }
      if ((m = token.match(/^refs\/remotes\/([^/]+)\/(.+)$/)))
        return { kind: 'remote', remote: m[1], name: m[2] }
      if ((m = token.match(/^refs\/tags\/(.+)$/))) return { kind: 'tag', name: m[1] }
      if (token === 'refs/stash') return { kind: 'stash' }
      return { kind: 'other', raw: token }
    })
}

function stableColorIdx(seed, col, paletteSize) {
  let h = 0x811c9dc5
  for (let i = 0; i < seed.length; i++) {
    h ^= seed.charCodeAt(i)
    h = Math.imul(h, 0x01000193) >>> 0
  }
  return (h + col) % paletteSize
}

function buildGraphRows(commits) {
  const PALETTE_SIZE = 15
  const EMPTY = null
  let lanes = []
  let laneColors = []

  const rows = []
  for (let row = 0; row < commits.length; row++) {
    const c = commits[row]
    const before = lanes.slice()
    const beforeColor = laneColors.slice()

    // find existing lanes
    let column = -1
    for (let i = 0; i < lanes.length; i++) {
      if (lanes[i] === c.hash) {
        if (column === -1) column = i
        else {
          lanes[i] = EMPTY
          laneColors[i] = EMPTY
        }
      }
    }
    let color
    if (column === -1) {
      column = firstEmpty(lanes)
      const refSeed = c.refs.find(
        (r) => r.kind === 'local' || r.kind === 'remote' || r.kind === 'head'
      )
      const seed = refSeed
        ? refSeed.kind === 'remote'
          ? `r:${refSeed.name}`
          : refSeed.kind === 'head'
            ? `h:${refSeed.target || c.hash}`
            : `l:${refSeed.name}`
        : c.hash
      color = stableColorIdx(seed, column, PALETTE_SIZE)
    } else {
      color = laneColors[column] ?? stableColorIdx(c.hash, column, PALETTE_SIZE)
    }
    laneColors[column] = color

    if (c.parents.length === 0) {
      lanes[column] = EMPTY
      laneColors[column] = EMPTY
    } else {
      lanes[column] = c.parents[0]
      for (let p = 1; p < c.parents.length; p++) {
        const pid = c.parents[p]
        if (lanes.indexOf(pid) === -1) {
          const newCol = firstEmpty(lanes)
          lanes[newCol] = pid
          laneColors[newCol] = stableColorIdx(pid, newCol, PALETTE_SIZE)
        }
      }
    }
    while (lanes.length > 0 && lanes[lanes.length - 1] === EMPTY) {
      lanes.pop()
      laneColors.pop()
    }

    const edges = []
    for (let i = 0; i < before.length; i++) {
      const exp = before[i]
      if (exp === EMPTY) continue
      if (exp === c.hash) {
        edges.push({ from: i, to: column, color: beforeColor[i], kind: i === column ? 0 : 2 })
      } else {
        const newCol = lanes.indexOf(exp)
        if (newCol !== -1) {
          edges.push({ from: i, to: newCol, color: beforeColor[i], kind: newCol === i ? 0 : 3 })
        }
      }
    }
    for (let j = 0; j < lanes.length; j++) {
      const exp = lanes[j]
      if (exp === EMPTY) continue
      if (j === column) continue
      if (before.indexOf(exp) !== -1) continue
      edges.push({ from: column, to: j, color: laneColors[j], kind: 1 })
    }

    rows.push({
      hash: c.hash,
      shortHash: c.shortHash,
      parents: c.parents,
      author: c.author,
      email: c.email,
      date: c.date,
      subject: c.subject,
      refs: c.refs,
      column,
      color,
      width: Math.max(before.length, lanes.length),
      isMerge: c.parents.length > 1,
      edges
    })
  }
  return rows
}

function firstEmpty(lanes) {
  for (let i = 0; i < lanes.length; i++) if (lanes[i] === null) return i
  lanes.push(null)
  return lanes.length - 1
}
