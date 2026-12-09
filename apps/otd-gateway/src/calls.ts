/**
 * How the calls to one outside service went, noted as travellers' requests make them: the
 * service is never asked for its own sake. "ok": it answered with what was asked; "empty": it
 * answered that it has nothing (no formation published for a train, a trip it does not price),
 * which says it works; an error is a refusal, a timeout or an answer that cannot be read.
 */
export type CallsState = {
  calls: number;
  ok: number;
  empty: number;
  errors: number;
  /** When the service last answered (with something or with nothing), and how long it took. */
  lastAnswerAt?: string;
  lastOkAt?: string;
  lastEmptyAt?: string;
  lastErrorAt?: string;
  lastError?: string;
  lastMs?: number;
  /** How the last calls went, the latest last: "ok", "empty" or "error" (at most 20). */
  recent: ('ok' | 'empty' | 'error')[];
};

export class Calls {
  readonly state: CallsState = { calls: 0, ok: 0, empty: 0, errors: 0, recent: [] };

  constructor(private readonly now: () => number = Date.now) {}

  private note(how: 'ok' | 'empty' | 'error', ms: number): string {
    const at = new Date(this.now()).toISOString();
    this.state.calls++;
    this.state.lastMs = Math.round(ms);
    this.state.recent.push(how);
    if (this.state.recent.length > 20) this.state.recent.shift();
    return at;
  }

  /** The service answered: with what was asked, or (`empty`) that it has nothing. */
  answered(ms: number, empty = false): void {
    const at = this.note(empty ? 'empty' : 'ok', ms);
    this.state.lastAnswerAt = at;
    if (empty) {
      this.state.empty++;
      this.state.lastEmptyAt = at;
    } else {
      this.state.ok++;
      this.state.lastOkAt = at;
    }
  }

  failed(message: string, ms: number): void {
    this.state.errors++;
    this.state.lastErrorAt = this.note('error', ms);
    this.state.lastError = message;
  }
}
