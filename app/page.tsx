import { auth } from "@clerk/nextjs/server";
import { cookies } from "next/headers";
import Link from "next/link";
import { ExampleMap } from "@/components/landing/example-map";
import { ThemeControl } from "@/components/theme-control";
import { parseTheme, THEME_COOKIE } from "@/lib/theme";

const BENEFITS = [
  {
    title: "See how files connect.",
    body: "Edges come from resolved imports and re-exports in the source, never guessed from file names.",
  },
  {
    title: "Explore dependencies without losing directory context.",
    body: "Top-level folders remain visible as boundaries while you inspect individual files and their neighbours.",
  },
  {
    title: "Ask questions and follow citations back to the code.",
    body: "Answers are checked against retrieved source lines so every claim points to the exact implementation.",
  },
] as const;

export default async function LandingPage() {
  const [{ userId }, cookieStore] = await Promise.all([auth(), cookies()]);
  const theme = parseTheme(cookieStore.get(THEME_COOKIE)?.value);

  return (
    <div className="min-h-0 flex-1 overflow-y-auto scroll-smooth motion-reduce:scroll-auto">
      <header className="sticky top-0 z-10 border-b border-line bg-surface">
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

      <main>
        {/* Hero */}
        <section className="mx-auto max-w-5xl px-4 pt-14 pb-12 sm:px-6 sm:pt-20 sm:pb-16">
          <h1 className="max-w-2xl text-3xl font-semibold tracking-tight text-fg leading-[1.12] sm:text-4xl">
            Understand the repo.
            <br />
            See how it connects.
          </h1>
          <p className="mt-4 max-w-xl text-sm leading-relaxed text-fg-muted sm:text-[0.9375rem]">
            Explore file dependencies and ask questions with answers grounded in the source.
          </p>
          <div className="mt-7 flex flex-wrap items-center gap-5">
            <Link
              href="/dashboard"
              className="inline-flex h-8 items-center rounded bg-accent px-3.5 text-xs font-medium text-accent-fg transition-opacity hover:opacity-90 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
            >
              Explore a repository
            </Link>
            <a
              href="#map"
              className="text-xs font-medium text-fg-muted underline decoration-line underline-offset-4 transition-colors hover:text-fg hover:decoration-fg-muted focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
            >
              See the map
            </a>
          </div>
        </section>

        {/* Product visual & supporting details */}
        <section
          id="map"
          aria-labelledby="map-heading"
          className="mx-auto max-w-5xl scroll-mt-16 px-4 pb-14 sm:px-6 sm:pb-20"
        >
          <h2 id="map-heading" className="sr-only">
            Example dependency map and source-cited answer
          </h2>
          <ExampleMap />

          <div className="mt-10 grid gap-8 border-t border-line pt-8 sm:grid-cols-3">
            {BENEFITS.map((item) => (
              <div key={item.title} className="space-y-1.5">
                <h3 className="text-[0.8125rem] font-semibold text-fg">{item.title}</h3>
                <p className="text-xs leading-relaxed text-fg-muted">{item.body}</p>
              </div>
            ))}
          </div>
        </section>

        {/* Closing invitation */}
        <section className="border-t border-line">
          <div className="mx-auto flex max-w-5xl flex-col items-start justify-between gap-5 px-4 py-12 sm:flex-row sm:items-center sm:px-6 sm:py-14">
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

      <footer className="border-t border-line">
        <div className="mx-auto flex max-w-5xl flex-wrap items-center justify-between gap-4 px-4 py-6 text-xs text-fg-muted sm:px-6">
          <span className="font-mono">anatomy</span>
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
