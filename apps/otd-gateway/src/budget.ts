/**
 * How many requests a key may still make: opentransportdata.swiss allows 50 a minute and 20 000 a
 * day per key (OJP, OJP Fare, Train Formation). Kept under both, so that a busy moment makes this
 * service answer "not now" rather than get the key refused.
 */
export class Budget {
  private minute: number[] = [];
  private day = '';
  private today = 0;

  constructor(
    private readonly perMinute: number,
    private readonly perDay: number,
    private readonly now: () => number = Date.now,
  ) {}

  take(): boolean {
    const t = this.now();
    this.minute = this.minute.filter((x) => t - x < 60_000);
    const d = new Date(t).toISOString().slice(0, 10);
    if (d !== this.day) {
      this.day = d;
      this.today = 0;
    }
    if (this.minute.length >= this.perMinute || this.today >= this.perDay) return false;
    this.minute.push(t);
    this.today++;
    return true;
  }

  get state() {
    return { lastMinute: this.minute.filter((x) => this.now() - x < 60_000).length, today: this.today, perMinute: this.perMinute, perDay: this.perDay };
  }
}
