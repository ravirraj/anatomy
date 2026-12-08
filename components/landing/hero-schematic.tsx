export function HeroSchematic() {
  return (
    <div
      aria-hidden="true"
      className="relative mx-auto aspect-square w-full max-w-[23rem] select-none rounded border border-line bg-surface p-5"
    >
      {/* Corner registration labels */}
      <span className="absolute top-2.5 left-3 font-mono text-[10px] tracking-wider text-fg-muted">
        AST PARSE
      </span>
      <span className="absolute top-2.5 right-3 font-mono text-[10px] tracking-wider text-fg-muted">
        IMPORT GRAPH
      </span>
      <span className="absolute bottom-2.5 left-3 font-mono text-[10px] tracking-wider text-fg-muted">
        BOUNDARIES
      </span>
      <span className="absolute right-3 bottom-2.5 font-mono text-[10px] tracking-wider text-accent">
        CITED LINES
      </span>

      <svg viewBox="0 0 320 320" className="size-full">
        {/* Reticle axes and rotating rings */}
        <line x1="160" y1="16" x2="160" y2="304" stroke="var(--line)" strokeWidth="1" />
        <line x1="16" y1="160" x2="304" y2="160" stroke="var(--line)" strokeWidth="1" />
        <circle
          cx="160"
          cy="160"
          r="128"
          fill="none"
          stroke="var(--line)"
          strokeWidth="1"
          strokeDasharray="6 6"
          className="landing-orbit-reverse"
        />
        {/* Visible sweeping accent arc on the outer ring */}
        <circle
          cx="160"
          cy="160"
          r="128"
          fill="none"
          stroke="var(--accent)"
          strokeOpacity="0.65"
          strokeWidth="1.5"
          strokeDasharray="48 760"
          strokeLinecap="round"
          className="landing-orbit-slow"
        />

        {/* Dashed folder boundary */}
        <rect
          x="56"
          y="78"
          width="208"
          height="164"
          rx="6"
          fill="var(--canvas)"
          fillOpacity="0.88"
          stroke="var(--fg-muted)"
          strokeOpacity="0.4"
          strokeWidth="1"
          strokeDasharray="4 3"
        />
        <text
          x="68"
          y="96"
          fill="var(--fg-muted)"
          fontSize="10"
          fontFamily="var(--font-mono)"
          fontWeight="600"
        >
          src/
        </text>

        {/* Base edges */}
        <path
          d="M 132 132 C 150 132, 168 132, 186 132"
          fill="none"
          stroke="var(--accent)"
          strokeOpacity="0.3"
          strokeWidth="1.75"
        />
        <path
          d="M 132 132 C 158 132, 160 196, 186 196"
          fill="none"
          stroke="var(--edge)"
          strokeOpacity="0.45"
          strokeWidth="1.25"
        />
        <path
          d="M 132 196 C 158 196, 160 132, 186 132"
          fill="none"
          stroke="var(--edge)"
          strokeOpacity="0.45"
          strokeWidth="1.25"
        />

        {/* Animated traveling signal beams along each edge */}
        <path
          d="M 132 132 C 150 132, 168 132, 186 132"
          fill="none"
          stroke="var(--accent)"
          strokeWidth="2.25"
          strokeLinecap="round"
          className="landing-edge-active"
        />
        <path
          d="M 132 132 C 158 132, 160 196, 186 196"
          fill="none"
          stroke="var(--fg-muted)"
          strokeWidth="1.5"
          strokeLinecap="round"
          className="landing-edge-secondary"
        />
        <path
          d="M 132 196 C 158 196, 160 132, 186 132"
          fill="none"
          stroke="var(--fg-muted)"
          strokeWidth="1.5"
          strokeLinecap="round"
          className="landing-edge-secondary"
          style={{ animationDelay: "1.1s" }}
        />

        {/* Nodes */}
        <g>
          <rect
            x="68"
            y="114"
            width="64"
            height="36"
            rx="4"
            fill="var(--surface)"
            stroke="var(--accent)"
            strokeWidth="1.25"
            className="landing-node-active"
          />
          <circle cx="79" cy="132" r="2.5" fill="var(--kind-2)" />
          <text x="86" y="135" fill="var(--fg)" fontSize="9.5" fontFamily="var(--font-mono)">
            route.ts
          </text>
        </g>

        <g>
          <rect
            x="68"
            y="178"
            width="64"
            height="36"
            rx="4"
            fill="var(--surface)"
            stroke="var(--line)"
            strokeWidth="1"
          />
          <circle cx="79" cy="196" r="2.5" fill="var(--kind-1)" />
          <text x="86" y="199" fill="var(--fg)" fontSize="9.5" fontFamily="var(--font-mono)">
            page.tsx
          </text>
        </g>

        <g>
          <rect
            x="186"
            y="114"
            width="66"
            height="36"
            rx="4"
            fill="var(--surface)"
            stroke="var(--accent)"
            strokeWidth="1.25"
            className="landing-node-active"
          />
          <circle cx="197" cy="132" r="2.5" fill="var(--kind-4)" className="landing-pulse-dot" />
          <text x="204" y="135" fill="var(--fg)" fontSize="9.5" fontFamily="var(--font-mono)">
            auth.ts
          </text>
        </g>

        <g>
          <rect
            x="186"
            y="178"
            width="66"
            height="36"
            rx="4"
            fill="var(--surface)"
            stroke="var(--line)"
            strokeWidth="1"
          />
          <circle cx="197" cy="196" r="2.5" fill="var(--kind-3)" />
          <text x="204" y="199" fill="var(--fg)" fontSize="9.5" fontFamily="var(--font-mono)">
            store.ts
          </text>
        </g>
      </svg>
    </div>
  );
}
