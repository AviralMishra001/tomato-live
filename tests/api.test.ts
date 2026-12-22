import { describe, it, expect } from 'vitest';
import { randomUUID } from 'node:crypto';
import { call, webhook, setup, newOrder, readyOrder, offersOf, sleep } from './helpers';

describe('dispatch races', () => {
  it('1 order, 10 riders: exactly one offer', async () => {
    const { a, R, C } = await setup(10);
    await readyOrder(R, C);
    await sleep(3000);
    let n = 0;
    for (const r of a.riders) n += (await offersOf(r)).length;
    expect(n).toBe(1);
  });

  it('capacity 2 is never exceeded', async () => {
    const { a, R, C } = await setup(1, 2);
    for (let i = 0; i < 5; i++) await readyOrder(R, C);
    await sleep(4000);
    const r = a.riders[0];
    const offers = await offersOf(r);
    expect(offers.length).toBe(2);
    for (const f of offers)
      expect((await call('POST', `/riders/${r.id}/offers/${f.offer_id}/accept`, undefined, r.token)).s).toBe(200);
    await sleep(6000); // sweeper runs, rider is still full
    expect((await offersOf(r)).length).toBe(0);
  });

  it('accept after timeout returns 409', async () => {
    const { a, R, C } = await setup(1);
    await readyOrder(R, C);
    await sleep(2500);
    const r = a.riders[0];
    const [f] = await offersOf(r);
    await sleep(30000);
    expect((await call('POST', `/riders/${r.id}/offers/${f.offer_id}/accept`, undefined, r.token)).s).toBe(409);
  });
});

describe('idempotency and state machine', () => {
  it('10 parallel creates with one key give one order', async () => {
    const { R, C } = await setup(0);
    const key = randomUUID();
    const res = await Promise.all(Array.from({ length: 10 }, () =>
      call('POST', '/orders', { restaurant_id: R.id, total: 100 }, C.token, { 'Idempotency-Key': key })));
    expect(new Set(res.map(x => x.b.id)).size).toBe(1);
    expect(res.every(x => x.s === 200 || x.s === 201)).toBe(true);
  });

  it('same key with different body gives 409', async () => {
    const { R, C } = await setup(0);
    const h = { 'Idempotency-Key': randomUUID() };
    await call('POST', '/orders', { restaurant_id: R.id, total: 100 }, C.token, h);
    expect((await call('POST', '/orders', { restaurant_id: R.id, total: 999 }, C.token, h)).s).toBe(409);
  });

  it('illegal transition and unpaid accept are rejected', async () => {
    const { R, C } = await setup(0);
    const o = (await call('POST', '/orders', { restaurant_id: R.id, total: 100 }, C.token,
      { 'Idempotency-Key': randomUUID() })).b;
    expect((await call('POST', `/orders/${o.id}/status`, { status: 'ACCEPTED' }, R.token)).s).toBe(409);
    const id = await newOrder(R, C);
    expect((await call('POST', `/orders/${id}/status`, { status: 'DELIVERED' }, R.token)).s).toBe(409);
    expect((await call('POST', `/orders/${id}/status`, { status: 'ACCEPTED' }, C.token)).s).toBe(403);
  });
});

describe('payment webhook', () => {
  it('rejects forged, stale and wrong-amount events; replay is flagged', async () => {
    const { R, C } = await setup(0);
    const o = (await call('POST', '/orders', { restaurant_id: R.id, total: 100 }, C.token,
      { 'Idempotency-Key': randomUUID() })).b;
    const ev = { id: randomUUID(), type: 'payment.succeeded', data: { order_id: o.id, amount: 100 } };
    expect((await webhook(ev, { secret: 'wrong-secret' })).s).toBe(401);
    expect((await webhook(ev, { t: Math.floor(Date.now() / 1000) - 1000 })).s).toBe(401);
    expect((await webhook({ ...ev, id: randomUUID(), data: { ...ev.data, amount: 5 } })).s).toBe(400);
    expect((await webhook(ev)).b.duplicate).toBe(false);
    expect((await webhook(ev)).b.duplicate).toBe(true);
  });
});