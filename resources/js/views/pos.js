import { apiFetch } from '../api.js';
import { idbSet } from '../pwa/idb.js';
import { enqueueOfflineAction } from '../pwa/sync.js';
import { can, clearPosDraft, refreshIcons, savePosDraft, store } from '../state.js';
import { cleanupContainerUI, getNumericValue, initAutoNumeric, initSelect2, withSubmitGuard } from '../ui/plugins.js';
import { closeModal, openModal, openSalePrintModal, showToast, updateTopbarStatus } from '../ui/shell.js';
import {
  escapeHtml,
  formatRupiah,
  generateOfflineInvoiceNo,
  generateUuid,
  productFallbackSvg,
} from '../utils/format.js';

function getProductThumbSrc(product) {
  if (product.image_url) {
    return store.imageDataUrlMap[product.image_url] || product.image_url;
  }
  return productFallbackSvg(product.name, product.badge_color || '#B87A3D');
}

function computeCartTotals() {
  const pos = store.pos;
  const subtotal = pos.cart.reduce((sum, item) => sum + item.unit_price * item.qty, 0);

  let discountAmount = 0;
  let appliedPromo = null;
  const code = (pos.promoCode || '').trim().toUpperCase();
  if (code) {
    const promo = (store.promos || []).find((p) => p.code.toUpperCase() === code && p.is_active);
    if (promo && subtotal >= Number(promo.min_purchase || 0)) {
      appliedPromo = promo;
      discountAmount =
        promo.discount_type === 'percentage'
          ? Math.round(subtotal * (Number(promo.discount_value) / 100))
          : Math.min(subtotal, Number(promo.discount_value));
    }
  }
  pos.appliedPromo = appliedPromo;

  const netBeforeTax = Math.max(0, subtotal - discountAmount);
  const pb1Enabled = String(store.settings?.pb1_enabled || '0') === '1';
  const pb1Rate = Number(store.settings?.pb1_rate || 10);
  const taxAmount = pb1Enabled ? Math.round(netBeforeTax * (pb1Rate / 100)) : 0;
  const grandTotal = netBeforeTax + taxAmount;

  return { subtotal, discountAmount, taxAmount, grandTotal, pb1Enabled, pb1Rate };
}

export function renderPosView(container) {
  const pos = store.pos;
  const hasShift = Boolean(store.activeShift && store.activeShift.status === 'open');

  const filteredProducts = (store.products || []).filter((p) => {
    if (pos.categoryId !== 'all' && String(p.category_id) !== String(pos.categoryId)) return false;
    if (pos.search.trim()) {
      const q = pos.search.trim().toLowerCase();
      if (!`${p.name} ${p.sku}`.toLowerCase().includes(q)) return false;
    }
    return true;
  });

  const totals = computeCartTotals();
  const activeMethod = (store.paymentMethods || []).find((m) => String(m.id) === String(pos.paymentMethodId)) || store.paymentMethods[0];
  if (activeMethod && !pos.paymentMethodId) pos.paymentMethodId = activeMethod.id;

  const isCash = activeMethod?.cash_flow_type === 'cash_drawer';
  const paidNum = pos.paidAmount === '' ? totals.grandTotal : Number(pos.paidAmount) || 0;
  const changeAmount = isCash ? Math.max(0, paidNum - totals.grandTotal) : 0;

  cleanupContainerUI(container);
  container.innerHTML = `
    ${
      !hasShift
        ? `<div class="rounded-2xl bg-[#FEF3C7] border border-[#B45309]/30 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 animate-fade-up">
             <div class="flex items-start gap-3">
               <i data-lucide="alert-triangle" class="w-5 h-5 text-[#B45309] shrink-0 mt-0.5"></i>
               <div>
                 <p class="text-sm font-bold text-[#3E2415]">Shift Kasir Belum Dibuka</p>
                 <p class="text-xs text-[#6E5849]">Anda wajib membuka shift kasir terlebih dahulu sebelum menyelesaikan transaksi POS.</p>
               </div>
             </div>
             <button onclick="window.KlassiekApp.navigateTo('shift')" class="px-4 py-2 rounded-xl bg-[#3E2415] hover:bg-[#2A170D] text-white text-xs font-semibold shrink-0">
               Buka Shift Sekarang →
             </button>
           </div>`
        : ''
    }

    <div class="grid grid-cols-1 xl:grid-cols-12 gap-4 items-start">
      <!-- LEFT 8 COLS: Catalog -->
      <section class="xl:col-span-8 space-y-4">
        <div class="bg-white rounded-2xl border border-[#E5DACB] shadow-card p-4 space-y-3">
          <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h1 class="font-brand font-bold text-xl text-[#3E2415]">Kasir Klassiek (POS)</h1>
              <p class="text-[11.5px] text-[#6E5849]">Pilih menu & varian untuk membuat pesanan Dine-In atau Takeaway.</p>
            </div>
            <div class="relative w-full sm:w-64">
              <i data-lucide="search" class="w-4 h-4 text-[#6E5849] absolute left-3 top-1/2 -translate-y-1/2"></i>
              <input id="posSearchInput" type="text" value="${escapeHtml(pos.search)}" placeholder="Cari menu atau SKU..." class="w-full pl-9 pr-3 py-2 rounded-xl bg-[#FAF6F0] border border-[#E5DACB] focus:bg-white focus:border-[#B87A3D] text-xs text-[#3E2415] outline-none" />
            </div>
          </div>

          <!-- Category Filter Tabs -->
          <div class="flex items-center gap-2 overflow-x-auto pb-1">
            <button data-cat="all" class="pos-cat-btn px-3.5 py-1.5 rounded-xl text-xs font-semibold whitespace-nowrap transition-all ${
              pos.categoryId === 'all' ? 'bg-[#3E2415] text-white' : 'bg-[#F3ECE1] text-[#6E5849] hover:text-[#3E2415]'
            }">Semua Menu</button>
            ${(store.categories || [])
              .map(
                (c) => `
                <button data-cat="${c.id}" class="pos-cat-btn px-3.5 py-1.5 rounded-xl text-xs font-semibold whitespace-nowrap transition-all ${
                  String(pos.categoryId) === String(c.id) ? 'bg-[#B87A3D] text-white' : 'bg-[#F3ECE1] text-[#6E5849] hover:text-[#3E2415]'
                }">${escapeHtml(c.name)}</button>`
              )
              .join('')}
          </div>
        </div>

        <!-- Product Grid -->
        <div class="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-3">
          ${
            filteredProducts.length === 0
              ? `<div class="col-span-full bg-white rounded-2xl border border-[#E5DACB] p-10 text-center text-xs text-[#6E5849]">Menu tidak ditemukan.</div>`
              : filteredProducts
                  .map((p) => {
                    const thumb = getProductThumbSrc(p);
                    const disabled = !p.is_available;
                    return `
                    <button type="button" ${disabled ? 'disabled' : ''} data-product-id="${p.id}" class="pos-product-card text-left bg-white rounded-2xl border border-[#E5DACB] p-3 shadow-card transition-all ${
                      disabled
                        ? 'opacity-55 cursor-not-allowed grayscale'
                        : 'hover:border-[#B87A3D] hover:-translate-y-0.5 active:scale-[0.98]'
                    }">
                      <div class="relative aspect-square w-full rounded-xl overflow-hidden bg-[#F3ECE1] mb-2.5 border border-[#E5DACB]/60">
                        <img src="${escapeHtml(thumb)}" alt="${escapeHtml(p.name)}" loading="lazy" data-fallback-name="${escapeHtml(p.name)}" data-fallback-color="${escapeHtml(p.badge_color || '#B87A3D')}" class="pos-product-img w-full h-full object-cover" />
                        ${
                          disabled
                            ? '<span class="absolute top-2 right-2 px-2 py-0.5 rounded-md bg-[#FEE2E2] text-[#B91C1C] text-[10px] font-bold">HABIS</span>'
                            : p.has_variants
                              ? '<span class="absolute bottom-1.5 right-1.5 px-1.5 py-0.5 rounded-md bg-[#3E2415]/85 text-[#FAF6F0] text-[9.5px] font-semibold">Varian</span>'
                              : ''
                        }
                      </div>
                      <p class="text-[10.5px] font-semibold text-[#B87A3D] truncate">${escapeHtml(p.category_name || '')}</p>
                      <h3 class="text-xs font-bold text-[#3E2415] line-clamp-2 min-h-[32px] mt-0.5">${escapeHtml(p.name)}</h3>
                      <p class="font-finance font-bold text-[13.5px] text-[#3E2415] mt-1.5">${formatRupiah(p.price)}</p>
                    </button>`;
                  })
                  .join('')
          }
        </div>
      </section>

      <!-- RIGHT 4 COLS: Cart & Checkout Panel (Soft Latte #F3ECE1) -->
      <section class="xl:col-span-4 bg-[#F3ECE1] rounded-2xl border border-[#E5DACB] shadow-card overflow-hidden flex flex-col">
        <div class="px-4 py-3.5 bg-[#3E2415] text-[#FAF6F0] flex items-center justify-between">
          <div>
            <h2 class="font-bold text-sm">Keranjang Pesanan</h2>
            <p class="text-[11px] text-[#E5DACB]/80">${pos.cart.reduce((s, i) => s + i.qty, 0)} item dipilih</p>
          </div>
          ${
            pos.cart.length > 0
              ? '<button id="posClearCartBtn" class="text-[11px] font-semibold text-[#E5DACB] hover:text-white underline">Kosongkan</button>'
              : ''
          }
        </div>

        <div class="p-4 space-y-3.5">
          <!-- Order Type & Table / Customer -->
          <div class="bg-white rounded-xl border border-[#E5DACB] p-3 space-y-2.5">
            <div class="grid grid-cols-2 gap-1.5 bg-[#F3ECE1] p-1 rounded-lg">
              <button type="button" data-ordertype="dine_in" class="pos-ordertype-btn py-1.5 rounded-md text-xs font-bold transition-all ${
                pos.orderType === 'dine_in' ? 'bg-[#3E2415] text-white shadow-xs' : 'text-[#6E5849]'
              }">Dine-In</button>
              <button type="button" data-ordertype="takeaway" class="pos-ordertype-btn py-1.5 rounded-md text-xs font-bold transition-all ${
                pos.orderType === 'takeaway' ? 'bg-[#3E2415] text-white shadow-xs' : 'text-[#6E5849]'
              }">Takeaway</button>
            </div>
            <div class="grid grid-cols-2 gap-2">
              ${
                pos.orderType === 'dine_in'
                  ? `<input id="posTableNoInput" type="text" value="${escapeHtml(pos.tableNo)}" placeholder="No. Meja (cth: 04)" class="px-3 py-1.5 rounded-lg bg-[#FAF6F0] border border-[#E5DACB] text-xs text-[#3E2415] outline-none focus:border-[#B87A3D]" />
                     <input id="posPaxCountInput" type="number" min="1" max="200" inputmode="numeric" value="${escapeHtml(pos.paxCount || '1')}" placeholder="Jumlah Orang" class="px-3 py-1.5 rounded-lg bg-[#FAF6F0] border border-[#E5DACB] text-xs text-[#3E2415] outline-none focus:border-[#B87A3D]" />`
                  : `<div class="col-span-2">
                       <input id="posTakeawayChannelInput" list="posTakeawayChannelList" type="text" value="${escapeHtml(pos.takeawayChannel || '')}" placeholder="Channel (cth: Walk-In, ShopeeFood, GoFood, GrabFood)" class="w-full px-3 py-1.5 rounded-lg bg-[#FAF6F0] border border-[#E5DACB] text-xs text-[#3E2415] outline-none focus:border-[#B87A3D]" />
                       <datalist id="posTakeawayChannelList">
                         <option value="Walk-In / Langsung"></option>
                         <option value="ShopeeFood"></option>
                         <option value="GoFood"></option>
                         <option value="GrabFood"></option>
                         <option value="Maxim Food"></option>
                       </datalist>
                     </div>`
              }
              <input id="posCustomerNameInput" type="text" value="${escapeHtml(pos.customerName)}" placeholder="Nama Pelanggan" class="px-3 py-1.5 rounded-lg bg-[#FAF6F0] border border-[#E5DACB] text-xs text-[#3E2415] outline-none focus:border-[#B87A3D]" />
              <input id="posCustomerWhatsappInput" type="tel" inputmode="tel" value="${escapeHtml(pos.customerWhatsapp || '')}" placeholder="No. WhatsApp (cth: 0812...)" class="px-3 py-1.5 rounded-lg bg-[#FAF6F0] border border-[#E5DACB] text-xs text-[#3E2415] font-finance outline-none focus:border-[#B87A3D]" />
            </div>
          </div>

          <!-- Cart Items -->
          <div class="bg-white rounded-xl border border-[#E5DACB] divide-y divide-[#E5DACB]/60 max-h-[260px] overflow-y-auto">
            ${
              pos.cart.length === 0
                ? '<div class="p-6 text-center text-xs text-[#6E5849]">Klik menu di sebelah kiri untuk menambah pesanan.</div>'
                : pos.cart
                    .map(
                      (item, idx) => `
                    <div class="p-3 flex items-start justify-between gap-2">
                      <div class="min-w-0 flex-1">
                        <p class="text-xs font-bold text-[#3E2415]">${escapeHtml(item.product_name)}</p>
                        ${
                          item.variantLabel
                            ? `<p class="text-[10.5px] text-[#6E5849] mt-0.5">${escapeHtml(item.variantLabel)}</p>`
                            : ''
                        }
                        <p class="font-finance text-[11px] font-semibold text-[#B87A3D] mt-1">${formatRupiah(item.unit_price)} × ${item.qty}</p>
                      </div>
                      <div class="flex items-center gap-1.5 shrink-0">
                        <button data-cart-dec="${idx}" class="w-6 h-6 rounded-lg bg-[#F3ECE1] hover:bg-[#E5DACB] text-[#3E2415] flex items-center justify-center"><i data-lucide="minus" class="w-3 h-3"></i></button>
                        <span class="font-finance text-xs font-bold w-5 text-center">${item.qty}</span>
                        <button data-cart-inc="${idx}" class="w-6 h-6 rounded-lg bg-[#F3ECE1] hover:bg-[#E5DACB] text-[#3E2415] flex items-center justify-center"><i data-lucide="plus" class="w-3 h-3"></i></button>
                      </div>
                    </div>`
                    )
                    .join('')
            }
          </div>

          <!-- Promo & Totals -->
          <div class="bg-white rounded-xl border border-[#E5DACB] p-3 space-y-2.5 text-xs">
            <div class="flex gap-1.5 min-w-0 items-center">
              <div class="flex-1 min-w-0">
                <select id="posPromoSelect" class="w-full px-2.5 py-1.5 rounded-lg bg-[#FAF6F0] border border-[#E5DACB] text-xs text-[#3E2415] outline-none">
                  <option value="">— Pilih Kode Promo —</option>
                  ${(store.promos || [])
                    .filter((pr) => pr.is_active)
                    .map(
                      (pr) =>
                        `<option value="${escapeHtml(pr.code)}" ${pos.promoCode.toUpperCase() === pr.code.toUpperCase() ? 'selected' : ''}>${escapeHtml(pr.code)} · ${escapeHtml(pr.name)}</option>`
                    )
                    .join('')}
                </select>
              </div>
              <input id="posPromoInput" type="text" value="${escapeHtml(pos.promoCode)}" placeholder="Kode" class="w-20 shrink-0 px-2 py-1.5 rounded-lg bg-[#FAF6F0] border border-[#E5DACB] text-xs uppercase font-finance outline-none" />
            </div>

            <div class="space-y-1 pt-1 border-t border-[#E5DACB]/70">
              <div class="flex justify-between text-[#6E5849]">
                <span>Subtotal</span>
                <span class="font-finance">${formatRupiah(totals.subtotal)}</span>
              </div>
              ${
                totals.discountAmount > 0
                  ? `<div class="flex justify-between text-[#15803D] font-semibold">
                       <span>Promo (${escapeHtml(pos.appliedPromo?.code || '')})</span>
                       <span class="font-finance">-${formatRupiah(totals.discountAmount)}</span>
                     </div>`
                  : ''
              }
              ${
                totals.pb1Enabled
                  ? `<div class="flex justify-between text-[#6E5849]">
                       <span>Pajak PB1 (${totals.pb1Rate}%)</span>
                       <span class="font-finance">${formatRupiah(totals.taxAmount)}</span>
                     </div>`
                  : ''
              }
              <div class="flex justify-between text-sm font-bold text-[#3E2415] pt-1 border-t border-[#E5DACB]">
                <span>Total Akhir</span>
                <span class="font-finance text-base">${formatRupiah(totals.grandTotal)}</span>
              </div>
            </div>
          </div>

          <!-- Payment Method & Cash Input -->
          <div class="bg-white rounded-xl border border-[#E5DACB] p-3 space-y-2.5 text-xs">
            <label class="block font-semibold text-[#3E2415]">Metode Pembayaran</label>
            <div class="grid grid-cols-2 gap-1.5">
              ${(store.paymentMethods || [])
                .map(
                  (pm) => `
                  <button type="button" data-pm-id="${pm.id}" class="pos-pm-btn px-2.5 py-2 rounded-xl border text-xs font-semibold transition-all ${
                    String(pos.paymentMethodId) === String(pm.id)
                      ? 'bg-[#3E2415] border-[#3E2415] text-white'
                      : 'bg-[#FAF6F0] border-[#E5DACB] text-[#3E2415] hover:border-[#B87A3D]'
                  }">${escapeHtml(pm.name)}</button>`
                )
                .join('')}
            </div>

            ${
              isCash
                ? `<div class="pt-1 space-y-2">
                     <div class="flex items-center justify-between">
                       <label class="font-semibold text-[#3E2415]">Uang Diterima (Rp)</label>
                       <div class="flex gap-1">
                         <button type="button" data-cash-quick="${totals.grandTotal}" class="pos-cash-quick px-2 py-0.5 rounded bg-[#F3ECE1] text-[10.5px] font-bold text-[#3E2415]">Pas</button>
                         <button type="button" data-cash-quick="50000" class="pos-cash-quick px-2 py-0.5 rounded bg-[#F3ECE1] text-[10.5px] font-bold text-[#3E2415]">50rb</button>
                         <button type="button" data-cash-quick="100000" class="pos-cash-quick px-2 py-0.5 rounded bg-[#F3ECE1] text-[10.5px] font-bold text-[#3E2415]">100rb</button>
                       </div>
                     </div>
                     <input id="posPaidInput" type="text" inputmode="decimal" data-an="currency" value="${pos.paidAmount === '' ? totals.grandTotal : pos.paidAmount}" class="w-full px-3 py-2 rounded-xl bg-[#FAF6F0] border border-[#E5DACB] font-finance font-bold text-sm text-[#3E2415] outline-none focus:border-[#B87A3D]" />
                     <div class="flex justify-between font-semibold">
                       <span class="text-[#6E5849]">Kembalian</span>
                       <span id="posChangeLabel" class="font-finance font-bold text-[#15803D]">${formatRupiah(changeAmount)}</span>
                     </div>
                   </div>`
                : `<p class="text-[11px] text-[#6E5849] pt-1">Nominal non-tunai otomatis masuk sesuai Total Akhir (<span class="font-finance font-bold text-[#3E2415]">${formatRupiah(totals.grandTotal)}</span>).</p>`
            }
          </div>

          <!-- Dual Action Checkout Buttons -->
          <div class="space-y-2 pt-1">
            ${
              can('pos.create')
                ? `<button id="posSubmitReceiptBtn" type="button" ${!hasShift || pos.cart.length === 0 ? 'disabled' : ''} class="w-full py-2.5 px-4 rounded-xl bg-[#3E2415] hover:bg-[#2A170D] disabled:opacity-45 disabled:cursor-not-allowed text-white font-semibold text-xs shadow-sm transition-all flex items-center justify-center gap-2">
                     <i data-lucide="printer" class="w-4 h-4 text-[#B87A3D]"></i>
                     <span>Simpan & Cetak Struk 58mm</span>
                   </button>
                   <button id="posSubmitKitchenBtn" type="button" ${!hasShift || pos.cart.length === 0 ? 'disabled' : ''} class="w-full py-2.5 px-4 rounded-xl bg-[#B87A3D] hover:bg-[#9E652E] disabled:opacity-45 disabled:cursor-not-allowed text-white font-semibold text-xs shadow-sm transition-all flex items-center justify-center gap-2">
                     <i data-lucide="utensils" class="w-4 h-4"></i>
                     <span>Simpan, Cetak Struk & Tiket Bar/Dapur</span>
                   </button>`
                : `<p class="text-[11px] text-center text-[#6E5849] italic py-2 rounded-xl bg-[#F3ECE1]">Mode lihat saja (tidak memiliki akses buat transaksi POS).</p>`
            }
          </div>
        </div>
      </section>
    </div>
  `;

  refreshIcons();
  initSelect2(container);
  initAutoNumeric(container);
  savePosDraft();

  container.querySelectorAll('.pos-product-img').forEach((img) => {
    img.addEventListener('error', () => {
      if (img.dataset.fallbackApplied) return;
      img.dataset.fallbackApplied = '1';
      img.src = productFallbackSvg(img.dataset.fallbackName || 'KL', img.dataset.fallbackColor || '#B87A3D');
    });
  });

  // Event bindings
  document.getElementById('posSearchInput')?.addEventListener('input', (e) => {
    pos.search = e.target.value;
    renderPosView(container);
    const el = document.getElementById('posSearchInput');
    if (el) {
      el.focus();
      el.setSelectionRange(el.value.length, el.value.length);
    }
  });

  container.querySelectorAll('.pos-cat-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      pos.categoryId = btn.dataset.cat;
      renderPosView(container);
    });
  });

  container.querySelectorAll('.pos-product-card').forEach((btn) => {
    btn.addEventListener('click', () => {
      const prod = (store.products || []).find((x) => String(x.id) === String(btn.dataset.productId));
      if (!prod || !prod.is_available) return;
      if (prod.has_variants) {
        openVariantModal(prod, () => renderPosView(container));
      } else {
        addToCart(prod, { temperature: null, sugar: null, addons: [], note: '' });
        renderPosView(container);
      }
    });
  });

  document.getElementById('posClearCartBtn')?.addEventListener('click', () => {
    pos.cart = [];
    pos.paidAmount = '';
    savePosDraft();
    renderPosView(container);
  });

  container.querySelectorAll('.pos-ordertype-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      pos.orderType = btn.dataset.ordertype;
      renderPosView(container);
    });
  });

  document.getElementById('posTableNoInput')?.addEventListener('input', (e) => {
    pos.tableNo = e.target.value;
    savePosDraft();
  });
  document.getElementById('posPaxCountInput')?.addEventListener('input', (e) => {
    pos.paxCount = e.target.value;
    savePosDraft();
  });
  document.getElementById('posTakeawayChannelInput')?.addEventListener('input', (e) => {
    pos.takeawayChannel = e.target.value;
    savePosDraft();
  });
  document.getElementById('posCustomerNameInput')?.addEventListener('input', (e) => {
    pos.customerName = e.target.value;
    savePosDraft();
  });
  document.getElementById('posCustomerWhatsappInput')?.addEventListener('input', (e) => {
    pos.customerWhatsapp = e.target.value;
    savePosDraft();
  });

  container.querySelectorAll('[data-cart-inc]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const idx = Number(btn.dataset.cartInc);
      if (pos.cart[idx]) pos.cart[idx].qty += 1;
      pos.paidAmount = '';
      renderPosView(container);
    });
  });

  container.querySelectorAll('[data-cart-dec]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const idx = Number(btn.dataset.cartDec);
      if (!pos.cart[idx]) return;
      if (pos.cart[idx].qty <= 1) pos.cart.splice(idx, 1);
      else pos.cart[idx].qty -= 1;
      pos.paidAmount = '';
      renderPosView(container);
    });
  });

  document.getElementById('posPromoSelect')?.addEventListener('change', (e) => {
    pos.promoCode = e.target.value;
    pos.paidAmount = '';
    renderPosView(container);
  });
  document.getElementById('posPromoInput')?.addEventListener('change', (e) => {
    pos.promoCode = e.target.value.trim().toUpperCase();
    pos.paidAmount = '';
    renderPosView(container);
  });

  container.querySelectorAll('.pos-pm-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      pos.paymentMethodId = Number(btn.dataset.pmId);
      pos.paidAmount = '';
      renderPosView(container);
    });
  });

  container.querySelectorAll('.pos-cash-quick').forEach((btn) => {
    btn.addEventListener('click', () => {
      pos.paidAmount = String(btn.dataset.cashQuick);
      renderPosView(container);
    });
  });

  document.getElementById('posPaidInput')?.addEventListener('input', (e) => {
    const paidVal = getNumericValue(e.target, 0);
    pos.paidAmount = e.target.value.trim() === '' ? '0' : String(paidVal);
    savePosDraft();
    const lbl = document.getElementById('posChangeLabel');
    if (lbl) {
      const chg = Math.max(0, paidVal - totals.grandTotal);
      lbl.textContent = formatRupiah(chg);
    }
  });

  document.getElementById('posSubmitReceiptBtn')?.addEventListener('click', () => submitCheckout(container, false));
  document.getElementById('posSubmitKitchenBtn')?.addEventListener('click', () => submitCheckout(container, true));
}

function addToCart(product, opts) {
  const addonIds = (opts.addons || []).map((a) => Number(a.id)).sort((a, b) => a - b);
  const addonTotal = (opts.addons || []).reduce((s, a) => s + Number(a.sell_price || 0), 0);
  const unitPrice = Number(product.price) + addonTotal;

  const variantLabel = [
    opts.temperature,
    opts.sugar,
    ...(opts.addons || []).map((a) => `+${a.name}`),
    opts.note ? `(${opts.note})` : null,
  ]
    .filter(Boolean)
    .join(', ');

  const key = `${product.id}|${opts.temperature || ''}|${opts.sugar || ''}|${addonIds.join(',')}|${opts.note || ''}`;
  const existing = store.pos.cart.find((c) => c.key === key);
  if (existing) {
    existing.qty += 1;
  } else {
    store.pos.cart.push({
      key,
      product_id: product.id,
      product_name: product.name,
      qty: 1,
      unit_price: unitPrice,
      temperature: opts.temperature,
      sugar: opts.sugar,
      addon_ids: addonIds,
      addons: opts.addons || [],
      note: opts.note || null,
      variantLabel,
    });
  }
  store.pos.paidAmount = '';
}

function openVariantModal(product, onDone) {
  const addons = (store.productAddons || []).filter((a) => a.is_active);
  openModal(`
    <div class="px-6 py-4 bg-[#F3ECE1] border-b border-[#E5DACB] flex items-center justify-between">
      <div>
        <h3 class="font-bold text-base text-[#3E2415]">${escapeHtml(product.name)}</h3>
        <p class="font-finance text-xs font-bold text-[#B87A3D]">${formatRupiah(product.price)}</p>
      </div>
      <button onclick="window.KlassiekApp.closeModal()" class="p-1.5 rounded-xl text-[#6E5849] hover:bg-white/60"><i data-lucide="x" class="w-4 h-4"></i></button>
    </div>
    <form id="variantCustomizeForm" class="p-6 space-y-4 text-xs overflow-y-auto">
      <div>
        <label class="block font-bold text-[#3E2415] mb-1.5">Suhu Penyajian</label>
        <div class="grid grid-cols-2 gap-2">
          ${['Hot', 'Iced']
            .map(
              (t, i) => `
              <label class="flex items-center gap-2 p-2.5 rounded-xl border border-[#E5DACB] bg-[#FAF6F0] cursor-pointer has-[:checked]:border-[#B87A3D] has-[:checked]:bg-[#F3ECE1]">
                <input type="radio" name="temperature" value="${t}" ${i === 1 ? 'checked' : ''} class="accent-[#B87A3D]" />
                <span class="font-semibold text-[#3E2415]">${t}</span>
              </label>`
            )
            .join('')}
        </div>
      </div>

      <div>
        <label class="block font-bold text-[#3E2415] mb-1.5">Tingkat Kemanisan</label>
        <div class="grid grid-cols-3 gap-2">
          ${['Normal', 'Less Sugar', 'No Sugar']
            .map(
              (s, i) => `
              <label class="flex items-center gap-1.5 p-2 rounded-xl border border-[#E5DACB] bg-[#FAF6F0] cursor-pointer has-[:checked]:border-[#B87A3D] has-[:checked]:bg-[#F3ECE1]">
                <input type="radio" name="sugar" value="${s}" ${i === 0 ? 'checked' : ''} class="accent-[#B87A3D]" />
                <span class="font-semibold text-[#3E2415]">${s}</span>
              </label>`
            )
            .join('')}
        </div>
      </div>

      ${
        addons.length > 0
          ? `<div>
               <label class="block font-bold text-[#3E2415] mb-1.5">Tambahan (Add-On)</label>
               <div class="space-y-1.5">
                 ${addons
                   .map(
                     (a) => `
                     <label class="flex items-center justify-between p-2.5 rounded-xl border border-[#E5DACB] hover:bg-[#FAF6F0] cursor-pointer">
                       <span class="flex items-center gap-2 font-semibold text-[#3E2415]">
                         <input type="checkbox" name="addon" value="${a.id}" class="accent-[#B87A3D]" />
                         ${escapeHtml(a.name)}
                       </span>
                       <span class="font-finance font-bold text-[#B87A3D]">+${formatRupiah(a.sell_price)}</span>
                     </label>`
                   )
                   .join('')}
               </div>
             </div>`
          : ''
      }

      <div>
        <label class="block font-bold text-[#3E2415] mb-1.5">Catatan Barista / Dapur (Opsional)</label>
        <input name="note" type="text" placeholder="Contoh: Es dipisah, gelas ekstra..." class="w-full px-3 py-2 rounded-xl bg-[#FAF6F0] border border-[#E5DACB] outline-none focus:border-[#B87A3D]" />
      </div>

      <div class="flex justify-end gap-2 pt-2 border-t border-[#E5DACB]">
        <button type="button" onclick="window.KlassiekApp.closeModal()" class="px-4 py-2 rounded-xl border border-[#E5DACB] font-semibold text-[#6E5849]">Batal</button>
        <button type="submit" class="px-5 py-2 rounded-xl bg-[#3E2415] hover:bg-[#2A170D] text-white font-semibold">Tambahkan ke Keranjang</button>
      </div>
    </form>
  `);

  document.getElementById('variantCustomizeForm')?.addEventListener('submit', (e) => {
    e.preventDefault();
    const f = e.target;
    const selectedIds = Array.from(f.querySelectorAll('input[name="addon"]:checked')).map((el) => Number(el.value));
    const selectedAddons = addons.filter((a) => selectedIds.includes(Number(a.id)));
    addToCart(product, {
      temperature: f.temperature.value,
      sugar: f.sugar.value,
      addons: selectedAddons,
      note: f.note.value.trim(),
    });
    closeModal();
    onDone();
  });
}

let isCheckoutSubmitting = false;

async function submitCheckout(container, includeKitchen) {
  if (isCheckoutSubmitting) return;

  const pos = store.pos;
  if (!store.activeShift || store.activeShift.status !== 'open') {
    showToast('Buka shift kasir terlebih dahulu.', 'warning');
    return;
  }
  if (pos.cart.length === 0) return;

  const totals = computeCartTotals();
  const pm = (store.paymentMethods || []).find((m) => String(m.id) === String(pos.paymentMethodId));
  if (!pm) {
    showToast('Metode pembayaran belum tersedia.', 'error');
    return;
  }

  const isCash = pm.cash_flow_type === 'cash_drawer';
  const paidAmount = isCash
    ? pos.paidAmount === ''
      ? totals.grandTotal
      : Number(pos.paidAmount) || 0
    : totals.grandTotal;

  if (isCash && paidAmount < totals.grandTotal) {
    showToast('Uang diterima kurang dari total akhir.', 'error');
    return;
  }

  const receiptBtn = document.getElementById('posSubmitReceiptBtn');
  const kitchenBtn = document.getElementById('posSubmitKitchenBtn');
  const guardedButtons = includeKitchen ? [kitchenBtn, receiptBtn] : [receiptBtn, kitchenBtn];

  isCheckoutSubmitting = true;
  try {
    await withSubmitGuard(guardedButtons, async () => {
      const clientUuid = generateUuid();
      const invoiceNo = generateOfflineInvoiceNo(store.activeShift.shift_code, clientUuid);
      const nowIso = new Date().toISOString();

      const payload = {
        client_uuid: clientUuid,
        invoice_no: invoiceNo,
        order_type: pos.orderType,
        takeaway_channel: pos.orderType === 'takeaway' ? (pos.takeawayChannel || '').trim() || null : null,
        table_no: pos.orderType === 'dine_in' ? pos.tableNo.trim() || null : null,
        pax_count: pos.orderType === 'dine_in' && pos.paxCount ? Math.max(1, parseInt(pos.paxCount, 10) || 1) : null,
        customer_name: pos.customerName.trim() || null,
        customer_whatsapp: (pos.customerWhatsapp || '').trim() || null,
        shift_id: store.activeShift.id || null,
        shift_client_uuid: store.activeShift.client_uuid,
        payment_method_id: pm.id,
        promo_id: pos.appliedPromo?.id || null,
        promo_code: pos.appliedPromo?.code || null,
        paid_amount: paidAmount,
        tax_amount: totals.taxAmount,
        created_at: nowIso,
        items: pos.cart.map((c) => ({
          product_id: c.product_id,
          qty: c.qty,
          temperature: c.temperature,
          sugar: c.sugar,
          addon_ids: c.addon_ids,
          note: c.note,
        })),
      };

      let savedSale = null;

      if (store.isOnline) {
        try {
          const resp = await apiFetch('/api/sales', {
            method: 'POST',
            body: JSON.stringify(payload),
          });
          savedSale = { ...resp.sale, sync_status: 'synced' };
          store.recentSales = [savedSale, ...(store.recentSales || [])];
          if (isCash) {
            store.activeShift.expected_cash = Number(store.activeShift.expected_cash || 0) + totals.grandTotal;
            store.drawerBalance = Number(store.drawerBalance || 0) + totals.grandTotal;
          }
          await idbSet('recent_sales', store.recentSales);
          await idbSet('active_shift', store.activeShift);
          await idbSet('drawer_balance', store.drawerBalance);
          showToast(`Transaksi ${savedSale.invoice_no} berhasil disimpan.`, 'success');
          if (Array.isArray(resp.stock_warnings) && resp.stock_warnings.length > 0) {
            const firstMsgs = resp.stock_warnings.slice(0, 3).map((w) => w.message).join(' ');
            const extra = resp.stock_warnings.length > 3 ? ` (+${resp.stock_warnings.length - 3} bahan lainnya)` : '';
            showToast(`Peringatan Stok: ${firstMsgs}${extra}`, 'warning');
          }
        } catch (err) {
          if (!err.isNetwork) {
            showToast(err.message, 'error');
            return;
          }
          store.isOnline = false;
        }
      }

      if (!savedSale) {
        // Offline-First Path: Build local receipt preview & queue FIFO outbox
        const changeAmount = isCash ? Math.max(0, paidAmount - totals.grandTotal) : 0;
        savedSale = {
          id: null,
          client_uuid: clientUuid,
          invoice_no: invoiceNo,
          order_type: payload.order_type,
          takeaway_channel: payload.takeaway_channel,
          table_no: payload.table_no,
          pax_count: payload.pax_count,
          customer_name: payload.customer_name,
          customer_whatsapp: payload.customer_whatsapp,
          shift_id: store.activeShift.id || null,
          shift_code: store.activeShift.shift_code,
          cashier_name: store.user?.name,
          payment_method_id: pm.id,
          payment_method_name: pm.name,
          promo_code: payload.promo_code,
          subtotal: totals.subtotal,
          discount_amount: totals.discountAmount,
          tax_amount: totals.taxAmount,
          grand_total: totals.grandTotal,
          paid_amount: paidAmount,
          change_amount: changeAmount,
          status: 'completed',
          sync_status: 'pending',
          created_at: nowIso,
          items: pos.cart.map((c) => ({
            product_id: c.product_id,
            product_name: c.product_name,
            qty: c.qty,
            unit_price: c.unit_price,
            subtotal: c.unit_price * c.qty,
            variants: {
              temperature: c.temperature,
              sugar: c.sugar,
              addons: c.addons,
              note: c.note,
            },
          })),
        };

        await enqueueOfflineAction('create_sale', { ...payload, _local_preview: savedSale }, clientUuid);
        store.recentSales = [savedSale, ...(store.recentSales || [])];
        if (isCash) {
          store.activeShift.expected_cash = Number(store.activeShift.expected_cash || 0) + totals.grandTotal;
          store.drawerBalance = Number(store.drawerBalance || 0) + totals.grandTotal;
        }
        await idbSet('recent_sales', store.recentSales);
        await idbSet('active_shift', store.activeShift);
        await idbSet('drawer_balance', store.drawerBalance);
        showToast(`Offline Mode: ${invoiceNo} masuk antrean sinkronisasi.`, 'warning');
      }

      // Clear cart & persisted draft
      clearPosDraft();

      updateTopbarStatus();
      renderPosView(container);

      openSalePrintModal(savedSale, { isReprint: false, includeKitchen });
    }, { loadingText: 'Menyimpan...' });
  } finally {
    isCheckoutSubmitting = false;
  }
}
