/**
 * Tell whether this build's manifest declares a permission, since the Safari build drops the ones Safari lacks.
 * @param {string} permission
 * @returns {boolean}
 */
export function declaresPermission (permission) {
  const { permissions = [], optional_permissions: optional = [] } = chrome.runtime.getManifest();

  return permissions.includes(permission) || optional.includes(permission);
}

/**
 * Tell whether this browser can frame the panel inside a web page; Safari crashes the page process when it does.
 * @returns {boolean}
 */
export function hostsOverlay () {
  return !chrome.runtime.getURL('').startsWith('safari-web-extension:');
}
