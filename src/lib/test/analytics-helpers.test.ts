// Unit tests — pure analytics helpers (src/lib/analytics.ts).
import { describe, it, expect } from 'vitest';
import { fillDays, statusClasses, type WorkerDayDeep } from '../analytics';

const day = (date: string, requests: number): WorkerDayDeep => ({
  date,
  requests,
  errors: 0,
  subrequests: 0,
  cpuP50: 0,
  cpuP99: 0,
});

describe('fillDays', () => {
  it('fills missing days with real zeros, keeping order', () => {
    const out = fillDays([day('2026-11-19', 5)], '2026-11-17', '2026-11-20');
    expect(out.map((d) => d.date)).toEqual(['2026-11-17', '2026-11-18', '2026-11-19', '2026-11-20']);
    expect(out.map((d) => d.requests)).toEqual([0, 0, 5, 0]);
  });
  it('never invents non-zero values', () => {
    const out = fillDays([], '2026-11-01', '2026-11-03');
    expect(out).toHaveLength(3);
    expect(out.every((d) => d.requests === 0 && d.errors === 0)).toBe(true);
  });
  it('preserves provided metrics untouched', () => {
    const src: WorkerDayDeep = { date: '2026-11-02', requests: 9, errors: 2, subrequests: 4, cpuP50: 111, cpuP99: 999 };
    const out = fillDays([src], '2026-11-02', '2026-11-02');
    expect(out).toEqual([src]);
  });
});

describe('statusClasses', () => {
  it('groups HTTP statuses into 2xx/3xx/4xx/5xx with summed counts', () => {
    const rows = statusClasses([
      { status: 200, requests: 10 },
      { status: 204, requests: 5 },
      { status: 301, requests: 3 },
      { status: 404, requests: 2 },
      { status: 500, requests: 1 },
    ]);
    expect(rows).toEqual([
      { label: '2xx', requests: 15 },
      { label: '3xx', requests: 3 },
      { label: '4xx', requests: 2 },
      { label: '5xx', requests: 1 },
    ]);
  });
  it('handles an empty input', () => {
    expect(statusClasses([])).toEqual([]);
  });
});
