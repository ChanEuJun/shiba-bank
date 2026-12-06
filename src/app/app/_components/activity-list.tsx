import Link from "next/link";
import type { DayGroup } from "@/core/activity";
import {
  DayHeading,
  ItemAvatar,
  ItemStatusChip,
  itemNote,
  SignedAmount,
  TimeOfDay,
} from "./owner-words";

export function ActivityList({
  days,
  limit,
}: {
  days: readonly DayGroup[];
  limit?: number;
}) {
  let remaining = limit ?? Number.POSITIVE_INFINITY;
  const shown = days.flatMap((group) => {
    if (remaining <= 0) {
      return [];
    }
    const items = group.items.slice(0, remaining);
    remaining -= items.length;
    return [{ day: group.day, items }];
  });
  if (shown.length === 0) {
    return (
      <p className="rounded-2xl bg-surface-muted px-4 py-8 text-center text-ink-muted">
        No activity yet. Money you receive, spend or send will appear here.
      </p>
    );
  }
  return (
    <div className="flex flex-col gap-5">
      {shown.map((group) => (
        <div key={group.day}>
          <h3 className="mb-1 text-[13px] font-medium text-ink-muted">
            <DayHeading day={group.day} />
          </h3>
          <ul className="flex flex-col">
            {group.items.map((item, index) => {
              const note = itemNote(item);
              return (
                <li key={`${item.key}-${index}`}>
                  <Link
                    href={`/app/activity/${item.key}`}
                    className="-mx-3 grid grid-cols-[auto_minmax(0,1fr)_auto_auto] items-center gap-4 rounded-2xl px-3 py-3 hover:bg-surface-muted"
                  >
                    <ItemAvatar item={item} />
                    <span className="flex min-w-0 flex-col gap-0.5">
                      <span className="truncate font-medium">{item.title}</span>
                      <span className="truncate text-[12px] text-ink-subtle">
                        <TimeOfDay at={item.at} />
                        {note.length > 0 ? ` · ${note}` : ""}
                      </span>
                    </span>
                    <ItemStatusChip item={item} />
                    <span className="flex min-w-[96px] flex-col items-end">
                      <SignedAmount
                        cents={item.headline}
                        muted={item.status === "open"}
                      />
                      {item.status === "open" ? (
                        <span className="text-[11px] text-ink-subtle">
                          Not in recorded
                        </span>
                      ) : null}
                    </span>
                  </Link>
                </li>
              );
            })}
          </ul>
        </div>
      ))}
    </div>
  );
}
