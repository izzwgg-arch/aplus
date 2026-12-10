/**
 * Transportation Invoice Service
 * Handles creation and management of invoices for transportation entries.
 */

import { prisma } from "../../config/prisma.js";
import { nextInvoiceNumber, hydrateInvoice } from "./invoiceDomainService.js";
import { logActivity } from "./invoiceActivityService.js";

/**
 * Creates an invoice from a transportation entry.
 * Safe to call multiple times — returns existing invoice if one already exists
 * for this transportation entry (invoiceId is @unique on Transportation).
 */
export async function createInvoiceFromTransportation(transportationId) {
  // Duplicate prevention — transportationId maps to invoiceId which is @unique
  const existing = await prisma.transportation.findUnique({
    where: { id: transportationId },
    include: { invoice: true }
  });

  if (!existing) {
    throw new Error("Transportation entry not found");
  }

  if (existing.invoice) {
    return existing.invoice;
  }

  const transportation = existing;
  const client = await prisma.client.findUnique({
    where: { id: transportation.clientId }
  });

  if (!client) {
    throw new Error("Client not found");
  }

  const description = transportation.description || "Transportation";
  const issueDate = new Date();
  const dueDate = new Date(issueDate.getTime() + 30 * 24 * 60 * 60 * 1000); // net-30

  const invoice = await prisma.invoice.create({
    data: {
      clientId: transportation.clientId,
      invoiceNumber: await nextInvoiceNumber(),
      issueDate,
      dueDate,
      status: "OPEN",
      subtotal: transportation.amount,
      tax: 0,
      discount: 0,
      total: transportation.amount,
      balanceDue: transportation.amount,
      qbSyncStatus: "NOT_SYNCED",
      lineItems: {
        create: [
          {
            description: `${description} — ${new Date(transportation.serviceDate).toLocaleDateString()}`,
            quantity: 1,
            unitPrice: transportation.amount,
            amount: transportation.amount,
            serviceDate: transportation.serviceDate
          }
        ]
      }
    }
  });

  // Link the invoice to the transportation entry
  await prisma.transportation.update({
    where: { id: transportationId },
    data: { invoiceId: invoice.id }
  });

  // Log creation activity (non-blocking)
  logActivity({
    invoiceId: invoice.id,
    type: "CREATED",
    message: `Invoice ${invoice.invoiceNumber} auto-created from transportation entry`,
    metadata: {
      transportationId,
      description,
      amount: transportation.amount
    }
  }).catch(() => {});

  return hydrateInvoice(invoice.id);
}
