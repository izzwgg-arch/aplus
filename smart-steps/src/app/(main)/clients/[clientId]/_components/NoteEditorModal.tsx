"use client";

import { useEffect, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useSession } from "next-auth/react";
import { motion, AnimatePresence } from "framer-motion";
import {
  X, Save, FileText, User, Calendar, Clock, CheckCircle,
  ChevronDown, Sparkles, Trash2, Printer, Wand2, AlertCircle, Eye,
} from "lucide-react";
import { toast } from "sonner";
import { printSessionNotes, type PrintableNote } from "@/lib/printNotes";
import { NOTE_TYPES, BCBA_SERVICE_TYPES, bcbaServiceLabel } from "@/lib/noteTypes";
import { formatClockRange12h } from "@/lib/formatDuration";
import { TimeInput12h } from "@/components/common/TimeInput12h";
import {
  BT_OBSERVATION_HINT,
  BT_OBSERVATION_LABEL,
  BT_OBSERVATION_LABEL_OTHER,
  BT_OBSERVATION_OPTIONAL_HINT,
  btObservationRequired,
  btObservationSaveError,
} from "@/lib/btObservation";

/* ── Types ─────────────────────────────────────────────────────────────────── */

export type NoteRecord = {
  id:              string;
  clientId:        string;
  userId:          string;
  sessionId:       string | null;
  title:           string | null;
  type:            string;
  bcbaServiceType: string | null;
  serviceDate:     string | null;
  timeIn:          string | null;
  timeOut:         string | null;
  attendance:      string | null;
  content:         string;
  recommendations: string | null;
  nextSteps:       string | null;
  /** The BT's own account of the session — required on a BT session note. */
  btObservation:   string | null;
  providerName:    string | null;
  isGenerated:     boolean;
  createdAt:       string;
  updatedAt:       string;
  user?:           { id: string; name: string | null; role: string; credentials?: string | null } | null;
  /** The session this note was written for, when it came from one. */
  session?:        {
    id:        string;
    startedAt: string;
    endedAt:   string | null;
    mode:      string;
    user?:     { id: string; name: string | null } | null;
  } | null;
};

type Props = {
  clientId:       string;
  clientName?:    string;
  note?:          NoteRecord | null;        // null = create mode
  defaultType?:   "BT_SESSION" | "BCBA" | "GENERAL";
  defaultDate?:   string;                   // ISO string
  providerName?:  string;
  onSaved:        (note?: NoteRecord) => void;
  onDeleted?:     (noteId?: string) => void;
  onClose:        () => void;
};

/* ── Constants ──────────────────────────────────────────────────────────────── */

const ATTENDANCE_OPTIONS = [
  "Present",
  "Parent Only",
  "Make-up Session",
  "Absent – Caregiver",
  "Absent – Client ill",
  "Cancelled – Provider",
  "Cancelled – Caregiver",
];

/* ── Helper ─────────────────────────────────────────────────────────────────── */

/** Format a date string (YYYY-MM-DD or ISO) without timezone shift.
 *  Extracts the date part and creates a local date at midnight. */
function formatDateNoShift(dateString: string | null | undefined): string {
  if (!dateString) return "";
  const datePart = dateString.split('T')[0];
  const [year, month, day] = datePart.split('-').map(Number);
  return new Date(year, month - 1, day).toLocaleDateString("en-US", { month: "short", day: "numeric" });
}

/** What `POST /api/clients/[clientId]/generate-bcba-note` returns. */
type GeneratedNoteResponse = {
  title:           string;
  content:         string;
  recommendations: string;
  nextSteps:       string;
  sessionId:       string | null;
  matchedSessions: number;
  /** True when only supervised sessions were considered (direct supervision). */
  supervisedOnly:  boolean;
  sessions: Array<{
    id:           string;
    startedAt:    string;
    endedAt:      string | null;
    /** The window a supervision note bills: recorded supervision time when
     *  the session carries one, otherwise the session window. */
    billedStartedAt: string;
    billedEndedAt:   string | null;
    mode:         string;
    providerName: string;
    trialCount:   number;
    targetCount:  number;
  }>;
};

/** A session of this client on the note's service date, as `GET /api/sessions` lists it. */
type SessionOnDate = {
  id:                   string;
  startedAt:            string;
  endedAt:              string | null;
  /** Who ran it. Decides whether this note's author owes an observation. */
  providerId:           string | null;
  therapistName:        string | null;
  trialCount:           number;
  supervised?:          boolean;
  supervisorId?:        string | null;
  supervisionStartedAt?: string | null;
  supervisionEndedAt?:   string | null;
};

/** "YYYY-MM-DD" + "HH:MM" in the BROWSER's clock → ISO instant, or null. */
function combineToIso(dateStr: string, timeStr: string): string | null {
  if (!dateStr || !timeStr) return null;
  const dt = new Date(`${dateStr}T${timeStr}:00`);
  if (Number.isNaN(dt.getTime())) return null;
  return dt.toISOString();
}

/** Local "HH:MM" for a timestamp — converted in the BROWSER, which sits in the
 *  clinic's timezone; the server's does not. */
function toClockString(iso: string): string {
  const d = new Date(iso);
  return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
}

/**
 * The calendar day for the date box, read in the BROWSER's (the clinic's)
 * timezone. `toISOString().slice(0, 10)` is the UTC day, which is already
 * tomorrow from 7 PM in New York — so an evening session's note opened here
 * showed the next day, and saving wrote that wrong day back permanently.
 * A bare "YYYY-MM-DD" is taken as-is (parsing it would mean UTC midnight).
 */
function toDateInputValue(iso: string | null | undefined): string {
  if (iso && /^\d{4}-\d{2}-\d{2}$/.test(iso)) return iso;
  const d = iso ? new Date(iso) : new Date();
  if (Number.isNaN(d.getTime())) return "";
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

function bcbaDefaultContent(serviceType: string, clientName: string, providerName: string): string {
  const p = providerName || "the BCBA";
  const c = clientName || "the client";
  const map: Record<string, string> = {
    DSU:   `${p} conducted direct supervision of ABA therapy services for ${c}. The BCBA observed therapist implementation of treatment procedures, reviewed data collected during the session, and provided corrective and positive feedback to support procedural fidelity. Clinical recommendations were discussed and documented.`,
    TM:    `${p} participated in a team meeting regarding the treatment program for ${c}. Topics discussed included current progress toward goals and targets, data review, and coordination of services among team members. Action items and next steps were identified and documented.`,
    TP:    `${p} conducted treatment planning for ${c}. Current goals and targets were reviewed and updated based on recent session data. The behavior intervention plan was evaluated for clinical appropriateness. Mastery criteria, teaching procedures, and reinforcement strategies were assessed and modified as clinically indicated.`,
    PRT:   `${p} provided parent/caregiver training for the family of ${c}. ABA strategies and intervention procedures were reviewed, modeled, and practiced. The caregiver demonstrated emerging understanding of techniques. Feedback was provided and questions were addressed. Home programming recommendations were discussed.`,
    ASSES: `${p} conducted an assessment for ${c}. Assessment activities were administered, observed, and scored according to standardized procedures. Results and observations were documented. Findings will be used to inform treatment planning, goal development, and program modifications.`,
  };
  return map[serviceType] ?? `${p} provided clinical services for ${c}.`;
}

/* ── Provider picker ─────────────────────────────────────────────────────────── */

type ProviderOption = {
  id:          string;
  name:        string | null;
  role:        string;
  displayRole: string | null;
};

const CUSTOM_PROVIDER = "__custom__";

/**
 * Provider / BCBA selector.
 *
 * A note stores the provider as a NAME (`Note.providerName`), not a user id, so
 * this picks from the active staff list but keeps a free-text escape hatch:
 * a supervisor from outside the agency, or a name on an older note whose
 * profile has since been deactivated, still has to be selectable and saveable.
 * An unrecognised value is offered as its own option so editing an old note
 * never silently blanks its provider.
 */
function ProviderSelect({
  value,
  onChange,
  placeholder,
}: {
  value:       string;
  onChange:    (value: string) => void;
  placeholder: string;
}) {
  const [customEntry, setCustomEntry] = useState(false);

  const { data: providers = [] } = useQuery<ProviderOption[]>({
    queryKey: ["providers-dropdown"],
    queryFn: async () => {
      const res = await fetch("/smart-steps/api/users?forDropdown=1");
      if (!res.ok) return [];
      return res.json();
    },
    staleTime: 10 * 60 * 1000,
  });

  const named = providers.filter((p) => !!p.name);
  const isKnown = named.some((p) => p.name === value);

  if (customEntry) {
    return (
      <div className="space-y-1">
        <input
          type="text"
          value={value}
          onChange={(e) => onChange(e.target.value)}
          placeholder={placeholder}
          className="field-input w-full text-sm"
          autoFocus
        />
        <button
          type="button"
          onClick={() => setCustomEntry(false)}
          className="text-[11px] text-zinc-500 hover:text-zinc-300"
        >
          Choose from staff instead
        </button>
      </div>
    );
  }

  return (
    <div className="relative">
      <select
        value={value}
        onChange={(e) => {
          if (e.target.value === CUSTOM_PROVIDER) { setCustomEntry(true); onChange(""); return; }
          onChange(e.target.value);
        }}
        className="field-input w-full text-sm appearance-none pr-8"
      >
        <option value="">{placeholder}</option>
        {value && !isKnown && <option value={value}>{value}</option>}
        {named.map((p) => (
          <option key={p.id} value={p.name as string}>
            {p.name}
            {p.displayRole ? ` — ${p.displayRole}` : p.role !== "RBT" ? ` — ${p.role}` : ""}
          </option>
        ))}
        <option value={CUSTOM_PROVIDER}>Other — type a name…</option>
      </select>
      <ChevronDown className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-zinc-500" />
    </div>
  );
}

/**
 * The BT / therapist whose session this BCBA service was delivered around.
 *
 * Unlike the provider picker this returns a user ID, not a name: the id is what
 * finds that therapist's session on the service date, which is what the note is
 * generated from. "Any therapist" folds in every session on the date.
 */
function BtSelect({
  value,
  onChange,
  placeholder = "Any therapist on this date",
}: {
  value:        string;
  onChange:     (value: string) => void;
  placeholder?: string;
}) {
  const { data: providers = [] } = useQuery<ProviderOption[]>({
    queryKey: ["providers-dropdown"],
    queryFn: async () => {
      const res = await fetch("/smart-steps/api/users?forDropdown=1");
      if (!res.ok) return [];
      return res.json();
    },
    staleTime: 10 * 60 * 1000,
  });

  return (
    <div className="relative">
      <select
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className="field-input w-full text-sm appearance-none pr-8"
      >
        <option value="">{placeholder}</option>
        {providers.filter((p) => !!p.name).map((p) => (
          <option key={p.id} value={p.id}>
            {p.name}
            {p.displayRole ? ` — ${p.displayRole}` : p.role !== "RBT" ? ` — ${p.role}` : ""}
          </option>
        ))}
      </select>
      <ChevronDown className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-zinc-500" />
    </div>
  );
}

/* ── Component ───────────────────────────────────────────────────────────────── */

export function NoteEditorModal({
  clientId,
  clientName = "Client",
  note,
  defaultType   = "BT_SESSION",
  defaultDate,
  providerName  = "",
  onSaved,
  onDeleted,
  onClose,
}: Props) {
  const isEdit = !!note;
  /* Who is at the keyboard — the author of a note being created. Used only to
     decide whether this person ran the session and so owes an observation; the
     server re-resolves the canonical id and applies the same test. */
  const { data: authSession } = useSession();

  const [type,            setType]            = useState(note?.type            ?? defaultType);
  const [bcbaServiceType, setBcbaServiceType] = useState(note?.bcbaServiceType ?? "DSU");
  const [title,           setTitle]           = useState(note?.title           ?? "");
  const [serviceDate,     setServiceDate]     = useState(toDateInputValue(note?.serviceDate ?? defaultDate));
  const [timeIn,          setTimeIn]          = useState(note?.timeIn          ?? "");
  const [timeOut,         setTimeOut]         = useState(note?.timeOut         ?? "");
  const [attendance,      setAttendance]      = useState(note?.attendance      ?? "Present");
  const [provider,        setProvider]        = useState(note?.providerName    ?? providerName);
  const [content,         setContent]         = useState(note?.content         ?? "");
  const [recommendations, setRecommendations] = useState(note?.recommendations ?? "");
  const [nextSteps,       setNextSteps]       = useState(note?.nextSteps       ?? "");
  const [btObservation,   setBtObservation]   = useState(note?.btObservation   ?? "");
  /* An existing saved title counts as hand-written — auto-titling only ever
     fills a title the user has not authored. */
  const [titleTouched,    setTitleTouched]    = useState(!!note?.title);
  /* The BT whose session this service was delivered around. A supervision note
     is ABOUT that therapist's session, so it drives what gets generated. */
  const [btUserId,        setBtUserId]        = useState(note?.session?.user?.id ?? "");
  const [linkedSessionId, setLinkedSessionId] = useState<string | null>(note?.sessionId ?? null);
  /* Supervision recorded FROM a BT session note onto its session — the DSU
     note is generated from exactly this. */
  const [supervised,      setSupervised]      = useState(false);
  const [supervisorId,    setSupervisorId]    = useState("");
  const [supTimeIn,       setSupTimeIn]       = useState("");
  const [supTimeOut,      setSupTimeOut]      = useState("");
  const [supPrefilledFor, setSupPrefilledFor] = useState<string | null>(null);
  const qc = useQueryClient();
  const [generating,      setGenerating]      = useState(false);
  const [genInfo,         setGenInfo]         = useState<string | null>(null);
  const [genWarning,      setGenWarning]      = useState<string | null>(null);
  const [saving,          setSaving]          = useState(false);
  const [deleting,        setDeleting]        = useState(false);
  const [confirmDelete,   setConfirmDelete]   = useState(false);

  /* Auto-fill BCBA template when service type changes in create mode */
  useEffect(() => {
    if (!isEdit && type === "BCBA" && !content) {
      setContent(bcbaDefaultContent(bcbaServiceType, clientName, provider));
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bcbaServiceType]);

  /* Auto-title — tracks the note-type dropdown until the user types their own */
  useEffect(() => {
    if (titleTouched) return;
    const dateStr = formatDateNoShift(serviceDate);
    const suffix = dateStr ? " – " + dateStr : "";
    if (type === "BT_SESSION")  setTitle(`BT Session Note${suffix}`);
    else if (type === "BCBA")   setTitle(`${bcbaServiceLabel(bcbaServiceType)} Note${suffix}`);
    else                        setTitle("");
  }, [type, bcbaServiceType, serviceDate, titleTouched]);

  /* The client's sessions on this service date — what a BT note is linked to
     and where its supervision is recorded. */
  const { data: sessionsOnDate = [] } = useQuery<SessionOnDate[]>({
    queryKey: ["sessions-on-date", clientId, serviceDate],
    queryFn: async () => {
      const params = new URLSearchParams({ clientId, from: serviceDate, to: serviceDate, limit: "50" });
      const res = await fetch(`/smart-steps/api/sessions?${params}`);
      if (!res.ok) return [];
      return res.json();
    },
    enabled: type === "BT_SESSION" && !!serviceDate,
    staleTime: 0,
  });

  /* Auto-link a BT note to the only session on its date, and pull that
     session's current supervision into the form once per linked session. */
  useEffect(() => {
    if (type !== "BT_SESSION") return;
    if (!linkedSessionId && sessionsOnDate.length === 1) {
      setLinkedSessionId(sessionsOnDate[0].id);
      return;
    }
    if (!linkedSessionId || supPrefilledFor === linkedSessionId) return;
    const row = sessionsOnDate.find((x) => x.id === linkedSessionId);
    if (!row) return;
    setSupervised(row.supervised === true);
    setSupervisorId(row.supervisorId ?? "");
    setSupTimeIn(row.supervisionStartedAt ? toClockString(row.supervisionStartedAt) : "");
    setSupTimeOut(row.supervisionEndedAt ? toClockString(row.supervisionEndedAt) : "");
    setSupPrefilledFor(linkedSessionId);
  }, [type, linkedSessionId, sessionsOnDate, supPrefilledFor]);

  /**
   * Writes the supervision recorded on a BT note onto its session. This is the
   * record a Direct Supervision note is generated from, so it lives on the
   * session, not on the note.
   */
  async function saveSupervisionToSession(): Promise<boolean> {
    if (type !== "BT_SESSION" || !linkedSessionId || supPrefilledFor !== linkedSessionId) return true;
    const startIso = supervised && supTimeIn  ? combineToIso(serviceDate, supTimeIn)  : null;
    const endIso   = supervised && supTimeOut ? combineToIso(serviceDate, supTimeOut) : null;
    const res = await fetch(`/smart-steps/api/sessions/${linkedSessionId}`, {
      method:  "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        supervised,
        supervisorId:         supervised ? (supervisorId || null) : null,
        supervisionStartedAt: startIso,
        supervisionEndedAt:   endIso,
      }),
    });
    if (!res.ok) {
      const err = await res.json().catch(() => ({})) as { error?: string };
      throw new Error(err.error ?? "Failed to update supervision on the session");
    }
    qc.invalidateQueries({ queryKey: ["sessions", clientId] });
    qc.invalidateQueries({ queryKey: ["sessions-on-date", clientId] });
    return true;
  }

  /**
   * Builds the narrative from the DATA behind this service: the selected BT's
   * session on the service date for supervision, the program picture for
   * planning / meeting / assessment. Nothing is saved — the BCBA reviews and
   * edits, then saves through the ordinary note routes.
   *
   * `force` replaces recommendations / next steps that already have text; the
   * automatic pass never does, so a BCBA's own words survive a regeneration.
   */
  async function generateFromData(opts: { force?: boolean } = {}) {
    if (type !== "BCBA" || !serviceDate) return;
    setGenerating(true);
    try {
      const res = await fetch(`/smart-steps/api/clients/${clientId}/generate-bcba-note`, {
        method:  "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          serviceType: bcbaServiceType,
          serviceDate,
          // The service date means the CLINIC's day. Send this browser's offset
          // for that date so the server's timezone never shifts the window.
          tzOffsetMinutes: new Date(serviceDate + "T12:00:00").getTimezoneOffset(),
          btUserId: btUserId || undefined,
        }),
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({})) as { error?: string };
        throw new Error(err.error ?? "Failed to generate");
      }
      const data = await res.json() as GeneratedNoteResponse;

      setContent(data.content);
      if (opts.force || !recommendations.trim()) setRecommendations(data.recommendations ?? "");
      if (opts.force || !nextSteps.trim())       setNextSteps(data.nextSteps ?? "");
      if (!titleTouched && data.title)           setTitle(data.title);
      setLinkedSessionId(data.sessionId ?? null);

      /* A supervision note covers the session's own window — fill the service
         times from it when the BCBA has not entered their own. */
      const only = data.sessions?.length === 1 ? data.sessions[0] : null;
      if (only) {
        /* A supervision note bills the recorded supervision window when the
           session has one, not the whole session. */
        const start = only.billedStartedAt ?? only.startedAt;
        const end   = only.billedEndedAt   ?? only.endedAt;
        if (!timeIn  && start) setTimeIn(toClockString(start));
        if (!timeOut && end)   setTimeOut(toClockString(end));
      }

      if (!data.sessions || data.sessions.length === 0) {
        setGenInfo(null);
        setGenWarning(
          data.supervisedOnly
            /* A DSU note only ever reads sessions flagged as supervised, so
               "nothing found" usually means the session exists but was never
               marked — which is fixed on the session, not here. */
            ? (btUserId
                ? "No SUPERVISED session is on record for that therapist on this date. Mark the session as supervised on the Sessions tab, then generate again."
                : "No SUPERVISED session is on record for this date. Mark the session as supervised on the Sessions tab, then generate again.")
            : btUserId
              ? "No session was found for that therapist on this date — the note was written from the program data instead."
              : "No session data was found on this date — the note was written from the program data instead."
        );
      } else {
        setGenWarning(null);
        setGenInfo(
          data.sessions.length === 1
            ? `Generated from ${only!.providerName}'s session on ${formatDateNoShift(only!.startedAt)} (${only!.trialCount} trial${only!.trialCount !== 1 ? "s" : ""}).`
            : `Generated from ${data.sessions.length} sessions on this date.`
        );
      }
    } catch (e) {
      setGenWarning(String(e));
    } finally {
      setGenerating(false);
    }
  }

  /**
   * Keeps an UNTOUCHED note in step with the data.
   *
   * A note whose narrative is still the boilerplate template (or empty) has not
   * been written by anyone, so it is regenerated whenever the service type, the
   * date or the selected BT changes — including on open, which is what brings
   * older boilerplate notes in line with what was actually entered. The moment
   * a BCBA edits the text it stops matching a template and is never touched
   * again by this effect.
   */
  useEffect(() => {
    if (type !== "BCBA") return;
    if (!isTemplateContent(content)) return;
    void generateFromData();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [type, bcbaServiceType, serviceDate, btUserId]);

  async function handleSave() {
    if (!content.trim()) { toast.error("Note content is required."); return; }
    /* The generated narrative reports the data; this is the part only the
       person who ran the session can write — so only they are required to. An
       observation that IS typed must still be a real sentence either way.
       Same rule the API enforces. */
    if (isBt) {
      const obsError = btObservationSaveError(btObservation, observationRequired);
      if (obsError) { toast.error(obsError); return; }
    }
    if (type === "BT_SESSION" && supervised && supTimeIn && supTimeOut && supTimeOut <= supTimeIn) {
      toast.error("Supervision end must be after supervision start.");
      return;
    }
    setSaving(true);
    try {
      const payload = {
        clientId,
        type,
        bcbaServiceType: type === "BCBA" ? bcbaServiceType : undefined,
        // Links a supervision note to the session it documents, so the note
        // carries that session's timing and shows against it.
        sessionId:       linkedSessionId ?? undefined,
        title:           title   || undefined,
        serviceDate:     serviceDate ? new Date(serviceDate + "T12:00:00").toISOString() : undefined,
        timeIn:          timeIn  || undefined,
        timeOut:         timeOut || undefined,
        attendance:      attendance || undefined,
        content,
        recommendations: recommendations || undefined,
        nextSteps:       nextSteps || undefined,
        btObservation:   type === "BT_SESSION" ? btObservation.trim() : undefined,
        providerName:    provider  || undefined,
      };

      let res: Response;
      if (isEdit) {
        res = await fetch(`/smart-steps/api/notes/${note.id}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        });
      } else {
        res = await fetch("/smart-steps/api/notes", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        });
      }

      if (!res.ok) {
        const err = await res.json().catch(() => ({})) as { error?: string };
        throw new Error(err.error ?? "Failed to save");
      }

      const saved = await res.json() as NoteRecord;
      try {
        await saveSupervisionToSession();
      } catch (e) {
        /* The note itself is saved — say exactly what did not happen. */
        toast.error(`Note saved, but supervision was not updated on the session: ${String(e)}`);
        onSaved(saved);
        return;
      }
      toast.success(isEdit ? "Note updated." : "Note saved.");
      onSaved(saved);
    } catch (e) {
      toast.error(String(e));
    } finally {
      setSaving(false);
    }
  }

  function handlePrint() {
    const printable: PrintableNote = {
      id: note?.id ?? "draft",
      title: title || null,
      type,
      bcbaServiceType: type === "BCBA" ? bcbaServiceType : null,
      serviceDate: serviceDate ? new Date(serviceDate + "T12:00:00").toISOString() : null,
      timeIn: timeIn || null,
      timeOut: timeOut || null,
      attendance: attendance || null,
      content,
      recommendations: recommendations || null,
      nextSteps: nextSteps || null,
      btObservation: type === "BT_SESSION" ? (btObservation.trim() || null) : null,
      providerName: provider || null,
      createdAt: note?.createdAt ?? new Date().toISOString(),
      user: note?.user ? { name: note.user.name, credentials: note.user.credentials ?? null } : null,
    };
    const ok = printSessionNotes([printable], clientName);
    if (!ok) toast.error("Pop-up blocked — allow pop-ups and try again.");
  }

  async function handleDelete() {
    if (!note) return;
    if (!confirmDelete) { setConfirmDelete(true); return; }
    setDeleting(true);
    try {
      const res = await fetch(`/smart-steps/api/notes/${note.id}`, { method: "DELETE" });
      if (!res.ok) throw new Error("Failed to delete");
      toast.success("Note deleted.");
      onDeleted?.(note.id);
      onClose();
    } catch (e) {
      toast.error(String(e));
    } finally {
      setDeleting(false);
      setConfirmDelete(false);
    }
  }

  const isBcba = type === "BCBA";
  const isBt   = type === "BT_SESSION";

  /* Only the therapist who ran the session owes the observation. The author is
     this note's own author when editing, and whoever is signed in when creating;
     the provider comes from the linked session. The server applies the same
     test, so the form can never refuse a save the API would accept (or offer
     one it would refuse). */
  const authorId = note?.userId ?? authSession?.user?.id ?? null;
  const linkedSessionProviderId =
    sessionsOnDate.find((s) => s.id === linkedSessionId)?.providerId
    ?? (note?.sessionId && note.sessionId === linkedSessionId ? note.session?.user?.id ?? null : null);
  const observationRequired = btObservationRequired({
    noteType: type,
    authorId,
    sessionProviderId: linkedSessionProviderId,
  });
  /* What Save would refuse, shown inline so the reason sits next to the field
     rather than only in a toast. Null while the field is acceptable. */
  const observationIssue = isBt ? btObservationSaveError(btObservation, observationRequired) : null;

  /** True while the narrative is still one of the generated service templates. */
  function isTemplateContent(text: string): boolean {
    if (!text.trim()) return true;
    /* An older note was seeded with whatever provider name was in the field at
       the time, which is not always the one it was finally saved with. Testing
       the plausible names is what lets an untouched legacy note be recognised
       as boilerplate and brought in line with the data; anything that matches
       none of them is treated as hand-written and is never overwritten. */
    const candidates = Array.from(new Set([provider, providerName, note?.user?.name ?? "", ""]));
    return BCBA_SERVICE_TYPES.some((st) =>
      candidates.some((p) => bcbaDefaultContent(st.id, clientName, p) === text)
    );
  }

  /**
   * Switching service type re-seeds the narrative, but only while it is still
   * boilerplate — a BCBA who has started writing never loses their text.
   */
  function handleServiceTypeChange(next: string) {
    setBcbaServiceType(next);
    if (!isEdit && isTemplateContent(content)) {
      setContent(bcbaDefaultContent(next, clientName, provider));
    }
  }

  return (
    <AnimatePresence>
      <motion.div
        key="note-modal-backdrop"
        className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/60 backdrop-blur-sm p-0 sm:p-4"
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        exit={{ opacity: 0 }}
        onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}
      >
        <motion.div
          key="note-modal-panel"
          className="relative flex flex-col w-full sm:max-w-3xl max-h-[96dvh] sm:max-h-[90vh] rounded-t-3xl sm:rounded-3xl border border-[var(--glass-border)] bg-[var(--background)] shadow-2xl overflow-hidden"
          initial={{ y: 60, opacity: 0 }}
          animate={{ y: 0, opacity: 1 }}
          exit={{ y: 60, opacity: 0 }}
          transition={{ type: "spring", damping: 28, stiffness: 320 }}
        >
          {/* Header */}
          <div className="flex items-center gap-3 border-b border-[var(--glass-border)] px-5 py-4 shrink-0">
            <div className="rounded-xl bg-[var(--accent-cyan)]/10 p-2 text-[var(--accent-cyan)]">
              <FileText className="h-5 w-5" />
            </div>
            <div className="flex-1 min-w-0">
              <p className="text-sm font-semibold text-[var(--foreground)]">
                {isEdit ? "Edit Note" : "New Note"}
              </p>
              {note?.isGenerated && (
                <p className="text-[11px] text-[var(--accent-cyan)] flex items-center gap-1">
                  <Sparkles className="h-3 w-3" /> Auto-generated — all fields editable
                </p>
              )}
            </div>
            <button type="button" onClick={onClose} className="rounded-xl p-2 text-zinc-400 hover:bg-white/10 hover:text-zinc-200">
              <X className="h-5 w-5" />
            </button>
          </div>

          {/* Body */}
          <div className="flex-1 overflow-y-auto p-5 space-y-5">

            {/* Note type selector */}
            <div>
              <label className="block text-xs font-semibold uppercase tracking-wide text-zinc-400 mb-2">Note Category</label>
              <div className="flex gap-2 flex-wrap">
                {NOTE_TYPES.map((nt) => (
                  <button
                    key={nt.id}
                    type="button"
                    onClick={() => setType(nt.id)}
                    className={`rounded-xl px-3.5 py-2 text-sm font-medium border transition-all ${
                      type === nt.id
                        ? "border-[var(--accent-cyan)] bg-[var(--accent-cyan)]/10 text-[var(--accent-cyan)]"
                        : "border-[var(--glass-border)] text-zinc-400 hover:text-zinc-200"
                    }`}
                  >
                    {nt.label}
                  </button>
                ))}
              </div>
            </div>

            {/* BCBA service info table */}
            {isBcba && (
              <div className="glass-card rounded-2xl p-4">
                <p className="text-xs font-semibold uppercase tracking-wide text-zinc-400 mb-3">Service Information</p>
                <div className="grid gap-3 sm:grid-cols-2">

                  <div>
                    <label className="block text-xs text-zinc-500 mb-1 flex items-center gap-1">
                      <Calendar className="h-3 w-3" /> Service Date
                    </label>
                    <input
                      type="date"
                      value={serviceDate}
                      onChange={(e) => setServiceDate(e.target.value)}
                      className="field-input w-full text-sm"
                    />
                  </div>

                  <div>
                    <label className="block text-xs text-zinc-500 mb-1 flex items-center gap-1">
                      <User className="h-3 w-3" /> Provider / BCBA
                    </label>
                    <ProviderSelect value={provider} onChange={setProvider} placeholder="Select provider..." />
                  </div>

                  <div>
                    <label className="block text-xs text-zinc-500 mb-1 flex items-center gap-1">
                      <Clock className="h-3 w-3" /> Time In
                    </label>
                    <TimeInput12h value={timeIn} onChange={setTimeIn} ariaLabel="Time in" />
                  </div>

                  <div>
                    <label className="block text-xs text-zinc-500 mb-1 flex items-center gap-1">
                      <Clock className="h-3 w-3" /> Time Out
                    </label>
                    <TimeInput12h value={timeOut} onChange={setTimeOut} ariaLabel="Time out" />
                  </div>

                  <div>
                    <label className="block text-xs text-zinc-500 mb-1 flex items-center gap-1">
                      <User className="h-3 w-3" /> {bcbaServiceType === "DSU" ? "BT / Therapist supervised" : "BT / Therapist for this service"}
                    </label>
                    <BtSelect value={btUserId} onChange={setBtUserId} />
                  </div>

                  <div>
                    <label className="block text-xs text-zinc-500 mb-1 flex items-center gap-1">
                      <CheckCircle className="h-3 w-3" /> Attendance
                    </label>
                    <div className="relative">
                      <select
                        value={attendance}
                        onChange={(e) => setAttendance(e.target.value)}
                        className="field-input w-full text-sm appearance-none pr-8"
                      >
                        {ATTENDANCE_OPTIONS.map((a) => (
                          <option key={a} value={a}>{a}</option>
                        ))}
                      </select>
                      <ChevronDown className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-zinc-500" />
                    </div>
                  </div>
                </div>

                {/* Generate from the data behind this service */}
                <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-[var(--glass-border)] pt-3">
                  <button
                    type="button"
                    onClick={() => {
                      if (!isTemplateContent(content) &&
                          !confirm("This will replace the note text with a fresh one generated from the session data. Continue?")) return;
                      void generateFromData({ force: true });
                    }}
                    disabled={generating}
                    className="tap-target inline-flex items-center gap-2 rounded-xl border border-[var(--accent-purple)]/50 bg-[var(--accent-purple)]/10 px-3 py-2 text-xs font-semibold text-[var(--accent-purple)] disabled:opacity-60"
                  >
                    <Wand2 className="h-3.5 w-3.5" />
                    {generating ? "Generating…" : "Generate from session data"}
                  </button>
                  <p className="text-[11px] text-zinc-500 flex-1 min-w-[12rem]">
                    Writes a {bcbaServiceLabel(bcbaServiceType).toLowerCase()} note from what was actually
                    entered for this date
                    {bcbaServiceType === "DSU" ? ", using only sessions marked as supervised" : ""}.
                  </p>
                </div>

                {genInfo && (
                  <p className="mt-2 text-[11px] text-[var(--accent-cyan)] flex items-center gap-1">
                    <Sparkles className="h-3 w-3 shrink-0" /> {genInfo}
                  </p>
                )}
                {genWarning && (
                  <p className="mt-2 text-[11px] text-amber-400 flex items-start gap-1">
                    <AlertCircle className="h-3 w-3 shrink-0 mt-0.5" /> {genWarning}
                  </p>
                )}
              </div>
            )}

            {/* BT Session info row */}
            {isBt && (
              <div className="glass-card rounded-2xl p-4">
                <p className="text-xs font-semibold uppercase tracking-wide text-zinc-400 mb-3">Session Information</p>
                <div className="grid gap-3 sm:grid-cols-3">
                  <div>
                    <label className="block text-xs text-zinc-500 mb-1">Session Date</label>
                    <input
                      type="date"
                      value={serviceDate}
                      onChange={(e) => setServiceDate(e.target.value)}
                      className="field-input w-full text-sm"
                    />
                  </div>
                  <div>
                    <label className="block text-xs text-zinc-500 mb-1">Provider / Therapist</label>
                    <ProviderSelect value={provider} onChange={setProvider} placeholder="Select therapist..." />
                  </div>
                  <div>
                    <label className="block text-xs text-zinc-500 mb-1">Attendance</label>
                    <div className="relative">
                      <select
                        value={attendance}
                        onChange={(e) => setAttendance(e.target.value)}
                        className="field-input w-full text-sm appearance-none pr-8"
                      >
                        {ATTENDANCE_OPTIONS.map((a) => (
                          <option key={a} value={a}>{a}</option>
                        ))}
                      </select>
                      <ChevronDown className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-zinc-500" />
                    </div>
                  </div>
                </div>
              </div>
            )}

            {/* Supervision recorded on the BT session this note is for */}
            {isBt && (
              <div className="glass-card rounded-2xl p-4">
                <p className="text-xs font-semibold uppercase tracking-wide text-zinc-400 mb-1 flex items-center gap-1.5">
                  <Eye className="h-3.5 w-3.5 text-[var(--accent-purple)]" /> Supervision
                </p>
                <p className="text-[11px] text-zinc-500 mb-3">
                  Whether a BCBA supervised this session and when. A Direct Supervision note is
                  generated from exactly this, so it is saved on the session itself.
                </p>

                <div className="grid gap-3 sm:grid-cols-2">
                  <div className="sm:col-span-2">
                    <label className="block text-xs text-zinc-500 mb-1">Session this note is for</label>
                    <div className="relative">
                      <select
                        value={linkedSessionId ?? ""}
                        onChange={(e) => { setLinkedSessionId(e.target.value || null); setSupPrefilledFor(null); }}
                        className="field-input w-full text-sm appearance-none pr-8"
                      >
                        <option value="">
                          {sessionsOnDate.length === 0 ? "No sessions on this date" : "Select the session…"}
                        </option>
                        {sessionsOnDate.map((sess) => (
                          <option key={sess.id} value={sess.id}>
                            {formatClockRange12h(toClockString(sess.startedAt), sess.endedAt ? toClockString(sess.endedAt) : null)}
                            {sess.therapistName ? ` · ${sess.therapistName}` : ""}
                            {` · ${sess.trialCount} trial${sess.trialCount !== 1 ? "s" : ""}`}
                            {sess.supervised ? " · supervised" : ""}
                          </option>
                        ))}
                      </select>
                      <ChevronDown className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-zinc-500" />
                    </div>
                  </div>

                  <label className={`sm:col-span-2 flex items-center gap-2.5 ${linkedSessionId ? "cursor-pointer" : "opacity-50"}`}>
                    <input
                      type="checkbox"
                      checked={supervised}
                      disabled={!linkedSessionId}
                      onChange={(e) => {
                        setSupervised(e.target.checked);
                        if (!e.target.checked) { setSupervisorId(""); setSupTimeIn(""); setSupTimeOut(""); }
                      }}
                      className="h-4 w-4 rounded border-[var(--glass-border)] accent-[var(--accent-purple)]"
                    />
                    <span className="text-sm font-medium text-[var(--foreground)]">A BCBA supervised this session</span>
                  </label>

                  {supervised && linkedSessionId && (
                    <>
                      <div className="sm:col-span-2">
                        <label className="block text-xs text-zinc-500 mb-1">Supervising BCBA</label>
                        <BtSelect value={supervisorId} onChange={setSupervisorId} placeholder="Supervising BCBA (optional)" />
                      </div>
                      <div>
                        <label className="block text-xs text-zinc-500 mb-1 flex items-center gap-1">
                          <Clock className="h-3 w-3" /> Supervision Time In
                        </label>
                        <TimeInput12h value={supTimeIn} onChange={setSupTimeIn} ariaLabel="Supervision time in" />
                      </div>
                      <div>
                        <label className="block text-xs text-zinc-500 mb-1 flex items-center gap-1">
                          <Clock className="h-3 w-3" /> Supervision Time Out
                        </label>
                        <TimeInput12h value={supTimeOut} onChange={setSupTimeOut} ariaLabel="Supervision time out" />
                      </div>
                      <p className="sm:col-span-2 text-[11px] text-zinc-500">
                        Leave the times empty if the BCBA was present for the whole session.
                      </p>
                    </>
                  )}
                </div>
              </div>
            )}

            {/* General note date + provider */}
            {!isBcba && !isBt && (
              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <label className="block text-xs text-zinc-500 mb-1">Note Date</label>
                  <input
                    type="date"
                    value={serviceDate}
                    onChange={(e) => setServiceDate(e.target.value)}
                    className="field-input w-full text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs text-zinc-500 mb-1">Author / Provider</label>
                  <ProviderSelect value={provider} onChange={setProvider} placeholder="Select provider..." />
                </div>
              </div>
            )}

            {/* Title + (for BCBA notes) the service-type dropdown that names it */}
            <div className={`grid gap-3 ${isBcba ? "sm:grid-cols-[minmax(0,1fr)_15rem]" : ""}`}>
              <div>
                <label className="block text-xs text-zinc-500 mb-1">Title</label>
                <input
                  type="text"
                  value={title}
                  onChange={(e) => { setTitle(e.target.value); setTitleTouched(true); }}
                  placeholder={
                    isBcba ? `${bcbaServiceLabel(bcbaServiceType)} Note – Date`
                    : isBt ? "BT Session Note – Date"
                    : "Note title"
                  }
                  className="field-input w-full text-sm"
                />
              </div>

              {isBcba && (
                <div>
                  <label className="block text-xs text-zinc-500 mb-1">Note Type</label>
                  <div className="relative">
                    <select
                      value={bcbaServiceType}
                      onChange={(e) => handleServiceTypeChange(e.target.value)}
                      className="field-input w-full text-sm appearance-none pr-8"
                    >
                      {BCBA_SERVICE_TYPES.map((st) => (
                        <option key={st.id} value={st.id}>{st.label} ({st.code})</option>
                      ))}
                    </select>
                    <ChevronDown className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-zinc-500" />
                  </div>
                </div>
              )}
            </div>

            {/* Main narrative / content */}
            <div>
              <label className="block text-xs font-semibold uppercase tracking-wide text-zinc-400 mb-2">
                {isBcba ? "Narrative" : isBt ? "Session Content" : "Note Content"}
              </label>
              <textarea
                value={content}
                onChange={(e) => setContent(e.target.value)}
                rows={isBcba ? 8 : 12}
                placeholder={
                  isBcba
                    ? "Describe services provided, observations, and clinical rationale…"
                    : isBt
                    ? "Session summary, goals addressed, progress, behavioral observations…"
                    : "Note content…"
                }
                className="field-input w-full resize-y text-sm font-mono leading-relaxed"
              />
              <p className="text-[11px] text-zinc-600 mt-1">Fully editable. All formatting is preserved.</p>
            </div>

            {/* The BT's own observation — required on a session note. The
                generated narrative covers the data; this covers the session. */}
            {isBt && (
              <div>
                <label className="block text-xs font-semibold uppercase tracking-wide text-zinc-400 mb-2">
                  {observationRequired ? BT_OBSERVATION_LABEL : BT_OBSERVATION_LABEL_OTHER}
                  {observationRequired
                    ? <span className="ml-1.5 text-rose-400 normal-case font-medium">required</span>
                    : <span className="ml-1.5 text-zinc-500 normal-case font-medium">optional</span>}
                </label>
                <textarea
                  value={btObservation}
                  onChange={(e) => setBtObservation(e.target.value)}
                  rows={4}
                  placeholder="e.g. Came in tired after a long day at school and needed extra breaks. Did well once we moved to the floor. Mom mentioned he has been waking up early."
                  className={`field-input w-full resize-y text-sm ${
                    observationIssue ? "border-rose-500/50 focus:border-rose-500/70" : ""
                  }`}
                />
                <p className={`text-[11px] mt-1 ${observationIssue ? "text-rose-400" : "text-zinc-600"}`}>
                  {observationIssue ?? (observationRequired ? BT_OBSERVATION_HINT : BT_OBSERVATION_OPTIONAL_HINT)}
                </p>
              </div>
            )}

            {/* Recommendations — BCBA notes. BT notes no longer carry one
                (removed 2026-12-14); the box shows on a BT note only if it
                already holds text somebody typed. */}
            {(isBcba || (isBt && !!note?.recommendations?.trim())) && (
              <div>
                <label className="block text-xs font-semibold uppercase tracking-wide text-zinc-400 mb-2">Recommendations</label>
                <textarea
                  value={recommendations}
                  onChange={(e) => setRecommendations(e.target.value)}
                  rows={4}
                  placeholder="Clinical recommendations for the treatment team…"
                  className="field-input w-full resize-y text-sm"
                />
              </div>
            )}

            {/* Next Session Focus — removed from BT notes 2026-12-14; shown
                only when the note already holds text somebody typed. */}
            {isBt && !!note?.nextSteps?.trim() && (
              <div>
                <label className="block text-xs font-semibold uppercase tracking-wide text-zinc-400 mb-2">Next Session Focus</label>
                <textarea
                  value={nextSteps}
                  onChange={(e) => setNextSteps(e.target.value)}
                  rows={3}
                  placeholder="Focus areas and targets for the next session…"
                  className="field-input w-full resize-y text-sm"
                />
              </div>
            )}

          </div>

          {/* Footer */}
          <div className="shrink-0 border-t border-[var(--glass-border)] px-5 py-4 flex items-center gap-3">
            {isEdit && onDeleted && (
              <button
                type="button"
                onClick={handleDelete}
                disabled={deleting}
                className={`tap-target inline-flex items-center gap-2 rounded-xl px-4 py-2.5 text-sm font-medium transition-all disabled:opacity-50 ${
                  confirmDelete
                    ? "bg-rose-500/20 text-rose-400 border border-rose-500/40"
                    : "text-zinc-500 hover:text-rose-400 border border-transparent hover:border-rose-500/30"
                }`}
              >
                <Trash2 className="h-4 w-4" />
                {deleting ? "Deleting…" : confirmDelete ? "Confirm delete" : "Delete"}
              </button>
            )}
            {confirmDelete && (
              <button
                type="button"
                onClick={() => setConfirmDelete(false)}
                className="text-xs text-zinc-500 hover:text-zinc-300"
              >
                Cancel
              </button>
            )}
            <div className="flex-1" />
            <button
              type="button"
              onClick={handlePrint}
              className="tap-target inline-flex items-center gap-2 rounded-xl px-4 py-2.5 text-sm text-zinc-400 border border-[var(--glass-border)] hover:text-zinc-200"
              title="Export this note to PDF"
            >
              <Printer className="h-4 w-4" />
              PDF
            </button>
            <button
              type="button"
              onClick={onClose}
              className="tap-target rounded-xl px-4 py-2.5 text-sm text-zinc-400 border border-[var(--glass-border)] hover:text-zinc-200"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={handleSave}
              disabled={saving}
              className="btn-primary tap-target inline-flex items-center gap-2 rounded-xl px-5 py-2.5 text-sm font-semibold disabled:opacity-60"
            >
              <Save className="h-4 w-4" />
              {saving ? "Saving…" : isEdit ? "Save Changes" : "Save Note"}
            </button>
          </div>
        </motion.div>
      </motion.div>
    </AnimatePresence>
  );
}
