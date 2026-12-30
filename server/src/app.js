import express from "express";
import cors from "cors";
import helmet from "helmet";
import rateLimit from "express-rate-limit";
import path from "path";
import { fileURLToPath } from "url";
import { env } from "./config/env.js";
import { prisma } from "./config/prisma.js";
import { errorHandler } from "./middleware/errorHandler.js";
import authRoutes from "./routes/auth.routes.js";
import clientRoutes from "./routes/client.routes.js";
import appointmentRoutes from "./routes/appointment.routes.js";
import reportRoutes from "./routes/report.routes.js";
import invoiceRoutes from "./routes/invoice.routes.js";
import dashboardRoutes from "./routes/dashboard.routes.js";
import waitlistRoutes from "./routes/waitlist.routes.js";
import intakeRoutes from "./routes/intake.routes.js";
import userRoutes from "./routes/user.routes.js";
import settingsRoutes from "./routes/settings.routes.js";
import auditRoutes from "./routes/audit.routes.js";
import paymentRoutes from "./routes/payment.routes.js";
import integrationRoutes from "./routes/integration.routes.js";
import dataTrackingRoutes from "./routes/dataTracking.routes.js";
import assessmentRoutes from "./routes/assessment.routes.js";
import assessmentTemplateRoutes from "./routes/assessmentTemplate.routes.js";
import assessmentReportRoutes from "./routes/assessmentReport.routes.js";
import serviceRoutes from "./routes/service.routes.js";
import providerRoutes from "./routes/provider.routes.js";
import clientFilesRoutes from "./routes/clientFiles.routes.js";
import webhooksRoutes from "./routes/webhooks.routes.js";
import reminderRoutes from "./routes/reminder.routes.js";
import adminRoutes from "./routes/admin.routes.js";
import roleRoutes from "./routes/role.routes.js";
import permissionRoutes from "./routes/permission.routes.js";
import clientErrorRoutes from "./routes/clientErrors.routes.js";
import transportationRoutes from "./routes/transportation.routes.js";
import timesheetReconciliationRoutes from "./routes/timesheetReconciliation.routes.js";

const app = express();
app.set("trust proxy", 1);

app.use(
  helmet({
    // Keep strict headers, but avoid forcing HTTPS until TLS is configured.
    hsts: false,
    contentSecurityPolicy: {
      useDefaults: true,
      directives: {
        "default-src": ["'self'"],
        "script-src": ["'self'", "'unsafe-inline'", "https://cdn.cardknox.com"],
        "frame-src": ["'self'", "https://cdn.cardknox.com"],
        "child-src": ["'self'", "https://cdn.cardknox.com"],
        "connect-src": ["'self'", "https://cdn.cardknox.com"],
        "upgrade-insecure-requests": null
      }
    }
  })
);
app.use(cors({ origin: true, credentials: true }));
app.use(express.json({ limit: "2mb" }));
app.use(express.urlencoded({ extended: true }));
// The whole office reaches us from ONE internet address, so these limits are per
// office, not per person. 500 per 15 min for everything (page files and icon
// included) locked the office out on 2026-12-30. Page files are no longer counted.
const FIFTEEN_MIN = 15 * 60 * 1000;
const tooMany = { error: "Too many requests from this location. Please wait a few minutes and try again." };
// Sign-in / password: only FAILED attempts count, so guessing a password stays slow.
const signInLimiter = rateLimit({ windowMs: FIFTEEN_MIN, max: 30, skipSuccessfulRequests: true, message: tooMany });
app.use(["/api/auth/login", "/api/auth/reset-password", "/api/auth/invite/accept", "/api/auth/change-password"], signInLimiter);
// Reset emails: every request counts, so nobody's inbox can be flooded.
app.use("/api/auth/forgot-password", rateLimit({ windowMs: FIFTEEN_MIN, max: 20, message: tooMany }));
app.use("/api", rateLimit({ windowMs: FIFTEEN_MIN, max: 6000, standardHeaders: true, legacyHeaders: false, message: tooMany }));

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
// Serve uploaded files from the same directory multer writes to (resolved from CWD/env).
// Using env.uploadDir keeps storage + serving consistent — no path mismatch.
app.use("/uploads", express.static(path.resolve(env.uploadDir)));
const clientDist = path.resolve(__dirname, "../../client/dist");

app.get("/api/health", (_req, res) => res.json({ ok: true }));
app.get("/api/health/db", async (_req, res) => {
  try {
    await prisma.$queryRaw`SELECT 1`;
    return res.json({ ok: true, db: "up" });
  } catch {
    return res.status(503).json({ ok: false, db: "down" });
  }
});

app.use("/api/auth", authRoutes);
app.use("/api/clients", clientRoutes);
app.use("/api/appointments", appointmentRoutes);
app.use("/api/reports", reportRoutes);
app.use("/api/invoices", invoiceRoutes);
app.use("/api/dashboard", dashboardRoutes);
app.use("/api/waitlist", waitlistRoutes);
app.use("/api/intake", intakeRoutes);
app.use("/api/users", userRoutes);
app.use("/api/settings", settingsRoutes);
app.use("/api/audit-logs", auditRoutes);
app.use("/api/payments", paymentRoutes);
app.use("/api/integrations", integrationRoutes);
app.use("/api/data-tracking", dataTrackingRoutes);
app.use("/api/assessments", assessmentRoutes);
app.use("/api/assessment-templates", assessmentTemplateRoutes);
app.use("/api/assessment-reports", assessmentReportRoutes);
app.use("/api/services", serviceRoutes);
app.use("/api/providers", providerRoutes);
app.use("/api/clients/:clientId/files", clientFilesRoutes);
app.use("/api/reminders", reminderRoutes);
app.use("/api/webhooks", webhooksRoutes);
app.use("/api/admin", adminRoutes);
app.use("/api/roles", roleRoutes);
app.use("/api/permissions", permissionRoutes);
app.use("/api/client-errors", clientErrorRoutes);
app.use("/api/transportation", transportationRoutes);
app.use("/api/timesheet-reconciliation", timesheetReconciliationRoutes);

if (process.env.NODE_ENV === "production") {
  // Hashed assets (JS/CSS chunks) can be cached forever — their filenames change on every build.
  // index.html must NEVER be cached — it's the entry point that references the current chunk names.
  app.use("/assets", express.static(path.join(clientDist, "assets"), { maxAge: "1y", immutable: true }));
  app.use(express.static(clientDist, { maxAge: 0, etag: false }));
  app.get(/^\/(?!api).*/, (_req, res) => {
    res.setHeader("Cache-Control", "no-cache, no-store, must-revalidate");
    res.setHeader("Pragma", "no-cache");
    res.setHeader("Expires", "0");
    res.sendFile(path.join(clientDist, "index.html"));
  });
}

app.use(errorHandler);

export default app;
