const $ = s => document.querySelector(s);
const STEPS = ['PLACED', 'ACCEPTED', 'READY', 'PICKED_UP', 'DELIVERED'];
const LABEL = { PLACED: 'Placed', ACCEPTED: 'Accepted', READY: 'Ready', PICKED_UP: 'On the way', DELIVERED: 'Delivered', CANCELLED: 'Cancelled' };
let es = null, geo = {};

document.querySelectorAll('.tab').forEach(b => b.onclick = () => {
  document.querySelectorAll('.tab').forEach(x => x.classList.toggle('on', x === b));
  document.querySelectorAll('.view').forEach(v => { v.hidden = v.id !== b.dataset.view; });
});

const steps = i => { $('#steps').innerHTML = STEPS.map((s, k) =>
  `<li class="${k < i ? 'done' : k === i ? 'now' : ''}">${LABEL[s]}</li>`).join(''); };
steps(-1);

$('#start').onclick = async () => {
  const btn = $('#start');
  btn.disabled = true; $('#hint').textContent = 'Setting up…';
  try {
    const r = await fetch('/api/eval/demo', { method: 'POST' });
    const d = await r.json();
    if (!r.ok) throw new Error(d.error?.message || 'Demo is not available');
    geo = { rest: d.restaurant, drop: d.drop, rider: null };
    $('#hint').textContent = 'Live';
    track(d.order_id, d.token);
  } catch (e) { $('#hint').textContent = e.message; }
  btn.disabled = false;
};

function track(id, token) {
  if (es) es.close();
  es = new EventSource(`/api/orders/${id}/track?token=${encodeURIComponent(token)}`);
  ['snapshot', 'status', 'assigned', 'location'].forEach(n =>
    es.addEventListener(n, e => render(JSON.parse(e.data))));
}

function render(d) {
  steps(STEPS.indexOf(d.status));
  $('#status').textContent = LABEL[d.status] ?? d.status;
  const m = d.eta_seconds == null ? null : Math.max(1, Math.round(d.eta_seconds / 60));
  const done = d.status === 'DELIVERED';
  $('#eta').textContent = done ? 'Delivered' : m ?? '–';
  $('#etaUnit').textContent = done || m == null ? '' : 'min';
  if (d.rider_location) geo.rider = d.rider_location;
  draw();
  if (done || d.status === 'CANCELLED') es.close();
}

function draw() {
  const pts = [geo.rest, geo.drop, geo.rider].filter(Boolean);
  if (!pts.length) return;
  const lats = pts.map(p => p.lat), lngs = pts.map(p => p.lng), pad = 0.002;
  const minLat = Math.min(...lats) - pad, maxLat = Math.max(...lats) + pad;
  const minLng = Math.min(...lngs) - pad, maxLng = Math.max(...lngs) + pad;
  const x = p => 50 + (p.lng - minLng) / (maxLng - minLng) * 500;
  const y = p => 310 - (p.lat - minLat) / (maxLat - minLat) * 260;
  const put = (id, p) => {
    const el = $(id);
    el.setAttribute('visibility', p ? 'visible' : 'hidden');
    if (p) el.setAttribute('transform', `translate(${x(p)},${y(p)})`);
  };
  put('#pRest', geo.rest); put('#pDrop', geo.drop); put('#pRider', geo.rider);
  if (geo.rest && geo.drop) {
    const l = $('#route');
    l.setAttribute('x1', x(geo.rest)); l.setAttribute('y1', y(geo.rest));
    l.setAttribute('x2', x(geo.drop)); l.setAttribute('y2', y(geo.drop));
    l.setAttribute('visibility', 'visible');
  }
}

// Ops dashboard. The admin token stays in memory only.
let adminToken = null, opsTimer = null;
const get = async p => {
  const r = await fetch(p, { headers: { Authorization: 'Bearer ' + adminToken } });
  if (!r.ok) throw new Error(r.status);
  return r.json();
};
$('#login').onclick = async () => {
  const r = await fetch('/api/auth/login', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: $('#em').value, password: $('#pw').value }),
  });
  const d = await r.json();
  if (!r.ok) { $('#loginErr').textContent = d.error?.message || 'Login failed'; return; }
  adminToken = d.token;
  $('#loginBox').hidden = true; $('#dash').hidden = false;
  ops(); opsTimer = setInterval(ops, 5000);
};
async function ops() {
  try {
    const [d, s] = await Promise.all([get('/api/admin/delays'), get('/api/admin/surge')]);
    $('#sWait').textContent = s.waiting_orders;
    $('#sRiders').textContent = s.online_riders;
    $('#sMult').textContent = s.multiplier + '×';
    const nice = t => t.replace(/_/g, ' ').toLowerCase();
    $('#chips').innerHTML = Object.entries(d.counts)
      .map(([k, v]) => `<span class="chip">${nice(k)} <b>${v}</b></span>`).join('') || '<span class="mut">No active orders</span>';
    $('#late').innerHTML = d.delayed
      .map(o => `<div class="line"><span>${o.order_id.slice(0, 8)}</span><span>${nice(o.delay_reason)}</span><span>${o.minutes_in_stage} min</span></div>`)
      .join('') || '<span class="mut">Nothing delayed</span>';
  } catch {
    clearInterval(opsTimer); adminToken = null;
    $('#loginBox').hidden = false; $('#dash').hidden = true;
  }
}