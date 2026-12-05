export function SandboxMarker() {
  return (
    <div className="pointer-events-none fixed inset-x-0 top-0 z-50 h-0.5 bg-accent">
      <div className="absolute left-1/2 top-0 flex h-[18px] -translate-x-1/2 items-center rounded-b bg-accent px-3 text-[11px] font-medium text-white">
        Sandbox · no real money
      </div>
    </div>
  );
}
