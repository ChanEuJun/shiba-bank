"use client";

import Image from "next/image";
import { useEffect, useId, useRef, useState } from "react";
import { z } from "zod";
import { Icon } from "../../../_components/icons";

const AUTO_HIDE_MS = 60_000;
const COPIED_MS = 1_500;

const SecretsSchema = z.object({
  pan: z.string().regex(/^[0-9]{12,19}$/),
  cvv: z.string().regex(/^[0-9]{3,4}$/),
  expMonth: z.string().regex(/^[0-9]{1,2}$/),
  expYear: z.string().regex(/^[0-9]{2,4}$/),
});

type Secrets = z.infer<typeof SecretsSchema>;

type Reveal =
  | { kind: "hidden" }
  | { kind: "loading" }
  | { kind: "shown"; secrets: Secrets }
  | { kind: "error"; message: string };

const STATUS_WORDS: Record<string, string> = {
  paused: "Paused",
  closed: "Closed",
  pending_fulfillment: "Being issued",
  pending_activation: "Not active yet",
};

function statusWords(status: string): string {
  return STATUS_WORDS[status] ?? status.replaceAll("_", " ");
}

function errorWords(status: number): string {
  switch (status) {
    case 401:
      return "Your session has ended. Sign in again to see card details.";
    case 403:
      return "Card details are only shown in the sandbox.";
    case 404:
      return "This card is not on your business.";
    default:
      return "Lithic could not return the card details. Try again.";
  }
}

function grouped(pan: string): string {
  return pan.replace(/(.{4})(?=.)/g, "$1 ");
}

function expiry(secrets: Secrets): string {
  return `${secrets.expMonth.padStart(2, "0")}/${secrets.expYear.slice(-2)}`;
}

function Chip() {
  const gradient = `chip-${useId().replace(/[^A-Za-z0-9_-]/g, "")}`;
  return (
    <svg aria-hidden="true" width="42" height="32" viewBox="0 0 42 32">
      <defs>
        <linearGradient id={gradient} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#f6dcb8" />
          <stop offset="0.5" stopColor="#d9ae7a" />
          <stop offset="1" stopColor="#b98a57" />
        </linearGradient>
      </defs>
      <rect width="42" height="32" rx="6" fill={`url(#${gradient})`} />
      <path
        d="M0 11h12m0 0v10m0 0H0m42-10H30m0 0v10m0 0h12M12 16h18M21 0v6m0 20v6M15 6h12v20H15z"
        fill="none"
        stroke="#8a6238"
        strokeOpacity="0.55"
        strokeWidth="1"
      />
    </svg>
  );
}

function Contactless() {
  return (
    <svg
      aria-hidden="true"
      width="22"
      height="22"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
    >
      <path d="M7 9.5a4 4 0 0 1 0 5M10.5 7a8 8 0 0 1 0 10M14 4.5a12 12 0 0 1 0 15M17.5 2.5a15.5 15.5 0 0 1 0 19" />
    </svg>
  );
}

function CopyButton({ label, value }: { label: string; value: string }) {
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!copied) {
      return;
    }
    const timer = setTimeout(() => setCopied(false), COPIED_MS);
    return () => clearTimeout(timer);
  }, [copied]);

  async function copy() {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
    } catch {
      setCopied(false);
    }
  }

  return (
    <button
      type="button"
      onClick={copy}
      aria-label={copied ? `${label} copied` : `Copy ${label.toLowerCase()}`}
      className={`inline-flex h-8 items-center gap-1.5 rounded-full px-3 text-[12px] font-medium transition-colors ${
        copied
          ? "bg-tone-done-bg text-tone-done-ink"
          : "bg-surface-inline text-ink hover:bg-surface-group"
      }`}
    >
      <Icon name={copied ? "check" : "copy"} size={14} />
      {copied ? "Copied" : "Copy"}
    </button>
  );
}

function SecretRow({
  label,
  shown,
  copyValue,
}: {
  label: string;
  shown: string;
  copyValue: string;
}) {
  return (
    <div className="flex items-center justify-between gap-3 py-2.5">
      <div className="flex min-w-0 flex-col gap-0.5">
        <span className="text-[12px] text-ink-subtle">{label}</span>
        <span className="font-mono text-[15px] font-medium tabular-nums tracking-wide">
          {shown}
        </span>
      </div>
      <CopyButton label={label} value={copyValue} />
    </div>
  );
}

export function PaymentCard({
  cardId,
  lastFour,
  businessName,
  status,
}: {
  cardId: string;
  lastFour: string;
  businessName: string;
  status: string;
}) {
  const [reveal, setReveal] = useState<Reveal>({ kind: "hidden" });
  const request = useRef<AbortController | null>(null);
  const shown = reveal.kind === "shown";
  const open = status === "open";
  const detailsId = `card-${cardId}-details`;

  useEffect(() => {
    if (!shown) {
      return;
    }
    const timer = setTimeout(() => setReveal({ kind: "hidden" }), AUTO_HIDE_MS);
    return () => clearTimeout(timer);
  }, [shown]);

  useEffect(() => () => request.current?.abort(), []);

  function hide() {
    request.current?.abort();
    request.current = null;
    setReveal({ kind: "hidden" });
  }

  async function show() {
    const controller = new AbortController();
    request.current = controller;
    setReveal({ kind: "loading" });
    try {
      const response = await fetch(`/api/app/cards/${cardId}/secrets`, {
        cache: "no-store",
        credentials: "same-origin",
        signal: controller.signal,
      });
      if (!response.ok) {
        setReveal({ kind: "error", message: errorWords(response.status) });
        return;
      }
      const parsed = SecretsSchema.safeParse(await response.json());
      setReveal(
        parsed.success
          ? { kind: "shown", secrets: parsed.data }
          : { kind: "error", message: errorWords(502) },
      );
    } catch {
      if (!controller.signal.aborted) {
        setReveal({ kind: "error", message: errorWords(502) });
      }
    }
  }

  function toggle() {
    if (reveal.kind === "shown" || reveal.kind === "loading") {
      hide();
    } else {
      void show();
    }
  }

  const groups = shown
    ? grouped(reveal.secrets.pan).split(" ")
    : ["••••", "••••", "••••", lastFour];

  return (
    <div className="flex flex-col gap-3">
      <div
        data-card-face
        className="relative isolate aspect-[1.586] w-full overflow-hidden rounded-[20px] p-5 text-white shadow-[0_18px_40px_-18px_rgba(25,25,24,0.55)]"
        style={{
          backgroundImage:
            "radial-gradient(120% 90% at 100% 0%, rgba(255,92,0,0.55) 0%, rgba(255,92,0,0) 55%), radial-gradient(90% 80% at 0% 100%, rgba(196,72,0,0.35) 0%, rgba(196,72,0,0) 60%), linear-gradient(140deg, #2f2c2a 0%, #191918 55%, #241a14 100%)",
        }}
      >
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -right-16 -top-24 -z-10 size-72 rounded-full border border-white/10"
        />
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -right-4 -top-12 -z-10 size-56 rounded-full border border-white/10"
        />
        <div className="flex h-full flex-col justify-between">
          <div className="flex items-start justify-between">
            <div className="flex items-center gap-2">
              <span className="flex size-8 items-center justify-center overflow-hidden rounded-full bg-white/95">
                <Image src="/brand/mascot.png" alt="" width={28} height={28} />
              </span>
              <span className="text-[17px] font-semibold tracking-tight">
                Shiba
              </span>
            </div>
            <span className="rounded-full bg-accent px-2 py-0.5 text-[10px] font-semibold uppercase tracking-[0.12em]">
              Sandbox
            </span>
          </div>

          <div className="flex items-center gap-3">
            <Chip />
            <span className="text-white/70">
              <Contactless />
            </span>
          </div>

          <div className="flex flex-col gap-2">
            <p className="font-mono text-[19px] font-medium tabular-nums [text-shadow:0_1px_1px_rgba(0,0,0,0.35)]">
              <span className="sr-only">
                {shown ? "Card number " : `Card number ending ${lastFour}`}
              </span>
              <span aria-hidden={!shown} className="flex gap-3.5">
                {groups.map((group, index) => (
                  <span
                    key={`${index}-${group}`}
                    className={
                      group === "••••"
                        ? "font-sans tracking-[0.12em] text-white/80"
                        : "tracking-[0.06em]"
                    }
                  >
                    {group}
                  </span>
                ))}
              </span>
            </p>
            <div className="flex items-end justify-between gap-3">
              <div className="flex min-w-0 flex-col gap-0.5">
                {shown ? (
                  <span className="flex gap-4 font-mono text-[12px] tabular-nums text-white/85">
                    <span>
                      <span className="mr-1.5 text-[9px] uppercase tracking-wider text-white/55">
                        Exp
                      </span>
                      {expiry(reveal.secrets)}
                    </span>
                    <span>
                      <span className="mr-1.5 text-[9px] uppercase tracking-wider text-white/55">
                        CVV
                      </span>
                      {reveal.secrets.cvv}
                    </span>
                  </span>
                ) : null}
                <span className="truncate text-[12px] font-medium uppercase tracking-[0.14em] text-white/90">
                  {businessName}
                </span>
              </div>
              <span className="shrink-0 text-[15px] font-semibold italic tracking-tight">
                Debit
              </span>
            </div>
          </div>
        </div>

        {!open ? (
          <div className="absolute inset-0 flex items-center justify-center bg-[#191918]/65 backdrop-grayscale">
            <span className="rounded-full bg-white/90 px-3 py-1 text-[12px] font-semibold text-ink">
              {statusWords(status)}
            </span>
          </div>
        ) : null}
      </div>

      <div className="flex items-center justify-between gap-3">
        <span className="text-[13px] text-ink-muted">
          Debit card ending {lastFour}
        </span>
        <button
          type="button"
          onClick={toggle}
          aria-pressed={shown}
          aria-controls={detailsId}
          aria-label={shown ? "Hide card details" : "Show card details"}
          className="inline-flex h-9 items-center gap-2 rounded-full bg-surface-inline px-4 text-[13px] font-medium text-ink hover:bg-surface-group"
        >
          <Icon name={shown ? "eyeOff" : "eye"} size={16} />
          {reveal.kind === "loading"
            ? "Loading…"
            : shown
              ? "Hide details"
              : "Show details"}
        </button>
      </div>

      <div id={detailsId} aria-live="polite">
        {reveal.kind === "loading" ? (
          <p className="rounded-2xl bg-surface-muted px-4 py-3 text-[13px] text-ink-muted">
            Fetching card details from Lithic…
          </p>
        ) : null}
        {reveal.kind === "error" ? (
          <p
            role="alert"
            className="rounded-2xl bg-tone-problem-bg px-4 py-3 text-[13px] text-tone-problem-ink"
          >
            {reveal.message}
          </p>
        ) : null}
        {reveal.kind === "shown" ? (
          <div className="rounded-2xl border border-border bg-surface px-4 py-1">
            <div className="divide-y divide-border-row">
              <SecretRow
                label="Card number"
                shown={grouped(reveal.secrets.pan)}
                copyValue={reveal.secrets.pan}
              />
              <div className="grid grid-cols-2 gap-4">
                <SecretRow
                  label="Expiry"
                  shown={expiry(reveal.secrets)}
                  copyValue={expiry(reveal.secrets)}
                />
                <SecretRow
                  label="CVV"
                  shown={reveal.secrets.cvv}
                  copyValue={reveal.secrets.cvv}
                />
              </div>
            </div>
            <p className="border-t border-border-row py-2.5 text-[12px] text-ink-subtle">
              Hidden again after 60 seconds. Sandbox card: it cannot pay real
              merchants.
            </p>
          </div>
        ) : null}
      </div>
    </div>
  );
}
