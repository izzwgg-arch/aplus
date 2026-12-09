// The one place the saved login (token + user) is read and written.
//
// Some tablets and private windows block saved site data. The login then has to
// live in memory, or every request goes out without it, is refused, and the
// person is sent back to the sign-in page right after a correct password.

export const SIGNED_OUT_EVENT = "auth:signed-out";

let memoryToken = null;
let storageWorks = true;

export function readToken() {
  if (storageWorks) {
    try {
      return localStorage.getItem("token");
    } catch {
      // Storage is blocked: fall through to the in-memory login.
    }
  }
  return memoryToken;
}

export function readUser() {
  try {
    return JSON.parse(localStorage.getItem("user")) || null;
  } catch {
    return null;
  }
}

export function saveLogin(token, user) {
  memoryToken = token;
  try {
    localStorage.setItem("token", token);
    localStorage.setItem("user", JSON.stringify(user));
    storageWorks = localStorage.getItem("token") === token;
  } catch {
    storageWorks = false;
  }
}

export function clearLogin() {
  memoryToken = null;
  try {
    localStorage.removeItem("token");
    localStorage.removeItem("user");
  } catch {
    // Nothing saved to remove.
  }
}
