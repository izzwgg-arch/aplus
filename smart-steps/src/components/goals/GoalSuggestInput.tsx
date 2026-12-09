"use client";

import { useId, useMemo, useRef, useState } from "react";
import { Star } from "lucide-react";
import { useGoalBank } from "@/hooks/useGoalBank";
import { childPronoun, entryForChild, pronounIn, searchGoalBank, type GoalBankEntry } from "@/lib/goalBank";

const MAX_SUGGESTIONS = 12;
/** Tallest the list gets, header included. */
const LIST_HEIGHT = 300;

/**
 * The box a goal is typed into. As soon as it is focused it offers goals from
 * the goal bank — same skill area first, then narrowed by whatever is typed —
 * with this child's name and he/she already filled in. Picking one hands the
 * whole entry, worded for this child, to `onPick`; typing on and ignoring the
 * list works as before.
 */
export default function GoalSuggestInput({
  value,
  onChange,
  onPick,
  clientId,
  clientName,
  skillArea,
  category,
  suggest = true,
  multiline = false,
  ...field
}: {
  value: string;
  onChange: (value: string) => void;
  onPick: (entry: GoalBankEntry) => void;
  clientId: string;
  clientName: string;
  skillArea?: string | null;
  category?: string | null;
  /** Off when an existing goal is being edited. */
  suggest?: boolean;
  multiline?: boolean;
  autoFocus?: boolean;
  required?: boolean;
  placeholder?: string;
}) {
  const listId = useId();
  const [open, setOpen] = useState(false);
  const [upward, setUpward] = useState(false);
  const boxRef = useRef<HTMLDivElement>(null);
  const [active, setActive] = useState(-1);
  const { data: bank } = useGoalBank({ enabled: suggest });

  const [pickedTitle, setPickedTitle] = useState("");
  const pronoun = useMemo(() => childPronoun(bank ?? [], clientId), [bank, clientId]);

  const results = useMemo(
    () =>
      suggest && open && bank
        ? searchGoalBank(bank, value, { clientName, skillArea, category, limit: MAX_SUGGESTIONS }).map((entry) =>
            entryForChild(entry, { name: clientName, pronoun }),
          )
        : [],
    [suggest, open, bank, value, clientName, skillArea, category, pronoun],
  );
  const show = open && results.length > 0;

  function openList() {
    const box = boxRef.current?.getBoundingClientRect();
    if (box) {
      const below = window.innerHeight - box.bottom;
      setUpward(below < LIST_HEIGHT && box.top > below);
    }
    setOpen(true);
  }

  function pick(entry: GoalBankEntry) {
    onPick(entry);
    setPickedTitle(entry.title);
    setOpen(false);
    setActive(-1);
  }

  function onKeyDown(e: React.KeyboardEvent) {
    if (e.key === "ArrowDown" && !open) { openList(); return; }
    if (!show) return;
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      const step = e.key === "ArrowDown" ? 1 : -1;
      const next = Math.max(-1, Math.min(results.length - 1, active + step));
      setActive(next);
      if (next >= 0) document.getElementById(`${listId}-${next}`)?.scrollIntoView({ block: "nearest" });
    } else if (e.key === "Enter" && active >= 0) {
      e.preventDefault();
      pick(results[active]);
    } else if (e.key === "Escape") {
      e.stopPropagation();
      setOpen(false);
    }
  }

  const shared = {
    ...field,
    value,
    onKeyDown,
    onFocus: openList,
    onClick: openList,
    onBlur: () => { setOpen(false); setActive(-1); },
    onChange: (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => {
      onChange(e.target.value);
      openList();
      setActive(-1);
    },
    autoComplete: "off",
    ...(suggest
      ? {
          role: "combobox" as const,
          "aria-expanded": show,
          "aria-controls": listId,
          "aria-autocomplete": "list" as const,
          "aria-activedescendant": show && active >= 0 ? `${listId}-${active}` : undefined,
        }
      : {}),
  };

  return (
    <div ref={boxRef} className="relative">
      {multiline
        ? <textarea rows={2} className="field-input w-full" {...shared} />
        : <input type="text" className="field-input w-full" {...shared} />}

      {!pronoun && pickedTitle && value === pickedTitle && pronounIn(value) && (
        <p className="mt-1 text-xs font-medium text-amber-500">Check he / she in the goal and its description.</p>
      )}

      {show && (
        <div
          className={`absolute left-0 right-0 z-50 overflow-hidden rounded-xl border border-[var(--glass-border)] bg-[var(--background)] shadow-2xl ${upward ? "bottom-full mb-1" : "top-full mt-1"}`}
          // Keep the focus in the box, so a click or a scroll here never closes the list first.
          onMouseDown={(e) => e.preventDefault()}
        >
          <p className="border-b border-[var(--glass-border)] px-3 py-1.5 text-[11px] font-semibold text-zinc-500">
            From the Goal Library: click one to use it, or keep typing
          </p>
          <ul id={listId} role="listbox" aria-label="Goal Library suggestions" className="max-h-64 overflow-y-auto">
            {results.map((entry, i) => {
              const alreadyHas = entry.clients.some((c) => c.id === clientId);
              const where = [entry.category, entry.skillArea].filter(Boolean).join(" · ");
              return (
                <li
                  key={entry.id}
                  id={`${listId}-${i}`}
                  role="option"
                  aria-selected={i === active}
                  onClick={() => pick(entry)}
                  onMouseEnter={() => setActive(i)}
                  className={`cursor-pointer border-b border-[var(--glass-border)]/40 px-3 py-2 last:border-b-0 ${i === active ? "bg-[var(--accent-cyan)]/10" : ""}`}
                >
                  <span className="flex items-start gap-1.5 text-sm text-[var(--foreground)]">
                    {entry.isFavoriteForUser && <Star className="mt-1 h-3 w-3 shrink-0 fill-amber-400 text-amber-400" />}
                    <span>{entry.title}</span>
                  </span>
                  <span className="mt-0.5 flex flex-wrap gap-x-2 text-[11px] text-zinc-500">
                    {where && <span>{where}</span>}
                    {entry.clients.length > 0 && (
                      <span>{entry.clients.length === 1 ? "1 child has it" : `${entry.clients.length} children have it`}</span>
                    )}
                    {alreadyHas && <span className="font-semibold text-amber-500">already on this child&apos;s goals</span>}
                  </span>
                </li>
              );
            })}
          </ul>
        </div>
      )}
    </div>
  );
}
