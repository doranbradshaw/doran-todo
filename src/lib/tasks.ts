export type Priority = 1 | 2 | 3 | 4;
/** "business" and "personal" for the first two lists; a random id for the rest. */
export type ListId = string;

export type Task = {
  id: string;
  seq: number;
  list: ListId;
  title: string;
  priority: Priority;
  urgent: boolean;
  done: boolean;
  createdAt: string;
  /** Last edit time — devices keep whichever copy of a task is newer. */
  updatedAt: string;
  /** Deleted tasks stay as hidden "tombstones" so the delete syncs everywhere. */
  deleted?: boolean;
};

export type TaskList = {
  id: ListId;
  /** Short prefix for task codes: "B" makes B-3. */
  code: string;
  name: string;
  /** Last edit time — same last-writer-wins rule as tasks. */
  updatedAt: string;
  /** Deleted lists stay as tombstones so the delete syncs everywhere. */
  deleted?: boolean;
};

export const STORAGE_KEY = "doran-task-board-v1";
export const LISTS_KEY = "doran-task-board-lists-v1";
export const MAX_LISTS = 12;
export const LIST_NAME_MAX = 30;

const BASE_TIME = "2026-11-01T00:00:00.000Z";

/** Business and Personal always exist. They can be renamed but not deleted. */
export const DEFAULT_LISTS: TaskList[] = [
  { id: "business", code: "B", name: "Business", updatedAt: BASE_TIME },
  { id: "personal", code: "P", name: "Personal", updatedAt: BASE_TIME },
];
export const PROTECTED_LIST_IDS: ReadonlySet<string> = new Set(["business", "personal"]);

export const PRIORITIES: { value: Priority; label: string }[] = [
  { value: 1, label: "P1 NOW" },
  { value: 2, label: "P2 HIGH" },
  { value: 3, label: "P3 NORMAL" },
  { value: 4, label: "P4 LOW" },
];

const ZONE = "America/New_York";

export const SEED: Task[] = [
  {
    id: "seed-b3",
    seq: 3,
    list: "business",
    title: "Order RegiSync for Campbell Hill",
    priority: 2,
    urgent: false,
    done: false,
    createdAt: "2026-11-03T16:00:00.000Z",
    updatedAt: "2026-11-03T16:00:00.000Z",
  },
];

/** Tasks the user should see (hides sync tombstones). */
export function liveTasks(tasks: Task[]): Task[] {
  return tasks.filter((task) => !task.deleted);
}

export function liveLists(lists: TaskList[]): TaskList[] {
  return lists.filter((list) => !list.deleted);
}

export function listById(lists: TaskList[], id: ListId): TaskList | undefined {
  return lists.find((list) => list.id === id && !list.deleted);
}

/** Short code for a new list that does not clash with an existing one. */
export function codeFor(name: string, taken: string[]): string {
  const letters = name.toUpperCase().replace(/[^A-Z0-9]/g, "") || "L";
  const used = new Set(taken);
  for (let length = 1; length <= letters.length; length++) {
    const code = letters.slice(0, length);
    if (!used.has(code)) return code;
  }
  for (let n = 2; ; n++) {
    const code = `${letters[0]}${n}`;
    if (!used.has(code)) return code;
  }
}

export function taskCode(task: Pick<Task, "seq">, listCode: string): string {
  return `${listCode}-${task.seq}`;
}

export function priorityLabel(priority: Priority): string {
  return PRIORITIES.find((item) => item.value === priority)?.label ?? "P3 NORMAL";
}

export function nextSeq(tasks: Task[], list: ListId): number {
  const seqs = liveTasks(tasks)
    .filter((task) => task.list === list)
    .map((task) => task.seq);
  return seqs.length ? Math.max(...seqs) + 1 : 1;
}

/**
 * Order: open before done, urgent first, then priority (P1 to P4), then
 * oldest first within the same priority. So a P1 from last week sits above
 * a P3 from yesterday, and two P2s run oldest first.
 */
export function sortTasks(tasks: Task[]): Task[] {
  return liveTasks(tasks).sort((a, b) => {
    if (a.done !== b.done) return a.done ? 1 : -1;
    if (!a.done && a.urgent !== b.urgent) return a.urgent ? -1 : 1;
    if (a.priority !== b.priority) return a.priority - b.priority;
    if (a.createdAt !== b.createdAt) return a.createdAt < b.createdAt ? -1 : 1;
    return a.seq - b.seq;
  });
}

export function openCount(tasks: Task[], list?: ListId): number {
  return liveTasks(tasks).filter(
    (task) => !task.done && (list === undefined || task.list === list),
  ).length;
}

export function urgentCount(tasks: Task[]): number {
  return liveTasks(tasks).filter((task) => task.urgent && !task.done).length;
}

function part(date: Date, options: Intl.DateTimeFormatOptions): string {
  return new Intl.DateTimeFormat("en-US", { timeZone: ZONE, ...options }).format(date);
}

export function formatAdded(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  return `${part(date, { month: "short" }).toUpperCase()} ${part(date, { day: "numeric" })}`;
}

export function formatStatus(date: Date): string {
  const month = part(date, { month: "short" }).toUpperCase();
  const day = part(date, { day: "numeric" });
  const year = part(date, { year: "numeric" });
  const clock = part(date, { hour: "numeric", minute: "2-digit", hour12: true })
    .toUpperCase()
    .replace(":00", "");
  return `${month} ${day}, ${year}, ${clock} ET`;
}

function isPriority(value: unknown): value is Priority {
  return value === 1 || value === 2 || value === 3 || value === 4;
}

const isId = (value: unknown): value is string =>
  typeof value === "string" && value.length > 0 && value.length <= 40;

/** Validate untrusted task rows (from storage, the network, or the server). */
export function readTasks(data: unknown): Task[] | null {
  if (!Array.isArray(data)) return null;
  const tasks: Task[] = [];
  for (const item of data) {
    if (!item || typeof item !== "object") continue;
    const row = item as Partial<Task>;
    if (typeof row.id !== "string" || typeof row.title !== "string") continue;
    if (!isId(row.list)) continue;
    const title = row.title.trim().slice(0, 180);
    const deleted = Boolean(row.deleted);
    if (!title && !deleted) continue;
    const createdAt =
      typeof row.createdAt === "string" ? row.createdAt : new Date().toISOString();
    tasks.push({
      id: row.id,
      seq: typeof row.seq === "number" && row.seq > 0 ? Math.floor(row.seq) : 1,
      list: row.list,
      title,
      priority: isPriority(row.priority) ? row.priority : 3,
      urgent: Boolean(row.urgent),
      done: Boolean(row.done),
      createdAt,
      updatedAt: typeof row.updatedAt === "string" ? row.updatedAt : createdAt,
      ...(deleted ? { deleted: true } : {}),
    });
  }
  return tasks;
}

export function readLists(data: unknown): TaskList[] | null {
  if (!Array.isArray(data)) return null;
  const lists: TaskList[] = [];
  for (const item of data) {
    if (!item || typeof item !== "object") continue;
    const row = item as Partial<TaskList>;
    if (!isId(row.id) || typeof row.name !== "string") continue;
    const name = row.name.trim().slice(0, LIST_NAME_MAX);
    const deleted = Boolean(row.deleted);
    if (!name && !deleted) continue;
    lists.push({
      id: row.id,
      code: typeof row.code === "string" && row.code ? row.code.slice(0, 4) : "L",
      name: name || "List",
      updatedAt: typeof row.updatedAt === "string" ? row.updatedAt : BASE_TIME,
      ...(deleted ? { deleted: true } : {}),
    });
  }
  return lists;
}

export function parseTasks(raw: string): Task[] | null {
  try {
    return readTasks(JSON.parse(raw));
  } catch {
    return null;
  }
}

export function parseLists(raw: string): TaskList[] | null {
  try {
    return readLists(JSON.parse(raw));
  } catch {
    return null;
  }
}

/**
 * Combine two copies of a collection. For each id, the copy edited most
 * recently wins. Used identically on the phone, the laptop and the server,
 * so every device converges on the same board.
 */
export function mergeById<T extends { id: string; updatedAt: string }>(
  local: T[],
  remote: T[],
): T[] {
  const byId = new Map<string, T>();
  for (const item of local) byId.set(item.id, item);
  let changed = false;
  for (const item of remote) {
    const current = byId.get(item.id);
    if (!current || item.updatedAt > current.updatedAt) {
      byId.set(item.id, item);
      changed = true;
    }
  }
  // Same board → same array, so React (and the auto-sync) see "nothing new".
  return changed ? [...byId.values()] : local;
}

export const mergeTasks = (local: Task[], remote: Task[]): Task[] => mergeById(local, remote);
export const mergeLists = (local: TaskList[], remote: TaskList[]): TaskList[] =>
  mergeById(local, remote);

export function handoffText(tasks: Task[], lists: TaskList[], now: Date): string {
  const lines = [
    "DORAN'S TO-DO LISTS",
    `Status as of ${formatStatus(now)}.`,
    "Urgent first, then priority, then oldest first.",
    "",
  ];
  for (const list of liveLists(lists)) {
    const items = sortTasks(tasks.filter((task) => task.list === list.id));
    lines.push(list.name.toUpperCase());
    if (items.length === 0) {
      lines.push("(empty)");
    } else {
      for (const task of items) {
        const box = task.done ? "[x]" : "[ ]";
        const flag = task.urgent ? " · URGENT" : "";
        lines.push(
          `${box} ${taskCode(task, list.code)} · ${priorityLabel(task.priority)}${flag} · ${task.title} · added ${formatAdded(task.createdAt)}`,
        );
      }
    }
    lines.push("");
  }
  return lines.join("\n");
}
