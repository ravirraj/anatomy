/** A refresh stays active until React commits the server transition. */
export function createRefreshFlight() {
  let active = false;
  return {
    start(refresh: () => void): boolean {
      if (active) return false;
      active = true;
      try { refresh(); return true; }
      catch (error) { active = false; throw error; }
    },
    settled() { active = false; },
  };
}
