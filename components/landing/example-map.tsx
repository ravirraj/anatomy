export function ExampleMap() {
  return (
    <div className="overflow-hidden rounded border border-line bg-surface">
      {/* Specimen header */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line px-3 py-2 text-xs">
        <div className="flex items-center gap-2 font-mono">
          <span className="text-fg-muted">acme/</span>
          <span className="font-medium text-fg">web-app</span>
          <span className="text-fg-muted">3f9a1c2</span>
        </div>
        <span className="font-mono text-[11px] text-fg-muted">Example · public repository</span>
      </div>

      {/* Map + Q&A specimen */}
      <div className="grid lg:grid-cols-[minmax(0,1fr)_19rem]">
        {/* Dependency map */}
        <div
          className="bg-canvas p-4 sm:p-6"
          style={{
            backgroundImage:
              "linear-gradient(to right, color-mix(in srgb, var(--line) 45%, transparent) 1px, transparent 1px), linear-gradient(to bottom, color-mix(in srgb, var(--line) 45%, transparent) 1px, transparent 1px)",
            backgroundSize: "32px 32px",
          }}
        >
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-[minmax(0,1fr)_4.5rem_minmax(0,1fr)] sm:gap-0">
            {/* Left top-level folder */}
            <div className="rounded-lg border border-dashed border-fg-muted/45 p-3">
              <div className="flex h-5 items-center gap-2 font-mono text-[11px]">
                <span className="font-semibold text-fg-muted">src/app/</span>
                <span className="text-[10px] text-fg-muted/80">top-level folder</span>
              </div>
              <div className="mt-2 space-y-3">
                <div className="flex h-14 flex-col justify-center rounded-[4px] border border-accent bg-surface px-2.5">
                  <div className="flex items-center gap-1.5">
                    <span className="size-1.5 shrink-0 rounded-full bg-[var(--kind-2)]" aria-hidden="true" />
                    <span className="truncate font-mono text-xs text-fg">api/auth/route.ts</span>
                  </div>
                  <div className="mt-0.5 flex items-center gap-2 font-mono text-[10px] text-fg-muted">
                    <span className="text-outgoing">2 out</span>
                    <span className="sm:hidden">→ session.ts, queries.ts</span>
                  </div>
                </div>

                <div className="flex h-14 flex-col justify-center rounded-[4px] border border-line bg-surface px-2.5">
                  <div className="flex items-center gap-1.5">
                    <span className="size-1.5 shrink-0 rounded-full bg-[var(--kind-1)]" aria-hidden="true" />
                    <span className="truncate font-mono text-xs text-fg">dashboard/page.tsx</span>
                  </div>
                  <div className="mt-0.5 flex items-center gap-2 font-mono text-[10px] text-fg-muted">
                    <span className="text-outgoing">1 out</span>
                    <span className="sm:hidden">→ session.ts</span>
                  </div>
                </div>
              </div>
            </div>

            {/* Dependency edges between folder boundaries (desktop/tablet) */}
            <div className="hidden py-3 sm:block" aria-hidden="true">
              <svg
                viewBox="0 0 72 172"
                preserveAspectRatio="none"
                className="h-[10.75rem] w-full overflow-visible"
              >
                {/* api/auth/route.ts -> db/queries.ts */}
                <path
                  d="M -12 56 C 24 56, 48 124, 84 124"
                  fill="none"
                  stroke="var(--edge)"
                  strokeWidth="1.25"
                />
                {/* dashboard/page.tsx -> auth/session.ts */}
                <path
                  d="M -12 124 C 24 124, 48 56, 84 56"
                  fill="none"
                  stroke="var(--edge)"
                  strokeWidth="1.25"
                />
                {/* api/auth/route.ts -> auth/session.ts (highlighted citation path) */}
                <path
                  d="M -12 56 C 22 56, 50 56, 84 56"
                  fill="none"
                  stroke="var(--accent)"
                  strokeOpacity="0.3"
                  strokeWidth="1.75"
                />
                <path
                  d="M -12 56 C 22 56, 50 56, 84 56"
                  fill="none"
                  stroke="var(--accent)"
                  strokeWidth="1.75"
                  className="landing-map-edge"
                />
              </svg>
            </div>

            {/* Right top-level folder */}
            <div className="rounded-lg border border-dashed border-fg-muted/45 p-3">
              <div className="flex h-5 items-center gap-2 font-mono text-[11px]">
                <span className="font-semibold text-fg-muted">src/lib/</span>
                <span className="text-[10px] text-fg-muted/80">top-level folder</span>
              </div>
              <div className="mt-2 space-y-3">
                <div className="flex h-14 flex-col justify-center rounded-[4px] border border-accent bg-surface px-2.5 transition-colors duration-200">
                  <div className="flex items-center gap-1.5">
                    <span className="landing-pulse-dot size-1.5 shrink-0 rounded-full bg-[var(--kind-4)]" aria-hidden="true" />
                    <span className="truncate font-mono text-xs text-fg">auth/session.ts</span>
                  </div>
                  <div className="mt-0.5 flex items-center gap-2 font-mono text-[10px] text-fg-muted">
                    <span className="text-incoming">2 in</span>
                    <span>·</span>
                    <span className="text-accent">cited L18–34</span>
                  </div>
                </div>

                <div className="flex h-14 flex-col justify-center rounded-[4px] border border-line bg-surface px-2.5">
                  <div className="flex items-center gap-1.5">
                    <span className="size-1.5 shrink-0 rounded-full bg-[var(--kind-3)]" aria-hidden="true" />
                    <span className="truncate font-mono text-xs text-fg">db/queries.ts</span>
                  </div>
                  <div className="mt-0.5 flex items-center gap-2 font-mono text-[10px] text-fg-muted">
                    <span className="text-incoming">1 in</span>
                  </div>
                </div>
              </div>
            </div>
          </div>

          {/* Legend */}
          <div className="mt-4 flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-fg-muted">
            <span className="flex items-center gap-1.5">
              <span className="inline-block h-0.5 w-3 bg-accent" aria-hidden="true" />
              Cited dependency
            </span>
            <span className="flex items-center gap-1.5">
              <span className="inline-block h-0.5 w-3 bg-[var(--edge)]" aria-hidden="true" />
              Resolved import
            </span>
            <span className="flex items-center gap-1.5">
              <span className="inline-block h-2.5 w-3 rounded-[2px] border border-dashed border-fg-muted/60" aria-hidden="true" />
              Directory boundary
            </span>
          </div>
        </div>

        {/* Source-cited Q&A */}
        <div className="flex flex-col gap-3 border-t border-line bg-surface p-4 lg:border-t-0 lg:border-l">
          <div className="text-[11px] font-medium text-fg-muted">Question</div>
          <div className="rounded-[4px] border border-line bg-canvas px-2.5 py-1.5 text-xs text-fg">
            How is the session verified?
          </div>

          <div className="text-xs leading-relaxed text-fg">
            Requests in{" "}
            <code className="rounded-[2px] bg-raised px-1 font-mono text-[11px]">
              api/auth/route.ts
            </code>{" "}
            validate the token via{" "}
            <span className="font-mono text-[11px] text-accent underline underline-offset-2">
              src/lib/auth/session.ts#L18-L34
            </span>{" "}
            before reading{" "}
            <span className="font-mono text-[11px] text-accent underline underline-offset-2">
              src/lib/db/queries.ts#L42-L58
            </span>
            .
          </div>

          <div className="mt-auto overflow-hidden rounded-[4px] border border-line bg-canvas">
            <div className="flex items-center justify-between border-b border-line px-2.5 py-1 font-mono text-[10px] text-fg-muted">
              <span className="truncate">src/lib/auth/session.ts</span>
              <span className="shrink-0">L18–21</span>
            </div>
            <pre className="overflow-x-auto border-l-2 border-accent px-2.5 py-2 font-mono text-[11px] leading-[1.55] text-fg">
              <code>
                <span className="mr-2.5 select-none text-fg-muted">18</span>
                {"export async function verifySession(req) {\n"}
                <span className="mr-2.5 select-none text-fg-muted">19</span>
                {"  const token = readCookie(req);\n"}
                <span className="mr-2.5 select-none text-fg-muted">20</span>
                {"  if (!token) return null;\n"}
                <span className="mr-2.5 select-none text-fg-muted">21</span>
                {"  return decodeClaims(token);\n"}
                <span className="mr-2.5 select-none text-fg-muted">22</span>
                {"}"}
              </code>
            </pre>
          </div>
        </div>
      </div>
    </div>
  );
}
