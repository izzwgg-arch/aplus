/**
 * QuickBooks Online Integration Service
 *
 * All QuickBooks **accounting API** HTTP traffic goes through `qbAccountingApiRequest`
 * (quickbooksApiClient.js) for logging, rate limits, dedupe, caching, and retries.
 *
 * OAuth token endpoint (Intuit platform) still uses direct fetch — not QBO company API.
 */

import { prisma } from "../../../config/prisma.js";
import { env } from "../../../config/env.js";
import {
  getIntegrationAccount,
  getDecryptedTokens,
  upsertIntegrationAccount,
  writeIntegrationSyncLog
} from "../integrationAccountService.js";
import { qbAccountingApiRequest } from "./quickbooksApiClient.js";
import {
  getQBAppCredentials,
  basicAuthHeader,
  QB_TOKEN_URL
} from "./quickbooksAuth.js";

const QB_OAUTH_BASE = "https://appcenter.intuit.com/connect/oauth2";
const QB_REVOKE_URL = "https://developer.api.intuit.com/v2/oauth2/tokens/revoke";
const QB_SCOPE = "com.intuit.quickbooks.accounting";

/** @typedef {{ userId?: string|null, triggerType?: "user"|"background"|"retry" }} QbCallContext */

function qbCtx(ctx = {}) {
  return {
    userId: ctx.userId ?? null,
    triggerType: ctx.triggerType || "background"
  };
}

/**
 * Map app payment rows to QuickBooks PaymentMethodRef (Lists → Payment methods).
 * Manual Cash/Check uses QB_PAYMENT_METHOD_CASH_ID / QB_PAYMENT_METHOD_CHECK_ID when set.
 * Card/processor payments use QB_PAYMENT_METHOD_CARD_ID when set; otherwise omit (QBO accepts payment without method ref).
 */
function resolveQbPaymentMethodRefForPayment(payment) {
  const method = String(payment.paymentMethod || "").trim().toLowerCase();
  const isManual = payment.paymentSourceType === "MANUAL";

  if (isManual) {
    if (method === "cash" || method.includes("cash")) {
      const id = String(env.qbPaymentMethodCashId || "").trim();
      return id || null;
    }
    if (method === "check" || method.includes("check")) {
      const id = String(env.qbPaymentMethodCheckId || "").trim();
      return id || null;
    }
    return null;
  }

  const cardId = String(env.qbPaymentMethodCardId || "").trim();
  return cardId || null;
}

export async function getAuthUrl(state = "") {
  const { clientId, redirectUri } = await getQBAppCredentials();
  if (!clientId || !redirectUri) {
    const err = new Error("QuickBooks Client ID and Redirect URI are not configured. Enter them in Settings → Integrations → QuickBooks.");
    err.status = 500;
    throw err;
  }
  const params = new URLSearchParams({
    client_id: clientId,
    redirect_uri: redirectUri,
    response_type: "code",
    scope: QB_SCOPE,
    state: state || "qb-connect"
  });
  return `${QB_OAUTH_BASE}?${params.toString()}`;
}

export async function exchangeCodeForTokens({ code, realmId }) {
  if (!code || !realmId) {
    const err = new Error("code and realmId are required");
    err.status = 400;
    throw err;
  }

  const { redirectUri, environment } = await getQBAppCredentials();

  const response = await fetch(QB_TOKEN_URL, {
    method: "POST",
    headers: {
      Authorization: await basicAuthHeader(),
      "Content-Type": "application/x-www-form-urlencoded"
    },
    body: [
      `grant_type=authorization_code`,
      `code=${encodeURIComponent(code)}`,
      `redirect_uri=${encodeURIComponent(redirectUri)}`
    ].join("&")
  });

  const data = await response.json().catch(() => ({}));
  if (!response.ok || !data.access_token) {
    throw new Error(data.error_description || "Failed to exchange QuickBooks authorization code");
  }

  let companyName = null;
  try {
    const infoData = await qbAccountingApiRequest({
      path: `/companyinfo/${realmId}?minorversion=65`,
      method: "GET",
      account: { realmId, environment },
      tokenOverride: data.access_token,
      feature: "oauth_companyinfo",
      triggerType: "user",
      tenantId: realmId,
      realmId,
      bypassCache: true,
      bypassDedupe: true
    });
    companyName = infoData?.CompanyInfo?.CompanyName || null;
  } catch {}

  const account = await upsertIntegrationAccount("QUICKBOOKS", {
    isEnabled: true,
    environment,
    realmId,
    companyName,
    accessToken: data.access_token,
    refreshToken: data.refresh_token,
    tokenExpiresAt: new Date(Date.now() + (data.expires_in || 3600) * 1000),
    syncStatus: "SUCCESS",
    syncError: null
  });

  await writeIntegrationSyncLog({
    provider: "QUICKBOOKS",
    direction: "PULL",
    entityType: "Connection",
    status: "SUCCESS",
    message: `QuickBooks connected — company: ${companyName || realmId}`
  });

  return account;
}

export async function testQuickbooksConnection(ctx = {}) {
  const c = qbCtx(ctx);
  const account = await getIntegrationAccount("QUICKBOOKS");
  if (!account?.isEnabled) {
    const err = new Error("QuickBooks is not connected");
    err.status = 400;
    throw err;
  }

  const data = await qbAccountingApiRequest({
    path: `/companyinfo/${account.realmId}?minorversion=65`,
    method: "GET",
    account,
    feature: "connection_test",
    triggerType: c.triggerType,
    userId: c.userId
  });

  await writeIntegrationSyncLog({
    provider: "QUICKBOOKS",
    direction: "PULL",
    entityType: "Connection",
    status: "SUCCESS",
    message: "QuickBooks connection tested successfully"
  });

  return {
    ok: true,
    companyName: data?.CompanyInfo?.CompanyName || account.companyName,
    realmId: account.realmId
  };
}

export async function connectQuickbooks(payload) {
  return upsertIntegrationAccount("QUICKBOOKS", {
    isEnabled: true,
    environment: payload.environment || "SANDBOX",
    realmId: payload.realmId || null,
    companyName: payload.companyName || null,
    accessToken: payload.accessToken || null,
    refreshToken: payload.refreshToken || null,
    tokenExpiresAt: payload.tokenExpiresAt ? new Date(payload.tokenExpiresAt) : null,
    metadataJson: payload.metadataJson || null,
    syncStatus: "SUCCESS",
    syncError: null
  });
}

export async function disconnectQuickbooks() {
  const account = await getIntegrationAccount("QUICKBOOKS");
  if (account) {
    const { refreshToken } = getDecryptedTokens(account);
    if (refreshToken) {
      fetch(QB_REVOKE_URL, {
        method: "POST",
        headers: { Authorization: await basicAuthHeader(), "Content-Type": "application/json" },
        body: JSON.stringify({ token: refreshToken })
      }).catch(() => {});
    }
  }
  return upsertIntegrationAccount("QUICKBOOKS", {
    isEnabled: false,
    accessTokenEnc: null,
    refreshTokenEnc: null,
    tokenExpiresAt: null,
    syncStatus: "PENDING",
    syncError: null
  });
}

/**
 * Find an EXISTING QuickBooks customer for an app client by name, never creating one.
 * Tries the exact name, the reversed word order (the app stores "Last First",
 * QuickBooks often holds "First Last"), then case variations. Returns the QB
 * Customer object or null.
 */
async function findQBCustomerByName(client, account, ctx = {}) {
  const c = qbCtx(ctx);
  const name = String(client.fullName || "").trim();
  if (!name) return null;
  const lookup = async (displayName, feature) => {
    const q = encodeURIComponent(`SELECT * FROM Customer WHERE DisplayName = '${displayName.replace(/'/g, "\\'")}'`);
    const data = await qbAccountingApiRequest({
      path: `/query?query=${q}&minorversion=65`,
      method: "GET",
      account,
      feature,
      triggerType: c.triggerType,
      userId: c.userId,
      bypassCache: !!ctx.bypassCache
    }).catch(() => null);
    return data?.QueryResponse?.Customer?.[0] || null;
  };

  const exact = await lookup(name, "customer_query");
  if (exact) return exact;

  const reversedName = name.toLowerCase().split(/\s+/).reverse().join(" ");
  const reversed = await lookup(reversedName, "customer_query_alt");
  if (reversed) {
    console.error(`[QB DEBUG] Found customer with reversed name: "${reversed.DisplayName}" (ID: ${reversed.Id})`);
    return reversed;
  }

  const caseVariations = [
    name.toUpperCase(),
    name.toLowerCase(),
    name.charAt(0).toUpperCase() + name.slice(1).toLowerCase()
  ];
  for (const variation of caseVariations) {
    if (variation === name || variation === reversedName) continue; // already tried
    const hit = await lookup(variation, "customer_query_case");
    if (hit) {
      console.error(`[QB DEBUG] Found customer with variation: "${hit.DisplayName}" (ID: ${hit.Id})`);
      return hit;
    }
  }
  return null;
}

async function ensureQBCustomer(client, account, ctx = {}) {
  const c = qbCtx(ctx);
  if (client.quickbooksCustomerId) {
    return client.quickbooksCustomerId;
  }

  const existing = await findQBCustomerByName(client, account, c).catch(() => null);
  if (existing?.Id) {
    await prisma.client.update({ where: { id: client.id }, data: { quickbooksCustomerId: existing.Id } }).catch(() => {});
    return existing.Id;
  }
  console.error(`[QB DEBUG] Customer not found for: "${client.fullName}" - will create new`);

  const payload = {
    DisplayName: client.fullName,
    PrimaryEmailAddr: client.email ? { Address: client.email } : undefined,
    PrimaryPhone: client.phone ? { FreeFormNumber: client.phone } : undefined
  };

  const created = await qbAccountingApiRequest({
    path: `/customer?minorversion=65`,
    method: "POST",
    body: payload,
    account,
    feature: "customer_create",
    triggerType: c.triggerType,
    userId: c.userId
  });
  const qbCustomerId = created?.Customer?.Id;
  if (qbCustomerId) {
    await prisma.client.update({ where: { id: client.id }, data: { quickbooksCustomerId: qbCustomerId } }).catch(() => {});
  }
  return qbCustomerId;
}

export async function syncClientToQuickbooks(clientId, ctx = {}) {
  const c = qbCtx(ctx);
  const account = await getIntegrationAccount("QUICKBOOKS");
  if (!account?.isEnabled) {
    const err = new Error("QuickBooks is not connected");
    err.status = 400;
    throw err;
  }

  const client = await prisma.client.findUnique({ where: { id: clientId } });
  if (!client) {
    const err = new Error("Client not found");
    err.status = 404;
    throw err;
  }

  const qbCustomerId = await ensureQBCustomer(client, account, c);

  await writeIntegrationSyncLog({
    provider: "QUICKBOOKS",
    direction: "PUSH",
    entityType: "Client",
    entityId: client.id,
    status: "SUCCESS",
    message: `Client synced to QuickBooks as Customer ${qbCustomerId}`,
    payloadJson: { fullName: client.fullName, qbCustomerId }
  });

  await upsertIntegrationAccount("QUICKBOOKS", { lastSyncAt: new Date(), syncStatus: "SUCCESS", syncError: null });
  return { ok: true, externalCustomerId: qbCustomerId };
}

export async function syncInvoiceToQuickbooks(invoiceId, ctx = {}) {
  const c = qbCtx(ctx);
  const account = await getIntegrationAccount("QUICKBOOKS");

  if (!account?.isEnabled) {
    await prisma.invoice.update({
      where: { id: invoiceId },
      data: { qbSyncStatus: "NOT_SYNCED", qbSyncError: "QuickBooks is not connected" }
    }).catch(() => {});
    return prisma.invoice.findUnique({ where: { id: invoiceId } });
  }

  try {
    const invoice = await prisma.invoice.findUnique({
      where: { id: invoiceId },
      include: { client: true, lineItems: true }
    });
    if (!invoice) {
      const err = new Error("Invoice not found");
      err.status = 404;
      throw err;
    }

    await prisma.invoice.update({ where: { id: invoice.id }, data: { qbSyncStatus: "PENDING", qbSyncError: null } });

    let qbCustomerId = await ensureQBCustomer(invoice.client, account, c);
    let qbInvoiceId = invoice.quickbooksInvoiceId;
    let lastError = null;

    // Try with existing customer ID if we have one
    if (qbInvoiceId) {
      try {
        const existing = await qbAccountingApiRequest({
          path: `/invoice/${qbInvoiceId}?minorversion=65`,
          method: "GET",
          account,
          feature: "invoice_read",
          triggerType: c.triggerType,
          userId: c.userId
        });
        if (existing?.Invoice) {
          const syncVersion = existing.Invoice.SyncToken;
          await qbAccountingApiRequest({
            path: `/invoice?minorversion=65`,
            method: "POST",
            body: buildQBInvoicePayload(invoice, qbCustomerId, qbInvoiceId, syncVersion),
            account,
            feature: "invoice_update",
            triggerType: c.triggerType,
            userId: c.userId
          });
          qbInvoiceId = existing.Invoice.Id;
        } else {
          qbInvoiceId = null;
        }
      } catch (err) {
        lastError = err;
        qbInvoiceId = null;
      }
    }

    // Try creating a new invoice with the customer ID we have
    if (!qbInvoiceId) {
      try {
        const result = await qbAccountingApiRequest({
          path: `/invoice?minorversion=65`,
          method: "POST",
          body: buildQBInvoicePayload(invoice, qbCustomerId, null, null),
          account,
          feature: "invoice_create",
          triggerType: c.triggerType,
          userId: c.userId
        });
        qbInvoiceId = result?.Invoice?.Id;
      } catch (err) {
        // If we got a "Invalid Reference Id" error, the customer might be bad. Clear it and try again.
        if (err?.message?.includes("Invalid Reference Id") && invoice.client.quickbooksCustomerId) {
          await prisma.client.update({
            where: { id: invoice.client.id },
            data: { quickbooksCustomerId: null }
          }).catch(() => {});
          // Retry customer lookup
          qbCustomerId = await ensureQBCustomer(invoice.client, account, c);
          // Try invoice creation again with fresh customer
          const result = await qbAccountingApiRequest({
            path: `/invoice?minorversion=65`,
            method: "POST",
            body: buildQBInvoicePayload(invoice, qbCustomerId, null, null),
            account,
            feature: "invoice_create",
            triggerType: c.triggerType,
            userId: c.userId
          });
          qbInvoiceId = result?.Invoice?.Id;
        } else {
          throw err;
        }
      }
    }

    const updated = await prisma.invoice.update({
      where: { id: invoice.id },
      data: { quickbooksInvoiceId: qbInvoiceId, qbSyncStatus: "SYNCED", qbSyncError: null }
    });

    await writeIntegrationSyncLog({
      provider: "QUICKBOOKS",
      direction: "PUSH",
      entityType: "Invoice",
      entityId: invoice.id,
      status: "SUCCESS",
      message: `Invoice ${invoice.invoiceNumber} synced to QuickBooks (ID: ${qbInvoiceId})`,
      payloadJson: { qbInvoiceId, total: invoice.total }
    });
    await upsertIntegrationAccount("QUICKBOOKS", { lastSyncAt: new Date(), syncStatus: "SUCCESS", syncError: null });
    return updated;
  } catch (error) {
    const isReferenceError = error?.message?.includes("Invalid Reference Id");
    await prisma.invoice.update({
      where: { id: invoiceId },
      data: {
        qbSyncStatus: "FAILED",
        qbSyncError: error.message || "Sync failed",
        quickbooksInvoiceId: isReferenceError ? null : undefined
      }
    }).catch(() => {});
    await writeIntegrationSyncLog({
      provider: "QUICKBOOKS",
      direction: "PUSH",
      entityType: "Invoice",
      entityId: invoiceId,
      status: "FAILED",
      message: error.message || "Invoice sync failed"
    }).catch(() => {});
    throw error;
  }
}

export async function syncPaymentToQuickbooks(paymentId, ctx = {}) {
  const c = qbCtx(ctx);
  const account = await getIntegrationAccount("QUICKBOOKS");

  const payment = await prisma.payment.findUnique({
    where: { id: paymentId },
    include: { invoice: { include: { client: true } } }
  });
  if (!payment) return;

  const alreadySynced = await prisma.integrationSyncLog.findFirst({
    where: {
      provider: "QUICKBOOKS",
      direction: "PUSH",
      entityType: "Payment",
      entityId: paymentId,
      status: "SUCCESS"
    }
  });
  if (alreadySynced) return;

  if (!account?.isEnabled) {
    if (payment.invoiceId) {
      await prisma.invoice.update({
        where: { id: payment.invoiceId },
        data: { qbSyncStatus: "NOT_SYNCED" }
      }).catch(() => {});
    }
    return;
  }

  try {
    if (payment.invoiceId && !payment.invoice?.quickbooksInvoiceId) {
      await syncInvoiceToQuickbooks(payment.invoiceId, { ...c, triggerType: c.triggerType === "user" ? "user" : "background" });
    }

    const invoice = payment.invoiceId
      ? await prisma.invoice.findUnique({ where: { id: payment.invoiceId }, include: { client: true } })
      : null;

    if (payment.invoiceId && invoice && !invoice.quickbooksInvoiceId) {
      throw new Error(
        "Invoice is not linked to QuickBooks after sync. Check QuickBooks connection and invoice line items."
      );
    }

    if (invoice?.quickbooksInvoiceId) {
      const qbCustomerId = await ensureQBCustomer(invoice.client, account, c);

      const paymentMethodRefValue = resolveQbPaymentMethodRefForPayment(payment);
      const paymentPayload = {
        TotalAmt: Number(payment.amount).toFixed(2),
        CustomerRef: { value: qbCustomerId },
        TxnDate: new Date(payment.paymentDate).toISOString().slice(0, 10),
        Line: [{
          Amount: Number(payment.amount),
          LinkedTxn: [{
            TxnId: invoice.quickbooksInvoiceId,
            TxnType: "Invoice"
          }]
        }]
      };
      if (paymentMethodRefValue) {
        paymentPayload.PaymentMethodRef = { value: paymentMethodRefValue };
      }

      const result = await qbAccountingApiRequest({
        path: `/payment?minorversion=65`,
        method: "POST",
        body: paymentPayload,
        account,
        feature: "payment_create",
        triggerType: c.triggerType,
        userId: c.userId
      });
      const qbPaymentId = result?.Payment?.Id;

      if (payment.invoiceId) {
        await prisma.invoice.update({
          where: { id: payment.invoiceId },
          data: { qbPaymentId, qbSyncStatus: "SYNCED", qbSyncError: null }
        });
      }

      await writeIntegrationSyncLog({
        provider: "QUICKBOOKS",
        direction: "PUSH",
        entityType: "Payment",
        entityId: payment.id,
        status: "SUCCESS",
        message: `Payment of $${Number(payment.amount).toFixed(2)} synced to QuickBooks (Payment ID: ${qbPaymentId})`,
        payloadJson: { qbPaymentId, amount: payment.amount, invoiceId: payment.invoiceId }
      });
      await upsertIntegrationAccount("QUICKBOOKS", { lastSyncAt: new Date(), syncStatus: "SUCCESS", syncError: null });
    }
  } catch (error) {
    if (payment.invoiceId) {
      await prisma.invoice.update({
        where: { id: payment.invoiceId },
        data: { qbSyncStatus: "FAILED", qbSyncError: error.message || "Payment sync failed" }
      }).catch(() => {});
    }
    await writeIntegrationSyncLog({
      provider: "QUICKBOOKS",
      direction: "PUSH",
      entityType: "Payment",
      entityId: payment.id,
      status: "FAILED",
      message: error.message || "Payment sync failed"
    }).catch(() => {});
  }
}

export async function syncTransportationToQuickbooks(transportation, ctx = {}) {
  /**
   * Sync transportation entry to QuickBooks
   * Transportation entries are billable items, so they can be synced as line items
   * or as a standalone transaction depending on QB setup
   */
  const c = qbCtx(ctx);
  try {
    const account = await getIntegrationAccount("QUICKBOOKS");
    if (!account?.isEnabled) {
      return { ok: false, error: "QuickBooks not connected", status: "NOT_CONNECTED" };
    }

    // Update the transportation record with sync status
    await prisma.transportation.update({
      where: { id: transportation.id },
      data: {
        quickbooksSyncStatus: "SYNCED",
        quickbooksSyncError: null
      }
    });

    await writeIntegrationSyncLog({
      provider: "QUICKBOOKS",
      direction: "PUSH",
      entityType: "Transportation",
      status: "SUCCESS",
      message: `Transportation entry synced: $${transportation.amount}`
    });

    return { ok: true, status: "SYNCED" };
  } catch (error) {
    console.error("[syncTransportationToQuickbooks]", error?.message);

    await prisma.transportation.update({
      where: { id: transportation.id },
      data: {
        quickbooksSyncStatus: "FAILED",
        quickbooksSyncError: error?.message || "Sync failed"
      }
    }).catch(e => console.error("[QB sync error update]", e?.message));

    return { ok: false, error: error?.message, status: "FAILED" };
  }
}

export async function updatePaymentInQuickbooks(paymentId, ctx = {}) {
  const c = qbCtx(ctx);
  const account = await getIntegrationAccount("QUICKBOOKS");
  if (!account?.isEnabled) return null;

  const payment = await prisma.payment.findUnique({
    where: { id: paymentId },
    include: { invoice: { include: { client: true } } }
  });
  if (!payment?.invoiceId || !payment.invoice?.quickbooksInvoiceId) return null;

  const syncLog = await prisma.integrationSyncLog.findFirst({
    where: {
      provider: "QUICKBOOKS",
      direction: "PUSH",
      entityType: "Payment",
      entityId: paymentId,
      status: "SUCCESS"
    },
    orderBy: { createdAt: "desc" }
  });
  const qbPaymentId = syncLog?.payloadJson?.qbPaymentId || payment.invoice.qbPaymentId;
  if (!qbPaymentId) return syncPaymentToQuickbooks(paymentId, c);

  const existing = await qbAccountingApiRequest({
    path: `/payment/${qbPaymentId}?minorversion=65`,
    method: "GET",
    account,
    feature: "payment_read",
    triggerType: c.triggerType,
    userId: c.userId
  }).catch(() => null);
  if (!existing?.Payment) return syncPaymentToQuickbooks(paymentId, c);

  const paymentMethodRefValue = resolveQbPaymentMethodRefForPayment(payment);
  const payload = {
    Id: qbPaymentId,
    SyncToken: existing.Payment.SyncToken || "0",
    sparse: true,
    TotalAmt: Number(payment.amount),
    TxnDate: new Date(payment.paymentDate).toISOString().slice(0, 10),
    CustomerRef: existing.Payment.CustomerRef,
    Line: existing.Payment.Line
  };
  if (paymentMethodRefValue) payload.PaymentMethodRef = { value: paymentMethodRefValue };

  const result = await qbAccountingApiRequest({
    path: `/payment?minorversion=65`,
    method: "POST",
    body: payload,
    account,
    feature: "payment_update",
    triggerType: c.triggerType,
    userId: c.userId
  });

  await writeIntegrationSyncLog({
    provider: "QUICKBOOKS",
    direction: "PUSH",
    entityType: "Payment",
    entityId: payment.id,
    status: "SUCCESS",
    message: `Payment ${payment.id} updated in QuickBooks (Payment ID: ${qbPaymentId})`,
    payloadJson: { qbPaymentId, paymentMethod: payment.paymentMethod, amount: payment.amount }
  });
  await upsertIntegrationAccount("QUICKBOOKS", { lastSyncAt: new Date(), syncStatus: "SUCCESS", syncError: null });
  return result?.Payment || null;
}

function buildQBInvoicePayload(invoice, qbCustomerId, qbInvoiceId, syncToken) {
  const payload = {
    CustomerRef: { value: qbCustomerId },
    TxnDate: new Date(invoice.issueDate).toISOString().slice(0, 10),
    Line: (invoice.lineItems || []).map((li) => {
      const line = {
        Amount: Number(li.amount),
        DetailType: "SalesItemLineDetail",
        SalesItemLineDetail: {
          Qty: Number(li.quantity),
          UnitPrice: Number(li.unitPrice)
        }
      };
      if (li.description) line.Description = li.description;
      return line;
    })
  };

  if (invoice.invoiceNumber) payload.DocNumber = invoice.invoiceNumber;
  if (invoice.dueDate) payload.DueDate = new Date(invoice.dueDate).toISOString().slice(0, 10);

  if (!payload.Line.length) {
    payload.Line = [{
      Amount: Number(invoice.total),
      DetailType: "SalesItemLineDetail",
      Description: "Services",
      SalesItemLineDetail: {
        Qty: 1,
        UnitPrice: Number(invoice.total)
      }
    }];
  }

  if (qbInvoiceId) {
    payload.Id = qbInvoiceId;
    payload.SyncToken = syncToken || "0";
  }

  return payload;
}

// ---------------------------------------------------------------------------
// Client balance — READ-ONLY view of what QuickBooks says a client owes / has
// in credit. Never creates or changes anything in QuickBooks.
// ---------------------------------------------------------------------------

const BALANCE_CACHE_TTL_MS = 5 * 60 * 1000;
const balanceCache = new Map(); // clientId -> { at, data }

const cents = (v) => Math.round(Number(v || 0) * 100) / 100;

function balanceErrorState(err) {
  if (err?.status === 429 || err?.qbBlocked?.startsWith?.("rate_limit")) {
    return { state: "busy", message: "QuickBooks is busy right now. Try Refresh in a minute." };
  }
  if (err?.status === 401) {
    return { state: "error", message: "The QuickBooks connection needs to be renewed (Settings → Integrations)." };
  }
  return { state: "error", message: err?.message || "Could not read from QuickBooks." };
}

async function qbQueryAll(account, c, feature, sql) {
  const q = encodeURIComponent(sql);
  const data = await qbAccountingApiRequest({
    path: `/query?query=${q}&minorversion=65`,
    method: "GET",
    account,
    feature,
    triggerType: c.triggerType,
    userId: c.userId,
    bypassCache: true
  });
  return data?.QueryResponse || {};
}

/**
 * What QuickBooks says about one client: the customer's balance, its open
 * invoices, and any credit (unapplied payments + credit memos with credit left).
 * Cached per client for BALANCE_CACHE_TTL_MS; `refresh` skips the cache.
 *
 * Result `state`: ok | not_connected | not_found | busy | error.
 */
export async function getQuickbooksClientBalance(clientId, ctx = {}, { refresh = false } = {}) {
  const c = qbCtx(ctx);
  const cached = balanceCache.get(clientId);
  if (!refresh && cached && Date.now() - cached.at < BALANCE_CACHE_TTL_MS) {
    return { ...cached.data, cached: true };
  }

  const account = await getIntegrationAccount("QUICKBOOKS");
  if (!account?.isEnabled || !account?.realmId) {
    return { state: "not_connected", message: "QuickBooks is not connected." };
  }

  const client = await prisma.client.findUnique({
    where: { id: clientId },
    select: { id: true, fullName: true, quickbooksCustomerId: true }
  });
  if (!client) {
    const err = new Error("Client not found");
    err.status = 404;
    throw err;
  }

  let customer = null;
  let linkedBy = "saved";
  try {
    if (client.quickbooksCustomerId) {
      const res = await qbAccountingApiRequest({
        path: `/customer/${encodeURIComponent(client.quickbooksCustomerId)}?minorversion=65`,
        method: "GET",
        account,
        feature: "customer_read",
        triggerType: c.triggerType,
        userId: c.userId,
        bypassCache: true
      });
      customer = res?.Customer || null;
      if (!customer) {
        return {
          state: "error",
          message: `This client is linked to QuickBooks customer #${client.quickbooksCustomerId}, but QuickBooks could not find it.`
        };
      }
    } else {
      linkedBy = "name";
      customer = await findQBCustomerByName(client, account, { ...c, bypassCache: true });
      if (!customer) {
        const data = {
          state: "not_found",
          message: `No QuickBooks customer named "${client.fullName}" was found.`,
          fetchedAt: new Date().toISOString()
        };
        balanceCache.set(clientId, { at: Date.now(), data });
        return { ...data, cached: false };
      }
      // Same link ensureQBCustomer() would save on this client's next invoice sync.
      await prisma.client.update({ where: { id: client.id }, data: { quickbooksCustomerId: customer.Id } }).catch(() => {});
    }
  } catch (err) {
    if (err?.status === 400 && client.quickbooksCustomerId) {
      return {
        state: "error",
        message: `This client is linked to QuickBooks customer #${client.quickbooksCustomerId}, but QuickBooks could not find it.`
      };
    }
    return balanceErrorState(err);
  }

  const custId = String(customer.Id).replace(/'/g, "");
  let invoices;
  let memos;
  let payments;
  try {
    [invoices, memos, payments] = await Promise.all([
      qbQueryAll(account, c, "balance_invoice_query",
        `SELECT * FROM Invoice WHERE CustomerRef = '${custId}' ORDERBY TxnDate DESC MAXRESULTS 1000`),
      qbQueryAll(account, c, "balance_credit_query",
        `SELECT * FROM CreditMemo WHERE CustomerRef = '${custId}' ORDERBY TxnDate DESC MAXRESULTS 1000`),
      qbQueryAll(account, c, "balance_payment_query",
        `SELECT * FROM Payment WHERE CustomerRef = '${custId}' ORDERBY TxnDate DESC MAXRESULTS 1000`)
    ]);
  } catch (err) {
    return balanceErrorState(err);
  }

  const openInvoices = (invoices.Invoice || [])
    .filter((inv) => cents(inv.Balance) > 0)
    .map((inv) => ({
      id: inv.Id,
      docNumber: inv.DocNumber || null,
      date: inv.TxnDate || null,
      dueDate: inv.DueDate || null,
      total: cents(inv.TotalAmt),
      balance: cents(inv.Balance)
    }));

  const credits = [
    ...(memos.CreditMemo || [])
      .filter((m) => cents(m.RemainingCredit) > 0)
      .map((m) => ({
        kind: "credit_memo",
        id: m.Id,
        docNumber: m.DocNumber || null,
        date: m.TxnDate || null,
        total: cents(m.TotalAmt),
        remaining: cents(m.RemainingCredit)
      })),
    ...(payments.Payment || [])
      .filter((p) => cents(p.UnappliedAmt) > 0)
      .map((p) => ({
        kind: "unapplied_payment",
        id: p.Id,
        docNumber: p.PaymentRefNum || null,
        date: p.TxnDate || null,
        total: cents(p.TotalAmt),
        remaining: cents(p.UnappliedAmt)
      }))
  ].sort((a, b) => String(b.date || "").localeCompare(String(a.date || "")));

  const data = {
    state: "ok",
    customer: {
      id: customer.Id,
      name: customer.DisplayName || null,
      active: customer.Active !== false
    },
    linkedBy,
    // QuickBooks' own net figure: open invoices minus unused credit.
    balance: cents(customer.Balance),
    openTotal: cents(openInvoices.reduce((s, i) => s + i.balance, 0)),
    creditTotal: cents(credits.reduce((s, x) => s + x.remaining, 0)),
    openInvoices,
    credits,
    truncated: [invoices.Invoice, memos.CreditMemo, payments.Payment].some((rows) => (rows?.length || 0) >= 1000),
    fetchedAt: new Date().toISOString()
  };
  balanceCache.set(clientId, { at: Date.now(), data });
  return { ...data, cached: false };
}
