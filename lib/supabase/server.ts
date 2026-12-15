import { auth } from "@clerk/nextjs/server";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { env } from "@/lib/env";
import type { Database } from "./database.types";
import { createRequestTokenProvider } from "./request-token";

// Every request carries the Clerk session token, so policies can read the
// organization claim off it. Supabase never owns a session here: passing
// `accessToken` disables supabase-js's own auth and cookie handling.
export async function createServerSupabase(options?: { renewForLongRequest?: boolean; freshReads?: boolean; onQuery?: () => void }): Promise<SupabaseClient<Database>> {
  const { getToken } = await auth();
  return createClient<Database>(
    process.env.ANATOMY_SUPABASE_INTERNAL_URL || env("NEXT_PUBLIC_SUPABASE_URL"),
    env("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY"),
    {
      accessToken: options?.renewForLongRequest ? createRequestTokenProvider(getToken) : async () => (await getToken()) ?? null,
      // The dashboard can recheck a moving serving pointer during one render.
      // Next.js memoizes identical GETs unless the caller supplies a signal.
      ...((options?.freshReads || options?.onQuery) && {
        global: {
          fetch: (input, init) => {
            options?.onQuery?.();
            return fetch(input, {
              ...init,
              ...(options?.freshReads ? { cache: "no-store", signal: init?.signal ?? new AbortController().signal } : {}),
            });
          },
        },
      }),
    },
  );
}
