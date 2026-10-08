import { Component, type ErrorInfo, type ReactNode } from "react";
import { ignore, log, revealLog } from "../lib/log";

/** Last resort for render errors: shows what broke instead of leaving an empty glass window. */
export class Crash extends Component<{ children: ReactNode }, { error: Error | null }> {
  state = { error: null as Error | null };

  static getDerivedStateFromError(error: Error) {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    log.error(`render crash${info.componentStack ?? ""}`, error);
  }

  render() {
    const { error } = this.state;
    if (!error) return this.props.children;
    const report = `${error.name}: ${error.message}\n\n${error.stack ?? ""}`;
    return (
      <div className="flex h-full flex-col gap-4 bg-card p-8 select-text">
        <div>
          <h1 className="text-xl font-semibold">Ponder crashed</h1>
          <p className="mt-1 text-body text-muted">Your tabs and settings are saved. Reload to continue; the error is also in the log.</p>
        </div>
        <pre className="min-h-0 flex-1 overflow-auto rounded-xl border border-stroke bg-hover p-4 font-mono text-caption whitespace-pre-wrap text-danger">{report}</pre>
        <div className="flex gap-2">
          <button onClick={() => location.reload()} className="rounded-md bg-accent-strong px-3 py-1 text-xs text-on-accent">Reload</button>
          <button onClick={() => void navigator.clipboard.writeText(report)} className="rounded-md border border-stroke px-3 py-1 text-xs hover:bg-hover">Copy error</button>
          <button onClick={() => void revealLog().catch(ignore("reveal log"))} className="rounded-md border border-stroke px-3 py-1 text-xs hover:bg-hover">Show log</button>
        </div>
      </div>
    );
  }
}
