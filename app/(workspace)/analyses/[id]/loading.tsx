export default function AnalysisLoading() {
  return (
    <div role="status" className="px-3 py-4 text-xs">
      <p className="font-mono text-fg">Loading repository map…</p>
      <p className="mt-1 text-fg-muted">Reading the saved analysis. The map will open automatically.</p>
    </div>
  );
}
