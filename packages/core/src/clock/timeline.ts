/** Pure wall-time alarm list: the host decides when to poll. */

export interface Alarm {
  id: number;
  at: number;
  tag: string;
  payload: unknown;
}

export type AlarmHandler = (tag: string, payload: unknown) => void;

export class Timeline {
  private alarms: Alarm[] = [];
  private nextId = 1;

  schedule(at: number, tag: string, payload?: unknown): number {
    const id = this.nextId++;
    this.alarms.push({ id, at, tag, payload });
    return id;
  }

  cancel(id: number): void {
    this.removeWhere((a) => a.id === id);
  }

  cancelTag(tag: string): void {
    this.removeWhere((a) => a.tag === tag);
  }

  /** In place: this runs on the beat path, so it must not allocate. */
  private removeWhere(drop: (a: Alarm) => boolean): void {
    const alarms = this.alarms;
    let kept = 0;
    for (let i = 0; i < alarms.length; i++) {
      const a = alarms[i];
      if (!drop(a)) alarms[kept++] = a;
    }
    alarms.length = kept;
  }

  /**
   * Fire every alarm due at or before `now`, in time order. A handler may
   * schedule or cancel alarms: one cancelled before its turn does not fire.
   */
  poll(now: number, fire: AlarmHandler): void {
    for (;;) {
      let next = -1;
      for (let i = 0; i < this.alarms.length; i++) {
        const a = this.alarms[i];
        if (a.at > now) continue;
        if (next < 0 || a.at < this.alarms[next].at || (a.at === this.alarms[next].at && a.id < this.alarms[next].id)) {
          next = i;
        }
      }
      if (next < 0) return;
      const [alarm] = this.alarms.splice(next, 1);
      fire(alarm.tag, alarm.payload);
    }
  }

  get size(): number {
    return this.alarms.length;
  }
}
