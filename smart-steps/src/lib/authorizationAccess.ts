/**
 * Who may see and change insurance authorizations. Shared by the API guard
 * (authorizationApi.ts) and the pages, so the two cannot disagree.
 *
 * - By ROLE: `clients.view.all` views and `clients.edit.all` changes every
 *   child's authorizations (BCBA, Supervisor, Admin; Read Only views).
 * - By PERSON: `User.authorizationsAccess`, the switch on the staff form,
 *   lets one staff member view and change the authorizations of the clients
 *   ASSIGNED to them. permissions.ts turns the switch into
 *   AUTHORIZATIONS_PERSONAL_KEY; it is deliberately not in the role permission
 *   catalog, so it can never be ticked for a whole role.
 */
export const VIEW_PERMISSION = "smartsteps.clients.view.all";
export const EDIT_PERMISSION = "smartsteps.clients.edit.all";
export const AUTHORIZATIONS_PERSONAL_KEY = "smartsteps.authorizations.edit.assigned";

/**
 * Sending authorization requests by email and reading their replies
 * (/authorization-requests). Admins, plus whoever has the
 * `User.authorizationRequestsAccess` switch on the staff form. Like the key
 * above it is not in the role catalog, so no whole role can be given it.
 */
export const AUTH_REQUESTS_KEY = "smartsteps.authorization_requests.use";

export const AUTHORIZATIONS_VIEW_KEYS = [VIEW_PERMISSION, AUTHORIZATIONS_PERSONAL_KEY];
export const AUTHORIZATIONS_EDIT_KEYS = [EDIT_PERMISSION, AUTHORIZATIONS_PERSONAL_KEY];
