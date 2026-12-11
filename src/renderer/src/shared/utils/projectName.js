// Display name of a project in the app: the user's custom name (set when creating a
// local repo) if any, otherwise the folder name. The path stays the identity.
export const folderName = (path) => (path ? path.split(/[/\\]/).filter(Boolean).pop() || path : '')

export const projectDisplayName = (path, projectNames) =>
  (projectNames && projectNames[path]) || folderName(path)
