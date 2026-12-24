import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { PRESETS } from '../schema/presets';
import type { RaoReply } from '../sim/raoWorker';
import { createRaoWorker, useRao } from './raoStore';

class FakeWorker {
  static all: FakeWorker[] = [];
  onmessage: ((ev: { data: RaoReply }) => void) | null = null;
  sent: unknown[] = [];
  dead = false;
  constructor() {
    FakeWorker.all.push(this);
  }
  postMessage(m: unknown) {
    this.sent.push(m);
  }
  terminate() {
    this.dead = true;
  }
}
const exp = PRESETS.find((p) => p.id === 'wave-tank-wigley')!.experiment;
const id = exp.vessels[0]!.id;
const point = { period: 6, wavelength: 56, heave: 0.5, pitch: 0.4, roll: 0 };
const make = createRaoWorker.make;

beforeEach(() => {
  FakeWorker.all = [];
  createRaoWorker.make = () => new FakeWorker() as unknown as Worker;
  useRao.setState({ status: 'idle', run: null, points: [], total: 0, error: null });
});
afterEach(() => {
  useRao.getState().cancel();
  createRaoWorker.make = make;
});

describe('response sweep store', () => {
  it('collects points as they arrive and frees the worker when done', () => {
    useRao.getState().start(exp, id, 90);
    const w = FakeWorker.all[0]!;
    expect(w.sent[0]).toMatchObject({ vesselId: id, fromBow: 90 });
    w.onmessage!({ data: { type: 'point', point, total: 14, speedKn: 0 } });
    expect(useRao.getState()).toMatchObject({ status: 'running', total: 14, points: [point] });
    // The speed she was measured at, which a ship with no engine is not set to.
    expect(useRao.getState().run).toMatchObject({
      setSpeedKn: exp.vessels[0]!.speedKn,
      speedKn: 0,
    });
    w.onmessage!({ data: { type: 'done' } });
    expect(useRao.getState().status).toBe('done');
    expect(w.dead).toBe(true);
  });

  it('stops the old sweep when a new one starts and ignores its late results', () => {
    useRao.getState().start(exp, id, 0);
    const old = FakeWorker.all[0]!;
    useRao.getState().start(exp, id, 180);
    expect(old.dead).toBe(true);
    old.onmessage!({ data: { type: 'point', point, total: 14, speedKn: 0 } });
    expect(useRao.getState().points).toEqual([]);
  });

  it('keeps what it has when cancelled', () => {
    useRao.getState().start(exp, id, 0);
    FakeWorker.all[0]!.onmessage!({ data: { type: 'point', point, total: 14, speedKn: 0 } });
    useRao.getState().cancel();
    expect(useRao.getState()).toMatchObject({ status: 'done', points: [point] });
    expect(FakeWorker.all[0]!.dead).toBe(true);
  });
});
