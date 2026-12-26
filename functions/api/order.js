// Receives an order from the checkout page.
// 1) Saves it in Cloudflare KV storage (binding name: ORDERS) -> shown on /admin/orders.html
// 2) Sends a phone notification through the free ntfy app (secret: NTFY_TOPIC)
// 3) Optionally also sends it to the owner's WhatsApp via CallMeBot (secret: CALLMEBOT_APIKEY)
// Runs on Cloudflare Pages Functions.

const CATEGORY = { shower: 'Shower gel', shampoo: 'Shampoo', hand: 'Hand wash' };

const json = (data, status = 200) =>
  new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json' } });

const clean = (s, max) => String(s ?? '').replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);
const slug = (s) => String(s || '').toLowerCase().normalize('NFKD').replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-+|-+$/g, '') || 'product';

function withIds(list) {
  const seen = {};
  return (list || []).filter((p) => p && p.name).map((p) => {
    let id = slug(p.name); seen[id] = (seen[id] || 0) + 1; if (seen[id] > 1) id += '-' + seen[id];
    return { ...p, id, price: Number(p.price) || 0, inStock: p.inStock !== false };
  });
}

async function readJson(env, origin, path) {
  const r = await env.ASSETS.fetch(new Request(origin + path));
  if (!r.ok) throw new Error('Could not read ' + path);
  return r.json();
}

export async function onRequestPost({ request, env, waitUntil }) {
  let body;
  try { body = await request.json(); } catch { return json({ ok: false, error: 'Invalid request.' }, 400); }

  // Spam trap: real customers never fill this hidden field.
  if (body.website) return json({ ok: true, order: 'P-0' });

  const c = body.customer || {};
  const customer = {
    name: clean(c.name, 80),
    phone: clean(c.phone, 20),
    city: clean(c.city, 80),
    address: clean(c.address, 400),
    notes: clean(c.notes, 300)
  };
  if (!customer.name || !customer.city || !customer.address || !/^[0-9+ ]{8,20}$/.test(customer.phone)) {
    return json({ ok: false, error: 'Please fill in your name, a valid phone number, city and address.' }, 400);
  }

  const origin = new URL(request.url).origin;
  let settings, products;
  try {
    [settings, products] = await Promise.all([readJson(env, origin, '/data/settings.json'), readJson(env, origin, '/data/products.json')]);
  } catch {
    return json({ ok: false, error: 'The store is temporarily unavailable. Please try again.' }, 500);
  }
  const catalog = withIds(products.products);
  const currency = settings.currency || 'EGP';
  const money = (n) => (n > 0 ? `${currency} ${Number(n).toLocaleString('en-US')}` : 'price on confirmation');

  // Rebuild the order from the real catalogue (never trust prices sent by the browser).
  const lines = [];
  for (const item of (Array.isArray(body.items) ? body.items : []).slice(0, 40)) {
    const p = catalog.find((x) => x.id === String(item.id));
    const qty = Math.min(99, Math.max(1, parseInt(item.qty, 10) || 0));
    if (!p || !p.inStock || !qty) continue;
    // Bundles where the customer chooses the scents: check every choice is a real, in-stock product of the right category.
    const groups = (Array.isArray(p.choices) ? p.choices : []).filter((g) => g && (g.label || g.category))
      .map((g) => ({ category: g.category || 'any', count: Math.min(10, Math.max(1, parseInt(g.count, 10) || 1)) }));
    let chosen = [];
    if (groups.length) {
      const picks = Array.isArray(item.choices) ? item.choices.map(String) : [];
      const need = groups.reduce((n, g) => n + g.count, 0);
      if (picks.length !== need) return json({ ok: false, error: `Please choose all the scents for ${p.name}.` }, 400);
      let i = 0;
      for (const g of groups) for (let k = 0; k < g.count; k++, i++) {
        const c = catalog.find((x) => x.id === picks[i]);
        if (!c || !c.inStock || c.category === 'bundle' || (g.category !== 'any' && c.category !== g.category)) {
          return json({ ok: false, error: `One of the scents you chose for ${p.name} is no longer available. Please choose again.` }, 400);
        }
        chosen.push((c.scent && String(c.scent).trim()) || c.name);
      }
    }
    lines.push({ p, qty, chosen });
  }
  if (!lines.length) return json({ ok: false, error: 'Your cart is empty or the products are no longer available.' }, 400);

  const sub = lines.reduce((s, l) => s + l.p.price * l.qty, 0);
  const over = Number(settings.freeDeliveryOver) || 0;
  const delivery = over > 0 && sub >= over ? 0 : Number(settings.deliveryFee) || 0;
  const total = sub + delivery;

  const now = new Date();
  const order = 'P-' + now.toISOString().slice(2, 10).replace(/-/g, '') + '-' + Math.floor(1000 + Math.random() * 9000);

  const msg = [
    `🛍 NEW ORDER ${order} — ${settings.brand || 'Palma'}`,
    '',
    `Name: ${customer.name}`,
    `Phone: ${customer.phone}`,
    `City: ${customer.city}`,
    `Address: ${customer.address}`,
    customer.notes ? `Notes: ${customer.notes}` : null,
    '',
    'Items:',
    ...lines.map((l) => `• ${l.qty} × ${l.p.name}${l.p.volume ? ' (' + l.p.volume + ')' : ''} — ${money(l.p.price * l.qty)}` + (l.chosen.length ? '\n   scents: ' + l.chosen.join(', ') : Array.isArray(l.p.includes) && l.p.includes.length ? '\n   includes: ' + l.p.includes.map((x) => (typeof x === 'string' ? x : x && x.item)).filter(Boolean).join(', ') : '')),
    '',
    `Subtotal: ${money(sub)}`,
    `Delivery: ${delivery > 0 ? money(delivery) : 'Free'}`,
    `TOTAL: ${money(total)}`,
    'Payment: Cash on delivery'
  ].filter((x) => x !== null).join('\n');

  const saved = !!env.ORDERS;
  let savedKey = '';
  const phone = String(settings.whatsapp || '').replace(/\D/g, '');
  const canWhatsApp = !!(env.CALLMEBOT_APIKEY && phone);
  if (!saved && !canWhatsApp) {
    return json({ ok: false, error: 'Online ordering is not set up yet. Please contact us.' }, 500);
  }

  // 1) Save the order (newest first: key starts with a reversed timestamp).
  if (saved) {
    const record = {
      order,
      createdAt: now.toISOString(),
      status: 'new',
      customer,
      items: lines.map((l) => ({
        name: l.p.name, qty: l.qty, price: l.p.price, total: l.p.price * l.qty, volume: l.p.volume || '', choices: l.chosen,
        includes: Array.isArray(l.p.includes) ? l.p.includes.map((x) => (typeof x === 'string' ? x : x && x.item)).filter(Boolean) : []
      })),
      subtotal: sub, delivery, total, currency
    };
    const key = 'o:' + String(9999999999999 - now.getTime()).padStart(13, '0') + ':' + order;
    try {
      savedKey = key;
      await env.ORDERS.put(key, JSON.stringify(record), { metadata: { status: 'new' } });
    } catch (e) {
      console.log('Order save failed', order, String(e));
      if (!canWhatsApp) return json({ ok: false, error: 'We could not place your order right now. Please try again in a minute.' }, 502);
    }
  }

  // Phone notification (ntfy). Short and without the customer's phone or address.
  // Sent before replying, with one retry; the result is stored on the order for troubleshooting.
  if (env.NTFY_TOPIC) {
    const itemsCount = lines.reduce((n, l) => n + l.qty, 0);
    const send = () => fetch('https://ntfy.sh/' + encodeURIComponent(String(env.NTFY_TOPIC).trim()), {
      method: 'POST',
      headers: {
        Title: `New order ${order}`,
        Priority: 'high',
        Tags: 'shopping_bags',
        Click: origin + '/admin/orders.html',
        ...(String(env.NTFY_TOKEN || '').trim() ? { Authorization: 'Bearer ' + String(env.NTFY_TOKEN).trim().replace(/^Bearer\s+/i, '') } : {})
      },
      body: `${money(total)} - ${itemsCount} item${itemsCount === 1 ? '' : 's'} - ${customer.name}, ${customer.city}\nTap to open your Orders page.`
    });
    let notify = '';
    for (let attempt = 1; attempt <= 2; attempt++) {
      try {
        const r = await send();
        notify = r.status + ' ' + (await r.text()).slice(0, 160);
        if (r.ok) break;
      } catch (e) { notify = 'error ' + String(e).slice(0, 160); }
      await new Promise((res) => setTimeout(res, 800));
    }
    console.log('ntfy', order, notify);
    if (saved && savedKey) {
      try {
        const rec = await env.ORDERS.get(savedKey, 'json');
        if (rec) { rec.notify = notify; await env.ORDERS.put(savedKey, JSON.stringify(rec), { metadata: { status: rec.status } }); }
      } catch (e) { /* ignore */ }
    }
  }

  // Phone call through Telegram (free CallMeBot service). Store setting: Telegram username for order calls.
  const tgUser = String(settings.callTelegram || '').trim().replace(/^@?/, '@');
  if (tgUser.length > 1) {
    const itemsCount = lines.reduce((n, l) => n + l.qty, 0);
    const say = `New ${settings.brand || 'Palma'} order. ${total > 0 ? total + ' pounds. ' : ''}${itemsCount} item${itemsCount === 1 ? '' : 's'}, from ${customer.name} in ${customer.city}.`;
    const callUrl = `https://api.callmebot.com/start.php?source=web&user=${encodeURIComponent(tgUser)}&text=${encodeURIComponent(say)}&lang=en-US-Standard-B&rpt=2`;
    let callResult = '';
    try { const r = await fetch(callUrl); callResult = r.status + ' ' + (await r.text()).replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').slice(0, 160); }
    catch (e) { callResult = 'error ' + String(e).slice(0, 120); }
    console.log('telegram call', order, callResult);
    if (saved && savedKey) {
      try {
        const rec = await env.ORDERS.get(savedKey, 'json');
        if (rec) { rec.call = callResult; await env.ORDERS.put(savedKey, JSON.stringify(rec), { metadata: { status: rec.status } }); }
      } catch (e) { /* ignore */ }
    }
  }

  // 3) WhatsApp message (optional). If the order is already saved, a failed message does not fail the order.
  if (canWhatsApp) {
    try {
      const url = `https://api.callmebot.com/whatsapp.php?phone=${encodeURIComponent('+' + phone)}&apikey=${encodeURIComponent(env.CALLMEBOT_APIKEY)}&text=${encodeURIComponent(msg)}`;
      const r = await fetch(url);
      const text = await r.text();
      if (!r.ok || /error|invalid|not activated/i.test(text.slice(0, 500))) throw new Error(text.slice(0, 200));
    } catch (e) {
      console.log('WhatsApp send failed', order, String(e));
      if (!saved) return json({ ok: false, error: 'We could not place your order right now. Please try again in a minute.' }, 502);
    }
  }

  return json({
    ok: true,
    order,
    summary: { items: lines.map((l) => ({ name: l.p.name + (l.chosen.length ? ' (' + l.chosen.join(', ') + ')' : ''), qty: l.qty, total: l.p.price * l.qty })), subtotal: sub, delivery, total, currency }
  });
}

export const onRequest = () => json({ ok: false, error: 'Method not allowed' }, 405);
