// Remembers small view details (scroll position, last search) for this tab.
// Where the browser blocks saved site data it forgets them instead of crashing
// the page.

export function rememberView(key, value) {
  try {
    sessionStorage.setItem(key, value);
  } catch {
    // Blocked: nothing to remember.
  }
}

export function recallView(key) {
  try {
    return sessionStorage.getItem(key);
  } catch {
    return null;
  }
}
