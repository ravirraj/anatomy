type RequestToken = (options?: { expiresInSeconds: number }) => Promise<string | null>;

/** The JWT expiry only schedules renewal. Supabase still verifies each token. */
export function createRequestTokenProvider(getToken: RequestToken, now = Date.now) {
  let token: string | null | undefined;
  let pending: Promise<string | null> | undefined;
  const expiry = (jwt: string) => {
    try {
      return Number(JSON.parse(Buffer.from(jwt.split(".")[1], "base64url").toString("utf8")).exp) * 1000;
    } catch { return NaN; }
  };
  return async () => {
    if (token === null || (token && expiry(token) > now() + 5_000)) return token;
    pending ??= (async () => {
      token ??= await getToken();
      if (token && !(expiry(token) > now() + 5_000)) token = await getToken({ expiresInSeconds: 60 });
      return token;
    })().finally(() => { pending = undefined; });
    return pending;
  };
}
