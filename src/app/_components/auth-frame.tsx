import Image from "next/image";
import type { ReactNode } from "react";

export function AuthFrame({
  title,
  subtitle,
  children,
  footer,
}: {
  title: string;
  subtitle: string;
  children: ReactNode;
  footer: ReactNode;
}) {
  return (
    <div
      data-density="comfortable"
      className="grid min-h-[calc(100vh-18px)] lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]"
    >
      <aside className="relative hidden flex-col justify-between overflow-hidden bg-dark p-12 text-white lg:flex">
        <div className="flex items-center gap-3">
          <Image
            src="/brand/mascot.png"
            alt=""
            width={48}
            height={48}
            priority
          />
          <span className="flex flex-col leading-tight">
            <span className="text-[18px] font-semibold tracking-tight">
              Shiba
            </span>
            <span className="text-[13px] text-white/60">
              Banking for startups
            </span>
          </span>
        </div>
        <div className="flex max-w-md flex-col gap-4">
          <h2 className="text-[40px] font-semibold leading-[1.1] tracking-[-0.02em]">
            Always know what you can spend.
          </h2>
          <p className="text-[15px] leading-relaxed text-white/70">
            See how much money your startup has right now, what is on its way
            in, and what is already spoken for. Plain numbers, no banking
            jargon.
          </p>
        </div>
        <p className="text-[12px] text-white/50">
          Sandbox · fictional businesses · no real money
        </p>
      </aside>
      <main className="flex flex-col items-center justify-center p-8">
        <div className="flex w-full max-w-sm flex-col gap-6">
          <div className="flex items-center gap-2.5 lg:hidden">
            <Image src="/brand/mascot.png" alt="" width={34} height={34} />
            <span className="flex flex-col leading-tight">
              <span className="text-[16px] font-semibold">Shiba</span>
              <span className="text-[12px] text-ink-muted">
                Banking for startups
              </span>
            </span>
          </div>
          <div className="flex flex-col gap-1">
            <h1 className="text-[28px] font-semibold">{title}</h1>
            <p className="text-ink-muted">{subtitle}</p>
          </div>
          {children}
          <div className="text-[13px] text-ink-muted">{footer}</div>
        </div>
      </main>
    </div>
  );
}

export function AuthField({
  label,
  htmlFor,
  children,
}: {
  label: string;
  htmlFor: string;
  children: ReactNode;
}) {
  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={htmlFor} className="text-[13px] font-medium">
        {label}
      </label>
      {children}
    </div>
  );
}
