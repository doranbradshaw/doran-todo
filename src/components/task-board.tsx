import { useCallback, useEffect, useId, useRef, useState } from "react";
import { Check, Cloud, CloudOff, KeyRound, Mic, MoreHorizontal, Palette, Plus, RefreshCw, X } from "lucide-react";
import { InstallPrompt } from "@/components/install-prompt";
import { ListSheet, type ListDraft } from "@/components/list-sheet";
import { type SyncState, loadKey, saveKey, syncOnce } from "@/lib/sync";
import { useSpeech } from "@/lib/use-speech";
import { type Theme, THEME_LABEL, applyTheme, loadTheme, nextTheme, saveTheme } from "@/lib/theme";
import {
  DEFAULT_LISTS,
  LIST_NAME_MAX,
  LISTS_KEY,
  MAX_LISTS,
  PRIORITIES,
  PROTECTED_LIST_IDS,
  SEED,
  STORAGE_KEY,
  type ListId,
  type Priority,
  type Task,
  type TaskList,
  codeFor,
  formatAdded,
  formatStatus,
  handoffText,
  listById,
  liveLists,
  mergeLists,
  mergeTasks,
  nextSeq,
  openCount,
  parseLists,
  parseTasks,
  priorityLabel,
  sortTasks,
  taskCode,
  urgentCount,
} from "@/lib/tasks";

/** How each sync state reads in the ⋯ menu. */
const SYNC_VIEW: Record<
  SyncState,
  { label: string; Icon: typeof Cloud; tone: string; spin?: boolean }
> = {
  idle: { label: "Sync", Icon: Cloud, tone: "text-muted" },
  syncing: { label: "Syncing…", Icon: RefreshCw, tone: "text-muted", spin: true },
  synced: { label: "Synced", Icon: Cloud, tone: "text-muted" },
  offline: { label: "Offline · saved here", Icon: CloudOff, tone: "text-muted" },
  unauthorized: { label: "Sync off · set key", Icon: KeyRound, tone: "text-accent" },
  error: { label: "Sync problem · retry", Icon: CloudOff, tone: "text-accent" },
};

type Draft = {
  mode: "create" | "edit";
  id?: string;
  title: string;
  list: ListId;
  priority: Priority;
  urgent: boolean;
};

function cx(...parts: Array<string | false | null | undefined>) {
  return parts.filter(Boolean).join(" ");
}

function loadTasks(): Task[] {
  if (typeof window === "undefined") return SEED;
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return SEED;
    return parseTasks(raw) ?? SEED;
  } catch {
    // Safari private mode / storage blocked: run in-memory for this session.
    return SEED;
  }
}

function saveTasks(tasks: Task[]) {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(tasks));
  } catch {
    /* storage unavailable — nothing to do */
  }
}

/** The lists on this device, always including the two protected defaults. */
function loadLists(): TaskList[] {
  if (typeof window === "undefined") return DEFAULT_LISTS;
  let lists: TaskList[] = [];
  try {
    const raw = window.localStorage.getItem(LISTS_KEY);
    lists = (raw && parseLists(raw)) || [];
  } catch {
    /* storage blocked — fall back to the defaults */
  }
  if (lists.length === 0) return DEFAULT_LISTS;
  for (const fallback of DEFAULT_LISTS) {
    if (!lists.some((list) => list.id === fallback.id)) lists = [...lists, fallback];
  }
  return lists;
}

function saveLists(lists: TaskList[]) {
  try {
    window.localStorage.setItem(LISTS_KEY, JSON.stringify(lists));
  } catch {
    /* ignore */
  }
}

const nowIso = () => new Date().toISOString();

/** "call the supplier" + "about fittings" → "Call the supplier about fittings" */
function joinSpeech(base: string, spoken: string): string {
  const head = base.trim();
  const text = head ? `${head} ${spoken}` : spoken.charAt(0).toUpperCase() + spoken.slice(1);
  return text.slice(0, 180);
}

export function TaskBoard() {
  const [tasks, setTasks] = useState<Task[]>(SEED);
  const [lists, setLists] = useState<TaskList[]>(DEFAULT_LISTS);
  const [ready, setReady] = useState(false);
  const [active, setActive] = useState<ListId>("business");
  const [draft, setDraft] = useState<Draft | null>(null);
  const [listDraft, setListDraft] = useState<ListDraft | null>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const [now, setNow] = useState<Date | null>(null);
  const [canShare, setCanShare] = useState(false);
  const [key, setKey] = useState("");
  const [keyInput, setKeyInput] = useState("");
  const [keyPrompt, setKeyPrompt] = useState(false);
  const [sync, setSync] = useState<SyncState>("idle");
  const [theme, setTheme] = useState<Theme>(loadTheme);
  const menuRef = useRef<HTMLDivElement>(null);
  const titleId = useId();

  // Latest values for the sync routine, which runs from timers and events.
  const tasksRef = useRef(tasks);
  tasksRef.current = tasks;
  const listsRef = useRef(lists);
  listsRef.current = lists;
  const keyRef = useRef(key);
  keyRef.current = key;
  const inFlight = useRef(false);
  const queued = useRef(false);

  const runSync = useCallback(async () => {
    if (!keyRef.current) {
      setSync("unauthorized");
      return;
    }
    if (inFlight.current) {
      queued.current = true; // something changed mid-request: go again after
      return;
    }
    inFlight.current = true;
    setSync("syncing");
    const result = await syncOnce(
      { tasks: tasksRef.current, lists: listsRef.current },
      keyRef.current,
    );
    inFlight.current = false;
    if (result.ok) {
      setTasks((current) => mergeTasks(current, result.board.tasks));
      setLists((current) => mergeLists(current, result.board.lists));
      setSync("synced");
    } else {
      setSync(result.state);
      if (result.state === "unauthorized") setKeyPrompt(true);
    }
    if (queued.current) {
      queued.current = false;
      void runSync();
    }
  }, []);

  // Speak-to-text into the task box. We remember what was typed before the
  // mic started so interim guesses replace each other instead of piling up.
  const speechBase = useRef("");
  const speech = useSpeech((text) => {
    setDraft((current) => (current ? { ...current, title: joinSpeech(speechBase.current, text) } : current));
  });

  function startSpeech() {
    if (speech.status === "denied") {
      setToast("Microphone blocked — allow it in your browser settings");
      return;
    }
    speechBase.current = draft?.title ?? "";
    speech.toggle();
  }

  useEffect(() => {
    setTasks(loadTasks());
    setLists(loadLists());
    setReady(true);
    setNow(new Date());
    setCanShare(typeof navigator.share === "function");
    const storedKey = loadKey();
    setKey(storedKey);
    if (!storedKey) setKeyPrompt(true);
    const clock = window.setInterval(() => setNow(new Date()), 30_000);
    // Quiet background refresh so edits from the laptop show up on the phone.
    const poll = window.setInterval(() => {
      if (document.visibilityState === "visible") void runSync();
    }, 60_000);
    const onOnline = () => void runSync();
    window.addEventListener("online", onOnline);

    // Home-screen shortcut "Add a task" opens the app at /?add=1.
    const params = new URLSearchParams(window.location.search);
    if (params.get("add") === "1") {
      setDraft({ mode: "create", title: "", list: "business", priority: 3, urgent: false });
      window.history.replaceState(null, "", window.location.pathname);
    }

    // Coming back from the background (switching apps) — refresh the clock
    // and pick up any changes made in another tab.
    const onVisible = () => {
      if (document.visibilityState !== "visible") return;
      setNow(new Date());
      setTasks((current) => mergeTasks(current, loadTasks()));
      setLists((current) => mergeLists(current, loadLists()));
      void runSync();
    };
    document.addEventListener("visibilitychange", onVisible);

    return () => {
      window.clearInterval(clock);
      window.clearInterval(poll);
      window.removeEventListener("online", onOnline);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [runSync]);

  // First sync as soon as we have a key (and whenever the key changes).
  useEffect(() => {
    if (!ready) return;
    void runSync();
  }, [ready, key, runSync]);

  // Every change: save locally right away, push to the cloud shortly after.
  useEffect(() => {
    if (!ready) return;
    saveTasks(tasks);
    saveLists(lists);
    const timer = window.setTimeout(() => void runSync(), 800);
    return () => window.clearTimeout(timer);
  }, [tasks, lists, ready, runSync]);

  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => setToast(null), 2200);
    return () => window.clearTimeout(timer);
  }, [toast]);

  useEffect(() => {
    if (!menuOpen) return;
    function onPointer(event: PointerEvent) {
      if (!menuRef.current?.contains(event.target as Node)) setMenuOpen(false);
    }
    function onKey(event: KeyboardEvent) {
      if (event.key === "Escape") setMenuOpen(false);
    }
    window.addEventListener("pointerdown", onPointer);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("pointerdown", onPointer);
      window.removeEventListener("keydown", onKey);
    };
  }, [menuOpen]);

  // The list being viewed. If it was deleted, fall back to Business.
  const allLists = liveLists(lists);
  const current = listById(lists, active) ?? allLists[0];
  const businessName = listById(lists, "business")?.name ?? "Business";
  const personalName = listById(lists, "personal")?.name ?? "Personal";
  const urgentOpen = urgentCount(tasks);
  const visible = sortTasks(tasks.filter((task) => task.list === current.id));
  const stamp = now ? formatStatus(now) : "TODAY";
  const syncView = SYNC_VIEW[sync];
  // Sync is the one thing hidden in the menu that can still need the user,
  // so the ⋯ button wears a dot when it does.
  const needsAttention = sync === "unauthorized" || sync === "error";

  function toggleDone(id: string) {
    setTasks((current) =>
      current.map((task) =>
        task.id === id ? { ...task, done: !task.done, updatedAt: nowIso() } : task,
      ),
    );
  }

  function openCreate() {
    setMenuOpen(false);
    setDraft({ mode: "create", title: "", list: current.id, priority: 3, urgent: false });
  }

  function openEdit(task: Task) {
    setDraft({
      mode: "edit",
      id: task.id,
      title: task.title,
      list: task.list,
      priority: task.priority,
      urgent: task.urgent,
    });
  }

  function saveDraft() {
    if (!draft) return;
    const title = draft.title.trim();
    if (!title) return;
    if (draft.mode === "create") {
      setTasks((current) => [
        ...current,
        {
          id: crypto.randomUUID(),
          seq: nextSeq(current, draft.list),
          list: draft.list,
          title,
          priority: draft.priority,
          urgent: draft.urgent,
          done: false,
          createdAt: nowIso(),
          updatedAt: nowIso(),
        },
      ]);
    } else {
      setTasks((current) =>
        current.map((task) => {
          if (task.id !== draft.id) return task;
          const moved = task.list !== draft.list;
          return {
            ...task,
            title,
            list: draft.list,
            priority: draft.priority,
            urgent: draft.urgent,
            seq: moved ? nextSeq(current, draft.list) : task.seq,
            updatedAt: nowIso(),
          };
        }),
      );
    }
    setActive(draft.list);
    setDraft(null);
  }

  function deleteDraft() {
    if (!draft?.id) return;
    // Keep a hidden "deleted" copy so the delete reaches every other device.
    setTasks((current) =>
      current.map((task) =>
        task.id === draft.id ? { ...task, deleted: true, updatedAt: nowIso() } : task,
      ),
    );
    setDraft(null);
  }

  function openNewList() {
    setMenuOpen(false);
    if (allLists.length >= MAX_LISTS) {
      setToast(`You can have up to ${MAX_LISTS} lists`);
      return;
    }
    setListDraft({ mode: "create", name: "", confirmDelete: false, taskCount: 0, deletable: false });
  }

  function openEditList() {
    setMenuOpen(false);
    setListDraft({
      mode: "edit",
      id: current.id,
      name: current.name,
      confirmDelete: false,
      taskCount: tasks.filter((task) => task.list === current.id && !task.deleted).length,
      deletable: !PROTECTED_LIST_IDS.has(current.id),
    });
  }

  function saveListDraft() {
    if (!listDraft) return;
    const name = listDraft.name.trim().slice(0, LIST_NAME_MAX);
    if (!name) return;
    if (listDraft.mode === "create") {
      const list: TaskList = {
        id: crypto.randomUUID(),
        code: codeFor(name, allLists.map((item) => item.code)),
        name,
        updatedAt: nowIso(),
      };
      setLists((current) => [...current, list]);
      setActive(list.id);
    } else {
      setLists((current) =>
        current.map((list) =>
          list.id === listDraft.id ? { ...list, name, updatedAt: nowIso() } : list,
        ),
      );
    }
    setListDraft(null);
  }

  function deleteListDraft() {
    if (!listDraft?.id || !listDraft.deletable) return;
    const id = listDraft.id;
    // Tombstone the list and its tasks so the delete reaches every device.
    setLists((current) =>
      current.map((list) => (list.id === id ? { ...list, deleted: true, updatedAt: nowIso() } : list)),
    );
    setTasks((current) =>
      current.map((task) =>
        task.list === id && !task.deleted ? { ...task, deleted: true, updatedAt: nowIso() } : task,
      ),
    );
    setActive("business");
    setListDraft(null);
    setToast("List deleted");
  }

  function switchTheme() {
    const next = nextTheme(theme);
    setTheme(next);
    applyTheme(next);
    saveTheme(next);
    setToast(`${THEME_LABEL[next]} theme`);
  }

  function submitKey() {
    const next = keyInput.trim();
    if (!next) return;
    saveKey(next);
    setKey(next);
    setKeyInput("");
    setKeyPrompt(false);
  }

  function briefing() {
    return handoffText(tasks, lists, now ?? new Date());
  }

  function downloadBoard() {
    const text = briefing();
    const blob = new Blob([text], { type: "text/plain;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = "doran-to-do-lists.txt";
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
    setToast("Board downloaded");
  }

  async function shareBoard() {
    setMenuOpen(false);
    const text = briefing();
    try {
      await navigator.share({ title: "Doran's To-Do Lists", text });
    } catch (error) {
      if (error instanceof DOMException && error.name === "AbortError") return;
      setToast("Couldn't share — try Download board");
    }
  }

  return (
    <div className="min-h-dvh bg-bg text-fg">
      <div className="mx-auto flex min-h-dvh w-full max-w-md flex-col px-5 pt-5 pb-32">
        {/* Just two controls. Everything else lives behind the ⋯ menu so the
            top of the screen belongs to the tasks. */}
        <header className="flex items-center justify-end gap-0.5">
          <button
            type="button"
            className="grid size-11 place-items-center rounded-full text-accent"
            aria-label={`Switch colour theme (now ${THEME_LABEL[theme]})`}
            onClick={switchTheme}
          >
            <Palette className="size-5" strokeWidth={2.25} />
          </button>
          <div className="relative" ref={menuRef}>
            <button
              type="button"
              className="relative grid size-11 place-items-center rounded-full text-fg"
              aria-expanded={menuOpen}
              aria-haspopup="menu"
              aria-label={needsAttention ? "More — sync needs attention" : "More"}
              onClick={() => setMenuOpen((open) => !open)}
            >
              <MoreHorizontal className="size-5" strokeWidth={2.25} />
              {/* A dot is the only hint left that sync wants something. */}
              {needsAttention && (
                <span
                  className="absolute top-2 right-2 size-2 rounded-full bg-accent"
                  aria-hidden="true"
                />
              )}
            </button>
            {menuOpen && (
              <div
                role="menu"
                className="absolute top-full right-0 z-20 mt-1 w-56 rounded-2xl border border-line bg-card p-1"
              >
                <button
                  type="button"
                  role="menuitem"
                  className={cx(
                    "flex w-full items-center gap-2 rounded-xl px-3 py-3 text-left text-sm font-semibold",
                    syncView.tone,
                  )}
                  onClick={() => {
                    setMenuOpen(false);
                    if (sync === "unauthorized") setKeyPrompt(true);
                    else void runSync();
                  }}
                >
                  <syncView.Icon
                    className={cx("size-4 shrink-0", syncView.spin && "animate-spin")}
                    strokeWidth={2.5}
                  />
                  {syncView.label}
                </button>
                <div className="my-1 h-px bg-line" />
                <button
                  type="button"
                  role="menuitem"
                  className="block w-full rounded-xl px-3 py-3 text-left text-sm font-semibold"
                  onClick={() => {
                    setMenuOpen(false);
                    setKeyPrompt(true);
                  }}
                >
                  Board key…
                </button>
                <button
                  type="button"
                  role="menuitem"
                  className="block w-full truncate rounded-xl px-3 py-3 text-left text-sm font-semibold"
                  onClick={openEditList}
                >
                  Edit “{current.name}” list…
                </button>
                {canShare && (
                  <button
                    type="button"
                    role="menuitem"
                    className="block w-full rounded-xl px-3 py-3 text-left text-sm font-semibold"
                    onClick={shareBoard}
                  >
                    Share…
                  </button>
                )}
                <button
                  type="button"
                  role="menuitem"
                  className="block w-full rounded-xl px-3 py-3 text-left text-sm font-semibold"
                  onClick={() => {
                    setMenuOpen(false);
                    downloadBoard();
                  }}
                >
                  Download board
                </button>
              </div>
            )}
          </div>
        </header>

        {keyPrompt && (
          <form
            className="install-banner flex-wrap"
            onSubmit={(event) => {
              event.preventDefault();
              submitKey();
            }}
          >
            <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-accent text-ink">
              <KeyRound className="size-5" strokeWidth={2.5} />
            </span>
            <p>
              <strong>Sync across your devices</strong>
              Enter your board key once on this device.
            </p>
            <button
              type="button"
              className="grid size-10 shrink-0 place-items-center rounded-full text-muted"
              aria-label="Not now"
              onClick={() => setKeyPrompt(false)}
            >
              <X className="size-5" />
            </button>
            <div className="flex w-full gap-2">
              <input
                type="password"
                value={keyInput}
                onChange={(event) => setKeyInput(event.target.value)}
                autoComplete="current-password"
                placeholder="Board key"
                aria-label="Board key"
                className="h-11 min-w-0 flex-1 rounded-full border border-line bg-bg px-4 text-base text-fg outline-none placeholder:text-faint focus:border-accent"
              />
              <button
                type="submit"
                className="h-11 shrink-0 rounded-full bg-accent px-5 text-xs font-extrabold tracking-widest text-ink uppercase"
              >
                Save
              </button>
            </div>
          </form>
        )}

        <InstallPrompt />

        <h1 className="display mt-8">
          GET IT <span className="text-accent">DONE.</span>
        </h1>
        <p className="mt-4 max-w-sm text-base leading-relaxed text-muted">
          Urgent first, then priority, then oldest, so nothing drags.
        </p>

        <section className="mt-6 grid grid-cols-3 gap-2" aria-label="Open counts">
          <Stat value={openCount(tasks, "business")} label={businessName} />
          <Stat value={openCount(tasks, "personal")} label={personalName} />
          <Stat value={urgentOpen} label="Urgent" highlight={urgentOpen > 0} />
        </section>

        <div className="mt-5 h-px bg-line" />

        <div className="mt-4 flex items-center gap-2">
          <div
            role="tablist"
            aria-label="Lists"
            className="flex min-w-0 flex-1 gap-2 overflow-x-auto pb-1 [scrollbar-width:none]"
          >
            {allLists.map((list) => (
              <ListTab
                key={list.id}
                name={list.name}
                count={openCount(tasks, list.id)}
                selected={list.id === current.id}
                onSelect={() => setActive(list.id)}
              />
            ))}
          </div>
          <button
            type="button"
            className="grid size-12 shrink-0 place-items-center rounded-full border border-ring text-accent"
            aria-label="New list"
            onClick={openNewList}
          >
            <Plus className="size-5" strokeWidth={2.5} />
          </button>
        </div>

        <ul className="mt-5 flex flex-col gap-2">
          {visible.length === 0 && (
            <li className="rounded-3xl border border-dashed border-line px-5 py-10 text-center">
              <p className="text-lg font-semibold">Nothing in {current.name} yet.</p>
              <p className="mt-2 text-sm leading-relaxed text-muted">
                Hit the plus button and choose {current.name}.
              </p>
            </li>
          )}
          {visible.map((task, index) => (
            <TaskCard
              key={task.id}
              task={task}
              index={index + 1}
              code={taskCode(task, listById(lists, task.list)?.code ?? "?")}
              onToggle={() => toggleDone(task.id)}
              onEdit={() => openEdit(task)}
            />
          ))}
        </ul>

        <p className="status-note mt-8 text-sm leading-relaxed">
          <span className="font-extrabold tracking-wide text-accent uppercase">
            Status as of {stamp}.
          </span>{" "}
          <span className="text-muted">
            Finished items show a ticked box and get crossed out.
          </span>
        </p>
      </div>

      <button type="button" className="fab" aria-label="Add a task" onClick={openCreate}>
        <Plus className="size-8" strokeWidth={2.5} />
      </button>

      <ListSheet
        draft={listDraft}
        onChange={setListDraft}
        onSave={saveListDraft}
        onDelete={deleteListDraft}
        onClose={() => setListDraft(null)}
      />

      <TaskSheet
        draft={draft}
        titleId={titleId}
        lists={allLists}
        speech={speech}
        onChange={setDraft}
        onSave={saveDraft}
        onDelete={deleteDraft}
        onClose={() => setDraft(null)}
        startSpeech={startSpeech}
      />

      {toast && (
        <p className="toast" role="status">
          {toast}
        </p>
      )}
    </div>
  );
}

type SpeechState = ReturnType<typeof useSpeech>;

function TaskSheet({
  draft,
  titleId,
  lists,
  speech,
  onChange,
  onSave,
  onDelete,
  onClose,
  startSpeech,
}: {
  draft: Draft | null;
  titleId: string;
  lists: TaskList[];
  speech: SpeechState;
  onChange: (draft: Draft) => void;
  onSave: () => void;
  onDelete: () => void;
  onClose: () => void;
  startSpeech: () => void;
}) {
  const dialogRef = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (draft && !dialog.open) dialog.showModal();
    if (!draft && dialog.open) dialog.close();
  }, [draft]);

  return (
    <dialog
      ref={dialogRef}
      className="sheet"
      aria-labelledby={titleId}
      onClose={onClose}
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      {draft && (
        <form
          className="px-5 pt-4 pb-6"
          onSubmit={(event) => {
            event.preventDefault();
            onSave();
          }}
        >
          <div className="mx-auto mb-4 h-1 w-10 rounded-full bg-line" />
          <div className="flex items-center justify-between gap-3">
            <h2 id={titleId} className="text-lg font-extrabold tracking-tight">
              {draft.mode === "create" ? "New task" : "Edit task"}
            </h2>
            <button
              type="button"
              className="grid size-11 place-items-center rounded-full text-muted"
              aria-label="Close"
              onClick={onClose}
            >
              <X className="size-5" />
            </button>
          </div>

          <fieldset className="mt-4">
            <legend className="text-xs font-bold tracking-widest text-faint uppercase">List</legend>
            <div className="mt-2 flex flex-wrap gap-2">
              {lists.map((list) => (
                <button
                  key={list.id}
                  type="button"
                  aria-pressed={draft.list === list.id}
                  className={cx(
                    "h-11 min-w-[6rem] flex-1 rounded-full px-3 text-sm font-bold tracking-widest uppercase",
                    draft.list === list.id ? "bg-accent text-ink" : "border border-ring text-fg",
                  )}
                  onClick={() => onChange({ ...draft, list: list.id })}
                >
                  {list.name}
                </button>
              ))}
            </div>
          </fieldset>

          <label className="mt-5 block text-xs font-bold tracking-widest text-faint uppercase" htmlFor="task-title">
            Task
          </label>
          <div className="relative mt-2">
            <input
              id="task-title"
              value={draft.title}
              onChange={(event) => onChange({ ...draft, title: event.target.value })}
              maxLength={180}
              required
              autoFocus
              placeholder={speech.status === "listening" ? "Listening…" : "What needs doing?"}
              className={cx(
                "w-full rounded-2xl border bg-card py-3 pl-4 text-base text-fg outline-none placeholder:text-faint focus:border-accent",
                speech.status === "unsupported" ? "pr-4" : "pr-14",
                speech.status === "listening" ? "border-accent" : "border-line",
              )}
            />
            {speech.status !== "unsupported" && (
              <button
                type="button"
                className={cx(
                  "mic absolute top-1/2 right-1.5 grid size-10 -translate-y-1/2 place-items-center rounded-full",
                  speech.status === "listening" ? "mic-live bg-accent text-ink" : "text-muted",
                )}
                aria-label={speech.status === "listening" ? "Stop listening" : "Speak the task"}
                aria-pressed={speech.status === "listening"}
                onClick={startSpeech}
              >
                <Mic className="size-5" strokeWidth={2.25} />
              </button>
            )}
          </div>

          <fieldset className="mt-5">
            <legend className="text-xs font-bold tracking-widest text-faint uppercase">Priority</legend>
            <div className="mt-2 grid grid-cols-2 gap-2">
              {PRIORITIES.map((item) => (
                <button
                  key={item.value}
                  type="button"
                  aria-pressed={draft.priority === item.value}
                  className={cx(
                    "h-11 rounded-full text-sm font-bold tracking-widest",
                    draft.priority === item.value
                      ? "bg-accent text-ink"
                      : "border border-ring text-fg",
                  )}
                  onClick={() => onChange({ ...draft, priority: item.value })}
                >
                  {item.label}
                </button>
              ))}
            </div>
          </fieldset>

          <button
            type="button"
            role="switch"
            aria-checked={draft.urgent}
            className="mt-5 flex w-full items-center justify-between rounded-2xl border border-line px-4 py-3 text-left"
            onClick={() => onChange({ ...draft, urgent: !draft.urgent })}
          >
            <span>
              <span className="block text-sm font-semibold">Urgent</span>
              <span className="block text-xs text-muted">Jumps ahead of every other task</span>
            </span>
            <span
              className={cx(
                "relative h-7 w-12 shrink-0 rounded-full",
                draft.urgent ? "bg-accent" : "bg-ring",
              )}
            >
              <span
                className={cx(
                  "absolute top-0.5 size-6 rounded-full bg-fg",
                  draft.urgent ? "left-5" : "left-0.5",
                )}
              />
            </span>
          </button>

          <button
            type="submit"
            className="mt-6 h-12 w-full rounded-full bg-accent text-sm font-extrabold tracking-widest text-ink uppercase"
          >
            {draft.mode === "create" ? "Add to list" : "Save changes"}
          </button>
          {draft.mode === "edit" && (
            <button
              type="button"
              className="mt-2 h-12 w-full rounded-full border border-ring text-sm font-bold tracking-widest text-fg uppercase"
              onClick={onDelete}
            >
              Delete task
            </button>
          )}
        </form>
      )}
    </dialog>
  );
}

function Stat({
  value,
  label,
  highlight,
}: {
  value: number;
  label: string;
  highlight?: boolean;
}) {
  return (
    <div className="rounded-2xl border border-line bg-card px-2 py-2.5 text-center">
      <p
        className={cx(
          "text-2xl leading-none font-semibold",
          highlight ? "text-accent" : "text-fg",
        )}
      >
        {value}
      </p>
      <p className="mt-1.5 truncate text-[0.62rem] font-bold tracking-widest text-muted uppercase">
        {label}
      </p>
    </div>
  );
}

function ListTab({
  name,
  count,
  selected,
  onSelect,
}: {
  name: string;
  count: number;
  selected: boolean;
  onSelect: () => void;
}) {
  return (
    <button
      type="button"
      role="tab"
      aria-selected={selected}
      className={cx(
        // Each tab is as wide as its label needs, sharing the row evenly, and
        // the row scrolls sideways once there are more lists than fit.
        "h-12 flex-1 rounded-full px-3 text-[0.8rem] font-extrabold tracking-wide whitespace-nowrap uppercase",
        selected ? "bg-accent text-ink" : "border border-ring text-fg",
      )}
      onClick={onSelect}
    >
      {name} · {count}
    </button>
  );
}

function TaskCard({
  task,
  index,
  code,
  onToggle,
  onEdit,
}: {
  task: Task;
  index: number;
  code: string;
  onToggle: () => void;
  onEdit: () => void;
}) {
  const number = String(index).padStart(2, "0");
  return (
    <li className={cx("rounded-2xl border border-line bg-card", task.done && "opacity-60")}>
      <div className="flex items-start">
        {/* 44px tap target (the accessible minimum) around a smaller box. */}
        <button
          type="button"
          role="checkbox"
          aria-checked={task.done}
          aria-label={task.done ? `Reopen ${task.title}` : `Mark ${task.title} done`}
          className="grid size-11 shrink-0 place-items-center"
          onClick={onToggle}
        >
          <span
            className={cx(
              "grid size-6 place-items-center rounded-md border-2",
              task.done ? "border-accent bg-accent text-ink" : "border-ring bg-transparent",
            )}
          >
            {task.done && <Check className="size-4" strokeWidth={3} />}
          </span>
        </button>
        <button
          type="button"
          className="min-w-0 flex-1 py-2.5 pr-3 text-left"
          aria-label={`Edit ${task.title}`}
          onClick={onEdit}
        >
          <p
            className={cx(
              "text-base leading-snug font-semibold",
              task.done && "text-muted line-through",
            )}
          >
            {task.title}
          </p>
          {/* Everything that used to need three stacked rows, on one line. */}
          <p className="mt-1 flex flex-wrap items-center gap-x-1.5 text-[0.68rem] font-semibold tracking-wider text-faint uppercase">
            <span className="text-accent">{number}</span>
            <span aria-hidden="true">·</span>
            <span>{code}</span>
            <span aria-hidden="true">·</span>
            <span>{priorityLabel(task.priority)}</span>
            {task.urgent && !task.done && (
              <>
                <span aria-hidden="true">·</span>
                <span className="text-accent">Urgent</span>
              </>
            )}
            <span aria-hidden="true">·</span>
            <span>{formatAdded(task.createdAt)}</span>
          </p>
        </button>
      </div>
    </li>
  );
}
