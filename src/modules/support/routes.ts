import { Router } from 'express';
import { z } from 'zod';
import { pool } from '../../db/pool.js';
import { auth } from '../../middleware/auth.js';
import { env } from '../../lib/env.js';
import { AppError } from '../../lib/errors.js';
import { analyze } from './delay.js';

export const supportRouter = Router();
type User = { id: string; role: string };

const fn = (name: string, description: string, properties: any = {}, required: string[] = []) => ({
  type: 'function', function: { name, description, parameters: { type: 'object', properties, required } },
});
const tools = [
  fn('list_my_orders', "List the customer's 5 most recent orders (id, status, total)."),
  fn('get_order_status', 'Live status, rider assignment and ETA for one order.', { order_id: { type: 'string' } }, ['order_id']),
  fn('get_delay_analysis', 'Why an order may be late: delay_reason code, timings, expired offers.', { order_id: { type: 'string' } }, ['order_id']),
];
const SYSTEM = `You are Tomato support. Answer ONLY from tool results. Never guess or invent an order status, time, ETA or rider. If a tool returns an error or no data, say you could not find it. If the customer has several orders and does not say which, call list_my_orders and ask which one. Keep replies under 60 words.`;

async function owns(user: User, orderId: string) {
  const { rows: [o] } = await pool.query('SELECT customer_id FROM orders WHERE id=$1', [orderId]);
  return !!o && (user.role === 'admin' || o.customer_id === user.id);
}

async function runTool(name: string, input: any, user: User): Promise<any> {
  if (name === 'list_my_orders') {
    const { rows } = await pool.query(
      'SELECT id,status,total,created_at FROM orders WHERE customer_id=$1 ORDER BY created_at DESC LIMIT 5', [user.id]);
    return { orders: rows };
  }
  if (name !== 'get_order_status' && name !== 'get_delay_analysis') return { error: 'unknown tool' };
  const id = z.string().uuid().safeParse(input?.order_id);
  if (!id.success || !(await owns(user, id.data))) return { error: 'Order not found for this customer' };
  return analyze(id.data);
}

async function askLLM(question: string, user: User, orderId?: string) {
  const messages: any[] = [
    { role: 'system', content: SYSTEM },
    { role: 'user', content: orderId ? `${question}\n(order_id: ${orderId})` : question },
  ];
  const used: string[] = [];
  let last: any = null;
  for (let i = 0; i < 4; i++) {
    const r = await fetch('https://api.groq.com/openai/v1/chat/completions', {
      method: 'POST',
      headers: { Authorization: `Bearer ${env.GROQ_API_KEY}`, 'content-type': 'application/json' },
      body: JSON.stringify({ model: env.GROQ_MODEL, messages, tools, tool_choice: 'auto', temperature: 0, max_tokens: 400 }),
      signal: AbortSignal.timeout(15000),
    });
    if (!r.ok) throw new Error(`llm ${r.status}`);
    const m = ((await r.json()) as any).choices[0].message;
    messages.push({ role: 'assistant', content: m.content ?? '', tool_calls: m.tool_calls });
    if (!m.tool_calls?.length) {
      const answer = (m.content ?? '').trim();
      if (!answer) throw new Error('empty answer');
      return { answer, order_id: last?.order_id ?? null, delay_reason: last?.delay_reason ?? null, tools_used: used };
    }
    for (const c of m.tool_calls) {
      used.push(c.function.name);
      let input: any = {};
      try { input = JSON.parse(c.function.arguments || '{}'); } catch { /* bad args: tool returns an error */ }
      const out = await runTool(c.function.name, input, user);
      if (out?.order_id) last = out;
      messages.push({ role: 'tool', tool_call_id: c.id, content: JSON.stringify(out) });
    }
  }
  throw new Error('too many tool rounds');
}

const statusText = (a: any): string => ({
  PLACED: a.paid ? 'paid and waiting for the restaurant to accept it' : 'placed and waiting for payment',
  ACCEPTED: 'accepted and being prepared',
  READY: a.rider_assigned ? 'ready, and a rider is heading to pick it up' : 'ready, and we are finding a rider',
  PICKED_UP: 'picked up and on its way to you',
  DELIVERED: 'delivered',
  CANCELLED: 'cancelled',
} as Record<string, string>)[a.status];

// no API key or LLM failure: still answers from real data, never invents
async function rules(question: string, user: User, orderId?: string) {
  let id = orderId;
  if (!id) {
    const { rows: [l] } = await pool.query(
      'SELECT id FROM orders WHERE customer_id=$1 ORDER BY created_at DESC LIMIT 1', [user.id]);
    id = l?.id;
  }
  if (!id) return { answer: 'I could not find any orders on your account.', order_id: null, delay_reason: null };
  const a = (await analyze(id))!;
  let answer = `Your order is ${statusText(a)}.`;
  if (a.eta_seconds && !['DELIVERED', 'CANCELLED'].includes(a.status))
    answer += ` Estimated arrival in about ${Math.max(1, Math.round(a.eta_seconds / 60))} min.`;
  if (/late|delay|why|slow|taking|long/i.test(question) || a.delayed) answer += ` ${a.explanation}`;
  return { answer, order_id: a.order_id, delay_reason: a.delay_reason };
}

supportRouter.post('/ask', auth('customer', 'admin'), async (req, res) => {
  const b = z.object({
    question: z.string().trim().min(3).max(500), order_id: z.string().uuid().optional(),
  }).parse(req.body);
  const user = res.locals.user as User;
  if (b.order_id && !(await owns(user, b.order_id))) throw new AppError(404, 'NOT_FOUND', 'Order not found');
  if (env.GROQ_API_KEY) {
    try {
      res.json({ ...(await askLLM(b.question, user, b.order_id)), source: 'llm' });
      return;
    } catch (e) { console.error('support llm failed, using rules:', (e as Error).message); }
  }
  res.json({ ...(await rules(b.question, user, b.order_id)), source: 'rules', tools_used: [] });
});