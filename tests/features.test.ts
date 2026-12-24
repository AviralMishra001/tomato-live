import { describe, it, expect } from 'vitest';
import { U, call, setup, newOrder } from './helpers';

describe('support and docs', () => {
  it('answers from real order data', async () => {
    const { R, C } = await setup(0);
    const id = await newOrder(R, C);
    const r = await call('POST', '/support/ask', { question: 'Where is my order?', order_id: id }, C.token);
    expect(r.s).toBe(200);
    expect(r.b.order_id).toBe(id);
    expect(r.b.answer.toLowerCase()).toMatch(/paid|placed|restaurant|accept/);
  });
  it('never shows another customer order', async () => {
    const a = await setup(0), b = await setup(0);
    const id = await newOrder(a.R, a.C);
    expect((await call('POST', '/support/ask', { question: 'where is my order', order_id: id }, b.C.token)).s).toBe(404);
  });
  it('requires auth', async () => {
    expect((await call('POST', '/support/ask', { question: 'where is my order' })).s).toBe(401);
  });
  it('serves OpenAPI json and docs', async () => {
    const base = U.replace('/api', '');
    expect((await fetch(base + '/openapi.json')).status).toBe(200);
    expect((await fetch(base + '/docs/')).status).toBe(200);
  });
});