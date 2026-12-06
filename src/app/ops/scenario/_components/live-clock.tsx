"use client";

import { useEffect, useState } from "react";
import { offsetWords, simulatedNow } from "@/core/clock";

const STAMP = new Intl.DateTimeFormat("en-GB", {
  weekday: "short",
  day: "numeric",
  month: "short",
  year: "numeric",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
  timeZone: "UTC",
});

export function LiveClock({
  initialNow,
  offsetSeconds,
}: {
  initialNow: string;
  offsetSeconds: string;
}) {
  const offset = BigInt(offsetSeconds);
  const [now, setNow] = useState(() => new Date(initialNow));
  useEffect(() => {
    setNow(simulatedNow(new Date(), offset));
    const timer = setInterval(() => {
      setNow(simulatedNow(new Date(), offset));
    }, 1000);
    return () => clearInterval(timer);
  }, [offset]);
  return (
    <div className="flex flex-col gap-0.5 rounded-xl bg-surface-inline px-3 py-2">
      <span className="text-[12px] font-medium text-ink-muted">
        Account time
      </span>
      <time
        dateTime={now.toISOString()}
        className="font-semibold tabular-nums"
        suppressHydrationWarning
      >
        {STAMP.format(now)} UTC
      </time>
      <span className="text-[12px] text-ink-subtle">{offsetWords(offset)}</span>
    </div>
  );
}
