const CART_KEY = 'wdm_cart_v1';
const LAST_ITEM_KEY = 'wdm_last_item_v1';

/**
 * @typedef {Object} CartItem
 * @property {string} id
 * @property {string} nama
 * @property {string} satuan
 * @property {number} harga
 * @property {string} [foto_url]
 * @property {number} qty
 */

/**
 * Mengambil isi keranjang belanja dari penyimpanan browser (localStorage)
 * @returns {Record<string, CartItem>}
 */
export function getCart() {
  try {
    return JSON.parse(localStorage.getItem(CART_KEY) || '{}');
  } catch {
    return {};
  }
}

/**
 * Mengambil data barang terakhir yang dimasukkan ke kantong plastik hitam
 * @returns {Partial<CartItem> | null}
 */
export function getLastItem() {
  try {
    return JSON.parse(localStorage.getItem(LAST_ITEM_KEY) || 'null');
  } catch {
    return null;
  }
}

/**
 * Menyimpan keranjang belanja & memberi tahu komponen lain (Header & Plastik Hitam)
 * @param {Record<string, CartItem>} cart
 * @param {Partial<CartItem> | null} [lastItem]
 */
export function saveCart(cart, lastItem = undefined) {
  try {
    localStorage.setItem(CART_KEY, JSON.stringify(cart));
    if (lastItem !== undefined) {
      if (lastItem === null) localStorage.removeItem(LAST_ITEM_KEY);
      else localStorage.setItem(LAST_ITEM_KEY, JSON.stringify(lastItem));
    }
    window.dispatchEvent(new CustomEvent('wdm:cart-updated'));
  } catch {
    // Abaikan jika penyimpanan browser penuh
  }
}

/**
 * Menghitung total jumlah barang dan perkiraan total harga
 * @returns {{ count: number, total: number }}
 */
export function getCartSummary() {
  const cart = getCart();
  let count = 0;
  let total = 0;
  Object.values(cart).forEach((item) => {
    count += item.qty;
    total += item.qty * item.harga;
  });
  return { count, total };
}

/**
 * Animasi gambar/inisial produk terbang melengkung masuk ke Kantong Plastik Hitam
 * @param {Element | null} sourceEl
 * @param {{ nama?: string, foto_url?: string }} product
 */
export function flyToPlasticBag(sourceEl, product) {
  const bagTarget = document.getElementById('plastic-bag-btn');
  if (!bagTarget) return;

  const prefersReduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  if (prefersReduced || !sourceEl) {
    bagTarget.classList.remove('bag-bounce');
    void bagTarget.offsetWidth;
    bagTarget.classList.add('bag-bounce');
    return;
  }

  const startRect = sourceEl.getBoundingClientRect();
  const endRect = bagTarget.getBoundingClientRect();

  const flyer = document.createElement('div');
  flyer.style.position = 'fixed';
  flyer.style.left = `${startRect.left + startRect.width / 2 - 24}px`;
  flyer.style.top = `${startRect.top + startRect.height / 2 - 24}px`;
  flyer.style.width = '48px';
  flyer.style.height = '48px';
  flyer.style.borderRadius = '12px';
  flyer.style.overflow = 'hidden';
  flyer.style.zIndex = '9999';
  flyer.style.pointerEvents = 'none';
  flyer.style.boxShadow = '0 8px 20px rgba(0,0,0,0.35)';
  flyer.style.border = '2px solid #F3D53B';
  flyer.style.background = '#FFFEF8';
  flyer.style.display = 'grid';
  flyer.style.placeItems = 'center';
  flyer.style.fontWeight = '800';
  flyer.style.color = '#241B14';
  flyer.style.transition = 'all 0.55s cubic-bezier(0.22, 1, 0.36, 1)';

  if (product?.foto_url) {
    const img = document.createElement('img');
    img.src = product.foto_url;
    img.style.width = '100%';
    img.style.height = '100%';
    img.style.objectFit = 'cover';
    flyer.appendChild(img);
  } else {
    flyer.textContent = (product?.nama || 'B').charAt(0).toUpperCase();
  }

  document.body.appendChild(flyer);

  requestAnimationFrame(() => {
    flyer.style.left = `${endRect.left + endRect.width / 2 - 14}px`;
    flyer.style.top = `${endRect.top + endRect.height / 2 - 14}px`;
    flyer.style.width = '28px';
    flyer.style.height = '28px';
    flyer.style.opacity = '0.25';
    flyer.style.transform = 'scale(0.5) rotate(18deg)';
  });

  setTimeout(() => {
    flyer.remove();
    bagTarget.classList.remove('bag-bounce');
    void bagTarget.offsetWidth;
    bagTarget.classList.add('bag-bounce');
  }, 560);
}