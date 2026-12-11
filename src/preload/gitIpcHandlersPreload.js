const { contextBridge, ipcRenderer } = require('electron')

// Debug log to verify preload script is running
console.log('Preload script is running')

// Ensure the git object is properly exposed to the renderer process
contextBridge.exposeInMainWorld('git', {
  selectRepository: () => ipcRenderer.invoke('git:selectRepository'),
  openRepository: (path) => ipcRenderer.invoke('git:openRepository', path),
  cloneRepository: (remoteUrl, parentPath) =>
    ipcRenderer.invoke('git:cloneRepository', remoteUrl, parentPath),
  selectCloneDirectory: () => ipcRenderer.invoke('git:selectCloneDirectory'),
  selectDirectory: (title) => ipcRenderer.invoke('git:selectDirectory', title),
  initRepository: (options) => ipcRenderer.invoke('git:initRepository', options),
  getRemotes: () => ipcRenderer.invoke('git:getRemotes'),
  restartApp: () => ipcRenderer.invoke('app:restart'),
  addRemote: (options) => ipcRenderer.invoke('git:addRemote', options),
  listRemoteRepositories: (account, cloneParent) =>
    ipcRenderer.invoke('git:listRemoteRepositories', account, cloneParent),
  createRemoteRepository: (options) => ipcRenderer.invoke('git:createRemoteRepository', options),
  githubAuthStatus: () => ipcRenderer.invoke('git:githubAuthStatus'),
  githubAuthStart: (clientId) => ipcRenderer.invoke('git:githubAuthStart', clientId),
  githubAuthPoll: () => ipcRenderer.invoke('git:githubAuthPoll'),
  githubLogout: () => ipcRenderer.invoke('git:githubLogout'),
  openInExplorer: (path) => ipcRenderer.invoke('git:openInExplorer', path),
  revealInFolder: (file) => ipcRenderer.invoke('git:revealInFolder', file),
  loadBranches: () => ipcRenderer.invoke('git:loadBranches'),
  listWorktrees: () => ipcRenderer.invoke('git:listWorktrees'),
  getUserConfig: (repoPath) => ipcRenderer.invoke('git:getUserConfig', repoPath),
  updateBranchFromRemote: (branchName) =>
    ipcRenderer.invoke('git:updateBranchFromRemote', branchName),
  listKnownAuthors: (repoPaths) => ipcRenderer.invoke('git:listKnownAuthors', repoPaths),
  setUserConfig: (config, repoPath) => ipcRenderer.invoke('git:setUserConfig', config, repoPath),
  createBranch: (branchName) => ipcRenderer.invoke('git:createBranch', branchName),
  checkoutBranch: (branchName) => ipcRenderer.invoke('git:checkoutBranch', branchName),
  deleteBranch: (branchName, force) => ipcRenderer.invoke('git:deleteBranch', branchName, force),
  renameBranch: (oldName, newName) => ipcRenderer.invoke('git:renameBranch', oldName, newName),
  deleteRemoteBranch: (branchName) => ipcRenderer.invoke('git:deleteRemoteBranch', branchName),
  getCommandHistory: () => ipcRenderer.invoke('git:getCommandHistory'),
  clearCommandHistory: () => ipcRenderer.invoke('git:clearCommandHistory'),
  // Open the command-history view in its own window (DevTools-style undock).
  openHistoryWindow: () => ipcRenderer.invoke('window:openHistory'),
  // Whether the popout window is currently open (for initial footer state).
  isHistoryPopoutOpen: () => ipcRenderer.invoke('window:isHistoryPopoutOpen'),
  // Close the popout window (from its custom ✕ button).
  closeHistoryWindow: () => ipcRenderer.invoke('window:closeHistory'),
  // Subscribe to popout open/close so the main window can hide/show its footer.
  // Callback receives a boolean `open`. Returns an unsubscribe fn.
  onHistoryPopoutChanged: (callback) => {
    const listener = (_e, open) => callback(open)
    ipcRenderer.on('history:popoutState', listener)
    return () => ipcRenderer.removeListener('history:popoutState', listener)
  },
  // Subscribe to history-changed pushes (for a popped-out history window).
  // Returns an unsubscribe fn.
  onCommandHistoryChanged: (callback) => {
    const listener = () => callback()
    ipcRenderer.on('git:commandHistoryChanged', listener)
    return () => ipcRenderer.removeListener('git:commandHistoryChanged', listener)
  },
  fetch: (prune) => ipcRenderer.invoke('git:fetch', prune),
  branchPull: (strategy) => ipcRenderer.invoke('git:branchPull', strategy),
  branchPush: (force) => ipcRenderer.invoke('git:branchPush', force),
  getStatus: () => ipcRenderer.invoke('git:getStatus'),
  stageFile: (file) => ipcRenderer.invoke('git:stageFile', file),
  unstageFile: (file) => ipcRenderer.invoke('git:unstageFile', file),
  discardFileChanges: (file) => ipcRenderer.invoke('git:discardFileChanges', file),
  commit: (message) => ipcRenderer.invoke('git:commit', message),
  loadCommitHistory: () => ipcRenderer.invoke('git:loadCommitHistory'),
  checkoutCommit: (commitHash) => ipcRenderer.invoke('git:checkoutCommit', commitHash),
  checkMergeInProgress: () => ipcRenderer.invoke('git:checkMergeInProgress'),
  mergeBranch: (sourceBranch) => ipcRenderer.invoke('git:mergeBranch', sourceBranch),
  mergeAbort: () => ipcRenderer.invoke('git:mergeAbort'),
  mergeContinue: () => ipcRenderer.invoke('git:mergeContinue'),
  refreshTags: () => ipcRenderer.invoke('git:refreshTags'),
  loadTags: () => ipcRenderer.invoke('git:loadTags'),
  loadRemoteTagInfo: () => ipcRenderer.invoke('git:loadRemoteTagInfo'),
  deleteTag: (tagName, mode) => ipcRenderer.invoke('git:deleteTag', tagName, mode),
  createTag: (tagName, branchName, message) =>
    ipcRenderer.invoke('git:createTag', { tagName, branchName, message }),
  pushTag: (tagName) => ipcRenderer.invoke('git:pushTag', tagName),
  getBranchCommits: (branchName, limit) =>
    ipcRenderer.invoke('git:getBranchCommits', branchName, limit),
  getCommitDiff: (commitHash) => ipcRenderer.invoke('git:getCommitDiff', commitHash),
  setLanguage: (code) => ipcRenderer.invoke('git:setLanguage', code),
  checkPathsExist: (paths) => ipcRenderer.invoke('git:checkPathsExist', paths),
  relocateProjectPath: (oldPath) => ipcRenderer.invoke('git:relocateProjectPath', oldPath),
  getFileHistory: (file) => ipcRenderer.invoke('git:getFileHistory', file),
  getFileCommitDiff: (commitHash, paths) =>
    ipcRenderer.invoke('git:getFileCommitDiff', commitHash, paths),
  getRangeDiff: (fromRef, toRef) => ipcRenderer.invoke('git:getRangeDiff', fromRef, toRef),
  getCachedDiff: () => ipcRenderer.invoke('git:getCachedDiff'),
  getFileDiff: (file, isStaged) => ipcRenderer.invoke('git:getFileDiff', file, isStaged),
  getImagePreview: (file, isStaged) => ipcRenderer.invoke('git:getImagePreview', file, isStaged),
  getFileSizes: (files) => ipcRenderer.invoke('git:getFileSizes', files),
  getBlobImage: (ref, file) => ipcRenderer.invoke('git:getBlobImage', ref, file),
  exec: (rawCommand) => ipcRenderer.invoke('git:exec', rawCommand),
  stashList: () => ipcRenderer.invoke('git:stashList'),
  stashPush: (message, files, keepIndex) =>
    ipcRenderer.invoke('git:stashPush', message, files, keepIndex),
  stashExcludeStaged: (message) => ipcRenderer.invoke('git:stashExcludeStaged', message),
  stashApply: (stashIndex) => ipcRenderer.invoke('git:stashApply', stashIndex),
  stashPop: (stashIndex) => ipcRenderer.invoke('git:stashPop', stashIndex),
  stashDrop: (stashIndex) => ipcRenderer.invoke('git:stashDrop', stashIndex),
  renameStash: (stashIndex, newMessage) =>
    ipcRenderer.invoke('git:renameStash', stashIndex, newMessage),
  getStashDiff: (stashIndex) => ipcRenderer.invoke('git:getStashDiff', stashIndex),
  graphLog: (options) => ipcRenderer.invoke('git:graphLog', options),
  getCommitBranchMap: (options) => ipcRenderer.invoke('git:getCommitBranchMap', options),
  resetToCommit: (args) => ipcRenderer.invoke('git:resetToCommit', args),
  // Subscribe to native BrowserWindow focus events. Returns an unsubscribe fn.
  // More reliable than DOM `window` focus on macOS.
  onWindowFocus: (callback) => {
    const listener = () => callback()
    ipcRenderer.on('app:window-focus', listener)
    return () => ipcRenderer.removeListener('app:window-focus', listener)
  }
})

// Debug log to verify git object is exposed
console.log('Git API exposed to renderer')
