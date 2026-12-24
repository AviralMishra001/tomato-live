const S = { type: 'string' }, ID = { type: 'string', format: 'uuid' }, I = { type: 'integer' }, N = { type: 'number' };
const obj = (properties: any, required: string[] = Object.keys(properties)) => ({ type: 'object', properties, required });
const err = { $ref: '#/components/responses/Error' };
const errors = { '400': err, '401': err, '403': err, '404': err, '409': err, '429': err };
const pathId = (name: string) => ({ name, in: 'path', required: true, schema: ID });
const json = (schema: any) => ({ content: { 'application/json': { schema } } });
const op = (tag: string, summary: string, o: { body?: any; params?: any[]; ok: [string, string, any?]; open?: boolean }) => ({
  tags: [tag], summary,
  ...(o.open ? { security: [] } : {}),
  ...(o.params ? { parameters: o.params } : {}),
  ...(o.body ? { requestBody: { required: true, ...json(o.body) } } : {}),
  responses: { [o.ok[0]]: { description: o.ok[1], ...(o.ok[2] ? json(o.ok[2]) : {}) }, ...errors },
});

const Status = { type: 'string', enum: ['PLACED', 'ACCEPTED', 'READY', 'PICKED_UP', 'DELIVERED', 'CANCELLED'] };
const Order = obj({ id: ID, status: Status, total: I, restaurant_id: ID, rider_id: { ...ID, nullable: true },
  paid: { type: 'boolean' }, created_at: { type: 'string', format: 'date-time' } });
const Token = obj({ id: ID, token: S });
const LatLng = obj({ lat: N, lng: N });
const Free = { type: 'object', additionalProperties: true };

export const openapi = {
  openapi: '3.0.3',
  info: { title: 'Tomato Live API', version: '1.0.0',
    description: 'Order dispatch and live tracking. Errors always look like {"error":{"code","message"}}.' },
  servers: [{ url: '/' }],
  security: [{ bearerAuth: [] }],
  components: {
    securitySchemes: { bearerAuth: { type: 'http', scheme: 'bearer', bearerFormat: 'JWT' } },
    responses: { Error: { description: 'Error', ...json(obj({ error: obj({ code: S, message: S }) })) } },
  },
  paths: {
    '/health': { get: op('System', 'Health check', { open: true, ok: ['200', 'OK'] }) },
    '/api/auth/register': { post: op('Auth', 'Register', { open: true,
      body: obj({ email: S, password: S, role: { type: 'string', enum: ['customer', 'restaurant', 'rider'] } }),
      ok: ['201', 'Created', Token] }) },
    '/api/auth/login': { post: op('Auth', 'Login', { open: true, body: obj({ email: S, password: S }), ok: ['200', 'OK', Token] }) },
    '/api/orders': { post: op('Orders', 'Create order (idempotent)', {
      params: [{ name: 'Idempotency-Key', in: 'header', required: true, schema: S }],
      body: obj({ restaurant_id: ID, total: I, items: { type: 'array', items: {} }, drop: LatLng }, ['restaurant_id', 'total']),
      ok: ['201', 'Created (200 when the same key is replayed)', Order] }) },
    '/api/orders/{id}': { get: op('Orders', 'Get order', { params: [pathId('id')], ok: ['200', 'OK', Order] }) },
    '/api/orders/{id}/status': { post: op('Orders', 'Change status (state machine)', {
      params: [pathId('id')], body: obj({ status: Status }), ok: ['200', 'OK', Order] }) },
    '/api/orders/{id}/track': { get: {
      tags: ['Tracking'], summary: 'Live tracking (SSE)', parameters: [pathId('id'),
        { name: 'token', in: 'query', required: false, schema: S, description: 'JWT, for browser EventSource' }],
      responses: { '200': { description: 'Events: snapshot, status, assigned, location', content: { 'text/event-stream': { schema: S } } }, ...errors } } },
    '/api/riders/{id}/location': { post: op('Riders', 'Location ping', { params: [pathId('id')], body: LatLng, ok: ['202', 'Accepted'] }) },
    '/api/riders/{id}/offers': { get: op('Riders', 'Open offers', { params: [pathId('id')],
      ok: ['200', 'OK', obj({ offers: { type: 'array', items: obj({ offer_id: ID, order_id: ID }) } })] }) },
    '/api/riders/{id}/offers/{offerId}/accept': { post: op('Riders', 'Accept offer (409 if expired)', {
      params: [pathId('id'), pathId('offerId')], ok: ['200', 'OK', obj({ order_id: ID, offer_id: ID, status: S })] }) },
    '/api/payments/webhook': { post: op('Payments', 'Signed payment webhook', { open: true,
      params: [{ name: 'X-Signature', in: 'header', required: true, schema: S, description: 't=<unix>,v1=<hex HMAC-SHA256(secret, "<t>.<raw body>")>' }],
      body: obj({ id: S, type: { type: 'string', enum: ['payment.succeeded'] }, data: obj({ order_id: ID, amount: I }) }),
      ok: ['200', 'OK', obj({ received: { type: 'boolean' }, duplicate: { type: 'boolean' } })] }) },
    '/api/support/ask': { post: op('Support', 'Ask support (grounded in order data)', {
      body: obj({ question: S, order_id: ID }, ['question']),
      ok: ['200', 'OK', obj({ answer: S, order_id: { ...ID, nullable: true }, delay_reason: { ...S, nullable: true },
        source: S, tools_used: { type: 'array', items: S } })] }) },
    '/api/admin/orders/{id}/timeline': { get: op('Admin', 'Dispatch timeline', { params: [pathId('id')], ok: ['200', 'OK', Free] }) },
    '/api/admin/delays': { get: op('Admin', 'Delay reasons for active orders', { ok: ['200', 'OK', Free] }) },
    '/api/admin/surge': { get: op('Admin', 'Current surge level', { ok: ['200', 'OK', Free] }) },
    '/api/eval/actors': { post: op('Eval', 'Create test actors (ENABLE_EVAL=true)', { open: true,
      body: obj({ riders: I, restaurants: I, customers: I, near: LatLng, rider_capacity: I }, ['near']),
      ok: ['201', 'Created', Free] }) },
  },
};