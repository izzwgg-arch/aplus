"use client";

import { useMemo, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { motion, AnimatePresence } from "framer-motion";
import {
  BookOpen, Plus, Search, Star, X, Pencil, Copy, ToggleLeft, ToggleRight,
  Trash2, Save, ChevronDown, ChevronUp, Tag, Layers, Users,
} from "lucide-react";
import { toast } from "sonner";
import { usePermissions } from "@/hooks/usePermissions";
import { GOAL_BANK_KEY, useGoalBank } from "@/hooks/useGoalBank";
import { isTemplateId, searchGoalBank, type GoalBankEntry } from "@/lib/goalBank";
import { normalizeLabel } from "@/lib/storeDedupe";

/* ─── Types ─────────────────────────────────────────────────────────────── */

type LibraryItem = GoalBankEntry;

const TARGET_TYPE_LABELS: Record<string, string> = {
  DISCRETE_TRIAL:          "DTT",
  TASK_ANALYSIS_FWD:       "Task Analysis (Fwd)",
  TASK_ANALYSIS_BWD:       "Task Analysis (Bwd)",
  TASK_ANALYSIS_TOTAL:     "Task Analysis (Total)",
  DURATION:                "Duration",
  LATENCY:                 "Latency",
  FREQUENCY:               "Frequency",
  PARTIAL_INTERVAL:        "Partial Interval",
  WHOLE_INTERVAL:          "Whole Interval",
  MOMENTARY_TIME_SAMPLE:   "MTS",
  COLD_PROBE:              "Cold Probe",
  OTHER:                   "Other",
};

const TARGET_TYPES = Object.entries(TARGET_TYPE_LABELS);

const CATEGORY_PRESETS = [
  "Language & Communication", "Social Skills", "Manding (Requesting)",
  "Tacting (Labeling)", "Intraverbal", "Self-Care / Daily Living",
  "Fine Motor Skills", "Gross Motor Skills", "Academic / Pre-Academic",
  "Behavior Reduction", "Play & Leisure", "Cognitive Skills",
  "Executive Functioning", "Adaptive Behavior", "Parent Training",
];

/* ─── Item Form Modal ────────────────────────────────────────────────────── */

interface ItemFormProps {
  initial?: Partial<LibraryItem>;
  onClose: () => void;
  onSaved: () => void;
}

function ItemFormModal({ initial, onClose, onSaved }: ItemFormProps) {
  const isEdit = !!initial?.id;
  // A goal from a child's program has no template yet: saving makes one.
  const isTemplate = isTemplateId(initial?.id);
  const [form, setForm] = useState({
    title:                 initial?.title                 ?? "",
    operationalDefinition: initial?.operationalDefinition ?? "",
    targetType:            initial?.targetType            ?? "DISCRETE_TRIAL",
    baseline:              initial?.baseline              ?? "",
    notes:                 initial?.notes                 ?? "",
    category:              initial?.category              ?? "",
    skillArea:             initial?.skillArea             ?? "",
    domain:                initial?.domain                ?? "",
  });
  const [saving, setSaving] = useState(false);
  const [showCatPresets, setShowCatPresets] = useState(false);

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    if (!form.title.trim()) return toast.error("Title is required");
    setSaving(true);

    try {
      const url    = isTemplate ? `/smart-steps/api/goal-library/${initial!.id}` : "/smart-steps/api/goal-library";
      const method = isTemplate ? "PATCH" : "POST";

      const res = await fetch(url, {
        method,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title:                 form.title.trim(),
          operationalDefinition: form.operationalDefinition.trim() || null,
          targetType:            form.targetType,
          baseline:              form.baseline.trim() || null,
          notes:                 form.notes.trim() || null,
          category:              form.category.trim() || null,
          skillArea:             form.skillArea.trim() || null,
          domain:                form.domain.trim() || null,
          ...(isEdit && !isTemplate
            ? { masteryRule: initial!.masteryRule, promptHierarchy: initial!.promptHierarchy, replacesTitle: initial!.title }
            : {}),
        }),
      });

      if (!res.ok) throw new Error((await res.json()).error ?? "Save failed");
      toast.success(isEdit ? "Library goal updated ✓" : "Goal added to the library ✓");
      onSaved();
      onClose();
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setSaving(false);
    }
  }

  return (
    <motion.div
      initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center p-0 sm:p-4 bg-black/75 backdrop-blur-sm"
      onClick={(e) => e.target === e.currentTarget && onClose()}
    >
      <motion.div
        initial={{ y: "100%" }} animate={{ y: 0 }} exit={{ y: "100%" }}
        transition={{ type: "spring", damping: 28, stiffness: 260 }}
        className="glass-card w-full sm:max-w-xl rounded-t-2xl sm:rounded-2xl border border-[var(--glass-border)] flex flex-col max-h-[92vh]"
      >
        <div className="flex items-center justify-between px-5 py-4 border-b border-[var(--glass-border)] shrink-0">
          <h2 className="font-bold text-[var(--foreground)] flex items-center gap-2">
            <BookOpen className="h-4 w-4 text-[var(--accent-cyan)]" />
            {isEdit ? "Edit Library Goal" : "New Library Goal"}
          </h2>
          <button onClick={onClose} className="rounded-xl p-1.5 text-zinc-400 hover:text-zinc-200 hover:bg-white/10">
            <X className="h-5 w-5" />
          </button>
        </div>

        <form onSubmit={handleSave} className="flex-1 overflow-y-auto px-5 py-4 space-y-4">
          {isEdit && initial!.clients!.length > 0 && (
            <p className="rounded-xl border border-[var(--glass-border)] px-3 py-2 text-xs text-zinc-500">
              This changes the wording in the library only. Goals already on a child stay as they are.
            </p>
          )}
          {/* Title */}
          <div>
            <label className="block text-sm font-medium text-zinc-300 mb-1.5">
              Goal Title <span className="text-[var(--accent-pink)]">*</span>
            </label>
            <input
              autoFocus required type="text"
              value={form.title} onChange={(e) => setForm((p) => ({ ...p, title: e.target.value }))}
              placeholder="e.g. (Client) will follow one-step directions"
              className="field-input w-full"
            />
            <p className="mt-1 text-xs text-zinc-500">Write (Client) where the child&apos;s name goes. It is filled in for you.</p>
          </div>

          {/* Operational Definition */}
          <div>
            <label className="block text-sm font-medium text-zinc-300 mb-1.5">
              Operational Definition
            </label>
            <textarea
              rows={3} value={form.operationalDefinition}
              onChange={(e) => setForm((p) => ({ ...p, operationalDefinition: e.target.value }))}
              placeholder="Observable, measurable definition…"
              className="field-input w-full resize-none"
            />
          </div>

          {/* Target Type */}
          <div>
            <label className="block text-sm font-medium text-zinc-300 mb-1.5">Target Type</label>
            <select
              value={form.targetType}
              onChange={(e) => setForm((p) => ({ ...p, targetType: e.target.value }))}
              className="field-input w-full"
            >
              {TARGET_TYPES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
            </select>
          </div>

          {/* Category */}
          <div>
            <div className="flex items-center justify-between mb-1.5">
              <label className="text-sm font-medium text-zinc-300">Category</label>
              <button type="button" onClick={() => setShowCatPresets((v) => !v)}
                className="text-xs text-[var(--accent-cyan)] hover:underline flex items-center gap-1">
                Presets {showCatPresets ? <ChevronUp className="h-3 w-3" /> : <ChevronDown className="h-3 w-3" />}
              </button>
            </div>
            <input
              type="text" value={form.category}
              onChange={(e) => setForm((p) => ({ ...p, category: e.target.value }))}
              placeholder="e.g. Language & Communication"
              className="field-input w-full"
            />
            <AnimatePresence>
              {showCatPresets && (
                <motion.div initial={{ height: 0, opacity: 0 }} animate={{ height: "auto", opacity: 1 }} exit={{ height: 0, opacity: 0 }}
                  className="overflow-hidden">
                  <div className="flex flex-wrap gap-1.5 mt-2">
                    {CATEGORY_PRESETS.map((p) => (
                      <button key={p} type="button"
                        onClick={() => { setForm((f) => ({ ...f, category: p })); setShowCatPresets(false); }}
                        className="rounded-full border border-[var(--glass-border)] px-2.5 py-1 text-xs text-zinc-400 hover:border-[var(--accent-cyan)]/50 hover:text-[var(--accent-cyan)] transition-colors">
                        {p}
                      </button>
                    ))}
                  </div>
                </motion.div>
              )}
            </AnimatePresence>
          </div>

          {/* Skill Area + Domain */}
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-sm font-medium text-zinc-300 mb-1.5">Skill Area</label>
              <input type="text" value={form.skillArea}
                onChange={(e) => setForm((p) => ({ ...p, skillArea: e.target.value }))}
                placeholder="e.g. Listening Skills"
                className="field-input w-full" />
            </div>
            <div>
              <label className="block text-sm font-medium text-zinc-300 mb-1.5">Domain</label>
              <input type="text" value={form.domain}
                onChange={(e) => setForm((p) => ({ ...p, domain: e.target.value }))}
                placeholder="e.g. Communication"
                className="field-input w-full" />
            </div>
          </div>

          {/* Baseline */}
          <div>
            <label className="block text-sm font-medium text-zinc-300 mb-1.5">Baseline (optional)</label>
            <input type="text" value={form.baseline}
              onChange={(e) => setForm((p) => ({ ...p, baseline: e.target.value }))}
              placeholder="e.g. 0% correct across 3 sessions"
              className="field-input w-full" />
          </div>

          {/* Notes */}
          <div>
            <label className="block text-sm font-medium text-zinc-300 mb-1.5">Notes (optional)</label>
            <textarea rows={2} value={form.notes}
              onChange={(e) => setForm((p) => ({ ...p, notes: e.target.value }))}
              placeholder="Clinical notes, implementation tips…"
              className="field-input w-full resize-none" />
          </div>

          {/* Actions */}
          <div className="flex gap-3 pt-2 sticky bottom-0 bg-[var(--glass-bg)] -mx-5 px-5 py-3 border-t border-[var(--glass-border)]">
            <button type="submit" disabled={saving}
              className="btn-primary flex-1 rounded-xl py-3 font-bold disabled:opacity-60 flex items-center justify-center gap-2">
              <Save className="h-4 w-4" />
              {saving ? "Saving…" : isEdit ? "Save" : "Add to Library"}
            </button>
            <button type="button" onClick={onClose} className="btn-secondary rounded-xl px-5 py-3">Cancel</button>
          </div>
        </form>
      </motion.div>
    </motion.div>
  );
}

/* ─── Library Item Card ──────────────────────────────────────────────────── */

function LibraryItemCard({
  item,
  canWrite,
  onEdit,
  onClone,
  onToggleActive,
  onDelete,
  onToggleFavorite,
}: {
  item: LibraryItem;
  canWrite: boolean;
  onEdit: () => void;
  onClone: () => void;
  onToggleActive: () => void;
  onDelete: () => void;
  onToggleFavorite: () => void;
}) {
  const isTemplate = item.source === "template";
  return (
    <div
      className={`glass-card rounded-2xl border p-4 transition-colors ${
        item.isActive ? "border-[var(--glass-border)]" : "border-zinc-700/40 opacity-60"
      }`}
    >
      <div className="flex items-start justify-between gap-3">
        <div className="flex-1 min-w-0">
          <div className="flex items-start gap-2 mb-1">
            <p className="font-semibold text-[var(--foreground)] text-sm">{item.title}</p>
            {item.isFavoriteForUser && <Star className="h-3.5 w-3.5 mt-0.5 text-amber-400 fill-amber-400 shrink-0" />}
          </div>

          {item.operationalDefinition && (
            <p className="text-xs text-zinc-500 line-clamp-2 mb-2">{item.operationalDefinition}</p>
          )}

          <div className="flex flex-wrap gap-1.5">
            {item.category && (
              <span className="inline-flex items-center gap-1 rounded-full bg-[var(--accent-cyan)]/10 text-[var(--accent-cyan)] border border-[var(--accent-cyan)]/20 px-2 py-0.5 text-xs">
                <Layers className="h-2.5 w-2.5" /> {item.category}
              </span>
            )}
            {item.skillArea && (
              <span className="inline-flex items-center gap-1 rounded-full bg-[var(--accent-purple)]/10 text-[var(--accent-purple)] border border-[var(--accent-purple)]/20 px-2 py-0.5 text-xs">
                <Tag className="h-2.5 w-2.5" /> {item.skillArea}
              </span>
            )}
            <span className="rounded-full bg-[var(--glass-border)]/60 px-2 py-0.5 text-xs text-zinc-500">
              {TARGET_TYPE_LABELS[item.targetType] ?? item.targetType}
            </span>
            {!item.isActive && (
              <span className="rounded-full bg-zinc-700/40 px-2 py-0.5 text-xs text-zinc-500">Inactive</span>
            )}
          </div>
          {item.clients.length > 0 && (
            <p className="mt-2 flex items-start gap-1.5 text-xs text-zinc-500">
              <Users className="h-3.5 w-3.5 shrink-0" />
              <span>
                {item.clients.length === 1 ? "1 child has it: " : `${item.clients.length} children have it: `}
                {item.clients.map((c) => c.name).join(", ")}
              </span>
            </p>
          )}
        </div>

        {/* Actions */}
        <div className="flex items-center gap-1 shrink-0">
          {isTemplate && <button type="button" onClick={onToggleFavorite}
            className={`rounded-lg p-1.5 transition-colors ${
              item.isFavoriteForUser
                ? "text-amber-400 hover:text-amber-300"
                : "text-zinc-600 hover:text-amber-400"
            }`}
            title={item.isFavoriteForUser ? "Remove favorite" : "Add to favorites"}
          >
            <Star className={`h-4 w-4 ${item.isFavoriteForUser ? "fill-amber-400" : ""}`} />
          </button>}
          {canWrite && (
            <>
              <button type="button" onClick={onEdit}
                className="rounded-lg p-1.5 text-zinc-500 hover:text-[var(--accent-cyan)] hover:bg-[var(--accent-cyan)]/10 transition-colors"
                title="Edit">
                <Pencil className="h-3.5 w-3.5" />
              </button>
              {isTemplate && <button type="button" onClick={onClone}
                className="rounded-lg p-1.5 text-zinc-500 hover:text-[var(--accent-purple)] hover:bg-[var(--accent-purple)]/10 transition-colors"
                title="Clone">
                <Copy className="h-3.5 w-3.5" />
              </button>}
              {isTemplate && <button type="button" onClick={onToggleActive}
                className="rounded-lg p-1.5 text-zinc-500 hover:text-amber-400 hover:bg-amber-400/10 transition-colors"
                title={item.isActive ? "Deactivate" : "Reactivate"}>
                {item.isActive ? <ToggleRight className="h-4 w-4" /> : <ToggleLeft className="h-4 w-4" />}
              </button>}
              <button type="button" onClick={onDelete}
                className="rounded-lg p-1.5 text-zinc-500 hover:text-[var(--accent-pink)] hover:bg-[var(--accent-pink)]/10 transition-colors"
                title="Remove from library">
                <Trash2 className="h-3.5 w-3.5" />
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  );
}

/* ─── Main Page ──────────────────────────────────────────────────────────── */

const PAGE_SIZE = 50;
const NO_CATEGORY = "Other goals";
const categoryOf = (item: LibraryItem) => item.category?.trim() || item.domain?.trim() || NO_CATEGORY;

export default function GoalLibraryPage() {
  const { can } = usePermissions();
  const canWrite = can("smartsteps.goal_library.manage");
  const queryClient = useQueryClient();
  const [search,       setSearch]       = useState("");
  const [category,     setCategory]     = useState("");
  const [sharedOnly,   setSharedOnly]   = useState(false);
  const [showInactive, setShowInactive] = useState(false);
  const [shown,        setShown]        = useState(PAGE_SIZE);
  const [showForm,     setShowForm]     = useState(false);
  const [editItem,     setEditItem]     = useState<LibraryItem | null>(null);

  const { data: items = [], isLoading: loading, error, refetch } = useGoalBank({ includeInactive: showInactive });
  const reload = () => queryClient.invalidateQueries({ queryKey: GOAL_BANK_KEY });

  /** Categories are typed per child, so "Social skills" and "Social Skills" are one. */
  const categories = useMemo(() => {
    const byKey = new Map<string, { label: string; count: number }>();
    for (const item of items) {
      const label = categoryOf(item);
      const key = normalizeLabel(label);
      const seen = byKey.get(key);
      if (seen) seen.count += 1;
      else byKey.set(key, { label, count: 1 });
    }
    return [...byKey.entries()]
      .map(([key, value]) => ({ key, ...value }))
      .sort((a, b) => a.label.localeCompare(b.label));
  }, [items]);

  const filtered = useMemo(
    () =>
      searchGoalBank(items, search).filter(
        (item) =>
          (!category || normalizeLabel(categoryOf(item)) === category) && (!sharedOnly || item.clients.length > 1),
      ),
    [items, search, category, sharedOnly],
  );

  /** While searching, best match first; otherwise favourites, then by category. */
  const sections = useMemo(() => {
    if (search.trim()) return [{ label: "", items: filtered.slice(0, shown) }];
    const favorites = filtered.filter((item) => item.isFavoriteForUser);
    const rest = filtered.filter((item) => !item.isFavoriteForUser);
    const labels = new Map(categories.map((c) => [c.key, c.label]));
    const groups = [...labels.entries()].map(([key, label]) => ({
      label,
      items: rest.filter((item) => normalizeLabel(categoryOf(item)) === key),
    }));
    let left = shown;
    return [{ label: "Favorites", items: favorites }, ...groups].flatMap((group) => {
      const visible = group.items.slice(0, left);
      left -= visible.length;
      return visible.length ? [{ label: group.label, items: visible }] : [];
    });
  }, [filtered, search, shown, categories]);

  const sharedCount = items.filter((item) => item.clients.length > 1).length;

  async function send(url: string, init: RequestInit, done: string) {
    try {
      const res = await fetch(url, { ...init, headers: { "Content-Type": "application/json" } });
      if (!res.ok) throw new Error((await res.json().catch(() => null))?.error ?? "Please try again.");
      await reload();
      toast.success(done);
    } catch (err) {
      toast.error(`That did not save. ${(err as Error).message}`);
    }
  }

  const handleClone = (item: LibraryItem) =>
    send(`/smart-steps/api/goal-library/${item.id}/clone`, { method: "POST" }, "Copied ✓");

  const handleToggleActive = (item: LibraryItem) =>
    send(
      `/smart-steps/api/goal-library/${item.id}`,
      { method: "PATCH", body: JSON.stringify({ isActive: !item.isActive }) },
      item.isActive ? "Goal deactivated" : "Goal back in the library",
    );

  const handleToggleFavorite = (item: LibraryItem) =>
    send(
      `/smart-steps/api/goal-library/${item.id}/favorite`,
      { method: item.isFavoriteForUser ? "DELETE" : "POST" },
      item.isFavoriteForUser ? "Removed from favorites" : "Added to favorites",
    );

  function handleDelete(item: LibraryItem) {
    const kept = item.clients.length ? "\n\nThe children who have this goal keep it." : "";
    if (!confirm(`Remove "${item.title}" from the library?${kept}`)) return;
    if (item.source === "template") {
      void send(`/smart-steps/api/goal-library/${item.id}`, { method: "DELETE" }, "Removed from the library");
      return;
    }
    // The goal lives on a child; an inactive template keeps its wording out.
    void send(
      "/smart-steps/api/goal-library",
      {
        method: "POST",
        body: JSON.stringify({
          title: item.title, operationalDefinition: item.operationalDefinition, targetType: item.targetType,
          masteryRule: item.masteryRule, promptHierarchy: item.promptHierarchy,
          category: item.category, skillArea: item.skillArea, domain: item.domain, isActive: false,
        }),
      },
      "Removed from the library",
    );
  }

  const pill = (on: boolean) =>
    `rounded-xl border px-4 py-2.5 text-sm font-medium transition-colors ${
      on
        ? "border-[var(--accent-cyan)]/50 bg-[var(--accent-cyan)]/10 text-[var(--accent-cyan)]"
        : "border-[var(--glass-border)] text-zinc-400 hover:text-zinc-200"
    }`;

  return (
    <div className="p-6 md:p-8 max-w-4xl">
      <div className="mb-6">
        <div className="flex items-start justify-between flex-wrap gap-4">
          <div>
            <h1 className="text-3xl font-bold text-[var(--foreground)] flex items-center gap-3">
              <BookOpen className="h-8 w-8 text-[var(--accent-cyan)]" />
              Goal Library
            </h1>
            <p className="text-zinc-500 mt-1 text-sm">
              {items.filter((i) => i.isActive).length} goals. Every goal you write for a child is added here, with the name taken out.
            </p>
          </div>
          {canWrite && (
            <button
              type="button"
              onClick={() => { setEditItem(null); setShowForm(true); }}
              className="tap-target flex items-center gap-2 rounded-xl bg-[var(--accent-cyan)]/20 border border-[var(--accent-cyan)]/40 px-5 py-2.5 text-sm font-semibold text-[var(--accent-cyan)] hover:bg-[var(--accent-cyan)]/30 transition-colors"
            >
              <Plus className="h-4 w-4" />
              New Goal
            </button>
          )}
        </div>

        <div className="mt-5 flex gap-3 flex-wrap">
          <div className="relative flex-1 min-w-[220px]">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-zinc-500" />
            <input
              type="search" placeholder="Search goals by any word…" aria-label="Search goals"
              value={search} onChange={(e) => { setSearch(e.target.value); setShown(PAGE_SIZE); }}
              className="field-input w-full !pl-9"
            />
          </div>
          <select
            aria-label="Category" value={category}
            onChange={(e) => { setCategory(e.target.value); setShown(PAGE_SIZE); }}
            className="field-input max-w-[16rem]"
          >
            <option value="">All categories</option>
            {categories.map((c) => <option key={c.key} value={c.key}>{c.label} ({c.count})</option>)}
          </select>
          <button type="button" aria-pressed={sharedOnly} onClick={() => { setSharedOnly((v) => !v); setShown(PAGE_SIZE); }} className={pill(sharedOnly)}>
            Used by 2 or more children ({sharedCount})
          </button>
          {canWrite && (
            <button type="button" aria-pressed={showInactive} onClick={() => setShowInactive((v) => !v)} className={pill(showInactive)}>
              Show removed
            </button>
          )}
        </div>
      </div>

      {loading ? (
        <div className="space-y-3">
          {[1, 2, 3, 4].map((i) => <div key={i} className="h-20 glass-card animate-pulse rounded-2xl" />)}
        </div>
      ) : error ? (
        <div className="rounded-2xl border border-dashed border-[var(--glass-border)] py-16 text-center">
          <p className="text-zinc-400 font-semibold mb-4">{(error as Error).message}</p>
          <button type="button" onClick={() => void refetch()} className="btn-secondary rounded-xl px-5 py-2.5 text-sm">Try again</button>
        </div>
      ) : filtered.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-[var(--glass-border)] py-20 text-center">
          <BookOpen className="h-12 w-12 text-zinc-600 mx-auto mb-4" />
          <p className="text-zinc-400 font-semibold mb-1">
            {items.length ? "No goals match" : "No goals yet"}
          </p>
          <p className="text-zinc-600 text-sm">
            {items.length ? "Try another word or clear the filters." : "Goals appear here as soon as you add them to a child."}
          </p>
        </div>
      ) : (
        <div className="space-y-6">
          {sections.map((section) => (
            <section key={section.label || "results"}>
              {section.label && (
                <h2 className="text-xs font-bold uppercase tracking-widest text-zinc-500 mb-3">{section.label}</h2>
              )}
              <div className="space-y-3">
                {section.items.map((item) => (
                  <LibraryItemCard
                    key={item.id}
                    item={item}
                    canWrite={canWrite}
                    onEdit={() => { setEditItem(item); setShowForm(true); }}
                    onClone={() => void handleClone(item)}
                    onToggleActive={() => void handleToggleActive(item)}
                    onDelete={() => handleDelete(item)}
                    onToggleFavorite={() => void handleToggleFavorite(item)}
                  />
                ))}
              </div>
            </section>
          ))}
          {filtered.length > shown && (
            <button type="button" onClick={() => setShown((n) => n + PAGE_SIZE)} className="btn-secondary w-full rounded-xl py-3 text-sm">
              Show more ({filtered.length - shown} left)
            </button>
          )}
        </div>
      )}

      <AnimatePresence>
        {showForm && canWrite && (
          <ItemFormModal
            initial={editItem ?? undefined}
            onClose={() => { setShowForm(false); setEditItem(null); }}
            onSaved={() => void reload()}
          />
        )}
      </AnimatePresence>
    </div>
  );
}
