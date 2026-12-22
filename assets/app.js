/* =========================================================
   PALMA website engine.
   You don't need to edit this file: products and store settings
   are managed from the admin panel at  /admin
   (they are saved in data/products.json and data/settings.json).
   ========================================================= */

const ALL_CATEGORIES = { shower: 'Shower gels', hand: 'Hand washes', bundle: 'Bundles', shampoo: 'Shampoos' };
// Categories shown on the site (chosen in Store settings → "Categories on the website").
let CATEGORIES = { ...ALL_CATEGORIES };
function applyCategories() {
  const on = Array.isArray(CONFIG.categories) && CONFIG.categories.length ? CONFIG.categories : Object.keys(ALL_CATEGORIES);
  CATEGORIES = Object.fromEntries(Object.entries(ALL_CATEGORIES).filter(([id]) => on.includes(id)));
}
const categoryList = () => {
  const n = Object.values(CATEGORIES).map((x) => x.toLowerCase());
  const t = n.length > 1 ? n.slice(0, -1).join(', ') + ' and ' + n[n.length - 1] : n[0] || '';
  return t.charAt(0).toUpperCase() + t.slice(1);
};
const TYPE_LABEL = { shower: 'Shower gel', shampoo: 'Shampoo', hand: 'Hand wash', bundle: 'Bundle' };
const THEMES = {
  sea:   { color: '#8DB7C7', bg: '#E3ECEE' },
  amber: { color: '#C98A52', bg: '#F1E7DC' },
  sage:  { color: '#A8BF9E', bg: '#E6ECE1' },
  rose:  { color: '#D9A0A0', bg: '#F4E6E4' },
  sand:  { color: '#D8C3A0', bg: '#F3EDE2' },
  lilac: { color: '#B5A7CF', bg: '#ECE8F3' }
};

let CONFIG = {};
const IN_PREVIEW = new URLSearchParams(location.search).has('preview') && window.parent !== window;
let PRODUCTS = [];

const $ = (s, el = document) => el.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const slug = (s) => String(s || '').toLowerCase().normalize('NFKD').replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-+|-+$/g, '') || 'product';
const money = (n) => (Number(n) > 0 ? `${CONFIG.currency || 'EGP'} ${Number(n).toLocaleString('en-US')}` : 'Price soon');
const findProduct = (id) => PRODUCTS.find((p) => p.id === id);
const productUrl = (p) => `product.html?id=${encodeURIComponent(p.id)}`;
const theme = (t) => THEMES[t] || THEMES.sage;
const waNumber = () => String(CONFIG.whatsapp || '').replace(/\D/g, '');

function normalizeProducts(list) {
  const seen = {};
  return (list || []).filter((p) => p && p.name && CATEGORIES[p.category]).map((p) => {
    let id = slug(p.name); seen[id] = (seen[id] || 0) + 1; if (seen[id] > 1) id += '-' + seen[id];
    const t = theme(p.theme);
    return { ...p, id, color: t.color, bg: t.bg, price: Number(p.price) || 0, compareAt: Number(p.compareAtPrice) || 0, choices: (p.choices || []).filter((g) => g && (g.label || g.category)).map((g) => ({ label: String(g.label || 'Scent'), category: g.category || 'any', count: Math.min(10, Math.max(1, parseInt(g.count, 10) || 1)) })), includes: (p.includes || []).map((x) => (typeof x === 'string' ? x : x && x.item)).filter(Boolean), inStock: p.inStock !== false, gallery: (p.gallery || []).map((g) => (typeof g === 'string' ? g : g && g.image)).filter(Boolean) };
  });
}

async function loadData() {
  const get = (u) => fetch(u, { cache: 'no-cache' }).then((r) => (r.ok ? r.json() : {})).catch(() => ({}));
  const [settings, products] = await Promise.all([get('data/settings.json'), get('data/products.json')]);
  CONFIG = settings || {};
  applyCategories();
  loadData.lastProducts = products.products;
  PRODUCTS = normalizeProducts(products.products);
}

// How a product photo sits in its box, from the product's "Photo display" settings.
function photoStyle(p) {
  const fit = p.photoFit === 'whole' ? 'contain' : 'cover';
  const pos = { center: 'center', top: 'center top', bottom: 'center bottom', left: 'left center', right: 'right center' }[p.photoPosition] || 'center';
  const zoom = Math.min(200, Math.max(50, Number(p.photoZoom) || 100)) / 100;
  const pad = fit === 'contain' ? 'padding:6%;box-sizing:border-box;' : '';
  return `object-fit:${fit};object-position:${pos};transform:scale(${zoom});transform-origin:${pos};${pad}`;
}

// Photo box colour: "site" (default) = the website's main background colour,
// "auto" = match the photo's own background, "colour" = the product's colour.
const boxMode = (p) => (['auto', 'colour'].includes(p.photoBackground) ? p.photoBackground : 'site');
const boxBg = (p) => (p.photo && boxMode(p) === 'site' ? 'var(--bg)' : p.bg);

function photoTag(p, src, lazy = true) {
  const mode = boxMode(p);
  // In "site" mode the photo's white studio background melts into the website colour.
  const blend = mode === 'site' ? 'mix-blend-mode:multiply;' : '';
  return `<img class="photo" src="${esc(src)}" alt="${esc(p.name)}" style="${photoStyle(p)}${blend}"${mode === 'auto' ? ' data-autobg' : ''}${mode === 'site' ? ' data-sitebg' : ''}${lazy ? ' loading="lazy"' : ''}>`;
}

/* Makes the box around a photo the same colour as the photo's own background,
   by reading the colour at the photo's edges once it has loaded. */
function edgeStats(img) {
  // Colour of the photo's outer edge: average, darkest values (per channel), and
  // whether the edge is a plain background (not a busy scene).
  try {
    const c = document.createElement('canvas'); const n = 48; c.width = n; c.height = n;
    const g = c.getContext('2d', { willReadFrequently: true });
    g.drawImage(img, 0, 0, n, n);
    const px = g.getImageData(0, 0, n, n).data;
    const pts = [];
    for (let i = 0; i < n; i++) for (const [x, y] of [[i, 0], [i, 1], [i, n - 1], [i, n - 2], [0, i], [1, i], [n - 1, i], [n - 2, i]]) {
      const o = (y * n + x) * 4; if (px[o + 3] >= 200) pts.push([px[o], px[o + 1], px[o + 2]]);
    }
    if (!pts.length) return null;
    const mean = [0, 1, 2].map((j) => pts.reduce((a, q) => a + q[j], 0) / pts.length);
    const v = pts.reduce((a, q) => a + Math.abs(q[0] - mean[0]) + Math.abs(q[1] - mean[1]) + Math.abs(q[2] - mean[2]), 0) / pts.length;
    const low = [0, 1, 2].map((j) => { const a = pts.map((q) => q[j]).sort((x, y) => x - y); return a[Math.floor(a.length * 0.03)]; });
    return { mean, low, plain: v <= 36 };
  } catch (e) { return null; } // photo from another site
}

function matchPhotoBackground(img) {
  const st = edgeStats(img); if (!st || !st.plain) return;
  const box = img.closest('.media, .pdp-media, .thumb, .hero-art');
  if (box) box.style.background = `rgb(${st.mean.map(Math.round).join(', ')})`;
}

// Website-colour mode: turn the photo's light background (even a soft gradient)
// into pure white with a per-photo colour curve, so that with multiply blending it
// becomes exactly the website's colour. Darker colours (the product) are untouched.
let filterCount = 0;
function blendIntoSite(img) {
  const st = edgeStats(img); if (!st || !st.plain) return;
  if (Math.min(...st.low) < 170) return; // dark background: leave the photo as it is
  let svg = document.getElementById('photo-filters');
  if (!svg) {
    svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.id = 'photo-filters'; svg.setAttribute('aria-hidden', 'true');
    svg.style.cssText = 'position:absolute;width:0;height:0;overflow:hidden';
    document.body.appendChild(svg);
  }
  const table = (low) => {
    const end = Math.max(0.5, (low - 4) / 255);    // background edge -> white
    const start = Math.max(0.4, end - 0.12);       // below this, colours unchanged
    const vals = [];
    for (let k = 0; k <= 32; k++) {
      const x = k / 32;
      vals.push((x <= start ? x : x >= end ? 1 : start + (x - start) * (1 - start) / (end - start)).toFixed(4));
    }
    return vals.join(' ');
  };
  const id = 'pf' + (++filterCount);
  const f = document.createElementNS('http://www.w3.org/2000/svg', 'filter');
  f.id = id; f.setAttribute('color-interpolation-filters', 'sRGB');
  f.innerHTML = `<feComponentTransfer><feFuncR type="table" tableValues="${table(st.low[0])}"/><feFuncG type="table" tableValues="${table(st.low[1])}"/><feFuncB type="table" tableValues="${table(st.low[2])}"/></feComponentTransfer>`;
  svg.appendChild(f);
  img.style.filter = `url(#${id})`;
}

document.addEventListener('load', (e) => {
  const img = e.target;
  if (img.tagName !== 'IMG') return;
  if (img.hasAttribute('data-ratio-box') && img.naturalWidth) img.parentElement.style.setProperty('--ratio', `${img.naturalWidth} / ${img.naturalHeight}`);
  if (img.hasAttribute('data-autobg')) matchPhotoBackground(img);
  if (img.hasAttribute('data-sitebg')) blendIntoSite(img);
}, true);

function visual(p, w = 104, h = 220) {
  if (p.photo) return photoTag(p, p.photo);
  return `<div class="bottle" style="--c:${p.color};--w:${w}px;--h:${h}px" aria-hidden="true"><span class="cap"></span><span class="body"><span class="label"><b>${esc((CONFIG.brand || 'palma').toLowerCase())}</b>${w >= 100 && p.scent ? esc(p.scent) : ''}</span></span></div>`;
}

// Price with the original price struck through when a lower bundle/sale price is set.
function priceHtml(p) {
  if (p.compareAt > p.price && p.price > 0) {
    return `${money(p.price)} <s class="was">${money(p.compareAt)}</s>`;
  }
  return money(p.price);
}
const saveBadge = (p) => (p.compareAt > p.price && p.price > 0 ? `<span class="save">Save ${money(p.compareAt - p.price)}</span>` : '');

// Products a customer can pick from for a bundle's "choose your scents" slot.
const choiceOptions = (group) => PRODUCTS.filter((x) => x.inStock && x.category !== 'bundle' && (group.category === 'any' || x.category === group.category));
const choiceName = (x) => (x.scent && x.scent.trim()) || x.name;
const lineKey = (id, choices) => id + (choices && choices.length ? '|' + choices.join(',') : '');
const choiceNames = (ids) => (ids || []).map((id) => { const x = findProduct(id); return x ? choiceName(x) : null; }).filter(Boolean);

function card(p) {
  return `<article class="card">
    <a class="media" href="${productUrl(p)}" style="background:${boxBg(p)}" aria-label="${esc(p.name)}">${visual(p)}${saveBadge(p)}</a>
    <div class="info">
      <div><p class="type">${TYPE_LABEL[p.category] || ''}</p><h3><a href="${productUrl(p)}">${esc(p.name)}</a></h3>${p.includes.length ? `<p class="size">Includes ${p.includes.length} item${p.includes.length === 1 ? '' : 's'}</p>` : p.volume ? `<p class="size">${esc(p.volume)}</p>` : ''}</div>
      <p class="price">${priceHtml(p)}</p>
    </div>
    ${!p.inStock ? `<button class="btn ghost" disabled>Sold out</button>` : p.choices.length ? `<a class="btn ghost" href="${productUrl(p)}">Choose scents</a>` : `<button class="btn ghost" data-add="${p.id}">Add to cart</button>`}
  </article>`;
}

/* ---------- cart (saved in the visitor's browser) ---------- */
const CART_KEY = 'palma-cart';
function getCart() {
  try {
    return (JSON.parse(localStorage.getItem(CART_KEY)) || []).filter((l) => {
      const p = findProduct(l.id); if (!p || !p.inStock) return false;
      const need = p.choices.reduce((n, g) => n + g.count, 0);
      return need === 0 ? !(l.choices && l.choices.length) : Array.isArray(l.choices) && l.choices.length === need && l.choices.every((id) => findProduct(id));
    }).map((l) => ({ ...l, key: lineKey(l.id, l.choices) }));
  } catch { return []; }
}
function saveCart(c) { try { localStorage.setItem(CART_KEY, JSON.stringify(c.map(({ key, ...l }) => l))); } catch {} updateBadge(); }
function addToCart(id, qty = 1, choices = []) {
  const c = getCart(); const key = lineKey(id, choices); const l = c.find((x) => x.key === key);
  if (l) l.qty += qty; else c.push(choices.length ? { id, qty, choices, key } : { id, qty, key });
  saveCart(c);
  toast('Added to cart', true);
}
function setQty(key, qty) {
  let c = getCart();
  c = qty <= 0 ? c.filter((x) => x.key !== key) : c.map((x) => (x.key === key ? { ...x, qty } : x));
  saveCart(c);
}
const cartCount = () => getCart().reduce((n, l) => n + l.qty, 0);
function updateBadge() {
  const b = $('#cart-badge'); if (!b) return;
  const n = cartCount(); b.textContent = n; b.hidden = n === 0;
  $('#cart-link').setAttribute('aria-label', `Cart, ${n} item${n === 1 ? '' : 's'}`);
}

let toastTimer;
function toast(msg, withLink) {
  let t = $('#toast');
  if (!t) { t = document.createElement('div'); t.id = 'toast'; t.className = 'toast'; t.setAttribute('role', 'status'); document.body.appendChild(t); }
  t.innerHTML = esc(msg) + (withLink ? ' <a href="checkout.html">View cart</a>' : '');
  t.classList.add('show'); clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove('show'), 2800);
}

/* ---------- shared header & footer ---------- */
function renderChrome() {
  const page = document.body.dataset.page;
  const brand = esc((CONFIG.brand || 'Palma').toLowerCase());
  const urlCat = new URLSearchParams(location.search).get('cat') || Object.keys(CATEGORIES)[0];
  const curCat = (c) => (page === 'shop' && urlCat === c ? ' aria-current="page"' : '');
  const top = Number(CONFIG.freeDeliveryOver) > 0 ? `Free delivery on orders over ${money(CONFIG.freeDeliveryOver)}` : (CONFIG.topBarText || '');
  $('#site-header').innerHTML = `
  ${top ? `<div class="topbar">${esc(top)}</div>` : ''}
  <div class="site-header"><div class="wrap">
    <a class="logo" href="index.html">${brand}</a>
    <nav class="nav" id="nav" aria-label="Main">
      ${Object.entries(CATEGORIES).map(([id, l]) => `<a href="shop.html?cat=${id}"${curCat(id)}>${l}</a>`).join('')}
      <a href="index.html#story">Our story</a>
    </nav>
    <div class="header-actions">
      <a class="icon-btn" id="cart-link" href="checkout.html" aria-label="Cart"><svg aria-hidden="true" width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M5 8h14l-1.2 12H6.2z"/><path d="M9 8V6a3 3 0 0 1 6 0v2"/></svg><span class="badge" id="cart-badge" hidden>0</span></a>
      <button class="icon-btn menu-btn" id="menu-btn" aria-label="Menu" aria-expanded="false" aria-controls="nav"><svg aria-hidden="true" width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M4 7h16M4 12h16M4 17h16"/></svg></button>
    </div>
  </div></div>`;
  $('#menu-btn').addEventListener('click', (e) => {
    const open = $('#nav').classList.toggle('open');
    e.currentTarget.setAttribute('aria-expanded', open);
  });

  const social = [['Instagram', CONFIG.instagram], ['TikTok', CONFIG.tiktok], ['Facebook', CONFIG.facebook]].filter(([, u]) => u);
  $('#site-footer').innerHTML = `<footer class="site-footer"><div class="wrap">
    <div class="cols">
      <div><p class="logo">${brand}</p><p style="color:var(--muted);line-height:1.6">${esc(categoryList())}.</p></div>
      <div><p class="h">Shop</p>${Object.entries(CATEGORIES).map(([id, l]) => `<a href="shop.html?cat=${id}">${l}</a>`).join('')}</div>
      <div><p class="h">Help</p><a href="https://wa.me/${waNumber()}" target="_blank" rel="noopener">WhatsApp us</a><a href="checkout.html">Your cart</a><span style="color:var(--muted)">Cash on delivery</span></div>
      ${social.length ? `<div><p class="h">Follow</p>${social.map(([l, u]) => `<a href="${esc(u)}" target="_blank" rel="noopener">${l}</a>`).join('')}</div>` : ''}
    </div>
    <p class="legal">© ${new Date().getFullYear()} ${esc(CONFIG.brand || 'Palma')}. All rights reserved.</p>
  </div></footer>`;
  updateBadge();
}

document.addEventListener('click', (e) => {
  const b = e.target.closest('[data-add]');
  if (b) addToCart(b.dataset.add, 1);
});

const setText = (id, v) => { const el = document.getElementById(id); if (el && v) el.textContent = v; };

/* ---------- pages ---------- */
// Home page reel: an uploaded video file, or an Instagram reel link.
function renderReel() {
  const box = $('#reel'), frame = $('#reel-frame'); if (!box) return;
  const video = CONFIG.reelVideo, insta = String(CONFIG.reelInstagram || '').trim();
  const instaMatch = insta.match(/instagram\.com\/(?:[\w.]+\/)?(reel|reels|p|tv)\/([\w-]+)/i);
  if (!video && !instaMatch) { box.hidden = true; frame.innerHTML = ''; return; }
  box.hidden = false;
  setText('reel-eyebrow', CONFIG.reelEyebrow);
  setText('reel-title', CONFIG.reelTitle);
  const t = $('#reel-text'); t.textContent = CONFIG.reelText || ''; t.hidden = !CONFIG.reelText;
  if (video) {
    if (frame.dataset.src === video) return; // keep playing while the preview redraws
    frame.dataset.src = video;
    frame.innerHTML = `<video class="reel-bg" src="${esc(video)}" autoplay muted loop playsinline preload="auto" aria-hidden="true" tabindex="-1"></video>
      <video class="reel-main" src="${esc(video)}" ${CONFIG.reelPoster ? `poster="${esc(CONFIG.reelPoster)}"` : ''} autoplay muted loop playsinline preload="auto" disablepictureinpicture disableremoteplayback aria-label="Palma video"></video>`;
    const v = frame.querySelector('.reel-main'), bg = frame.querySelector('.reel-bg');
    // Start playing straight away. Browsers allow this without asking only when the video is muted.
    // If a phone still blocks it (e.g. battery saver), start on the first touch or scroll.
    [v, bg].forEach((x) => { x.muted = true; x.defaultMuted = true; x.setAttribute('muted', ''); });
    // Keep the blurred background in step with the main video.
    v.addEventListener('timeupdate', () => { if (Math.abs(bg.currentTime - v.currentTime) > 0.3) bg.currentTime = v.currentTime; });
    const kick = () => { v.play().catch(() => {}); bg.play().catch(() => {}); };
    kick(); v.addEventListener('loadeddata', kick, { once: true });
    const onFirst = () => { kick(); ['touchstart', 'scroll', 'click', 'keydown'].forEach((ev) => window.removeEventListener(ev, onFirst)); };
    ['touchstart', 'scroll', 'click', 'keydown'].forEach((ev) => window.addEventListener(ev, onFirst, { passive: true }));
    document.addEventListener('visibilitychange', () => { if (!document.hidden) kick(); });
  } else {
    const url = `https://www.instagram.com/${instaMatch[1].startsWith('reel') ? 'reel' : instaMatch[1]}/${instaMatch[2]}/`;
    if (frame.dataset.src === url) return;
    frame.dataset.src = url;
    frame.innerHTML = `<iframe src="${url}embed/" title="Instagram reel" loading="lazy" allowfullscreen scrolling="no" allow="autoplay; encrypted-media; picture-in-picture"></iframe>`;
  }
}

function initHome() {
  setText('hero-eyebrow', CONFIG.heroEyebrow);
  setText('hero-title', CONFIG.heroTitle);
  setText('hero-text', CONFIG.heroText);
  setText('story-title', CONFIG.storyTitle);
  setText('story-text', CONFIG.storyText);
  $('#wa-band').href = `https://wa.me/${waNumber()}`;
  renderReel();

  const art = $('#hero-art');
  art.classList.toggle('has-photo', !!CONFIG.heroImage);
  if (CONFIG.heroImage) {
    const pos = { center: 'center', top: 'center top', bottom: 'center bottom', left: 'left center', right: 'right center' }[CONFIG.heroImagePosition] || 'center';
    art.innerHTML = `<img class="photo" src="${esc(CONFIG.heroImage)}" alt="" style="object-position:${pos}">`;
    // On phones the box takes the photo's own shape, so the whole photo shows.
    const img = art.querySelector('img');
    const setRatio = () => img.naturalWidth && art.style.setProperty('--ratio', `${img.naturalWidth} / ${img.naturalHeight}`);
    img.complete ? setRatio() : img.addEventListener('load', setRatio);
  } else {
    art.innerHTML = PRODUCTS.slice(0, 3).map((p, i) => visual({ ...p, photo: '' }, i === 1 ? 128 : 112, [240, 310, 270][i])).join('');
  }

  $('#cats').innerHTML = Object.entries(CATEGORIES).map(([id, label]) => {
    const p = PRODUCTS.find((x) => x.category === id) || { ...THEMES.sage, scent: '' };
    const img = (CONFIG.categoryImages || {})[id];
    if (img) {
      return `<a class="cat-card has-photo" href="shop.html?cat=${id}"><img class="photo" src="${esc(img)}" alt="" data-ratio-box><div class="row"><span>${label}</span><span>Shop →</span></div></a>`;
    }
    return `<a class="cat-card" href="shop.html?cat=${id}" style="background:${p.bg}"><div class="art">${visual({ ...p, photo: '' }, 96, 190)}</div><div class="row"><span>${label}</span><span>Shop →</span></div></a>`;
  }).join('');


  const featured = PRODUCTS.filter((p) => p.featured);
  $('#bestsellers').innerHTML = (featured.length ? featured : PRODUCTS).slice(0, 8).map(card).join('');
}

function initShop() {
  const lead = $('#shop-lead'); if (lead) lead.textContent = `${categoryList()} in every ${CONFIG.brand || 'Palma'} scent.`;
  const params = new URLSearchParams(location.search);
  let cat = CATEGORIES[params.get('cat')] ? params.get('cat') : Object.keys(CATEGORIES)[0];
  let scent = params.get('scent') || 'all';
  const pills = $('#pills'), row = $('#scent-row');

  // The scents that exist in a category, taken from the products' "Scent name" field.
  const scentsIn = (c) => {
    const map = new Map();
    PRODUCTS.filter((p) => (c === 'all' || p.category === c) && p.scent && p.scent.trim()).forEach((p) => {
      const id = slug(p.scent);
      if (!map.has(id)) map.set(id, { id, name: p.scent.trim(), color: p.color, count: 0 });
      map.get(id).count++;
    });
    return [...map.values()];
  };
  const setUrl = () => {
    const q = new URLSearchParams();
    if (cat !== 'all') q.set('cat', cat);
    if (cat !== 'all' && scent !== 'all') q.set('scent', scent);
    if (IN_PREVIEW) q.set('preview', '1');
    history.replaceState(null, '', 'shop.html' + (q.toString() ? '?' + q : ''));
  };

  const draw = () => {
    pills.innerHTML = Object.entries(CATEGORIES).map(([id, l]) => `<button class="pill" data-cat="${id}" aria-pressed="${id === cat}">${l}</button>`).join('');

    const scents = cat === 'all' ? [] : scentsIn(cat);
    if (!scents.some((x) => x.id === scent)) scent = 'all';
    row.hidden = scents.length === 0;
    row.innerHTML = scents.length ? `<p class="scent-label" id="scent-label">${esc(CATEGORIES[cat])} scents</p>
      <div class="pills" role="group" aria-labelledby="scent-label">
        <button class="pill" data-scent="all" aria-pressed="${scent === 'all'}">All scents</button>
        ${scents.map((x) => `<button class="pill scent-pill" data-scent="${x.id}" aria-pressed="${x.id === scent}"><span class="dot" style="background:${x.color}" aria-hidden="true"></span>${esc(x.name)}</button>`).join('')}
      </div>` : '';

    let list = cat === 'all' ? PRODUCTS : PRODUCTS.filter((p) => p.category === cat);
    if (scent !== 'all') list = list.filter((p) => p.scent && slug(p.scent) === scent);
    $('#shop-grid').innerHTML = list.length ? list.map(card).join('') : '<p class="lead">New products coming soon.</p>';
    $('#count').textContent = `${list.length} product${list.length === 1 ? '' : 's'}`;
    const chosen = scents.find((x) => x.id === scent);
    const title = cat === 'all' ? 'Shop all' : CATEGORIES[cat] + (chosen ? ' · ' + chosen.name : '');
    $('#shop-title').textContent = title;
    document.title = `${title} — ${CONFIG.brand || 'Palma'}`;
  };
  pills.onclick = (e) => {
    const b = e.target.closest('[data-cat]'); if (!b) return;
    cat = b.dataset.cat; scent = 'all'; setUrl(); draw();
  };
  row.onclick = (e) => {
    const b = e.target.closest('[data-scent]'); if (!b) return;
    scent = b.dataset.scent; setUrl(); draw();
  };
  draw();
}

function initProduct() {
  const p = findProduct(new URLSearchParams(location.search).get('id')) || PRODUCTS[0];
  if (!p) { $('#pdp').innerHTML = '<p class="lead">Product not found. <a href="shop.html">Back to shop</a></p>'; return; }
  document.title = `${p.name} — ${CONFIG.brand || 'Palma'}`;
  let qty = 1;
  const tabs = [
    ['use', 'How to use', p.howToUse],
    ['ing', 'Ingredients', p.ingredients],
    ['notes', 'Scent notes', p.notes]
  ].filter((t) => t[2]);
  const photos = [p.photo, ...p.gallery].filter(Boolean);
  $('#pdp').innerHTML = `
    <div style="flex:1 1 480px;min-width:0;display:flex;flex-direction:column;gap:12px">
      <div class="pdp-media" id="main-media" style="background:${boxBg(p)}">${visual(p, 160, 380)}</div>
      ${photos.length > 1 ? `<div class="thumbs">${photos.map((src, i) => `<button class="thumb-btn" data-src="${esc(src)}" aria-label="Photo ${i + 1}" aria-pressed="${i === 0}"><img src="${esc(src)}" alt=""></button>`).join('')}</div>` : ''}
    </div>
    <div class="pdp-info">
      <div>
        <p class="eyebrow">${TYPE_LABEL[p.category] || ''}${p.mood ? ' · ' + esc(p.mood) : ''}</p>
        <h1>${esc(p.name)}</h1>
      </div>
      <p class="pdp-price">${priceHtml(p)} ${p.volume ? `<span>· ${esc(p.volume)}</span>` : ''} ${saveBadge(p)}</p>
      ${p.includes.length && !p.choices.length ? `<div class="includes"><p class="eyebrow">What's inside</p><ul>${p.includes.map((x) => `<li>${esc(x)}</li>`).join('')}</ul></div>` : ''}
      ${p.description ? `<p class="lead" style="white-space:pre-line">${esc(p.description)}</p>` : ''}
      ${p.inStock && p.choices.length ? `<div class="pickers" id="pickers"><p class="eyebrow">Choose your scents</p>${p.choices.map((g, gi) => Array.from({ length: g.count }, (_, k) => {
        const opts = choiceOptions(g); const id = `pick-${gi}-${k}`;
        return `<div class="field"><label for="${id}">${esc(g.label)}${g.count > 1 ? ' ' + (k + 1) : ''}</label><select id="${id}" data-pick required><option value="">Choose a scent…</option>${opts.map((x) => `<option value="${x.id}">${esc(choiceName(x))}</option>`).join('')}</select></div>`;
      }).join('')).join('')}<p class="order-error" id="pick-error" role="alert" hidden>Please choose all the scents first.</p></div>` : ''}
      ${p.inStock ? `<div class="buy">
        <div class="qty"><button id="q-minus" aria-label="Decrease quantity">−</button><span id="q" aria-live="polite">1</span><button id="q-plus" aria-label="Increase quantity">+</button></div>
        <button class="btn" id="add">Add to cart</button>
      </div>` : `<button class="btn" disabled>Sold out</button>`}
      <div class="perks"><div>Cash on delivery</div><div>No account needed</div><div>Pay when it arrives</div></div>
      ${tabs.length ? `<div class="tabs">
        <div class="tablist" role="tablist" aria-label="Product details">${tabs.map(([id, l], i) => `<button class="tab" role="tab" aria-selected="${i === 0}" aria-controls="panel">${l}</button>`).join('')}</div>
        <p class="tabpanel" id="panel" role="tabpanel">${esc(tabs[0][2])}</p>
      </div>` : ''}
    </div>`;
  $('#crumb-cat').textContent = CATEGORIES[p.category] || 'Shop';
  $('#crumb-cat').href = `shop.html?cat=${p.category}`;
  $('#crumb-name').textContent = p.name;
  if (p.inStock) {
    $('#q-minus').onclick = () => { qty = Math.max(1, qty - 1); $('#q').textContent = qty; };
    $('#q-plus').onclick = () => { qty += 1; $('#q').textContent = qty; };
    $('#add').onclick = () => {
      const picks = [...document.querySelectorAll('[data-pick]')].map((el) => el.value);
      if (picks.some((v) => !v)) { $('#pick-error').hidden = false; document.querySelector('[data-pick]:invalid, [data-pick]')?.focus(); return; }
      if ($('#pick-error')) $('#pick-error').hidden = true;
      addToCart(p.id, qty, picks);
    };
    document.querySelectorAll('[data-pick]').forEach((el) => el.addEventListener('change', () => {
      if ([...document.querySelectorAll('[data-pick]')].every((x) => x.value) && $('#pick-error')) $('#pick-error').hidden = true;
    }));
  }
  document.querySelectorAll('.tab').forEach((t, i) => t.addEventListener('click', () => {
    document.querySelectorAll('.tab').forEach((x) => x.setAttribute('aria-selected', x === t));
    $('#panel').textContent = tabs[i][2];
  }));
  document.querySelectorAll('.thumb-btn').forEach((b) => b.addEventListener('click', () => {
    document.querySelectorAll('.thumb-btn').forEach((x) => x.setAttribute('aria-pressed', x === b));
    $('#main-media').innerHTML = photoTag(p, b.dataset.src, false);
  }));
  const related = PRODUCTS.filter((x) => x.id !== p.id);
  if (!related.length) $('#related-wrap').hidden = true;
  $('#related').innerHTML = related.slice(0, 4).map(card).join('');
}

function initCheckout() {
  const totals = () => {
    const sub = getCart().reduce((s, l) => s + findProduct(l.id).price * l.qty, 0);
    const over = Number(CONFIG.freeDeliveryOver) || 0;
    const del = over > 0 && sub >= over ? 0 : Number(CONFIG.deliveryFee) || 0;
    return { sub, del, total: sub + del };
  };
  const draw = () => {
    const cart = getCart();
    if (!cart.length) {
      $('#checkout').innerHTML = `<div class="empty"><p class="lead">Your cart is empty.</p><a class="btn" href="shop.html">Start shopping</a></div>`;
      return;
    }
    const t = totals();
    $('#lines').innerHTML = cart.map((l) => {
      const p = findProduct(l.id);
      return `<div class="line">
        <a class="thumb" href="${productUrl(p)}" style="background:${boxBg(p)}" aria-label="${esc(p.name)}">${visual(p, 40, 64)}</a>
        <div class="meta"><b>${esc(p.name)}</b><small>${money(p.price)}${p.volume ? ' · ' + esc(p.volume) : ''}</small>${l.choices && l.choices.length ? `<small class="picked">Scents: ${esc(choiceNames(l.choices).join(', '))}</small>` : ''}</div>
        <div class="end">
          <div class="qty"><button data-q="${esc(l.key)}" data-d="-1" aria-label="Decrease ${esc(p.name)}">−</button><span>${l.qty}</span><button data-q="${esc(l.key)}" data-d="1" aria-label="Increase ${esc(p.name)}">+</button></div>
          <button class="link-btn" data-rm="${esc(l.key)}">Remove</button>
        </div>
      </div>`;
    }).join('');
    $('#totals').innerHTML = `<div><span>Subtotal</span><span>${money(t.sub)}</span></div>
      <div><span>Delivery</span><span>${t.del > 0 ? money(t.del) : 'Free'}</span></div>
      <div class="grand"><span>Total</span><span>${money(t.total)}</span></div>`;
  };

  $('#lines').addEventListener('click', (e) => {
    const q = e.target.closest('[data-q]'), rm = e.target.closest('[data-rm]');
    if (q) { const l = getCart().find((x) => x.key === q.dataset.q); if (l) setQty(l.key, l.qty + Number(q.dataset.d)); draw(); }
    if (rm) { setQty(rm.dataset.rm, 0); draw(); }
  });

  $('#order-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const form = e.target, btn = form.querySelector('button[type=submit]'), err = $('#order-error');
    const f = new FormData(form);
    const cart = getCart(); if (!cart.length) return;
    err.hidden = true; btn.disabled = true; btn.textContent = 'Placing your order…';
    try {
      const res = await fetch('/api/order', {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          customer: { name: f.get('name'), phone: f.get('phone'), city: f.get('city'), address: f.get('address'), notes: f.get('notes') },
          items: cart.map(({ id, qty, choices }) => ({ id, qty, choices: choices || [] })), website: f.get('website')
        })
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.ok) throw new Error(data.error || 'We could not place your order. Please try again.');
      saveCart([]);
      const s = data.summary || { items: [] };
      const m = (n) => (n > 0 ? `${s.currency || 'EGP'} ${Number(n).toLocaleString('en-US')}` : 'Free');
      $('.page-head h1').textContent = 'Order placed';
      $('#checkout').innerHTML = `<div class="done" style="flex:1 1 100%">
        <p class="eyebrow">Order ${esc(data.order)}</p>
        <h2 style="font-size:36px">Thank you, ${esc(f.get('name'))}!</h2>
        <p class="lead">We've received your order and will call you on <b>${esc(f.get('phone'))}</b> to confirm delivery. You pay cash when it arrives.</p>
        <div class="totals" style="width:100%;max-width:460px;background:var(--white);border-radius:16px;padding:20px">
          ${s.items.map((i) => `<div><span>${i.qty} × ${esc(i.name)}</span><span>${i.total > 0 ? m(i.total) : ''}</span></div>`).join('')}
          <div><span>Delivery</span><span>${m(s.delivery)}</span></div>
          <div class="grand"><span>Total</span><span>${s.total > 0 ? m(s.total) : '—'}</span></div>
        </div>
        <a class="btn" href="shop.html">Continue shopping</a></div>`;
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } catch (x) {
      err.textContent = x.message || 'Something went wrong. Please try again.';
      err.hidden = false; btn.disabled = false; btn.textContent = 'Place order';
    }
  });
  draw();
}

const renderPage = () => {
  renderChrome();
  ({ home: initHome, shop: initShop, product: initProduct, checkout: initCheckout })[document.body.dataset.page]?.();
};

/* Live preview: when this page is shown inside the admin panel, it receives the
   unsaved changes from the editor and redraws instantly. */
if (IN_PREVIEW) {
  window.addEventListener('message', (e) => {
    const d = e.data;
    if (e.origin !== location.origin || !d || d.type !== 'palma-preview') return;
    if (d.kind === 'settings' && d.data) { CONFIG = d.data; applyCategories(); loadData.lastProducts && (PRODUCTS = normalizeProducts(loadData.lastProducts)); }
    if (d.kind === 'products' && d.data) { loadData.lastProducts = d.data.products; PRODUCTS = normalizeProducts(d.data.products); }
    try { renderPage(); } catch (err) { console.error(err); }
  });
}

(async () => {
  await loadData();
  renderPage();
  if (IN_PREVIEW) window.parent.postMessage({ type: 'palma-preview-ready' }, location.origin);
})();
