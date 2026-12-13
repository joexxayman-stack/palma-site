// Orders list for the store owner (used by /admin/orders.html).
// Needs: KV binding ORDERS, and secret ORDERS_PASSWORD (the password for the Orders page).

const json = (data, status = 200) =>
  new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } });

const STATUSES = ['new', 'confirmed', 'delivered', 'cancelled'];

async function sha(s) {
  const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(String(s)));
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

// Compares the typed password with ORDERS_PASSWORD without leaking timing.
async function authorised(request, env) {
  if (!env.ORDERS_PASSWORD) return false;
  const given = request.headers.get('x-orders-password') || '';
  const [a, b] = await Promise.all([sha(given), sha(env.ORDERS_PASSWORD)]);
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0 && given.length > 0;
}

function setupProblem(env) {
  if (!env.ORDERS) return 'The orders storage is not connected yet (Cloudflare binding "ORDERS").';
  if (!env.ORDERS_PASSWORD) return 'The Orders page password is not set yet (Cloudflare secret "ORDERS_PASSWORD").';
  return null;
}

export async function onRequestGet({ request, env }) {
  const problem = setupProblem(env);
  if (problem) return json({ ok: false, setup: true, error: problem }, 503);
  if (!(await authorised(request, env))) return json({ ok: false, error: 'Wrong password.' }, 401);

  const url = new URL(request.url);
  const cursor = url.searchParams.get('cursor') || undefined;
  const list = await env.ORDERS.list({ prefix: 'o:', limit: 50, cursor });
  const orders = (await Promise.all(list.keys.map(async (k) => {
    const v = await env.ORDERS.get(k.name, 'json');
    return v ? { key: k.name, ...v } : null;
  }))).filter(Boolean);
  return json({ ok: true, orders, cursor: list.list_complete ? null : list.cursor });
}

export async function onRequestPost({ request, env }) {
  const problem = setupProblem(env);
  if (problem) return json({ ok: false, setup: true, error: problem }, 503);
  if (!(await authorised(request, env))) return json({ ok: false, error: 'Wrong password.' }, 401);

  let body;
  try { body = await request.json(); } catch { return json({ ok: false, error: 'Invalid request.' }, 400); }
  const key = String(body.key || '');
  if (!/^o:\d{13}:P-[\w-]+$/.test(key)) return json({ ok: false, error: 'Unknown order.' }, 400);
  if (!STATUSES.includes(body.status)) return json({ ok: false, error: 'Unknown status.' }, 400);

  const rec = await env.ORDERS.get(key, 'json');
  if (!rec) return json({ ok: false, error: 'Order not found.' }, 404);
  rec.status = body.status;
  rec.updatedAt = new Date().toISOString();
  await env.ORDERS.put(key, JSON.stringify(rec), { metadata: { status: rec.status } });
  return json({ ok: true, order: { key, ...rec } });
}

export const onRequest = () => json({ ok: false, error: 'Method not allowed' }, 405);
