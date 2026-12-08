import { auth } from "@clerk/nextjs/server";
import { cookies } from "next/headers";
import Link from "next/link";
import { ExampleMap } from "@/components/landing/example-map";
import { HeroSchematic } from "@/components/landing/hero-schematic";
import { ThemeControl } from "@/components/theme-control";
import { parseTheme, THEME_COOKIE } from "@/lib/theme";

const SPECS = [
  { label: "PARSING", value: "ts-morph (TS / JS)" },
  { label: "CITATIONS", value: "Hash-bound lines" },
  { label: "INPUT", value: "Public GitHub URL" },
] as const;

const BENEFITS = [
  {
    index: "01 · GRAPH",
    title: "See how files connect.",
    body: "Edges come from resolved imports and re-exports in the source, never guessed from file names.",
  },
  {
    index: "02 · BOUNDARIES",
    title: "Explore dependencies without losing directory context.",
    body: "Top-level folders remain visible as boundaries while you inspect individual files and their neighbours.",
  },
  {
    index: "03 · CITATIONS",
    title: "Ask questions and follow citations back to the code.",
    body: "Answers are checked against retrieved source lines so every claim points to the exact implementation.",
  },
] as const;

function CornerMarks() {
  return (
    <>
      <span
        aria-hidden="true"
        className="pointer-events-none absolute -top-2.5 -left-1.5 select-none font-mono text-xs text-fg-muted/60"
      >
        +
      </span>
      <span
        aria-hidden="true"
        className="pointer-events-none absolute -top-2.5 -right-1.5 select-none font-mono text-xs text-fg-muted/60"
      >
        +
      </span>
    </>
  );
}

export default async function LandingPage() {
  const [{ userId }, cookieStore] = await Promise.all([auth(), cookies()]);
  const theme = parseTheme(cookieStore.get(THEME_COOKIE)?.value);

  return (
    <div className="min-h-0 flex-1 overflow-y-auto scroll-smooth motion-reduce:scroll-auto">
      <header className="sticky top-0 z-20 border-b border-line bg-surface">
        <div className="mx-auto flex h-12 max-w-5xl items-center justify-between gap-3 px-4 sm:px-6">
          <Link
            href="/"
            className="font-mono text-xs font-semibold tracking-tight text-fg focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-accent"
          >
            anatomy
          </Link>
          <div className="flex items-center gap-3">
            <ThemeControl initial={theme} />
            <Link
              href={userId ? "/dashboard" : "/sign-in"}
              className="inline-flex h-6 items-center rounded border border-line bg-surface px-2.5 text-xs font-medium text-fg transition-colors hover:bg-raised focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
            >
              {userId ? "Open workspace" : "Sign in"}
            </Link>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-5xl border-line lg:border-x">
        {/* Hero */}
        <section
          className="relative px-4 pt-12 pb-12 sm:px-6 sm:pt-16 sm:pb-16"
          style={{
            backgroundImage:
              "linear-gradient(to right, color-mix(in srgb, var(--line) 35%, transparent) 1px, transparent 1px), linear-gradient(to bottom, color-mix(in srgb, var(--line) 35%, transparent) 1px, transparent 1px)",
            backgroundSize: "40px 40px",
          }}
        >
          <div className="grid items-center gap-10 lg:grid-cols-12 lg:gap-12">
            <div className="lg:col-span-7">
              <div
                className="landing-reveal flex items-center gap-2 font-mono text-[11px] tracking-wider text-fg-muted uppercase"
                style={{ animationDelay: "0ms" }}
              >
                <span className="inline-block size-2 bg-fg" aria-hidden="true" />
                <span>Static AST parsing · Source-grounded Q&amp;A</span>
              </div>

              <h1
                className="landing-reveal mt-5 text-3xl font-semibold tracking-tight text-fg leading-[1.08] sm:text-5xl"
                style={{ animationDelay: "60ms" }}
              >
                Understand the repo.
                <span className="block text-fg-muted">See how it connects.</span>
              </h1>

              <p
                className="landing-reveal mt-5 max-w-xl text-sm leading-relaxed text-fg-muted sm:text-[0.9375rem]"
                style={{ animationDelay: "120ms" }}
              >
                Explore file dependencies and ask questions with answers grounded in the source.
              </p>

              <div
                className="landing-reveal mt-7 flex flex-wrap items-center gap-4"
                style={{ animationDelay: "180ms" }}
              >
                <Link
                  href="/dashboard"
                  className="inline-flex h-8 items-center rounded bg-accent px-3.5 text-xs font-medium text-accent-fg transition-opacity hover:opacity-90 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
                >
                  Explore a repository
                </Link>
                <a
                  href="#map"
                  className="inline-flex h-8 items-center rounded border border-line bg-surface px-3.5 text-xs font-medium text-fg transition-colors hover:bg-raised focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
                >
                  See the map
                </a>
              </div>

              <dl
                className="landing-reveal mt-9 grid grid-cols-1 gap-4 border-t border-line pt-5 sm:grid-cols-3"
                style={{ animationDelay: "240ms" }}
              >
                {SPECS.map((spec) => (
                  <div key={spec.label}>
                    <dt className="font-mono text-[10px] tracking-wider text-fg-muted">
                      {spec.label}
                    </dt>
                    <dd className="mt-0.5 font-mono text-xs font-medium text-fg">
                      {spec.value}
                    </dd>
                  </div>
                ))}
              </dl>
            </div>

            <div className="landing-reveal hidden lg:col-span-5 lg:block" style={{ animationDelay: "140ms" }}>
              <HeroSchematic />
            </div>
          </div>
        </section>

        {/* Product visual & supporting details */}
        <section
          id="map"
          aria-labelledby="map-heading"
          className="relative scroll-mt-12 border-t border-line bg-surface/40 px-4 py-12 sm:px-6 sm:py-16"
        >
          <CornerMarks />
          <div className="mb-6 flex flex-wrap items-center justify-between gap-2">
            <h2
              id="map-heading"
              className="font-mono text-[11px] font-medium tracking-wider text-fg-muted uppercase"
            >
              01 · Dependency map
            </h2>
            <span className="rounded border border-line bg-surface px-2 py-0.5 font-mono text-[10px] text-fg-muted">
              AST-VERIFIED · NO GUESSED EDGES
            </span>
          </div>

          <ExampleMap />

          <div className="mt-10 grid gap-8 border-t border-line pt-8 sm:grid-cols-3">
            {BENEFITS.map((item) => (
              <div key={item.index} className="space-y-1.5">
                <div className="font-mono text-[10px] tracking-wider text-fg-muted">
                  {item.index}
                </div>
                <h3 className="text-[0.8125rem] font-semibold text-fg">{item.title}</h3>
                <p className="text-xs leading-relaxed text-fg-muted">{item.body}</p>
              </div>
            ))}
          </div>
        </section>

        {/* Closing invitation */}
        <section className="relative border-t border-line px-4 py-12 sm:px-6 sm:py-14">
          <CornerMarks />
          <div className="flex flex-col items-start justify-between gap-5 sm:flex-row sm:items-center">
            <div>
              <h2 className="text-lg font-semibold tracking-tight text-fg">
                Map a public repository.
              </h2>
              <p className="mt-1 text-xs text-fg-muted">
                Paste a GitHub URL to inspect its dependency graph and ask source-grounded questions.
              </p>
            </div>
            <Link
              href="/dashboard"
              className="inline-flex h-8 shrink-0 items-center rounded bg-accent px-3.5 text-xs font-medium text-accent-fg transition-opacity hover:opacity-90 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
            >
              Explore a repository
            </Link>
          </div>
        </section>
      </main>

      <footer className="border-t border-line bg-surface">
        <div className="mx-auto flex max-w-5xl flex-wrap items-center justify-between gap-4 px-4 py-6 text-xs text-fg-muted sm:px-6">
          <span className="font-mono text-fg">anatomy</span>
          <nav aria-label="Footer" className="flex items-center gap-5">
            <a
              href="#map"
              className="transition-colors hover:text-fg focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
            >
              Example map
            </a>
            <Link
              href={userId ? "/dashboard" : "/sign-in"}
              className="transition-colors hover:text-fg focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
            >
              {userId ? "Workspace" : "Sign in"}
            </Link>
          </nav>
        </div>
      </footer>
    </div>
  );
}
