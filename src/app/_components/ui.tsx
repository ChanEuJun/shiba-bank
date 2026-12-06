import Link from "next/link";
import type { ReactNode } from "react";
import { type Cents, formatUsd } from "@/core/money";
import { Icon, type IconName } from "./icons";

export type Tone = "held" | "done" | "arriving" | "problem" | "neutral";

const TONE_CLASS: Record<Tone, string> = {
  held: "bg-tone-held-bg text-tone-held-ink",
  done: "bg-tone-done-bg text-tone-done-ink",
  arriving: "bg-tone-arriving-bg text-tone-arriving-ink",
  problem: "bg-tone-problem-bg text-tone-problem-ink",
  neutral: "bg-tone-neutral-bg text-tone-neutral-ink",
};

const TONE_BAR: Record<Tone, string> = {
  held: "bg-accent",
  done: "bg-money-in",
  arriving: "bg-arriving",
  problem: "bg-problem",
  neutral: "bg-border-strong",
};

export function StatusChip({
  tone,
  children,
  data,
}: {
  tone: Tone;
  children: ReactNode;
  data?: string;
}) {
  return (
    <span
      data-outcome={data}
      data-tone={tone}
      className={`inline-flex h-6 items-center whitespace-nowrap rounded-full px-2.5 text-[12px] font-medium ${TONE_CLASS[tone]}`}
    >
      {children}
    </span>
  );
}

export const FIELD =
  "h-[var(--control-h)] w-full rounded-xl border border-border-strong bg-surface px-3 text-[14px] text-ink placeholder:text-ink-disabled focus:border-ink focus:outline-none";

export const BUTTON_PRIMARY =
  "inline-flex h-[var(--control-h)] items-center justify-center gap-2 rounded-full bg-button px-5 text-[14px] font-medium text-white hover:bg-button-hover disabled:cursor-not-allowed disabled:opacity-40";

export const BUTTON_SECONDARY =
  "inline-flex h-[var(--control-h)] items-center justify-center gap-2 rounded-full bg-surface-inline px-5 text-[14px] font-medium text-ink hover:bg-surface-group disabled:cursor-not-allowed disabled:opacity-40";

export function Card({
  children,
  className = "",
  as: Tag = "section",
  labelledBy,
}: {
  children: ReactNode;
  className?: string;
  as?: "section" | "div" | "article" | "aside";
  labelledBy?: string;
}) {
  return (
    <Tag
      aria-labelledby={labelledBy}
      className={`rounded-[var(--radius-card)] border border-border bg-surface shadow-card p-[var(--pad-card)] ${className}`}
    >
      {children}
    </Tag>
  );
}

export function CardTitle({
  id,
  children,
  action,
}: {
  id?: string;
  children: ReactNode;
  action?: ReactNode;
}) {
  return (
    <div className="mb-3 flex items-center justify-between gap-4">
      <h2 id={id} className="text-[16px] font-semibold">
        {children}
      </h2>
      {action}
    </div>
  );
}

export function PageHeader({
  title,
  subtitle,
  back,
  actions,
}: {
  title?: ReactNode;
  subtitle?: ReactNode;
  back?: { href: string; label: string };
  actions?: ReactNode;
}) {
  return (
    <header className="mb-6 flex flex-wrap items-end justify-between gap-4">
      <div className="flex min-w-0 flex-col gap-1">
        {back !== undefined ? (
          <Link
            href={back.href}
            className="mb-1 inline-flex w-fit items-center gap-1.5 text-[13px] font-medium text-ink-muted hover:text-ink"
          >
            <Icon name="arrowLeft" size={15} />
            {back.label}
          </Link>
        ) : null}
        {title !== undefined ? (
          <h1 className="text-[28px] font-semibold leading-tight [[data-density=compact]_&]:text-[22px]">
            {title}
          </h1>
        ) : null}
        {subtitle !== undefined ? (
          <p className="text-[13px] text-ink-muted">{subtitle}</p>
        ) : null}
      </div>
      {actions !== undefined ? (
        <div className="flex items-center gap-2">{actions}</div>
      ) : null}
    </header>
  );
}

function splitUsd(cents: Cents): { whole: string; fraction: string } {
  const text = formatUsd(cents);
  const dot = text.lastIndexOf(".");
  return { whole: text.slice(0, dot), fraction: text.slice(dot) };
}

export function HeroAmount({
  cents,
  size = "hero",
}: {
  cents: Cents;
  size?: "hero" | "large";
}) {
  const { whole, fraction } = splitUsd(cents);
  return (
    <span
      className={`font-semibold tracking-[-0.03em] ${size === "hero" ? "text-[52px] leading-none" : "text-[36px] leading-tight"}`}
    >
      {whole}
      <span className="text-[0.6em] tracking-normal text-ink-muted">
        {fraction}
      </span>
    </span>
  );
}

function initialsOf(title: string): string {
  const named = title.split(/ (?:at|to|from) /).at(-1) ?? title;
  const words = named
    .replace(/[^\p{L}\p{N} ]/gu, " ")
    .split(" ")
    .filter((word) => word.length > 0);
  return words
    .slice(0, 2)
    .map((word) => word[0]?.toUpperCase() ?? "")
    .join("");
}

export function Avatar({
  title,
  tone = "neutral",
  icon,
}: {
  title: string;
  tone?: Tone;
  icon?: IconName;
}) {
  return (
    <span
      aria-hidden="true"
      className={`flex size-10 shrink-0 items-center justify-center rounded-full text-[13px] font-semibold ${TONE_CLASS[tone]}`}
    >
      {icon !== undefined ? <Icon name={icon} size={18} /> : initialsOf(title)}
    </span>
  );
}

export function ActionButton({
  href,
  icon,
  label,
  primary = false,
}: {
  href: string;
  icon: IconName;
  label: string;
  primary?: boolean;
}) {
  return (
    <Link
      href={href}
      className="group flex w-[76px] flex-col items-center gap-2 text-center text-[13px] font-medium text-ink"
    >
      <span
        className={`flex size-12 items-center justify-center rounded-full transition-colors ${
          primary
            ? "bg-button text-white group-hover:bg-button-hover"
            : "bg-surface-inline text-ink group-hover:bg-surface-group"
        }`}
      >
        <Icon name={icon} size={20} />
      </span>
      {label}
    </Link>
  );
}

export function KpiTile({
  label,
  value,
  sub,
  tone,
  href,
}: {
  label: string;
  value: ReactNode;
  sub?: ReactNode;
  tone: Tone;
  href?: string;
}) {
  const body = (
    <>
      <span className={`absolute inset-x-0 top-0 h-1 ${TONE_BAR[tone]}`} />
      <span className="text-[11px] font-semibold uppercase tracking-wider text-ink-muted">
        {label}
      </span>
      <span className="text-[26px] font-semibold leading-none tracking-tight">
        {value}
      </span>
      {sub !== undefined ? (
        <span className="text-[12px] text-ink-subtle">{sub}</span>
      ) : null}
    </>
  );
  const className =
    "relative flex flex-col gap-2 overflow-hidden rounded-[var(--radius-card)] border border-border bg-surface shadow-card px-4 pb-3.5 pt-4";
  return href === undefined ? (
    <div className={className}>{body}</div>
  ) : (
    <Link href={href} className={`${className} hover:border-border-strong`}>
      {body}
    </Link>
  );
}

export function KpiStrip({ children }: { children: ReactNode }) {
  return (
    <div className="mb-5 grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-5">
      {children}
    </div>
  );
}

export function FilterPills({
  options,
  current,
}: {
  options: readonly {
    label: string;
    href: string;
    key: string;
    count?: number;
  }[];
  current: string;
}) {
  return (
    <nav aria-label="Filter" className="flex flex-wrap gap-2">
      {options.map((option) => {
        const active = option.key === current;
        return (
          <Link
            key={option.key}
            href={option.href}
            aria-current={active ? "true" : undefined}
            className={`inline-flex h-8 items-center gap-1.5 rounded-full px-3.5 text-[13px] font-medium ${
              active
                ? "bg-button text-white"
                : "bg-surface-inline text-ink hover:bg-surface-group"
            }`}
          >
            {option.label}
            {option.count !== undefined ? (
              <span className={active ? "text-white/70" : "text-ink-subtle"}>
                {option.count}
              </span>
            ) : null}
          </Link>
        );
      })}
    </nav>
  );
}

export function Notice({
  tone,
  children,
}: {
  tone: Tone;
  children: ReactNode;
}) {
  return (
    <div
      role={tone === "problem" ? "alert" : "status"}
      className={`flex items-start gap-2.5 rounded-2xl px-4 py-3 text-[13px] ${TONE_CLASS[tone]}`}
    >
      <Icon name="info" size={17} className="mt-px shrink-0" />
      <div>{children}</div>
    </div>
  );
}

export function SandboxBadge({ kind }: { kind: "live" | "simulated" }) {
  return (
    <StatusChip tone={kind === "live" ? "arriving" : "neutral"}>
      {kind === "live" ? "Live sandbox" : "SIMULATED"}
    </StatusChip>
  );
}
