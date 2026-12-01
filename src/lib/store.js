export const API_BASE = import.meta.env.PUBLIC_API_URL || '';

export const DEFAULT_HOUSE_SVG = `data:image/svg+xml;utf8,${encodeURIComponent(`
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 800 380">
  <rect width="800" height="380" fill="#E8F2FC"/>
  <rect y="290" width="800" height="90" fill="#8C7A6B"/>
  <polygon points="80,140 400,30 720,140" fill="#0A66C2"/>
  <rect x="70" y="138" width="660" height="16" fill="#DE3E1E"/>
  <rect x="110" y="154" width="580" height="145" fill="#F3D53B"/>
  <rect x="160" y="185" width="90" height="114" fill="#5C3A21"/>
  <rect x="300" y="185" width="150" height="75" fill="#FFFEF8" stroke="#DE3E1E" stroke-width="6"/>
  <rect x="500" y="185" width="140" height="75" fill="#FFFEF8" stroke="#0A66C2" stroke-width="6"/>
  <rect x="260" y="105" width="280" height="30" rx="6" fill="#FFFEF8"/>
  <text x="400" y="125" font-family="sans-serif" font-weight="bold" font-size="16" fill="#241B14" text-anchor="middle">WARUNG DIAN MANULLANG</text>
</svg>
`)}`;

export function fmtRp(n) {
  return 'Rp ' + String(Math.round(Number(n) || 0)).replace(/\B(?=(\d{3})+(?!\d))/g, '.');
}

export function escHtml(str) {
  return String(str == null ? '' : str).replace(/[&<>"']/g, (m) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;',
  }[m]));
}

export function nowJakarta() {
  try {
    const parts = new Intl.DateTimeFormat('en-GB', {
      timeZone: 'Asia/Jakarta',
      weekday: 'short',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }).formatToParts(new Date());
    const map = {};
    parts.forEach((p) => { map[p.type] = p.value; });
    return {
      isSunday: map.weekday === 'Sun',
      hour: parseInt(map.hour, 10) % 24,
    };
  } catch {
    const d = new Date();
    return { isSunday: d.getDay() === 0, hour: d.getHours() };
  }
}

export async function fetchKatalog() {
  const res = await fetch(`${API_BASE}/api/katalog`, { cache: 'no-store' });
  if (!res.ok) throw new Error('Gagal terhubung ke server warung.');
  return await res.json();
}

// Manajemen Keranjang di localStorage
const CART_KEY = 'wdm_cart_v2';
const LAST_ITEM_KEY = 'wdm_last_item_v2';

export function getCart() {
  try {
    return JSON.parse(localStorage.getItem(CART_KEY) || '{}');
  } catch {
    return {};
  }
}

export function getLastItem() {
  try {
    return JSON.parse(localStorage.getItem(LAST_ITEM_KEY) || 'null');
  } catch {
    return null;
  }
}

export function setCartQty(product, delta, sourceEl = null) {
  const cart = getCart();
  const prev = cart[product.id] || 0;
  const next = Math.max(0, Math.min(99, prev + delta));

  if (next > 0) {
    cart[product.id] = next;
  } else {
    delete cart[product.id];
  }

  localStorage.setItem(CART_KEY, JSON.stringify(cart));

  if (delta > 0) {
    localStorage.setItem(
      LAST_ITEM_KEY,
      JSON.stringify({
        id: product.id,
        nama: product.nama,
        foto_url: product.foto_url || '',
        initial: product.nama.charAt(0).toUpperCase(),
      })
    );
    if (sourceEl) {
      animateFlyToBag(sourceEl, product);
    }
  } else if (Object.keys(cart).length === 0) {
    localStorage.removeItem(LAST_ITEM_KEY);
  }

  window.dispatchEvent(new CustomEvent('wdm:cart-updated'));
  return next;
}

export function clearCart() {
  localStorage.removeItem(CART_KEY);
  localStorage.removeItem(LAST_ITEM_KEY);
  window.dispatchEvent(new CustomEvent('wdm:cart-updated'));
}

// Animasi gambar terbang ke kantong plastik hitam ala Warung Life Simulator
export function animateFlyToBag(sourceEl, product) {
  const prefersReduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const bagEl = document.getElementById('plastic-bag-widget');
  if (!bagEl) return;

  if (prefersReduced) {
    return;
  }

  const card = sourceEl.closest('article') || sourceEl;
  const imgOrTile = card.querySelector('.product-visual') || sourceEl;
  const startRect = imgOrTile.getBoundingClientRect();
  const endRect = bagEl.getBoundingClientRect();

  const clone = document.createElement('div');
  clone.className = 'flying-clone flex items-center justify-center font-display text-xl text-[#241B14] bg-[#FBEFA6] border-2 border-[#0A66C2] overflow-hidden';
  clone.style.left = `${startRect.left + startRect.width / 2 - 28}px`;
  clone.style.top = `${startRect.top + startRect.height / 2 - 28}px`;
  clone.style.width = '56px';
  clone.style.height = '56px';

  if (product.foto_url) {
    clone.innerHTML = `<img src="${escHtml(product.foto_url)}" alt="" class="w-full h-full object-cover" />`;
  } else {
    clone.textContent = product.nama.charAt(0).toUpperCase();
  }

  document.body.appendChild(clone);

  requestAnimationFrame(() => {
    const dx = endRect.left + endRect.width / 2 - (startRect.left + startRect.width / 2);
    const dy = endRect.top + endRect.height / 2 - (startRect.top + startRect.height / 2);
    clone.style.transform = `translate(${dx}px, ${dy}px) scale(0.35) rotate(18deg)`;
    clone.style.opacity = '0.2';
  });

  setTimeout(() => {
    clone.remove();
    bagEl.classList.remove('bag-bounce');
    void bagEl.offsetWidth;
    bagEl.classList.add('bag-bounce');
  }, 640);
}