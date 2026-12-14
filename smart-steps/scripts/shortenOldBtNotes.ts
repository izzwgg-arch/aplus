/**
 * One-time clean-up of generated BT session notes (2026-12-14).
 *
 *  1. Notes in the OLD long layout (SESSION SUMMARY / GOALS ADDRESSED /
 *     PROGRESS / BEHAVIORAL OBSERVATIONS, written Aug – Oct 22 2026) are
 *     rewritten in the short layout. The facts are read back out of the note's
 *     OWN text (parseLegacyBtNote), never from today's database, so no number
 *     changes. A note whose text is not exactly what the generator wrote (i.e.
 *     somebody edited it) is left alone.
 *  2. Recommendations and Next Session Focus are cleared on every BT note
 *     where EVERY line is one the generator wrote. Anything a person typed
 *     keeps the whole field.
 *
 * Dry run by default. --apply writes, after saving every before-value to the
 * --backup file (default /root/bt-notes-before-<time>.json).
 *
 *   cd /var/www/aplus2/smart-steps && npx tsx scripts/shortenOldBtNotes.ts [--apply]
 */
import { config } from "dotenv";
import { writeFileSync } from "node:fs";
import { PrismaClient } from "@prisma/client";
import { parseLegacyBtNote, renderBtNoteContent, isGeneratedRecOrNextText } from "../src/lib/btNoteContent";
import { voiceSeed } from "../src/lib/btNoteVoice";

config({ path: ".env.local" });
const apply = process.argv.includes("--apply");
const bi = process.argv.indexOf("--backup");
const backupPath = bi > 0 ? process.argv[bi + 1] : `/root/bt-notes-before-${Date.now()}.json`;

const prisma = new PrismaClient();

async function main() {
  const notes = await prisma.note.findMany({
    where:  { type: "BT_SESSION" },
    select: { id: true, sessionId: true, content: true, recommendations: true, nextSteps: true },
  });

  const changes: { id: string; data: { content?: string; recommendations?: null; nextSteps?: null } }[] = [];
  const skipped = new Map<string, number>();
  let legacy = 0, converted = 0, recCleared = 0, recKept = 0, nextCleared = 0, nextKept = 0;
  let sample: { before: string; after: string } | null = null;

  for (const n of notes) {
    const data: { content?: string; recommendations?: null; nextSteps?: null } = {};
    const content = n.content ?? "";

    if (content.includes("\nGOALS ADDRESSED\n") || content.includes("\nBEHAVIORAL OBSERVATIONS\n")) {
      legacy++;
      const r = parseLegacyBtNote(content);
      if (r.ok) {
        data.content = renderBtNoteContent(voiceSeed(n.sessionId ?? n.id), r.facts);
        converted++;
        if (!sample) sample = { before: content, after: data.content };
      } else {
        skipped.set(r.reason, (skipped.get(r.reason) ?? 0) + 1);
      }
    }

    if (n.recommendations?.trim()) {
      if (isGeneratedRecOrNextText(n.recommendations)) { data.recommendations = null; recCleared++; }
      else recKept++;
    }
    if (n.nextSteps?.trim()) {
      if (isGeneratedRecOrNextText(n.nextSteps)) { data.nextSteps = null; nextCleared++; }
      else nextKept++;
    }
    if (Object.keys(data).length > 0) changes.push({ id: n.id, data });
  }

  console.log(`BT notes: ${notes.length}`);
  console.log(`Old long layout: ${legacy} — shortened ${converted}, left alone ${legacy - converted}`);
  for (const [reason, count] of skipped) console.log(`   left alone (${reason}): ${count}`);
  console.log(`Recommendations cleared: ${recCleared}, kept because a person typed in them: ${recKept}`);
  console.log(`Next Session Focus cleared: ${nextCleared}, kept because a person typed in them: ${nextKept}`);
  console.log(`Notes to update: ${changes.length}`);
  if (sample && !apply) console.log(`\n--- sample BEFORE ---\n${sample.before}\n\n--- sample AFTER ---\n${sample.after}\n`);

  if (!apply) { console.log("Dry run. Re-run with --apply to write."); return; }

  const ids = new Set(changes.map((c) => c.id));
  writeFileSync(backupPath, JSON.stringify(notes.filter((n) => ids.has(n.id)), null, 1));
  console.log(`Backup of every before-value: ${backupPath}`);

  let done = 0;
  for (const c of changes) {
    await prisma.note.update({ where: { id: c.id }, data: c.data });
    done++;
  }
  console.log(`Updated ${done} notes.`);
}

main().catch((e) => { console.error(e); process.exitCode = 1; }).finally(() => prisma.$disconnect());
