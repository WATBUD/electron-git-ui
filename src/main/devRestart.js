import { app } from 'electron'
import { is } from '@electron-toolkit/utils'
import { execFileSync, spawn } from 'child_process'
import { utimesSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'

/**
 * "Restart" for the toolbar button.
 *
 *  - packaged app: plain Electron relaunch.
 *  - dev: Electron is a child of `electron-vite`, which exits as soon as Electron
 *    does — so `app.relaunch()` would orphan a window with no dev server behind
 *    it. Instead we find out how we were started and run that same command again:
 *      · started with `--watch` → electron-vite already rebuilds + restarts on
 *        file changes, so just touch the entry files to trigger it (this keeps
 *        the terminal / IDE session attached);
 *      · otherwise (e.g. the IDE's "Debug Main Process", `electron-vite --sourcemap`)
 *        → a detached helper waits for this process tree to exit, then starts the
 *        same command again. Main + preload are rebuilt on that start, so the new
 *        code is picked up. Its output goes to a log file because the original
 *        terminal / debug console is gone by then.
 */

const WATCH_FLAG = /(^|\s)(--watch|-w)(\s|$)/
const LOG_FILE = join(tmpdir(), 'tide-git-dev.log')

// The process that spawned us (electron-vite in dev): its command line and the
// executable it runs under. `ps` isn't available on Windows → empty result.
const inspectParent = () => {
  const ps = (field) => {
    try {
      return execFileSync('ps', ['-o', `${field}=`, '-p', String(process.ppid)], {
        encoding: 'utf8'
      }).trim()
    } catch {
      return ''
    }
  }
  return { command: ps('command'), executable: ps('comm') }
}

// Everything after the `electron-vite` token, e.g. "--sourcemap".
const argsAfterElectronVite = (command) => {
  const match = command.match(/electron-vite(?:\.cmd|\.js)?["']?\s*(.*)$/)
  return match && match[1] ? match[1].split(/\s+/).filter(Boolean) : []
}

// Runs under Electron-as-node (no `node` on PATH needed). Waits for the old
// electron-vite to be gone, then starts the same command again, detached.
const HELPER_SCRIPT = `
const { spawn } = require('child_process')
const fs = require('fs')
const [, pid, cmd, argsJson, cwd, logPath] = process.argv
const alive = () => {
  try { process.kill(Number(pid), 0); return true } catch (e) { return e.code === 'EPERM' }
}
const log = fs.openSync(logPath, 'a')
const started = Date.now()
const timer = setInterval(() => {
  if (alive()) {
    if (Date.now() - started > 20000) {
      fs.writeSync(log, '[restart] old process did not exit in 20s, giving up\\n')
      process.exit(1)
    }
    return
  }
  clearInterval(timer)
  fs.writeSync(log, '\\n[restart] ' + new Date().toISOString() + ' starting: ' + cmd + ' ' + argsJson + '\\n')
  const env = { ...process.env }
  delete env.ELECTRON_RUN_AS_NODE
  const child = spawn(cmd, JSON.parse(argsJson), {
    cwd, env, detached: true, stdio: ['ignore', log, log], shell: process.platform === 'win32'
  })
  child.unref()
  process.exit(0)
}, 150)
`

const quitSoon = () => setTimeout(() => app.exit(0), 250)

export const restartApp = () => {
  if (!is.dev) {
    app.relaunch()
    quitSoon()
    return { success: true, data: { mode: 'relaunch' } }
  }

  const root = app.getAppPath()
  const parent = inspectParent()
  if (!/electron-vite/.test(parent.command)) {
    // Not started through electron-vite (or we can't tell): relaunching would
    // leave a window without its dev server, so don't pretend it works.
    return {
      success: false,
      code: 'unsupported',
      message: 'Cannot restart: the dev process was not started through electron-vite.'
    }
  }

  try {
    if (WATCH_FLAG.test(parent.command)) {
      const touch = (rel) => {
        const now = new Date()
        utimesSync(join(root, rel), now, now)
      }
      touch('src/preload/index.js')
      // Let the preload rebuild finish first so the restarted app loads the new one.
      setTimeout(() => {
        try {
          touch('src/main/index.js')
        } catch (error) {
          console.error('Restart: failed to touch main entry:', error)
        }
      }, 1200)
      return { success: true, data: { mode: 'dev-watch' } }
    }

    const isWin = process.platform === 'win32'
    const bin = join(root, 'node_modules', '.bin', isWin ? 'electron-vite.cmd' : 'electron-vite')
    // Run through the same `node` the old electron-vite used (shebang lookup via
    // PATH is unreliable when started from a GUI/IDE).
    const nodeExe = !isWin && parent.executable.startsWith('/') ? parent.executable : null
    const cmd = nodeExe || bin
    const args = [...(nodeExe ? [bin] : []), ...argsAfterElectronVite(parent.command)]

    const helper = spawn(
      process.execPath,
      ['-e', HELPER_SCRIPT, String(process.ppid), cmd, JSON.stringify(args), root, LOG_FILE],
      {
        detached: true,
        stdio: 'ignore',
        env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' }
      }
    )
    helper.unref()
    // Quitting makes electron-vite exit too, which is what the helper waits for.
    quitSoon()
    return { success: true, data: { mode: 'respawn', log: LOG_FILE } }
  } catch (error) {
    return { success: false, code: 'failed', message: error.message }
  }
}
