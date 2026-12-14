import { NextResponse } from "next/server";
import { requireSession } from "@/lib/session";
import { requirePermissionResponse, requireClientAccessResponse } from "@/lib/permissions";
import { prisma } from "@/lib/db";
import { auditExport } from "@/lib/auditLogger";
import { clinicDayKey, clinicDayStart, nextDayKey } from "@/lib/clinicTime";
import {
  buildGoalProgressReport,
  GOAL_REPORT_CSV_COLUMNS,
  goalReportCsvRow,
  type GoalReportTarget,
} from "@/lib/goalProgressReport";

// Lightweight CSV report generation (no heavy PDF dependency needed server-side)
function generateCsv(rows: Record<string, unknown>[], columns: string[]): string {
  const header = columns.join(",");
  const lines = rows.map((row) =>
    columns
      .map((col) => {
        const val = row[col] ?? "";
        const str = String(val).replace(/"/g, '""');
        return /[",\n\r]/.test(String(val)) ? `"${str}"` : str;
      })
      .join(",")
  );
  return [header, ...lines].join("\n");
}

export async function GET(req: Request) {
  const user = await requireSession();
  if (!user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const denied = await requirePermissionResponse(user.id, "smartsteps.reports.export");
  if (denied) return denied;

  const { searchParams } = new URL(req.url);
  const format = (searchParams.get("format") ?? "json") as "csv" | "json";
  const type = searchParams.get("type") ?? "progress";
  const clientId = searchParams.get("clientId");
  const start = searchParams.get("start");
  const end = searchParams.get("end");

  if (clientId) {
    const clientDenied = await requireClientAccessResponse(user.id, clientId, "smartsteps.reports.view");
    if (clientDenied) return clientDenied;
  }

  // Dates arrive as "YYYY-MM-DD" clinic days; both ends are inclusive, so the
  // range runs from midnight New York on the start day to midnight after the
  // end day. A bare new Date(end) is midnight UTC, i.e. 7 PM the evening before.
  const isDay = (v: string | null): v is string => !!v && /^\d{4}-\d{2}-\d{2}$/.test(v);
  const startDate = isDay(start) ? clinicDayStart(start) : start ? new Date(start) : new Date(Date.now() - 30 * 86400000);
  const endDate = isDay(end) ? new Date(clinicDayStart(nextDayKey(end)).getTime() - 1) : end ? new Date(end) : new Date();
  if (Number.isNaN(startDate.getTime()) || Number.isNaN(endDate.getTime())) {
    return NextResponse.json({ error: "Invalid date" }, { status: 400 });
  }
  const startLabel = isDay(start) ? start : startDate.toISOString().slice(0, 10);

  try {
    if (type === "progress") {
      if (!clientId) {
        return NextResponse.json({ type, clientId, start: startDate, end: endDate, total: 0, correct: 0, pct: 0, goals: [], totals: null });
      }
      const targets = await prisma.target.findMany({
        where: {
          OR: [
            { parentGoal: { clientId } },
            { subGoal: { parentGoal: { clientId } } },
            { program: { clientId } },
          ],
        },
        select: {
          id: true,
          definition: true,
          phase: true,
          isActive: true,
          dateMastered: true,
          masteryRule: true,
          program: { select: { name: true } },
          parentGoal: { select: { title: true, status: true, program: { select: { name: true } } } },
          subGoal: { select: { parentGoal: { select: { title: true, status: true, program: { select: { name: true } } } } } },
        },
      });
      const trials = await prisma.trial.findMany({
        where: {
          deletedAt: null,
          targetId: { in: targets.map((t) => t.id) },
          session: { clientId, startedAt: { gte: startDate, lte: endDate }, deletedAt: null },
        },
        select: { targetId: true, result: true, sessionId: true, session: { select: { startedAt: true } } },
      });

      const reportTargets: GoalReportTarget[] = targets.map((t) => {
        const skill = t.parentGoal ?? t.subGoal?.parentGoal ?? null;
        return {
          id: t.id,
          definition: t.definition,
          phase: t.phase,
          // A goal under an archived skill area is gone from the program too.
          isActive: t.isActive && skill?.status !== "ARCHIVED",
          dateMastered: t.dateMastered,
          masteryRule: t.masteryRule,
          category: skill?.program?.name ?? t.program?.name ?? null,
          skillArea: skill?.title ?? null,
        };
      });
      const report = buildGoalProgressReport(
        reportTargets,
        trials.map((t) => ({ targetId: t.targetId, result: t.result, sessionId: t.sessionId, sessionStartedAt: t.session.startedAt })),
      );

      await auditExport(user.id, format, clientId);

      if (format === "csv") {
        const cols = [...GOAL_REPORT_CSV_COLUMNS];
        const csv = report.rows.length > 0
          ? generateCsv(report.rows.map(goalReportCsvRow), cols)
          : `${cols.join(",")}\nNo goals for this client`;
        return new Response(csv, {
          headers: {
            "Content-Type": "text/csv",
            "Content-Disposition": `attachment; filename="smart-steps-progress-${startLabel}.csv"`,
          },
        });
      }

      return NextResponse.json({
        type,
        clientId,
        start: startDate,
        end: endDate,
        total: report.totals.trials,
        correct: report.totals.correct,
        pct: report.totals.pct,
        totals: report.totals,
        goals: report.rows,
      });
    }

    if (type === "trials") {
      const trialData = clientId
        ? await prisma.trial.findMany({
            where: {
              deletedAt: null,
              session: {
                clientId,
                startedAt: { gte: startDate, lte: endDate },
                deletedAt: null,
              },
            },
            include: {
              target: { select: { definition: true, phase: true } },
              session: { select: { startedAt: true, client: { select: { name: true } } } },
            },
            orderBy: { createdAt: "desc" },
            take: 20000,
          })
        : [];

      const rows = trialData.map((t) => ({
        date: clinicDayKey(t.session.startedAt),
        client: t.session.client.name,
        target: t.target.definition,
        phase: t.target.phase,
        result: t.result,
        promptLevel: t.promptLevel ?? "",
        latencyMs: t.latencyMs ?? "",
      }));

      await auditExport(user.id, format, clientId);

      if (format === "csv") {
        const csv = rows.length > 0
          ? generateCsv(rows as Record<string, unknown>[], ["date", "client", "target", "phase", "result", "promptLevel", "latencyMs"])
          : "date,client,target,phase,result,promptLevel,latencyMs\nNo data in range,,,,,,";
        return new Response(csv, {
          headers: {
            "Content-Type": "text/csv",
            "Content-Disposition": `attachment; filename="smart-steps-${type}-${startLabel}.csv"`,
          },
        });
      }

      // Summary stats for JSON response
      const total = rows.length;
      const correct = rows.filter((r) => r.result === "CORRECT").length;
      const pct = total > 0 ? Math.round((correct / total) * 100) : 0;
      return NextResponse.json({ type, clientId, start: startDate, end: endDate, total, correct, pct, rows });
    }

    if (type === "behaviors") {
      const behaviors = clientId
        ? await prisma.behaviorEvent.findMany({
            where: { session: { clientId, startedAt: { gte: startDate, lte: endDate }, deletedAt: null } },
            include: { session: { select: { startedAt: true, client: { select: { name: true } } } } },
            orderBy: { createdAt: "desc" },
            take: 200,
          })
        : [];

      const rows = behaviors.map((b) => ({
        date: clinicDayKey(b.session.startedAt),
        client: b.session.client.name,
        type: b.type,
        behavior: b.behavior ?? "",
        antecedent: b.antecedent ?? "",
        consequence: b.consequence ?? "",
        intensity: b.intensity ?? "",
        value: b.value ?? "",
      }));

      await auditExport(user.id, format, clientId);

      if (format === "csv") {
        const csv = rows.length > 0
          ? generateCsv(rows as Record<string, unknown>[], ["date", "client", "type", "behavior", "antecedent", "consequence", "intensity", "value"])
          : "date,client,type,behavior,antecedent,consequence,intensity,value\nNo data,,,,,,, ";
        return new Response(csv, {
          headers: {
            "Content-Type": "text/csv",
            "Content-Disposition": `attachment; filename="smart-steps-behaviors-${startLabel}.csv"`,
          },
        });
      }

      return NextResponse.json({ type, clientId, start: startDate, end: endDate, count: rows.length, rows });
    }

    if (type === "assessments") {
      const assessmentData = clientId
        ? await prisma.clientAssessment.findMany({
            where: {
              clientId,
              startedAt: { gte: startDate, lte: endDate },
            },
            include: {
              template: { select: { name: true, category: true } },
              completedBy: { select: { name: true, email: true } },
              client: { select: { name: true } },
            },
            orderBy: { startedAt: "desc" },
            take: 200,
          })
        : await prisma.clientAssessment.findMany({
            where: { startedAt: { gte: startDate, lte: endDate } },
            include: {
              template: { select: { name: true, category: true } },
              completedBy: { select: { name: true, email: true } },
              client: { select: { name: true } },
            },
            orderBy: { startedAt: "desc" },
            take: 200,
          });

      const rows = assessmentData.map((a) => ({
        date: a.startedAt.toISOString().slice(0, 10),
        client: a.client.name,
        assessment: a.template.name,
        category: a.template.category ?? "",
        status: a.status,
        completedDate: a.completedAt?.toISOString().slice(0, 10) ?? "",
        totalScore: a.totalScore ?? "",
        completedBy: a.completedBy?.name ?? a.completedBy?.email ?? "",
        notes: a.notes ?? "",
      }));

      await auditExport(user.id, format, clientId);

      if (format === "csv") {
        const csv = rows.length > 0
          ? generateCsv(rows as Record<string, unknown>[], ["date", "client", "assessment", "category", "status", "completedDate", "totalScore", "completedBy", "notes"])
          : "date,client,assessment,category,status,completedDate,totalScore,completedBy,notes\nNo data,,,,,,,,";
        return new Response(csv, {
          headers: {
            "Content-Type": "text/csv",
            "Content-Disposition": `attachment; filename="smart-steps-assessments-${startLabel}.csv"`,
          },
        });
      }

      return NextResponse.json({ type, clientId, start: startDate, end: endDate, count: rows.length, rows });
    }

    // Default: summary JSON
    await auditExport(user.id, format, clientId);
    return NextResponse.json({
      message: "Report generated",
      format,
      type,
      clientId,
      start: startDate,
      end: endDate,
      note: "Use format=csv for downloadable files",
    });
  } catch {
    return NextResponse.json({ error: "Report generation failed" }, { status: 500 });
  }
}
