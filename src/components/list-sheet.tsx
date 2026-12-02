import { useEffect, useId, useRef } from "react";
import { X } from "lucide-react";
import { LIST_NAME_MAX } from "@/lib/tasks";

export type ListDraft = {
  mode: "create" | "edit";
  id?: string;
  name: string;
  /** Deleting takes two taps: the first arms it, the second does it. */
  confirmDelete: boolean;
  /** How many tasks the list holds, shown so a delete is never a surprise. */
  taskCount: number;
  /** Business and Personal can be renamed but not deleted. */
  deletable: boolean;
};

function cx(...parts: Array<string | false | null | undefined>) {
  return parts.filter(Boolean).join(" ");
}

/** The sheet for creating, renaming or deleting a list. */
export function ListSheet({
  draft,
  onChange,
  onSave,
  onDelete,
  onClose,
}: {
  draft: ListDraft | null;
  onChange: (draft: ListDraft) => void;
  onSave: () => void;
  onDelete: () => void;
  onClose: () => void;
}) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const titleId = useId();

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
              {draft.mode === "create" ? "New list" : "Edit list"}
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

          <label className="mt-4 block text-xs font-bold tracking-widest text-faint uppercase" htmlFor="list-name">
            Name
          </label>
          <input
            id="list-name"
            value={draft.name}
            onChange={(event) => onChange({ ...draft, name: event.target.value, confirmDelete: false })}
            maxLength={LIST_NAME_MAX}
            required
            autoFocus
            placeholder="e.g. Christmas, Callie"
            className="mt-2 w-full rounded-2xl border border-line bg-card px-4 py-3 text-base text-fg outline-none placeholder:text-faint focus:border-accent"
          />

          <button
            type="submit"
            className="mt-6 h-12 w-full rounded-full bg-accent text-sm font-extrabold tracking-widest text-ink uppercase"
          >
            {draft.mode === "create" ? "Create list" : "Save name"}
          </button>

          {draft.mode === "edit" && draft.deletable && (
            <button
              type="button"
              className={cx(
                "mt-2 h-12 w-full rounded-full border text-sm font-bold tracking-widest uppercase",
                draft.confirmDelete ? "border-accent text-accent" : "border-ring text-fg",
              )}
              onClick={() => {
                if (draft.confirmDelete) onDelete();
                else onChange({ ...draft, confirmDelete: true });
              }}
            >
              {draft.confirmDelete
                ? `Tap again to delete this list${draft.taskCount ? ` and its ${draft.taskCount} task${draft.taskCount === 1 ? "" : "s"}` : ""}`
                : "Delete list"}
            </button>
          )}
        </form>
      )}
    </dialog>
  );
}
