'use strict';

const state = {
  me: null,
  properties: [],
  property: null,
  route: parseRoute(),
  galleryTimer: null,
  galleryObserver: null,
};


const MSTAY = window.MSTAY_CONFIG || {};
const PROPERTY_SLUG = MSTAY.propertySlug || 'm-stay';
const BRAND = MSTAY.brandName || 'M-STAY';

function asset(file) {
  const base = document.querySelector('base');
  const root = base && base.href ? base.href : (location.origin + location.pathname.replace(/[^/]*$/, ''));
  return new URL(String(file).replace(/^\//, ''), root).pathname + (new URL(String(file).replace(/^\//, ''), root).search || '');
}


function parseRoute() {
  const raw = (location.hash || '#/').replace(/^#/, '') || '/';
  const [path, qs] = raw.split('?');
  const query = Object.fromEntries(new URLSearchParams(qs || ''));
  const parts = path.split('/').filter(Boolean);
  return { path: '/' + parts.join('/'), parts, query };
}

function canCustomerCancel(status) {
  return ['pending_payment', 'awaiting_confirmation', 'paid'].includes(status);
}

async function cancelCustomerBooking(id, { confirmMessage } = {}) {
  const msg =
    confirmMessage ||
    'Batalkan booking ini? Jika sudah transfer, pengembalian dana diatur dengan properti (tidak otomatis).';
  if (!confirm(msg)) return false;
  await api(`/api/customer/bookings/${id}/cancel`, {
    method: 'POST',
    body: '{}',
  });
  return true;
}

function loginHash(nextPath) {
  const next = nextPath || (location.hash || '#/').replace(/^#/, '') || '/';
  if (!next || next === '/' || next.startsWith('/login') || next.startsWith('/register')) {
    return '#/login';
  }
  return `#/login?next=${encodeURIComponent(next)}`;
}

function redirectAfterLogin() {
  const next = state.route.query.next;
  if (next && next.startsWith('/') && !next.startsWith('//') && !next.startsWith('/login')) {
    location.hash = `#${next}`;
    return;
  }
  location.hash = '#/';
}

async function api(path, opts = {}) {
  const isForm =
    typeof FormData !== 'undefined' && opts.body instanceof FormData;
  const headers = { ...(opts.headers || {}) };
  if (!isForm && headers['Content-Type'] == null) {
    headers['Content-Type'] = 'application/json';
  }
  const res = await fetch(path, {
    credentials: 'same-origin',
    ...opts,
    headers,
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok || json.ok === false) {
    const err = new Error(json.error || `Gagal (${res.status})`);
    err.code = json.code || null;
    err.status = res.status;
    throw err;
  }
  return json.data;
}

function formatRp(n) {
  return new Intl.NumberFormat('id-ID', {
    style: 'currency',
    currency: 'IDR',
    maximumFractionDigits: 0,
  }).format(Number(n) || 0);
}

function formatDay(ms) {
  if (!ms) return '—';
  return new Date(Number(ms)).toISOString().slice(0, 10);
}

/** Shrink phone photos before upload so "Lanjut bayar" tidak nunggu lama. */
async function compressImageFile(file, { maxEdge = 1600, quality = 0.82 } = {}) {
  if (!file || !(file instanceof Blob) || !file.size) return null;
  if (!/^image\//.test(file.type) && !/\.(jpe?g|png|webp|heic|heif)$/i.test(file.name || '')) {
    return file;
  }
  // Already small enough — skip canvas work
  if (file.size < 450 * 1024 && /^image\/(jpeg|png|webp)$/.test(file.type)) {
    return file;
  }
  let bitmap;
  try {
    bitmap = await createImageBitmap(file);
  } catch {
    return file;
  }
  const scale = Math.min(1, maxEdge / Math.max(bitmap.width, bitmap.height));
  const w = Math.max(1, Math.round(bitmap.width * scale));
  const h = Math.max(1, Math.round(bitmap.height * scale));
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  ctx.drawImage(bitmap, 0, 0, w, h);
  bitmap.close?.();
  const blob = await new Promise((resolve) => {
    canvas.toBlob((b) => resolve(b), 'image/jpeg', quality);
  });
  if (!blob) return file;
  const name = String(file.name || 'photo.jpg').replace(/\.\w+$/, '.jpg');
  return new File([blob], name, { type: 'image/jpeg', lastModified: Date.now() });
}

function el(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (k === 'class') node.className = v;
    else if (k === 'text') node.textContent = v;
    else if (k.startsWith('on') && typeof v === 'function') {
      node.addEventListener(k.slice(2).toLowerCase(), v);
    } else if (v !== false && v != null) {
      node.setAttribute(k, v === true ? '' : v);
    }
  }
  for (const child of children.flat()) {
    if (child == null || child === false) continue;
    node.append(child.nodeType ? child : document.createTextNode(String(child)));
  }
  return node;
}

function setNav() {
  const nav = document.querySelector('#top-nav');
  nav.innerHTML = '';
  if (state.me) {
    nav.append(
      el('a', { href: '#/bookings' }, 'Booking saya'),
      el('a', {
        href: '#/profile',
        class: 'nav-profile',
        text: state.me.full_name || state.me.email,
        title: 'Profil saya',
      }),
      el('button', {
        class: 'ghost',
        type: 'button',
        onClick: async () => {
          await api('/api/customer/logout', { method: 'POST', body: '{}' });
          state.me = null;
          location.hash = '#/';
          render();
        },
      }, 'Keluar')
    );
  } else {
    nav.append(
      el('a', { href: '#/login', class: 'ghost' }, 'Masuk'),
      el('a', { href: '#/register', class: 'ghost' }, 'Daftar')
    );
  }
}

function shell(node, { flow = false, landing = false } = {}) {
  if (state.galleryTimer) {
    clearInterval(state.galleryTimer);
    state.galleryTimer = null;
  }
  if (state.galleryObserver) {
    state.galleryObserver.disconnect();
    state.galleryObserver = null;
  }
  document.body.classList.toggle('is-flow', flow);
  document.body.classList.toggle('is-landing', landing);
  const logoSrc = asset('mstay_logo_header.png');
  const brand = document.querySelector('.brand-logo');
  if (brand) brand.src = logoSrc;
  const app = document.querySelector('#app');
  app.innerHTML = '';
  app.append(node);
  setNav();
}

function bookingSteps(active) {
  const steps = [
    { id: 'dates', label: 'Tanggal' },
    { id: 'rooms', label: 'Kamar' },
    { id: 'guest', label: 'Data' },
    { id: 'pay', label: 'Bayar' },
    { id: 'done', label: 'Selesai' },
  ];
  const activeIdx = steps.findIndex((s) => s.id === active);
  return el('ol', { class: 'steps', 'aria-label': 'Langkah booking' },
    steps.map((s, i) =>
      el('li', {
        class: i === activeIdx ? 'is-active' : i < activeIdx ? 'is-done' : '',
        text: `${i + 1}. ${s.label}`,
      })
    )
  );
}

const ROOM_TYPE_PHOTOS = {
  deluxe: { file: 'room-deluxe.jpg', label: 'Deluxe Room' },
  superior: { file: 'room-superior.jpg', label: 'Superior Room' },
  single: { file: 'room-single.jpg', label: 'Single Room' },
  family: { file: 'fotokamarbaru/familyroom_new.png', label: 'Family Room' },
  standard: { file: 'room-standard.jpg', label: 'Standar Room' },
};

function roomTypeBooked(type) {
  if (!type) return true;
  if (type.status === 'booked') return true;
  return !(Number(type.available) > 0);
}

function roomTypePhoto(type) {
  return ROOM_TYPE_PHOTOS[String(type || '').trim().toLowerCase()] || null;
}

function propertyGalleryImages(property, roomType) {
  const preferred = String(roomType || '').trim().toLowerCase();
  const items = Object.entries(ROOM_TYPE_PHOTOS).map(([type, photo]) => ({
    src: asset(photo.file),
    label: photo.label,
    contain: true,
    type,
  }));
  if (preferred && ROOM_TYPE_PHOTOS[preferred]) {
    items.sort((a, b) => (a.type === preferred ? -1 : b.type === preferred ? 1 : 0));
  }
  return items;
}

function stageVisualGallery(property, roomType) {
  const images = propertyGalleryImages(property, roomType);
  let index = 0;
  let timer = null;

  const img = el('img', {
    class: 'stage-gallery-img is-active',
    src: images[0].src,
    alt: images[0].label,
  });
  const backdrop = el('div', { class: 'stage-gallery-backdrop', 'aria-hidden': 'true' });
  let gallery = null;

  function applyFit(item) {
    img.classList.toggle('is-contain', !!item.contain);
    backdrop.style.backgroundImage = item.contain ? `url('${item.src}')` : '';
    backdrop.hidden = !item.contain;
    syncPosterFrame();
  }
  function syncPosterFrame() {
    const aside = gallery?.parentElement;
    const panel = aside?.parentElement?.querySelector('.stage-panel');
    if (!aside || !aside.classList.contains('stage-visual-posters')) return;
    const ratio = img.naturalWidth && img.naturalHeight
      ? img.naturalWidth / img.naturalHeight
      : 3 / 4;
    aside.style.aspectRatio = `${ratio}`;
    if (window.matchMedia('(max-width: 820px)').matches || !panel) {
      aside.style.width = '';
      aside.style.height = '';
      return;
    }
    const stage = aside.parentElement;
    const stageW = Math.round(stage?.getBoundingClientRect().width || 0);
    const minPanel = Math.min(480, Math.max(300, Math.round(stageW * 0.5)));
    const maxW = Math.max(220, stageW - minPanel);
    let h = Math.round(panel.getBoundingClientRect().height);
    if (!h) return;
    let w = Math.round(h * ratio);
    if (w > maxW) {
      w = maxW;
      h = Math.round(w / ratio);
    }
    aside.style.height = `${h}px`;
    aside.style.width = `${w}px`;
  }
  img.addEventListener('load', syncPosterFrame);
  applyFit(images[0]);
  const caption = el('span', { class: 'stage-gallery-cap', text: images[0].label });
  const dots = el('div', { class: 'stage-gallery-dots', role: 'tablist', 'aria-label': 'Galeri kamar' });

  function paint(next) {
    index = (next + images.length) % images.length;
    img.classList.remove('is-active');
    // force reflow so fade restarts
    void img.offsetWidth;
    img.src = images[index].src;
    img.alt = images[index].label;
    applyFit(images[index]);
    caption.textContent = images[index].label;
    img.classList.add('is-active');
    Array.from(dots.children).forEach((d, i) => {
      d.classList.toggle('is-active', i === index);
      d.setAttribute('aria-selected', i === index ? 'true' : 'false');
    });
  }

  function go(delta) {
    paint(index + delta);
    restartAuto();
  }

  function restartAuto() {
    if (timer) clearInterval(timer);
    if (images.length < 2) return;
    timer = setInterval(() => paint(index + 1), 4500);
    state.galleryTimer = timer;
  }

  images.forEach((item, i) => {
    dots.appendChild(
      el('button', {
        type: 'button',
        class: i === 0 ? 'is-active' : '',
        role: 'tab',
        'aria-label': item.label,
        'aria-selected': i === 0 ? 'true' : 'false',
        onClick: () => {
          paint(i);
          restartAuto();
        },
      })
    );
  });

  gallery = el('div', { class: 'stage-gallery' },
    backdrop,
    img,
    el('div', { class: 'stage-gallery-shade', 'aria-hidden': 'true' }),
    images.length > 1 && el('button', {
      type: 'button',
      class: 'stage-gallery-nav prev',
      'aria-label': 'Foto sebelumnya',
      onClick: () => go(-1),
    }, '‹'),
    images.length > 1 && el('button', {
      type: 'button',
      class: 'stage-gallery-nav next',
      'aria-label': 'Foto berikutnya',
      onClick: () => go(1),
    }, '›'),
    el('div', { class: 'stage-gallery-meta' },
      caption,
      images.length > 1 ? dots : null
    )
  );

  restartAuto();
  queueMicrotask(() => {
    const panel = gallery.parentElement?.parentElement?.querySelector('.stage-panel');
    if (panel && window.ResizeObserver) {
      const ro = new ResizeObserver(() => syncPosterFrame());
      ro.observe(panel);
      state.galleryObserver = ro;
    }
    syncPosterFrame();
  });
  gallery.addEventListener('mouseenter', () => {
    if (timer) clearInterval(timer);
    timer = null;
    state.galleryTimer = null;
  });
  gallery.addEventListener('mouseleave', restartAuto);

  return gallery;
}

function bookingShell({ step, title, lead, children, roomType } = {}) {
  const placeName = state.property?.name || 'Properti';
  const placeAddr = state.property?.address || 'Pilih tanggal dan kamar tersedia';
  const type = roomType || state.route.query.room_type || '';
  return el('section', { class: 'stage' },
    el('aside', { class: 'stage-visual stage-visual-posters' },
      stageVisualGallery(state.property, type)
    ),
    el('div', { class: 'stage-panel' },
      bookingSteps(step),
      el('p', { class: 'place-line' },
        el('strong', { text: placeName }),
        placeAddr ? ` · ${placeAddr}` : ''
      ),
      title && el('h2', { text: title }),
      lead && el('p', { class: 'lead', text: lead }),
      ...(Array.isArray(children) ? children : [children])
    )
  );
}

async function loadProperty(ref) {
  state.property = await api(`/api/customer/properties/${encodeURIComponent(ref)}`);
  return state.property;
}

async function ensureProperty(ref) {
  const key = ref || PROPERTY_SLUG;
  if (state.property && (String(state.property.id) === String(key) || state.property.slug === key)) {
    return state.property;
  }
  const p = await loadProperty(key);
  try {
    const all = await api('/api/customer/properties');
    const richer = (all || []).find(
      (x) => Number(x.id) === Number(p.id) || x.slug === p.slug
    );
    if (richer) {
      state.property = { ...p, ...richer };
      return state.property;
    }
  } catch {
    /* list endpoint optional enrichment */
  }
  return p;
}

function propertyHref(p, suffix = 'dates') {
  return `#/p/${p.id}/${suffix}`;
}

async function viewHome() {
  const today = new Date().toISOString().slice(0, 10);
  const tomorrow = new Date(Date.now() + 86400000).toISOString().slice(0, 10);

  let property = null;
  try {
    property = await ensureProperty(PROPERTY_SLUG);
  } catch (ex) {
    shell(el('section', { class: 'panel' },
      el('h2', { text: BRAND }),
      el('div', { class: 'error', text: ex.message || 'Properti M-STAY belum tersedia.' })
    ));
    return;
  }

  const checkIn = el('input', {
    name: 'check_in',
    type: 'date',
    required: true,
    min: today,
    value: state.route.query.check_in || today,
    'aria-label': 'Check In',
  });
  const checkOut = el('input', {
    name: 'check_out',
    type: 'date',
    required: true,
    min: today,
    value: state.route.query.check_out || tomorrow,
    'aria-label': 'Check Out',
  });
  const guests = el('select', {
    name: 'guests',
    class: 'landing-search-guests',
    'aria-label': 'Guests',
  },
    ...[1, 2, 3, 4].map((n) =>
      el('option', {
        value: String(n),
        selected: n === 2,
        text: `${n} Guest${n > 1 ? 's' : ''}`,
      })
    )
  );

  const searchForm = el('form', { class: 'landing-search landing-search-bar', id: 'landing-search' },
    el('label', { class: 'landing-search-field' },
      fieldIcon('calendar', 'landing-search-ico'),
      el('span', { class: 'landing-search-meta' },
        el('span', { class: 'landing-search-label', text: 'Check In' }),
        checkIn
      )
    ),
    el('label', { class: 'landing-search-field' },
      fieldIcon('calendar', 'landing-search-ico'),
      el('span', { class: 'landing-search-meta' },
        el('span', { class: 'landing-search-label', text: 'Check Out' }),
        checkOut
      )
    ),
    el('label', { class: 'landing-search-field landing-search-field-guests' },
      fieldIcon('user', 'landing-search-ico'),
      el('span', { class: 'landing-search-meta' },
        el('span', { class: 'landing-search-label', text: 'Guests' }),
        guests
      )
    ),
    el('button', { class: 'btn btn-primary landing-search-submit', type: 'submit' },
      'Check Availability',
      el('span', { class: 'landing-btn-arrow', 'aria-hidden': 'true', text: '›' })
    )
  );
  searchForm.addEventListener('submit', (e) => {
    e.preventDefault();
    const ci = checkIn.value;
    const co = checkOut.value;
    if (co && ci && co <= ci) {
      alert('Check-out harus setelah check-in');
      return;
    }
    location.hash =
      `#/p/${property.id}/rooms?check_in=${encodeURIComponent(ci)}&check_out=${encodeURIComponent(co)}`;
  });

  const hrefDates = propertyHref(property, 'dates');
  const priceLine = property.price_from
    ? `mulai ${formatRp(property.price_from)} / malam`
    : `${property.room_count || 0} kamar`;

  shell(el('div', { class: 'landing' },
    el('section', { class: 'landing-hero landing-hero-poster', 'aria-label': BRAND },
      el('img', {
        src: asset('Luxurious Twin-Bed Hotel Room.png'),
        alt: 'MSTAY — Luxurious Twin-Bed Hotel Room.',
        class: 'landing-poster-img',
        width: '1672',
        height: '941',
      }),
      el('div', { class: 'landing-hero-veil', 'aria-hidden': 'true' }),
      el('div', { class: 'landing-hero-stage' },
        el('div', { class: 'landing-hero-copy' },
          el('div', {
            class: 'landing-brand-lockup',
            role: 'img',
            'aria-label': 'MSTAY — Stay Elegant, Stay Comfortable',
          },
            el('span', { class: 'lockup-mark', 'aria-hidden': 'true', text: 'MSTAY' }),
            el('span', { class: 'lockup-rule', 'aria-hidden': 'true' }),
            el('span', { class: 'lockup-tag', 'aria-hidden': 'true', text: 'Stay Elegant, Stay Comfortable' })
          ),
          el('p', { class: 'landing-kicker', text: 'Premium Stay' }),
          el('h1', {},
            el('span', { class: 'landing-title-line', text: 'Your Comfort' }),
            el('span', { class: 'landing-title-accent', text: 'Our Priority' })
          ),
          el('p', {
            class: 'landing-lead',
            text: 'Experience a stay that feels like home, with modern comfort and warm hospitality.',
          }),
          el('a', { class: 'landing-explore', href: hrefDates },
            'Explore Our Rooms',
            el('span', { class: 'landing-btn-arrow', 'aria-hidden': 'true', text: '›' })
          )
        ),
        el('div', { class: 'landing-poster-book' }, searchForm)
      )
    ),
    el('section', { class: 'landing-section landing-how' },
      el('p', { class: 'how-eyebrow', text: 'Langkah mudah' }),
      el('h2', { class: 'how-title' },
        'Penginapan Anda', el('br'), 'di ', el('span', { class: 'brand-accent', text: BRAND })
      ),
      el('p', {
        class: 'landing-section-lead how-lead',
        text: 'Hanya tiga langkah sederhana untuk pengalaman menginap yang nyaman, aman, dan praktis.',
      }),
      el('ol', { class: 'how-steps' },
        [
          {
            icon: 'calendar',
            title: 'Pilih Kamar',
            text: `Tentukan tanggal dan pilih kamar ${BRAND} yang tersedia sesuai kebutuhan Anda.`,
          },
          {
            icon: 'card',
            title: 'Lakukan Pembayaran',
            text: 'Bayar dengan transfer bank atau QRIS — status booking langsung terupdate.',
          },
          {
            icon: 'door',
            title: 'Check-in & Akses Kamar',
            text: 'Scan di reception, dapat nomor kamar dan PIN akses. Langsung masuk, tanpa ribet.',
          },
        ].map((step, i) =>
          el('li', {},
            fieldIcon(step.icon, 'how-icon'),
            el('div', { class: 'how-body' },
              el('span', { class: 'how-num', text: String(i + 1).padStart(2, '0') }),
              el('strong', { text: step.title }),
              el('span', { class: 'how-text', text: step.text })
            )
          )
        )
      )
    ),
    el('section', { class: 'landing-section', id: 'property-list' },
      el('div', { class: 'section-head' },
        el('h2', { text: property.name || BRAND })
      ),
      el('p', {
        class: 'landing-section-lead',
        text: property.address || 'Pilih tanggal, bayar, check-in di reception.',
      }),
      el('article', { class: 'property-card is-featured is-solo-card' },
        el('a', {
          class: 'property-card-media',
          href: hrefDates,
          style: `background-image:linear-gradient(180deg,rgba(17,17,17,.12),rgba(17,17,17,.42)),url('${asset('stay-hero-gilded.jpg')}')`,
          'aria-label': property.name,
        }, el('span', { class: 'card-badge', text: 'Tersedia' })),
        el('div', { class: 'property-card-body' },
          el('p', { class: 'property-kicker', text: 'Menginap di M-STAY' }),
          el('h3', {}, el('a', { href: hrefDates, text: property.name })),
          el('p', { class: 'muted', text: property.address || 'Lokasi menyusul' }),
          el('div', { class: 'property-card-meta' },
            el('span', { text: `${property.room_count || 0} kamar` }),
            el('strong', { text: priceLine })
          ),
          el('a', { class: 'btn btn-primary btn-card', href: hrefDates }, 'Pesan sekarang')
        )
      )
    ),
    el('section', { class: 'landing-section landing-trust' },
      el('h2', {}, 'Kenapa ', el('span', { class: 'brand-accent', text: BRAND })),
      el('p', {
        class: 'landing-section-lead',
        text: 'Pilihan tepat untuk pengalaman menginap yang lebih mudah, aman, dan nyaman.',
      }),
      el('ul', { class: 'trust-list' },
        [
          {
            icon: 'calendar',
            title: 'Booking Mudah',
            text: 'Pesan kamar dengan proses yang sederhana dan cepat.',
          },
          {
            icon: 'shieldCheck',
            title: 'Pembayaran Aman',
            text: 'Transfer bank atau QRIS — status langsung terupdate.',
          },
          {
            icon: 'lock',
            title: 'Akses Praktis',
            text: 'PIN kamar dikirim otomatis setelah check-in.',
          },
        ].map((item) =>
          el('li', {},
            fieldIcon(item.icon, 'trust-icon'),
            el('div', { class: 'trust-body' },
              el('strong', { text: item.title }),
              el('span', { class: 'trust-text', text: item.text })
            )
          )
        )
      )
    )
  ), { landing: true });
}

const FIELD_ICONS = {
  mail: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="5" width="18" height="14" rx="2"/><path d="m3.5 6.5 8.5 6.5 8.5-6.5"/></svg>',
  lock: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><rect x="4.5" y="10.5" width="15" height="10" rx="2"/><path d="M8 10.5V7.5a4 4 0 0 1 8 0v3"/></svg>',
  user: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="8" r="4"/><path d="M4.5 20.5a7.5 7.5 0 0 1 15 0"/></svg>',
  phone: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><rect x="6.5" y="2.5" width="11" height="19" rx="2.2"/><path d="M11 18h2"/></svg>',
  calendar: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><rect x="3.5" y="5" width="17" height="15.5" rx="2"/><path d="M3.5 10h17M8 3v4M16 3v4"/><path d="M8 14h.01M12 14h.01M16 14h.01M8 17.5h.01M12 17.5h.01"/></svg>',
  card: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><rect x="2.5" y="5" width="19" height="14" rx="2"/><path d="M2.5 10h19M6.5 15h4"/></svg>',
  door: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M4 21h16"/><path d="M6 21V4.5A1.5 1.5 0 0 1 7.5 3h9A1.5 1.5 0 0 1 18 4.5V21"/><path d="M6 3.5 13.5 5v16"/><path d="M11 12.5v1"/></svg>',
  shieldCheck: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M12 2.8 4.5 5.6v5.9c0 4.6 3.1 8.4 7.5 9.7 4.4-1.3 7.5-5.1 7.5-9.7V5.6Z"/><path d="m8.8 12 2.3 2.3 4.2-4.4"/></svg>',
  eye: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12Z"/><circle cx="12" cy="12" r="3"/></svg>',
  eyeOff: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M10.6 5.1A10.4 10.4 0 0 1 12 5c6.4 0 10 7 10 7a17.6 17.6 0 0 1-2.9 3.8M6.6 6.6C3.7 8.4 2 12 2 12s3.6 7 10 7a9.7 9.7 0 0 0 5.4-1.6"/><path d="M9.9 9.9a3 3 0 0 0 4.2 4.2"/><path d="m3 3 18 18"/></svg>',
};

function fieldIcon(name, cls = 'field-icon') {
  const span = el('span', { class: cls, 'aria-hidden': 'true' });
  span.innerHTML = FIELD_ICONS[name];
  return span;
}

function iconField(icon, input, { passwordToggle = false } = {}) {
  const wrap = el('span', { class: `field-with-icon${passwordToggle ? ' has-toggle' : ''}` },
    fieldIcon(icon),
    input
  );
  if (passwordToggle) {
    const toggle = el('button', {
      type: 'button',
      class: 'field-toggle',
      'aria-label': 'Tampilkan password',
    });
    toggle.innerHTML = FIELD_ICONS.eyeOff;
    toggle.addEventListener('click', () => {
      const show = input.type === 'password';
      input.type = show ? 'text' : 'password';
      toggle.innerHTML = show ? FIELD_ICONS.eye : FIELD_ICONS.eyeOff;
      toggle.setAttribute('aria-label', show ? 'Sembunyikan password' : 'Tampilkan password');
    });
    wrap.append(toggle);
  }
  return wrap;
}

function authForm({ mode }) {
  const err = el('div', { class: 'error', style: 'display:none' });
  const ok = el('div', { class: 'ok-msg', style: 'display:none' });
  const isLogin = mode === 'login';
  const title = isLogin
    ? el('h2', { class: 'auth-title' }, 'Welcome to ', el('span', { class: 'brand-accent', text: BRAND }))
    : el('div', {},
        el('p', { class: 'auth-eyebrow', text: 'Create your' }),
        el('h2', { class: 'auth-title' }, el('span', { class: 'brand-accent', text: BRAND }), ' Account')
      );
  const lead = isLogin
    ? 'Masuk untuk melanjutkan pemesanan Anda.'
    : `Sign up to continue your booking and enjoy a better stay experience with ${BRAND}.`;

  const emailInput = el('input', {
    name: 'email',
    type: 'email',
    required: true,
    autocomplete: 'email',
    placeholder: isLogin ? 'Email' : 'name@example.com',
  });
  const passwordInput = el('input', {
    name: 'password',
    type: 'password',
    required: true,
    minlength: '6',
    autocomplete: isLogin ? 'current-password' : 'new-password',
    placeholder: isLogin ? 'Password' : 'Create a password',
  });
  const phoneCode = el('select', { class: 'phone-code', 'aria-label': 'Kode negara' },
    ['+62', '+60', '+65', '+66', '+63', '+84', '+61', '+1', '+44'].map((c) =>
      el('option', { value: c, text: c })
    )
  );
  const phoneLocal = el('input', {
    type: 'tel',
    inputmode: 'numeric',
    autocomplete: 'tel-national',
    placeholder: '812 3456 7890',
  });

  const resendBtn = el('button', {
    class: 'ghost',
    type: 'button',
    style: 'display:none;margin-top:8px',
  }, 'Kirim ulang link verifikasi');

  resendBtn.addEventListener('click', async () => {
    err.style.display = 'none';
    ok.style.display = 'none';
    const email = (emailInput.value || '').trim();
    if (!email) {
      err.textContent = 'Isi email dulu untuk kirim ulang verifikasi.';
      err.style.display = 'block';
      return;
    }
    try {
      const data = await api('/api/customer/resend-verification', {
        method: 'POST',
        body: JSON.stringify({ email }),
      });
      ok.textContent = data.message || 'Link verifikasi dikirim.';
      ok.style.display = 'block';
    } catch (ex) {
      err.textContent = ex.message;
      err.style.display = 'block';
    }
  });

  const form = el('form', { class: 'stack' },
    !isLogin && el('label', {}, 'Full Name',
      iconField('user', el('input', {
        name: 'full_name',
        required: true,
        autocomplete: 'name',
        placeholder: 'Your full name',
      }))
    ),
    el('label', {}, isLogin ? 'Email' : 'Email Address', iconField('mail', emailInput)),
    !isLogin && el('label', {}, 'Phone Number',
      el('span', { class: 'phone-field' },
        fieldIcon('phone', 'phone-field-icon'),
        phoneCode,
        phoneLocal
      )
    ),
    el('label', {}, 'Password',
      iconField('lock', passwordInput, { passwordToggle: true })
    ),
    err,
    ok,
    el('button', { class: 'btn btn-primary', type: 'submit' },
      isLogin ? 'Masuk →' : 'Sign Up →'
    ),
    resendBtn
  );

  // Feedback dari link verifikasi email (?verify=ok|expired|...)
  const verify = state.route.query.verify;
  if (mode === 'login' && verify) {
    if (verify === 'ok') {
      ok.textContent = 'Email berhasil diverifikasi. Silakan masuk.';
      ok.style.display = 'block';
    } else if (verify === 'expired') {
      err.textContent = 'Link verifikasi sudah kedaluwarsa. Kirim ulang di bawah.';
      err.style.display = 'block';
      resendBtn.style.display = 'inline-block';
      if (state.route.query.email) emailInput.value = state.route.query.email;
    } else if (verify === 'invalid' || verify === 'missing' || verify === 'error') {
      err.textContent =
        'Link verifikasi tidak valid atau sudah diganti. Pakai tombol kirim ulang di bawah, lalu klik email terbaru.';
      err.style.display = 'block';
      resendBtn.style.display = 'inline-block';
    }
  }
  if (mode === 'login') {
    const activatedEmail = sessionStorage.getItem('luckey_activated_email');
    if (activatedEmail) {
      sessionStorage.removeItem('luckey_activated_email');
      emailInput.value = activatedEmail;
      ok.textContent = 'Akun diaktifkan. Silakan masuk dengan password yang baru dibuat.';
      ok.style.display = 'block';
    }
  }

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    err.style.display = 'none';
    ok.style.display = 'none';
    resendBtn.style.display = 'none';
    const submitBtn = form.querySelector('button[type="submit"]');
    if (submitBtn?.disabled) return;
    if (submitBtn) {
      submitBtn.disabled = true;
      submitBtn.dataset.prevLabel = submitBtn.textContent;
      submitBtn.textContent = mode === 'login' ? 'Masuk…' : 'Mendaftar…';
    }
    const body = Object.fromEntries(new FormData(form).entries());
    if (!isLogin) {
      const local = String(phoneLocal.value || '').replace(/\D/g, '').replace(/^0+/, '');
      if (local) body.phone = `${phoneCode.value}${local}`;
    }
    try {
      const data = await api(`/api/customer/${mode === 'login' ? 'login' : 'register'}`, {
        method: 'POST',
        body: JSON.stringify(body),
      });
      if (mode === 'register' && data?.needs_verification) {
        sessionStorage.setItem('luckey_pending_email', data.email || body.email || '');
        location.hash = '#/check-email';
        return;
      }
      if (mode === 'register' && data?.activated) {
        sessionStorage.setItem('luckey_activated_email', data.email || body.email || '');
        location.hash = '#/login';
        return;
      }
      state.me = data;
      redirectAfterLogin();
    } catch (ex) {
      err.textContent = ex.message;
      err.style.display = 'block';
      if (ex.code === 'email_unverified' || ex.code === 'account_not_activated') {
        resendBtn.style.display = ex.code === 'email_unverified' ? 'inline-block' : 'none';
      }
      if (submitBtn) {
        submitBtn.disabled = false;
        submitBtn.textContent = submitBtn.dataset.prevLabel || (isLogin ? 'Masuk →' : 'Sign Up →');
      }
    }
  });

  shell(el('section', { class: 'panel auth-panel auth-card' },
    title,
    el('p', { class: 'lead', text: lead }),
    form,
    el('p', { class: 'muted' },
      mode === 'login'
        ? el('span', {}, 'Belum punya akun? ', el('a', { href: '#/register' }, 'Daftar'))
        : el('span', {}, 'Already have an account? ', el('a', { href: '#/login' }, 'Sign In'))
    )
  ));
}

function viewCheckEmail() {
  const email = sessionStorage.getItem('luckey_pending_email') || '';
  const err = el('div', { class: 'error', style: 'display:none' });
  const ok = el('div', { class: 'ok-msg', style: 'display:none' });
  const resend = el('button', { class: 'btn btn-primary', type: 'button' }, 'Kirim ulang email');
  resend.addEventListener('click', async () => {
    err.style.display = 'none';
    ok.style.display = 'none';
    if (!email) {
      err.textContent = 'Email tidak diketahui. Daftar ulang.';
      err.style.display = 'block';
      return;
    }
    try {
      const data = await api('/api/customer/resend-verification', {
        method: 'POST',
        body: JSON.stringify({ email }),
      });
      ok.textContent = data.message || 'Link dikirim ulang.';
      ok.style.display = 'block';
    } catch (ex) {
      err.textContent = ex.message;
      err.style.display = 'block';
    }
  });

  shell(el('section', { class: 'panel auth-panel' },
    el('h2', { text: 'Cek email Anda' }),
    el('p', { class: 'lead', text:
      email
        ? `Kami kirim link verifikasi ke ${email}. Klik link di email itu sebelum masuk.`
        : 'Kami kirim link verifikasi ke email yang Anda daftarkan. Klik linknya sebelum masuk.'
    }),
    el('p', { class: 'muted', text: 'Belum masuk? Cek folder spam / promotions.' }),
    err,
    ok,
    resend,
    el('p', { class: 'muted', style: 'margin-top:16px' },
      el('a', { href: '#/login' }, 'Sudah verifikasi? Masuk')
    )
  ));
}

async function viewDates(propertyRef) {
  try {
    await loadProperty(propertyRef);
  } catch (ex) {
    shell(el('section', { class: 'panel' }, el('div', { class: 'error', text: ex.message })));
    return;
  }
  const today = new Date().toISOString().slice(0, 10);
  const err = el('div', { class: 'error', style: 'display:none' });
  const form = el('form', { class: 'stack' },
    el('div', { class: 'row' },
      el('label', {}, 'Check-in',
        el('input', { name: 'check_in', type: 'date', required: true, min: today, value: today })
      ),
      el('label', {}, 'Check-out',
        el('input', { name: 'check_out', type: 'date', required: true, min: today })
      )
    ),
    err,
    el('button', { class: 'btn btn-primary', type: 'submit' }, 'Cek ketersediaan')
  );
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const fd = new FormData(form);
    const check_in = fd.get('check_in');
    const check_out = fd.get('check_out');
    if (check_out <= check_in) {
      err.textContent = 'Check-out harus setelah check-in';
      err.style.display = 'block';
      return;
    }
    location.hash = `#/p/${state.property.id}/rooms?check_in=${check_in}&check_out=${check_out}`;
  });
  shell(bookingShell({
    step: 'dates',
    title: 'Pilih tanggal',
    lead: 'Cek ketersediaan dulu — login baru dibutuhkan saat pesan.',
    children: [
      el('a', { class: 'muted', href: '#/' }, '← Beranda'),
      form,
    ],
  }), { flow: true });
}

async function viewRooms(propertyRef) {
  const { check_in, check_out } = state.route.query;
  if (!check_in || !check_out) {
    location.hash = `#/p/${propertyRef}/dates`;
    return;
  }
  try {
    await loadProperty(propertyRef);
  } catch (ex) {
    shell(el('section', { class: 'panel' }, el('div', { class: 'error', text: ex.message })));
    return;
  }

  shell(bookingShell({
    step: 'rooms',
    title: 'Ketersediaan kamar',
    lead: 'Memuat ketersediaan…',
    children: [el('p', { class: 'muted', text: 'Sebentar…' })],
  }), { flow: true });

  try {
    const data = await api(
      `/api/customer/availability?property_id=${state.property.id}` +
      `&check_in=${encodeURIComponent(check_in)}&check_out=${encodeURIComponent(check_out)}`
    );
    const types = data.room_types || [];
    if (!types.length) {
      shell(bookingShell({
        step: 'rooms',
        title: 'Penuh',
        lead: 'Tidak ada tipe kamar untuk rentang tanggal itu.',
        children: [
          el('a', { class: 'btn btn-secondary', href: `#/p/${state.property.id}/dates` }, 'Ganti tanggal'),
        ],
      }), { flow: true });
      return;
    }
    const anyOpen = types.some((t) => !roomTypeBooked(t));
    const list = el('div', { class: 'rooms' },
      types.map((t) => {
        const booked = roomTypeBooked(t);
        const guestPath =
          `/p/${state.property.id}/guest` +
          `?check_in=${encodeURIComponent(check_in)}` +
          `&check_out=${encodeURIComponent(check_out)}` +
          `&room_type=${encodeURIComponent(t.type)}`;
        const photo = roomTypePhoto(t.type);
        const classes = ['room'];
        if (photo) classes.push('has-photo');
        if (booked) classes.push('is-booked');
        return el('button', {
          class: classes.join(' '),
          type: 'button',
          disabled: booked,
          onClick: () => {
            if (booked) return;
            if (!state.me) {
              location.hash = loginHash(guestPath);
              return;
            }
            location.hash = `#${guestPath}`;
          },
        },
          photo && el('img', {
            class: 'room-photo',
            src: asset(photo.file),
            alt: photo.label,
            loading: 'lazy',
          }),
          el('div', {},
            el('div', { class: 'room-title' },
              el('strong', { text: t.name }),
              booked && el('span', { class: 'room-status' }, 'Sold out')
            ),
            el('div', {
              class: 'meta',
              text: booked
                ? `${data.nights} malam · Sold out untuk tanggal ini`
                : `${data.nights} malam · ${t.available} unit tersedia`,
            })
          ),
          el('div', { class: 'price' },
            formatRp(t.total),
            el('small', { text: `${formatRp(t.price_daily)} / malam` }),
            t.discount_percent > 0 && el('small', { class: 'price-was' },
              el('s', { text: formatRp(t.price_normal) }),
              ` · hemat ${t.discount_percent}%`
            ),
            el('small', {
              class: 'room-cta-hint',
              text: booked ? 'Sold out' : (state.me ? 'Pesan' : 'Pesan · perlu login'),
            })
          )
        );
      })
    );
    shell(bookingShell({
      step: 'rooms',
      title: 'Ketersediaan kamar',
      lead: anyOpen
        ? `${check_in} → ${check_out} · ${data.nights} malam · lihat dulu bebas; login saat ingin pesan`
        : `${check_in} → ${check_out} · ${data.nights} malam · semua tipe sold out untuk tanggal ini`,
      children: [
        el('a', { class: 'muted', href: `#/p/${state.property.id}/dates` }, '← Ganti tanggal'),
        list,
      ],
    }), { flow: true });
  } catch (ex) {
    shell(bookingShell({
      step: 'rooms',
      title: 'Gagal memuat',
      lead: ex.message,
      children: [
        el('a', { class: 'btn btn-secondary', href: `#/p/${state.property.id}/dates` }, 'Coba lagi'),
      ],
    }), { flow: true });
  }
}

async function viewGuestData(propertyRef) {
  if (!state.me) {
    location.hash = loginHash();
    return;
  }
  const { check_in, check_out, room_type } = state.route.query;
  if (!check_in || !check_out || !room_type) {
    location.hash = `#/p/${propertyRef}/rooms`;
    return;
  }
  try {
    await loadProperty(propertyRef);
  } catch (ex) {
    shell(el('section', { class: 'panel' }, el('div', { class: 'error', text: ex.message })));
    return;
  }

  let me = state.me;
  try {
    me = await api('/api/customer/me');
    state.me = me;
  } catch { /* use cached */ }

  const err = el('div', { class: 'error', style: 'display:none' });
  const submitBtn = el('button', { class: 'btn btn-primary', type: 'submit' }, 'Lanjut bayar');
  const form = el('form', { class: 'stack' },
    el('label', {}, 'Nama lengkap',
      el('input', {
        name: 'full_name',
        required: true,
        autocomplete: 'name',
        value: me.full_name || '',
      })
    ),
    el('label', {}, 'Email',
      el('input', {
        type: 'email',
        value: me.email || '',
        disabled: true,
      }),
      el('small', { class: 'field-hint', text: 'Dipakai untuk kirim QR & PIN.' })
    ),
    el('label', {}, 'Nomor HP',
      el('input', {
        name: 'phone',
        type: 'tel',
        required: true,
        autocomplete: 'tel',
        value: me.phone || '',
        placeholder: '08xxxxxxxxxx',
      })
    ),
    el('label', {}, 'NIK',
      el('input', {
        name: 'nik',
        inputmode: 'numeric',
        maxlength: '16',
        pattern: '[0-9]{16}',
        value: me.nik || '',
        placeholder: '16 digit NIK',
        required: true,
      })
    ),
    el('label', {}, 'Alamat',
      el('textarea', {
        name: 'address',
        rows: '3',
        required: true,
        placeholder: 'Alamat lengkap sesuai KTP',
      }, me.address || '')
    ),
    el('label', {}, 'Foto KTP',
      el('input', {
        name: 'ktp',
        type: 'file',
        accept: 'image/*',
        required: !me.has_ktp,
      }),
      me.has_ktp
        ? el('div', { class: 'file-preview' },
            el('img', {
              src: `/api/customer/me/photo/ktp?t=${Date.now()}`,
              alt: 'Foto KTP',
            }),
            el('small', { class: 'field-hint', text: 'Sudah terunggah. Pilih file baru untuk mengganti.' })
          )
        : el('small', { class: 'field-hint', text: 'Wajib. Maks. 8 MB.' })
    ),
    el('label', {}, 'Foto diri',
      el('input', {
        name: 'selfie',
        type: 'file',
        accept: 'image/*',
        required: !me.has_selfie,
      }),
      me.has_selfie
        ? el('div', { class: 'file-preview' },
            el('img', {
              src: `/api/customer/me/photo/selfie?t=${Date.now()}`,
              alt: 'Foto diri',
            }),
            el('small', { class: 'field-hint', text: 'Sudah terunggah. Pilih file baru untuk mengganti.' })
          )
        : el('small', { class: 'field-hint', text: 'Wajib. Maks. 8 MB.' })
    ),
    err,
    el('div', { class: 'form-actions' },
      submitBtn,
      el('a', {
        class: 'btn btn-secondary',
        href:
          `#/p/${state.property.id}/rooms` +
          `?check_in=${encodeURIComponent(check_in)}` +
          `&check_out=${encodeURIComponent(check_out)}`,
      }, 'Ganti tipe')
    )
  );

  form.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    err.style.display = 'none';
    const fd = new FormData(form);
    const full_name = String(fd.get('full_name') || '').trim();
    const phone = String(fd.get('phone') || '').trim();
    const nik = String(fd.get('nik') || '').trim();
    const address = String(fd.get('address') || '').trim();
    const ktp = fd.get('ktp');
    const selfie = fd.get('selfie');
    const hasNewKtp = ktp && typeof ktp === 'object' && ktp.size > 0;
    const hasNewSelfie = selfie && typeof selfie === 'object' && selfie.size > 0;
    if (!full_name || !phone || !nik || !address) {
      err.textContent = 'Lengkapi semua data diri sebelum bayar.';
      err.style.display = 'block';
      return;
    }
    if (!/^\d{16}$/.test(nik)) {
      err.textContent = 'NIK harus 16 digit angka.';
      err.style.display = 'block';
      return;
    }
    if ((!me.has_ktp && !hasNewKtp) || (!me.has_selfie && !hasNewSelfie)) {
      err.textContent = 'Upload foto KTP dan foto diri sebelum bayar.';
      err.style.display = 'block';
      return;
    }
    submitBtn.disabled = true;
    const prevLabel = submitBtn.textContent;
    try {
      submitBtn.textContent = hasNewKtp || hasNewSelfie
        ? 'Menyiapkan foto…'
        : 'Menyimpan…';

      if (hasNewKtp || hasNewSelfie) {
        const uploadFd = new FormData();
        uploadFd.set('full_name', full_name);
        uploadFd.set('phone', phone);
        uploadFd.set('nik', nik);
        uploadFd.set('address', address);
        if (hasNewKtp) {
          uploadFd.set('ktp', await compressImageFile(ktp));
        }
        if (hasNewSelfie) {
          uploadFd.set('selfie', await compressImageFile(selfie));
        }
        submitBtn.textContent = 'Mengunggah data…';
        state.me = await api('/api/customer/me', {
          method: 'PATCH',
          body: uploadFd,
        });
      } else {
        // Tanpa foto baru — JSON jauh lebih cepat dari multipart kosong
        state.me = await api('/api/customer/me', {
          method: 'PATCH',
          body: JSON.stringify({ full_name, phone, nik, address }),
        });
      }
      setNav();
      submitBtn.textContent = 'Membuat booking…';
      const booking = await api('/api/customer/bookings', {
        method: 'POST',
        body: JSON.stringify({
          property_id: state.property.id,
          check_in,
          check_out,
          room_type,
        }),
      });
      location.hash = `#/pay/${booking.id}`;
    } catch (ex) {
      err.textContent = ex.message;
      err.style.display = 'block';
      submitBtn.disabled = false;
      submitBtn.textContent = prevLabel;
    }
  });

  shell(bookingShell({
    step: 'guest',
    title: 'Data diri',
    lead: 'Lengkapi data & foto untuk booking sebelum pembayaran.',
    children: [form],
  }), { flow: true });
}

async function viewPay(id) {
  if (!state.me) {
    location.hash = loginHash();
    return;
  }
  shell(bookingShell({
    step: 'pay',
    title: 'Bayar transfer bank',
    lead: 'Menyiapkan pembayaran…',
    children: [el('p', { class: 'muted', text: 'Sebentar…' })],
  }), { flow: true });
  try {
    const payment = await api(`/api/customer/bookings/${id}/pay/qris`, {
      method: 'POST',
      body: '{}',
    });
    const booking = await api(`/api/customer/bookings/${id}`);
    state.property = {
      id: booking.property_id,
      name: booking.property_name,
      slug: booking.property_slug,
    };

    if (payment.method === 'bank_transfer' || payment.account_number) {
      const makeCopy = (label, value) => {
        const btn = el('button', {
          class: 'btn btn-secondary btn-sm',
          type: 'button',
          text: label,
        });
        btn.addEventListener('click', async () => {
          try {
            await navigator.clipboard.writeText(String(value));
            btn.textContent = 'Tersalin';
            setTimeout(() => { btn.textContent = label; }, 1500);
          } catch {
            alert(value);
          }
        });
        return btn;
      };
      let timer = null;
      let current = booking;

      const statusEl = el('p', { class: 'muted' });
      const proofBox = el('div', { class: 'proof-box' });

      if (current.status === 'paid' || current.status === 'checked_in') {
        location.hash = `#/done/${id}`;
        return;
      }

      const renderProofUi = () => {
        statusEl.textContent =
          'Transfer dulu, lalu upload bukti. Setelah submit, QR check-in dikirim ke email Anda. Tunjukkan QR ke resepsionis saat check-in.';
        proofBox.innerHTML = '';
        if (current.payment_proof_note) {
          proofBox.appendChild(el('p', {
            class: 'proof-reject',
            text: current.payment_proof_note,
          }));
        }

        // Tanpa atribut capture → ponsel bisa ambil foto ATAU pilih dari galeri/file
        const fileInput = el('input', {
          type: 'file',
          accept: 'image/*',
          'aria-label': 'Pilih atau ambil foto bukti transfer',
        });
        const preview = el('img', {
          class: 'proof-preview',
          alt: 'Pratinjau bukti transfer',
          hidden: true,
        });
        const hint = el('small', {
          class: 'field-hint',
          text: 'Bisa ambil foto langsung atau unggah dari galeri. JPG/PNG, maks. 8 MB.',
        });
        const uploadBtn = el('button', {
          class: 'btn btn-primary',
          type: 'button',
          text: 'Pilih / ambil foto bukti',
        });
        let previewUrl = null;
        const clearPreview = () => {
          if (previewUrl) {
            URL.revokeObjectURL(previewUrl);
            previewUrl = null;
          }
          preview.removeAttribute('src');
          preview.hidden = true;
        };
        uploadBtn.addEventListener('click', async () => {
          if (!fileInput.files || !fileInput.files[0]) {
            fileInput.click();
            return;
          }
          uploadBtn.disabled = true;
          uploadBtn.textContent = 'Mengompres…';
          try {
            const compressed = await compressImageFile(fileInput.files[0]);
            const fd = new FormData();
            fd.append('proof', compressed || fileInput.files[0]);
            uploadBtn.textContent = 'Mengirim…';
            current = await api(`/api/customer/bookings/${id}/payment-proof`, {
              method: 'POST',
              body: fd,
            });
            fileInput.value = '';
            clearPreview();
            if (timer) clearInterval(timer);
            location.hash = `#/done/${id}`;
          } catch (ex) {
            alert(ex.message);
            uploadBtn.disabled = false;
            uploadBtn.textContent = 'Kirim bukti transfer';
          }
        });
        fileInput.addEventListener('change', () => {
          clearPreview();
          if (fileInput.files && fileInput.files[0]) {
            const file = fileInput.files[0];
            previewUrl = URL.createObjectURL(file);
            preview.src = previewUrl;
            preview.hidden = false;
            uploadBtn.textContent = 'Kirim bukti transfer';
            uploadBtn.disabled = false;
          } else {
            uploadBtn.textContent = 'Pilih / ambil foto bukti';
          }
        });

        proofBox.appendChild(el('div', { class: 'proof-actions' },
          fileInput, hint, preview, uploadBtn));
      };
      renderProofUi();

      const cancelBtn = el('button', {
        class: 'btn btn-danger',
        type: 'button',
        text: 'Batal booking',
        onClick: async () => {
          cancelBtn.disabled = true;
          try {
            const ok = await cancelCustomerBooking(id, {
              confirmMessage: 'Batalkan booking yang belum dibayar ini?',
            });
            if (!ok) {
              cancelBtn.disabled = false;
              return;
            }
            if (timer) clearInterval(timer);
            location.hash = '#/bookings';
          } catch (ex) {
            cancelBtn.disabled = false;
            alert(ex.message);
          }
        },
      });
      const bankCard = el('div', { class: 'bank-card' },
        el('div', { class: 'bank-row' },
          el('span', { class: 'bank-label', text: 'Bank' }),
          el('strong', { text: payment.bank_name || '—' })),
        el('div', { class: 'bank-row' },
          el('span', { class: 'bank-label', text: 'No. Rekening' }),
          el('div', { class: 'bank-value' },
            el('strong', { class: 'bank-number', text: payment.account_number || '—' }),
            makeCopy('Salin', payment.account_number))),
        el('div', { class: 'bank-row' },
          el('span', { class: 'bank-label', text: 'Atas Nama' }),
          el('strong', { text: payment.account_holder || 'M-STAY' })),
        el('div', { class: 'bank-row' },
          el('span', { class: 'bank-label', text: 'Nominal' }),
          el('div', { class: 'bank-value' },
            el('strong', { class: 'bank-amount', text: formatRp(payment.amount) }),
            makeCopy('Salin', String(payment.amount || 0)))),
        el('div', { class: 'bank-row' },
          el('span', { class: 'bank-label', text: 'Berita transfer' }),
          el('div', { class: 'bank-value' },
            el('code', { text: payment.transfer_note || `MSTAY-${id}` }),
            makeCopy('Salin', payment.transfer_note || `MSTAY-${id}`))),
        el('p', {
          class: 'bank-hint',
          text: payment.instructions ||
            'Transfer sesuai nominal tepat. Cantumkan berita transfer.',
        }),
      );
      shell(bookingShell({
        step: 'pay',
        roomType: booking.room_type,
        title: 'Transfer ke rekening M-STAY',
        lead: `Total ${formatRp(payment.amount)}`,
        children: [el('div', { class: 'pay-box' },
          bankCard, statusEl, proofBox, cancelBtn)],
      }), { flow: true });

      timer = setInterval(async () => {
        if (state.route.parts[0] !== 'pay' || state.route.parts[1] !== String(id)) {
          clearInterval(timer);
          return;
        }
        try {
          const snap = await api(`/api/customer/bookings/${id}/payment`);
          if (snap.booking?.status === 'paid' || snap.payment?.paid) {
            clearInterval(timer);
            location.hash = `#/done/${id}`;
          } else if (snap.booking?.status === 'cancelled') {
            clearInterval(timer);
            location.hash = '#/bookings';
          }
        } catch { /* keep polling */ }
      }, 4000);
      return;
    }

    const statusEl = el('p', { class: 'muted', text: 'Menunggu pembayaran…' });
    const img = el('img', { alt: 'QRIS', src: payment.qr_url || '' });
    let timer = null;
    const cancelBtn = el('button', {
      class: 'btn btn-danger',
      type: 'button',
      text: 'Batal booking',
      onClick: async () => {
        cancelBtn.disabled = true;
        try {
          const ok = await cancelCustomerBooking(id, {
            confirmMessage: 'Batalkan booking ini? QRIS tidak bisa dipakai lagi.',
          });
          if (!ok) {
            cancelBtn.disabled = false;
            return;
          }
          if (timer) clearInterval(timer);
          location.hash = '#/bookings';
        } catch (ex) {
          cancelBtn.disabled = false;
          alert(ex.message);
        }
      },
    });
    shell(bookingShell({
      step: 'pay',
      roomType: booking.room_type,
      title: 'Bayar dengan QRIS',
      lead: `Total ${formatRp(payment.amount)}`,
      children: [el('div', { class: 'pay-box' }, img, statusEl, cancelBtn)],
    }), { flow: true });

    timer = setInterval(async () => {
      if (state.route.parts[0] !== 'pay' || state.route.parts[1] !== String(id)) {
        clearInterval(timer);
        return;
      }
      try {
        const snap = await api(`/api/customer/bookings/${id}/payment`);
        if (snap.booking?.status === 'paid' || snap.payment?.paid) {
          clearInterval(timer);
          location.hash = `#/done/${id}`;
        } else if (snap.booking?.status === 'cancelled') {
          clearInterval(timer);
          location.hash = '#/bookings';
        }
      } catch { /* keep polling */ }
    }, 3000);
  } catch (ex) {
    shell(bookingShell({
      step: 'pay',
      title: 'Pembayaran gagal dimulai',
      lead: ex.message,
      children: [
        el('p', { class: 'muted', text: 'Pastikan nomor rekening M-STAY sudah dikonfigurasi.' }),
        el('a', { class: 'btn btn-secondary', href: '#/' }, 'Kembali'),
      ],
    }), { flow: true });
  }
}

async function viewDone(id) {
  if (!state.me) {
    location.hash = loginHash();
    return;
  }
  try {
    const booking = await api(`/api/customer/bookings/${id}`);
    state.property = {
      id: booking.property_id,
      name: booking.property_name,
      slug: booking.property_slug,
    };
    const stay = `${formatDay(booking.check_in_at)} → ${formatDay(booking.check_out_at)}`;
    const status = booking.status;
    let title = 'Status booking';
    let lines = [];
    if (status === 'awaiting_confirmation') {
      title = 'Bukti diterima';
      lines = [
        'Pembayaran sedang diproses.',
        'Jika QR belum masuk, cek folder spam atau hubungi properti.',
      ];
    } else if (status === 'pending_payment') {
      title = 'Menunggu pembayaran';
      lines = [
        booking.payment_proof_note || 'Selesaikan pembayaran untuk mendapatkan QR check-in.',
      ];
    } else if (status === 'paid') {
      title = 'Pemesanan Berhasil';
      lines = [
        booking.qr_email_sent_at
          ? 'QR Code sudah dikirim via email.'
          : 'QR check-in siap — cek email Anda.',
        'Tunjukkan QR ke resepsionis saat check-in untuk verifikasi.',
      ];
    } else if (status === 'checked_in') {
      title = 'Sudah check-in';
      lines = ['Selamat menginap.'];
    } else if (status === 'checked_out' || status === 'completed') {
      title = 'Check-out selesai';
      lines = ['Terima kasih sudah menginap.'];
    } else if (status === 'cancelled') {
      title = 'Booking dibatalkan';
      lines = ['Booking ini sudah tidak aktif.'];
    } else {
      lines = [`Status: ${status}`];
    }
    const actions = [];
    if (status === 'pending_payment') {
      actions.push(el('a', { class: 'btn btn-primary', href: `#/pay/${id}` }, 'Lanjut bayar'));
    } else {
      actions.push(el('a', { class: 'btn btn-primary', href: '#/bookings' }, 'Lihat booking saya'));
    }
    actions.push(el('a', { class: 'btn btn-secondary', href: '#/' }, 'Beranda'));
    if (canCustomerCancel(status)) {
      const cancelBtn = el('button', {
        class: 'btn btn-danger',
        type: 'button',
        text: 'Batalkan booking',
      });
      cancelBtn.addEventListener('click', async () => {
        cancelBtn.disabled = true;
        try {
          const ok = await cancelCustomerBooking(id);
          if (!ok) {
            cancelBtn.disabled = false;
            return;
          }
          location.hash = '#/bookings';
        } catch (ex) {
          cancelBtn.disabled = false;
          alert(ex.message);
        }
      });
      actions.push(cancelBtn);
    }
    shell(bookingShell({
      step: 'done',
      roomType: booking.room_type,
      title: '',
      lead: '',
      children: [
        el('div', { class: 'success-box' },
          el('p', { class: 'success-title', text: title }),
          ...lines.map((t) => el('p', { class: 'success-line', text: t })),
          el('p', { class: 'muted success-meta', text: stay }),
          el('p', { class: 'muted success-meta', text: formatRp(booking.amount) }),
          booking.guest_email && (status === 'paid' || status === 'checked_in')
            ? el('p', {
                class: 'muted success-meta',
                text: `Cek inbox ${booking.guest_email}`,
              })
            : null
        ),
        el('div', { class: 'booking-actions' }, ...actions),
      ],
    }), { flow: true });
  } catch (ex) {
    shell(el('section', { class: 'panel' }, el('div', { class: 'error', text: ex.message })));
  }
}

async function viewBookings() {
  if (!state.me) {
    location.hash = loginHash();
    return;
  }
  try {
    const rows = await api('/api/customer/bookings');
    const statusLabel = {
      pending_payment: 'Menunggu bayar',
      awaiting_confirmation: 'Menunggu proses',
      paid: 'QR siap · check-in di reception',
      checked_in: 'Check-in',
      checked_out: 'Check-out',
      cancelled: 'Dibatalkan',
    };
    const cancelledLabel = (b) => {
      if (b.status !== 'cancelled') return statusLabel[b.status] || b.status;
      if (b.cancelled_by === 'admin') return 'Dibatalkan admin';
      if (b.cancelled_by === 'customer') return 'Dibatalkan customer';
      return 'Dibatalkan';
    };
    shell(el('section', { class: 'panel' },
      el('h2', { text: 'Booking saya' }),
      el('p', { class: 'lead', text: 'Semua booking dengan akun Luckey Anda.' }),
      rows.length
        ? el('div', { class: 'booking-list' },
            rows.map((b) => {
              const unpaid = b.status === 'pending_payment';
              const detailHref = unpaid ? `#/pay/${b.id}` : `#/done/${b.id}`;
              const actions = [
                el('a', {
                  class: 'btn btn-secondary btn-sm',
                  href: detailHref,
                }, unpaid ? 'Lanjut bayar' : 'Detail'),
              ];
              if (canCustomerCancel(b.status)) {
                const cancelBtn = el('button', {
                  class: 'btn btn-danger btn-sm',
                  type: 'button',
                  text: 'Batalkan',
                });
                cancelBtn.addEventListener('click', async (ev) => {
                  ev.preventDefault();
                  ev.stopPropagation();
                  cancelBtn.disabled = true;
                  try {
                    const ok = await cancelCustomerBooking(b.id);
                    if (!ok) {
                      cancelBtn.disabled = false;
                      return;
                    }
                    viewBookings();
                  } catch (ex) {
                    cancelBtn.disabled = false;
                    alert(ex.message);
                  }
                });
                actions.push(cancelBtn);
              }
              return el('div', { class: 'booking-card booking-card-row' },
                el('a', { class: 'booking-card-main', href: detailHref },
                  el('div', {},
                    el('strong', { text: b.property_name || `Booking #${b.id}` }),
                    ' ',
                    el('span', { class: 'badge', text: cancelledLabel(b) })
                  ),
                  el('div', { class: 'muted', text: `${formatDay(b.check_in_at)} → ${formatDay(b.check_out_at)}` }),
                  el('div', { text: formatRp(b.amount) })
                ),
                el('div', { class: 'booking-card-actions' }, ...actions)
              );
            })
          )
        : el('p', { class: 'muted', text: 'Belum ada booking.' }),
      el('a', { class: 'btn btn-primary', href: '#/' }, 'Booking lagi')
    ));
  } catch (ex) {
    shell(el('section', { class: 'panel' }, el('div', { class: 'error', text: ex.message })));
  }
}

async function viewProfile() {
  if (!state.me) {
    location.hash = loginHash();
    return;
  }
  let me;
  try {
    me = await api('/api/customer/me');
    state.me = me;
  } catch (ex) {
    shell(el('section', { class: 'panel auth-panel' }, el('div', { class: 'error', text: ex.message })));
    return;
  }

  const err = el('div', { class: 'error', style: 'display:none' });
  const ok = el('div', { class: 'ok-msg', style: 'display:none' });
  const submitBtn = el('button', { class: 'btn btn-primary', type: 'submit' }, 'Simpan profil');

  const form = el('form', { class: 'stack' },
    el('label', {}, 'Nama lengkap',
      el('input', {
        name: 'full_name',
        required: true,
        autocomplete: 'name',
        value: me.full_name || '',
      })
    ),
    el('label', {}, 'Email',
      el('input', {
        name: 'email',
        type: 'email',
        value: me.email || '',
        disabled: true,
        title: 'Email tidak bisa diubah',
      }),
      el('small', { class: 'field-hint', text: 'Email dipakai untuk login & notifikasi.' })
    ),
    el('label', {}, 'Nomor HP',
      el('input', {
        name: 'phone',
        type: 'tel',
        autocomplete: 'tel',
        value: me.phone || '',
        placeholder: '08xxxxxxxxxx',
      })
    ),
    el('label', {}, 'NIK',
      el('input', {
        name: 'nik',
        inputmode: 'numeric',
        maxlength: '16',
        value: me.nik || '',
        placeholder: '16 digit NIK',
      })
    ),
    el('label', {}, 'Alamat',
      el('textarea', {
        name: 'address',
        rows: '3',
        placeholder: 'Alamat lengkap',
      }, me.address || '')
    ),
    el('label', {}, 'Foto KTP',
      el('input', { name: 'ktp', type: 'file', accept: 'image/*' }),
      me.has_ktp
        ? el('div', { class: 'file-preview' },
            el('img', {
              src: `/api/customer/me/photo/ktp?t=${Date.now()}`,
              alt: 'Foto KTP',
            })
          )
        : null
    ),
    el('label', {}, 'Foto diri',
      el('input', { name: 'selfie', type: 'file', accept: 'image/*' }),
      me.has_selfie
        ? el('div', { class: 'file-preview' },
            el('img', {
              src: `/api/customer/me/photo/selfie?t=${Date.now()}`,
              alt: 'Foto diri',
            })
          )
        : null
    ),
    el('hr', { class: 'form-sep' }),
    el('p', { class: 'muted', text: 'Ganti password (opsional)' }),
    el('label', {}, 'Password saat ini',
      el('input', {
        name: 'current_password',
        type: 'password',
        autocomplete: 'current-password',
      })
    ),
    el('label', {}, 'Password baru',
      el('input', {
        name: 'password',
        type: 'password',
        minlength: '6',
        autocomplete: 'new-password',
      })
    ),
    err,
    ok,
    el('div', { class: 'form-actions' },
      submitBtn,
      el('a', { class: 'btn btn-secondary', href: '#/bookings' }, 'Booking saya')
    )
  );

  form.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    err.style.display = 'none';
    ok.style.display = 'none';
    const fd = new FormData(form);
    const full_name = String(fd.get('full_name') || '').trim();
    const phone = String(fd.get('phone') || '').trim();
    const nik = String(fd.get('nik') || '').trim();
    const address = String(fd.get('address') || '').trim();
    const current_password = String(fd.get('current_password') || '');
    const password = String(fd.get('password') || '');
    const ktp = fd.get('ktp');
    const selfie = fd.get('selfie');
    if (!full_name) {
      err.textContent = 'Nama lengkap wajib diisi';
      err.style.display = 'block';
      return;
    }
    if (nik && !/^\d{16}$/.test(nik)) {
      err.textContent = 'NIK harus 16 digit angka.';
      err.style.display = 'block';
      return;
    }
    if (password && !current_password) {
      err.textContent = 'Isi password saat ini untuk ganti password.';
      err.style.display = 'block';
      return;
    }
    if (!(ktp && ktp.size > 0)) fd.delete('ktp');
    if (!(selfie && selfie.size > 0)) fd.delete('selfie');
    fd.set('full_name', full_name);
    fd.set('phone', phone);
    fd.set('nik', nik);
    fd.set('address', address);
    if (password) {
      fd.set('current_password', current_password);
      fd.set('password', password);
    } else {
      fd.delete('current_password');
      fd.delete('password');
    }
    submitBtn.disabled = true;
    try {
      state.me = await api('/api/customer/me', {
        method: 'PATCH',
        body: fd,
      });
      form.current_password.value = '';
      form.password.value = '';
      ok.textContent = 'Profil berhasil disimpan.';
      ok.style.display = 'block';
      setNav();
      viewProfile();
    } catch (ex) {
      err.textContent = ex.message;
      err.style.display = 'block';
    } finally {
      submitBtn.disabled = false;
    }
  });

  shell(el('section', { class: 'panel auth-panel' },
    el('h2', { text: 'Profil saya' }),
    el('p', { class: 'lead', text: 'Kelola data akun Anda (akun Luckey).' }),
    form
  ));
}

async function render() {
  state.route = parseRoute();
  const [a, b, c] = state.route.parts;
  if (a === 'login') return authForm({ mode: 'login' });
  if (a === 'register') return authForm({ mode: 'register' });
  if (a === 'check-email') return viewCheckEmail();
  if (a === 'profile') return viewProfile();
  if (a === 'bookings') return viewBookings();
  if (a === 'pay' && b) return viewPay(b);
  if (a === 'done' && b) return viewDone(b);
  if (a === 'p' && b && c === 'dates') return viewDates(b);
  if (a === 'p' && b && c === 'rooms') return viewRooms(b);
  if (a === 'p' && b && c === 'guest') return viewGuestData(b);
  return viewHome();
}

async function boot() {
  document.title = BRAND + ' · Booking';
  try {
    state.me = await api('/api/customer/me');
  } catch {
    state.me = null;
  }
  await render();
}

window.addEventListener('hashchange', () => {
  render();
});

boot();
