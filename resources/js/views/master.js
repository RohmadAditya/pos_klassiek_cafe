import { apiFetch, isAbortError } from '../api.js';
import { precacheProductImages } from '../pwa/sync.js';
import { can, canSeeHpp, getViewRenderState, isViewRenderStale, refreshIcons, store } from '../state.js';
import { cleanupContainerUI, getNumericValue, initDataTables, withSubmitGuard } from '../ui/plugins.js';
import { closeModal, openConfirmDeleteModal, openModal, showToast } from '../ui/shell.js';
import { escapeHtml, formatDateOnly, formatRupiah, productFallbackSvg, renderUnitOptions, sanitizeHexColor } from '../utils/format.js';
import { compressProductImage } from '../utils/image-compressor.js';

const MASTER_META = {
  products: {
    title: 'Master Menu & Produk',
    desc: 'Kelola katalog menu makanan & minuman, harga jual, HPP, kustomisasi varian, dan foto terkompresi (≤ 100 KB).',
    addLabel: 'Tambah Produk',
  },
  categories: {
    title: 'Master Kategori Menu',
    desc: 'Kelola kategori produk, warna label badge, dan urutan tampilan di layar Kasir (POS).',
    addLabel: 'Tambah Kategori',
  },
  addons: {
    title: 'Master Varian & Add-On',
    desc: 'Kelola pilihan ekstra topping, susu alternatif, serta harga HPP & harga jual tambahannya.',
    addLabel: 'Tambah Add-On',
  },
  raw_materials: {
    title: 'Master Bahan Baku',
    desc: 'Kelola daftar bahan baku gudang, satuan ukur, batas stok minimum, dan harga beli terakhir.',
    addLabel: 'Tambah Bahan Baku',
  },
  promos: {
    title: 'Master Promo & Diskon',
    desc: 'Kelola kode voucher promo persentase atau nominal potongan beserta periode berlaku.',
    addLabel: 'Tambah Promo',
  },
  suppliers: {
    title: 'Master Supplier',
    desc: 'Kelola daftar pemasok bahan baku kafe beserta kontak dan kategori pasokannya.',
    addLabel: 'Tambah Supplier',
  },
  payment_methods: {
    title: 'Master Metode Bayar',
    desc: 'Kelola kanal pembayaran Tunai & Non-Tunai (QRIS/EDC) serta rekening Kas/Bank tujuannya.',
    addLabel: 'Tambah Metode Bayar',
  },
};

export async function renderMasterSectionView(container, section = 'products') {
  const { renderId, signal } = getViewRenderState();
  const meta = MASTER_META[section] || MASTER_META.products;
  const showHpp = canSeeHpp();
  const permPrefix = `master_${section}`;
  const canCreate = can(`${permPrefix}.create`);
  const canUpdate = can(`${permPrefix}.update`);
  const canDelete = can(`${permPrefix}.delete`);
  const canRecipe = can('special.manage_recipes');
  const reload = () => renderMasterSectionView(container, section);

  cleanupContainerUI(container);
  container.innerHTML = `
    <section class="flex flex-col sm:flex-row sm:items-center justify-between gap-3 animate-fade-up">
      <div>
        <h1 class="font-brand font-bold text-2xl text-[#3E2415]">${escapeHtml(meta.title)}</h1>
        <p class="text-xs text-[#6E5849]">${escapeHtml(meta.desc)}</p>
      </div>
      <button id="masterAddBtn" class="${canCreate ? '' : 'hidden '}inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#3E2415] hover:bg-[#2A170D] text-white text-xs font-semibold shadow-xs self-start">
        <i data-lucide="plus" class="w-4 h-4 text-[#B87A3D]"></i> ${escapeHtml(meta.addLabel)}
      </button>
    </section>

    <section id="masterTableBody" class="bg-white rounded-2xl border border-[#E5DACB] shadow-card overflow-hidden animate-fade-up">
      <div class="p-10 text-center text-xs text-[#6E5849]">Memuat data...</div>
    </section>
  `;

  const body = document.getElementById('masterTableBody');
  const addBtn = document.getElementById('masterAddBtn');

  try {
    if (section === 'products') {
      const [pResp, cResp] = await Promise.all([
        apiFetch('/api/master/products', { signal }),
        apiFetch('/api/master/categories', { signal }),
      ]);
      if (isViewRenderStale(renderId)) return;
      const products = pResp.products || [];
      const categories = cResp.categories || [];
      store.products = products;
      store.categories = categories;
      precacheProductImages(products).catch(() => {});

      body.innerHTML = `
        <div class="overflow-x-auto">
          <table id="masterProductsTable" class="w-full text-left border-collapse ${showHpp ? 'min-w-[980px]' : 'min-w-[780px]'}">
            <thead>
              <tr class="bg-[#F3ECE1] border-b border-[#E5DACB] text-[11px] font-bold text-[#6E5849] uppercase tracking-wide">
                <th class="py-3.5 pl-5 pr-4 min-w-[240px]">Produk</th>
                <th class="py-3.5 px-4 whitespace-nowrap">SKU</th>
                <th class="py-3.5 px-4 whitespace-nowrap">Kategori</th>
                ${showHpp ? '<th class="py-3.5 px-4 text-right whitespace-nowrap">Harga HPP</th>' : ''}
                <th class="py-3.5 px-4 text-right whitespace-nowrap">Harga Jual</th>
                ${showHpp ? '<th class="py-3.5 px-4 text-right whitespace-nowrap">Margin Kotor</th>' : ''}
                <th class="py-3.5 px-4 text-center whitespace-nowrap">Status</th>
                <th class="py-3.5 pl-4 pr-5 text-right whitespace-nowrap">Action</th>
              </tr>
            </thead>
            <tbody class="divide-y divide-[#E5DACB]/60 text-xs">
              ${products
                .map((p) => {
                  const thumb = p.image_url ? (store.imageDataUrlMap[p.image_url] || p.image_url) : productFallbackSvg(p.name);
                  return `
                  <tr class="hover:bg-[#FAF6F0]/80 transition-colors">
                    <td class="py-3.5 pl-5 pr-4 min-w-[240px]">
                      <div class="flex items-center gap-3">
                        <img src="${escapeHtml(thumb)}" alt="${escapeHtml(p.name)}" class="w-10 h-10 rounded-xl object-cover border border-[#E5DACB] shrink-0" />
                        <div class="min-w-0">
                          <p class="font-bold text-[#3E2415] leading-snug">${escapeHtml(p.name)}</p>
                          <p class="text-[10.5px] text-[#6E5849] mt-0.5 whitespace-nowrap">${p.image_size_kb ? `Foto ${p.image_size_kb} KB` : 'SVG Default'} · ${p.has_variants ? 'Varian Aktif' : 'Tanpa Varian'}</p>
                        </div>
                      </div>
                    </td>
                    <td class="py-3.5 px-4 font-finance text-[#6E5849] whitespace-nowrap">${escapeHtml(p.sku)}</td>
                    <td class="py-3.5 px-4 whitespace-nowrap"><span class="inline-block px-2.5 py-1 rounded-lg bg-[#F3ECE1] text-[#3E2415] font-semibold">${escapeHtml(p.category_name || '-')}</span></td>
                    ${showHpp ? `<td class="py-3.5 px-4 text-right font-finance text-[#6E5849] whitespace-nowrap" data-order="${Number(p.hpp_price) || 0}">
                      <div class="font-semibold text-[#3E2415]/90">${formatRupiah(p.hpp_price)}</div>
                      ${
                        Number(p.effective_hpp_buffer_pct || 0) > 0
                          ? `<div class="text-[10.5px] font-semibold text-[#92400E] mt-0.5">+${p.effective_hpp_buffer_pct}%: ${formatRupiah(p.hpp_buffered)}</div>`
                          : ''
                      }
                      <div class="mt-1 flex items-center justify-end gap-1 flex-wrap">
                        ${
                          p.has_recipe
                            ? `<span class="inline-block px-1.5 py-0.5 rounded-md bg-[#DCFCE7] text-[#15803D] text-[10px] font-sans font-bold">Resep · ${p.recipe_count} bhn</span>`
                            : `<span class="inline-block px-1.5 py-0.5 rounded-md bg-[#F3ECE1] text-[#6E5849] text-[10px] font-sans font-semibold">HPP Manual</span>`
                        }
                        ${
                          p.has_price_alert
                            ? `<span title="Harga beli Stock In ada yang lebih tinggi dari Harga Standar HPP" class="inline-block px-1.5 py-0.5 rounded-md bg-[#FEF3C7] text-[#B45309] text-[10px] font-sans font-bold">⚠ Beli Naik</span>`
                            : ''
                        }
                      </div>
                    </td>` : ''}
                    <td class="py-3.5 px-4 text-right font-finance font-bold text-[#3E2415] whitespace-nowrap" data-order="${Number(p.price) || 0}">${formatRupiah(p.price)}</td>
                    ${
                      showHpp
                        ? `<td class="py-3.5 px-4 text-right font-finance whitespace-nowrap" data-order="${Number(p.gross_margin) || 0}">
                            <div class="font-bold text-[#15803D]">${formatRupiah(p.gross_margin)} <span class="text-[10.5px] font-semibold text-[#15803D]/80">(${p.gross_margin_pct}%)</span></div>
                            ${
                              Number(p.effective_hpp_buffer_pct || 0) > 0
                                ? `<div class="text-[10.5px] font-semibold ${Number(p.safe_margin) >= 0 ? 'text-[#92400E]' : 'text-[#B91C1C]'} mt-0.5">Aman: ${formatRupiah(p.safe_margin)} (${p.safe_margin_pct}%)</div>`
                                : ''
                            }
                          </td>`
                        : ''
                    }
                    <td class="py-3.5 px-4 text-center whitespace-nowrap">
                      <span class="inline-block px-2.5 py-1 rounded-lg text-[11px] font-bold ${p.is_available ? 'bg-[#DCFCE7] text-[#15803D]' : 'bg-[#FEE2E2] text-[#B91C1C]'}">
                        ${p.is_available ? 'Tersedia' : 'Habis'}
                      </span>
                    </td>
                    <td class="py-3.5 pl-4 pr-5 text-right whitespace-nowrap">
                      <div class="inline-flex items-center justify-end gap-1.5">
                        ${
                          canRecipe
                            ? `<button data-recipe-prod="${p.id}" title="Atur Resep & HPP" class="m-recipe-prod inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-[#FEF3C7] hover:bg-[#B87A3D] hover:text-white text-[#92400E] font-semibold transition-colors">
                                 <i data-lucide="flask-conical" class="w-3.5 h-3.5"></i> Resep
                               </button>`
                            : ''
                        }
                        ${
                          canUpdate
                            ? `<button data-edit-prod="${p.id}" title="Edit Produk" class="m-edit-prod inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-[#F3ECE1] hover:bg-[#E5DACB] text-[#3E2415] font-semibold transition-colors">
                                 <i data-lucide="pencil" class="w-3.5 h-3.5"></i> Edit
                               </button>`
                            : ''
                        }
                        ${
                          canDelete
                            ? `<button data-del-prod="${p.id}" title="Hapus Produk" class="m-del-prod inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-[#FEE2E2] hover:bg-[#B91C1C] hover:text-white text-[#B91C1C] font-semibold transition-colors">
                                 <i data-lucide="trash-2" class="w-3.5 h-3.5"></i> Delete
                               </button>`
                            : ''
                        }
                        ${!canRecipe && !canUpdate && !canDelete ? '<span class="text-[#6E5849]">-</span>' : ''}
                      </div>
                    </td>
                  </tr>`;
                })
                .join('')}
            </tbody>
          </table>
        </div>`;

      addBtn?.addEventListener('click', () => openProductModal(null, categories, reload));
      document.getElementById('masterProductsTable')?.addEventListener('click', (e) => {
        const recipeBtn = e.target.closest('.m-recipe-prod');
        if (recipeBtn) {
          const item = products.find((x) => String(x.id) === String(recipeBtn.dataset.recipeProd));
          if (item) openRecipeModal('product', item, reload);
          return;
        }
        const editBtn = e.target.closest('.m-edit-prod');
        if (editBtn) {
          const item = products.find((x) => String(x.id) === String(editBtn.dataset.editProd));
          if (item) openProductModal(item, categories, reload);
          return;
        }
        const delBtn = e.target.closest('.m-del-prod');
        if (delBtn) {
          const item = products.find((x) => String(x.id) === String(delBtn.dataset.delProd));
          openConfirmDeleteModal({
            title: 'Hapus Produk',
            message: `Yakin ingin menghapus produk "${item?.name || ''}"?`,
            onConfirm: async () => {
              await apiFetch(`/api/master/products/${delBtn.dataset.delProd}`, { method: 'DELETE' });
              showToast('Produk dihapus.', 'success');
              reload();
            },
          });
        }
      });
    } else if (section === 'categories') {
      const resp = await apiFetch('/api/master/categories');
      const items = resp.categories || [];
      body.innerHTML = `
        <div class="overflow-x-auto">
          <table id="masterCategoriesTable" class="w-full text-left border-collapse">
            <thead><tr class="bg-[#F3ECE1] border-b border-[#E5DACB] text-[11px] font-bold text-[#6E5849] uppercase">
              <th class="py-3 pl-5 pr-3">Nama Kategori</th><th class="py-3 px-3">Warna Label</th><th class="py-3 px-3">Urutan</th><th class="py-3 px-3">Produk Aktif</th><th class="py-3 pl-3 pr-5 text-right">Action</th>
            </tr></thead>
            <tbody class="divide-y divide-[#E5DACB]/60 text-xs">
              ${items
                .map(
                  (c) => `<tr class="hover:bg-[#FAF6F0]">
                    <td class="py-3 pl-5 pr-3 font-bold text-[#3E2415]">${escapeHtml(c.name)}</td>
                    <td class="py-3 px-3"><span class="inline-flex items-center gap-1.5 font-finance"><span class="w-4 h-4 rounded-md border border-[#E5DACB]" style="background:${sanitizeHexColor(c.badge_color)}"></span>${escapeHtml(c.badge_color)}</span></td>
                    <td class="py-3 px-3 font-finance" data-order="${Number(c.sort_order) || 0}">${c.sort_order}</td>
                    <td class="py-3 px-3 font-finance" data-order="${Number(c.products_count) || 0}">${c.products_count ?? 0}</td>
                    <td class="py-3 pl-3 pr-5 text-right whitespace-nowrap space-x-1">${
                      canUpdate || canDelete
                        ? `${canUpdate ? `<button data-edit="${c.id}" class="m-edit inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-[#F3ECE1] hover:bg-[#E5DACB] text-[#3E2415] font-semibold"><i data-lucide="pencil" class="w-3.5 h-3.5"></i> Edit</button>` : ''}
                           ${canDelete ? `<button data-del="${c.id}" class="m-del inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-[#FEE2E2] hover:bg-[#B91C1C] hover:text-white text-[#B91C1C] font-semibold transition-colors"><i data-lucide="trash-2" class="w-3.5 h-3.5"></i> Delete</button>` : ''}`
                        : '<span class="text-[#6E5849]">-</span>'
                    }</td>
                  </tr>`
                )
                .join('')}
            </tbody>
          </table>
        </div>`;
      addBtn?.addEventListener('click', () => openCategoryModal(null, reload));
      document.getElementById('masterCategoriesTable')?.addEventListener('click', (e) => {
        const editBtn = e.target.closest('.m-edit');
        if (editBtn) {
          openCategoryModal(items.find((x) => String(x.id) === editBtn.dataset.edit), reload);
          return;
        }
        const delBtn = e.target.closest('.m-del');
        if (delBtn) {
          const item = items.find((x) => String(x.id) === delBtn.dataset.del);
          openConfirmDeleteModal({
            title: 'Hapus Kategori',
            message: `Yakin ingin menghapus kategori "${item?.name || ''}"?`,
            onConfirm: async () => {
              await apiFetch(`/api/master/categories/${delBtn.dataset.del}`, { method: 'DELETE' });
              showToast('Kategori dihapus.', 'success');
              reload();
            },
          });
        }
      });
    } else if (section === 'addons') {
      const resp = await apiFetch('/api/master/addons');
      const items = resp.addons || [];
      body.innerHTML = `
        <div class="overflow-x-auto">
          <table id="masterAddonsTable" class="w-full text-left border-collapse">
            <thead><tr class="bg-[#F3ECE1] border-b border-[#E5DACB] text-[11px] font-bold text-[#6E5849] uppercase">
              <th class="py-3 pl-5 pr-3">Nama Varian / Add-On</th>
              ${showHpp ? '<th class="py-3 px-3 text-right">HPP Tambahan</th>' : ''}
              <th class="py-3 px-3 text-right">Harga Jual Tambahan</th>
              <th class="py-3 px-3">Status</th>
              <th class="py-3 pl-3 pr-5 text-right">Action</th>
            </tr></thead>
            <tbody class="divide-y divide-[#E5DACB]/60 text-xs">
              ${items
                .map(
                  (a) => `<tr class="hover:bg-[#FAF6F0]">
                    <td class="py-3 pl-5 pr-3 font-bold text-[#3E2415]">${escapeHtml(a.name)}</td>
                    ${showHpp ? `<td class="py-3 px-3 text-right font-finance text-[#6E5849]" data-order="${Number(a.hpp_price) || 0}">
                      <div class="font-semibold text-[#3E2415]/90">${formatRupiah(a.hpp_price)}</div>
                      ${
                        Number(a.effective_hpp_buffer_pct || 0) > 0
                          ? `<div class="text-[10.5px] font-semibold text-[#92400E] mt-0.5">+${a.effective_hpp_buffer_pct}%: ${formatRupiah(a.hpp_buffered)}</div>`
                          : ''
                      }
                      <div class="mt-0.5 flex items-center justify-end gap-1 flex-wrap">
                        ${
                          a.has_recipe
                            ? `<span class="inline-block px-1.5 py-0.5 rounded bg-[#DCFCE7] text-[#15803D] text-[10px] font-sans font-bold">Resep · ${a.recipe_count} bhn</span>`
                            : `<span class="inline-block px-1.5 py-0.5 rounded bg-[#F3ECE1] text-[#6E5849] text-[10px] font-sans font-semibold">HPP Manual</span>`
                        }
                        ${
                          a.has_price_alert
                            ? `<span title="Harga beli Stock In lebih tinggi dari Harga Standar HPP" class="inline-block px-1.5 py-0.5 rounded bg-[#FEF3C7] text-[#B45309] text-[10px] font-sans font-bold">⚠ Beli Naik</span>`
                            : ''
                        }
                      </div>
                    </td>` : ''}
                    <td class="py-3 px-3 text-right font-finance font-bold text-[#3E2415]" data-order="${Number(a.sell_price) || 0}">${formatRupiah(a.sell_price)}</td>
                    <td class="py-3 px-3"><span class="px-2 py-0.5 rounded-lg text-[11px] font-bold ${a.is_active ? 'bg-[#DCFCE7] text-[#15803D]' : 'bg-[#FEE2E2] text-[#B91C1C]'}">${a.is_active ? 'Aktif' : 'Nonaktif'}</span></td>
                    <td class="py-3 pl-3 pr-5 text-right whitespace-nowrap space-x-1">${
                      canRecipe || canUpdate || canDelete
                        ? `${canRecipe ? `<button data-recipe-addon="${a.id}" title="Atur Resep & HPP" class="m-recipe-addon inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-[#FEF3C7] hover:bg-[#B87A3D] hover:text-white text-[#92400E] font-semibold transition-colors"><i data-lucide="flask-conical" class="w-3.5 h-3.5"></i> Resep</button>` : ''}
                           ${canUpdate ? `<button data-edit="${a.id}" class="m-edit inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-[#F3ECE1] hover:bg-[#E5DACB] text-[#3E2415] font-semibold"><i data-lucide="pencil" class="w-3.5 h-3.5"></i> Edit</button>` : ''}
                           ${canDelete ? `<button data-del="${a.id}" class="m-del inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-[#FEE2E2] hover:bg-[#B91C1C] hover:text-white text-[#B91C1C] font-semibold transition-colors"><i data-lucide="trash-2" class="w-3.5 h-3.5"></i> Delete</button>` : ''}`
                        : '<span class="text-[#6E5849]">-</span>'
                    }</td>
                  </tr>`
                )
                .join('')}
            </tbody>
          </table>
        </div>`;
      addBtn?.addEventListener('click', () => openAddonModal(null, reload));
      document.getElementById('masterAddonsTable')?.addEventListener('click', (e) => {
        const recipeBtn = e.target.closest('.m-recipe-addon');
        if (recipeBtn) {
          const item = items.find((x) => String(x.id) === String(recipeBtn.dataset.recipeAddon));
          if (item) openRecipeModal('addon', item, reload);
          return;
        }
        const editBtn = e.target.closest('.m-edit');
        if (editBtn) {
          openAddonModal(items.find((x) => String(x.id) === editBtn.dataset.edit), reload);
          return;
        }
        const delBtn = e.target.closest('.m-del');
        if (delBtn) {
          const item = items.find((x) => String(x.id) === delBtn.dataset.del);
          openConfirmDeleteModal({
            title: 'Hapus Add-On',
            message: `Yakin ingin menghapus add-on "${item?.name || ''}"?`,
            onConfirm: async () => {
              await apiFetch(`/api/master/addons/${delBtn.dataset.del}`, { method: 'DELETE' });
              showToast('Add-On dihapus.', 'success');
              reload();
            },
          });
        }
      });
    } else if (section === 'raw_materials') {
      const resp = await apiFetch('/api/master/raw-materials');
      const items = resp.raw_materials || [];
      const fmtUnitPrice = (val) => {
        const num = Number(val) || 0;
        const hasFrac = num < 100 && Math.abs(num - Math.round(num)) > 0.001;
        return `Rp ${num.toLocaleString('id-ID', { minimumFractionDigits: hasFrac ? 2 : 0, maximumFractionDigits: 2 })}`;
      };
      body.innerHTML = `
        <div class="overflow-x-auto">
          <table id="masterRawMaterialsTable" class="w-full text-left border-collapse">
            <thead><tr class="bg-[#F3ECE1] border-b border-[#E5DACB] text-[11px] font-bold text-[#6E5849] uppercase">
              <th class="py-3 pl-5 pr-3">Kode</th><th class="py-3 px-3">Nama Bahan</th><th class="py-3 px-3">Satuan</th><th class="py-3 px-3 text-right">Stok</th><th class="py-3 px-3 text-right">Min Stok</th><th class="py-3 px-3 text-right">Harga Standar HPP</th><th class="py-3 px-3 text-right">Harga Beli Aktual</th><th class="py-3 pl-3 pr-5 text-right">Action</th>
            </tr></thead>
            <tbody class="divide-y divide-[#E5DACB]/60 text-xs">
              ${items
                .map(
                  (r) => `<tr class="hover:bg-[#FAF6F0]">
                    <td class="py-3 pl-5 pr-3 font-finance font-bold">${escapeHtml(r.code)}</td>
                    <td class="py-3 px-3 font-bold text-[#3E2415]">${escapeHtml(r.name)}</td>
                    <td class="py-3 px-3">${escapeHtml(r.unit)}</td>
                    <td class="py-3 px-3 text-right font-finance font-bold" data-order="${Number(r.current_stock) || 0}">${r.current_stock}</td>
                    <td class="py-3 px-3 text-right font-finance" data-order="${Number(r.min_stock) || 0}">${r.min_stock}</td>
                    <td class="py-3 px-3 text-right font-finance font-bold text-[#3E2415]" data-order="${Number(r.standard_cost) || 0}">${r.standard_cost === null || r.standard_cost === undefined ? '-' : fmtUnitPrice(r.standard_cost)}</td>
                    <td class="py-3 px-3 text-right font-finance" data-order="${Number(r.last_buy_price) || 0}">
                      <span class="${r.is_actual_higher ? 'text-[#B45309] font-bold' : 'text-[#6E5849]'}">${r.last_buy_price === null || r.last_buy_price === undefined ? '-' : fmtUnitPrice(r.last_buy_price)}</span>
                      ${r.is_actual_higher ? `<span class="ml-1 inline-block px-1.5 py-0.5 rounded bg-[#FEF3C7] text-[#B45309] text-[9.5px] font-sans font-bold">↑ Naik</span>` : ''}
                    </td>
                    <td class="py-3 pl-3 pr-5 text-right whitespace-nowrap space-x-1">
                      ${
                        canUpdate || canDelete
                          ? `${canUpdate ? `<button data-edit="${r.id}" class="m-edit inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-[#F3ECE1] hover:bg-[#E5DACB] text-[#3E2415] font-semibold"><i data-lucide="pencil" class="w-3.5 h-3.5"></i> Edit</button>` : ''}
                             ${canDelete ? `<button data-del="${r.id}" class="m-del inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-[#FEE2E2] hover:bg-[#B91C1C] hover:text-white text-[#B91C1C] font-semibold transition-colors"><i data-lucide="trash-2" class="w-3.5 h-3.5"></i> Delete</button>` : ''}`
                          : '<span class="text-[#6E5849]">-</span>'
                      }
                    </td>
                  </tr>`
                )
                .join('')}
            </tbody>
          </table>
        </div>`;
      addBtn?.addEventListener('click', () => openRawMaterialModal(null, reload));
      document.getElementById('masterRawMaterialsTable')?.addEventListener('click', (e) => {
        const editBtn = e.target.closest('.m-edit');
        if (editBtn) {
          openRawMaterialModal(items.find((x) => String(x.id) === editBtn.dataset.edit), reload);
          return;
        }
        const delBtn = e.target.closest('.m-del');
        if (delBtn) {
          const item = items.find((x) => String(x.id) === delBtn.dataset.del);
          openConfirmDeleteModal({
            title: 'Hapus Bahan Baku',
            message: `Yakin ingin menghapus bahan baku "${item?.name || ''}"?`,
            onConfirm: async () => {
              await apiFetch(`/api/master/raw-materials/${delBtn.dataset.del}`, { method: 'DELETE' });
              showToast('Bahan baku dihapus.', 'success');
              reload();
            },
          });
        }
      });
    } else if (section === 'promos') {
      const resp = await apiFetch('/api/master/promos');
      const items = resp.promos || [];
      body.innerHTML = `
        <div class="overflow-x-auto">
          <table id="masterPromosTable" class="w-full text-left border-collapse">
            <thead><tr class="bg-[#F3ECE1] border-b border-[#E5DACB] text-[11px] font-bold text-[#6E5849] uppercase">
              <th class="py-3 pl-5 pr-3">Kode</th><th class="py-3 px-3">Nama Promo</th><th class="py-3 px-3">Potongan</th><th class="py-3 px-3 text-right">Min Belanja</th><th class="py-3 px-3">Periode</th><th class="py-3 px-3">Status</th><th class="py-3 pl-3 pr-5 text-right">Action</th>
            </tr></thead>
            <tbody class="divide-y divide-[#E5DACB]/60 text-xs">
              ${items
                .map(
                  (p) => `<tr class="hover:bg-[#FAF6F0]">
                    <td class="py-3 pl-5 pr-3 font-finance font-bold text-[#B87A3D]">${escapeHtml(p.code)}</td>
                    <td class="py-3 px-3 font-bold text-[#3E2415]">${escapeHtml(p.name)}</td>
                    <td class="py-3 px-3 font-finance font-bold" data-order="${Number(p.discount_value) || 0}">${p.discount_type === 'percentage' ? p.discount_value + '%' : formatRupiah(p.discount_value)}</td>
                    <td class="py-3 px-3 text-right font-finance" data-order="${Number(p.min_purchase) || 0}">${formatRupiah(p.min_purchase)}</td>
                    <td class="py-3 px-3 text-[11px] text-[#6E5849]">${p.valid_from ? formatDateOnly(p.valid_from) : '-'} s/d ${p.valid_until ? formatDateOnly(p.valid_until) : '-'}</td>
                    <td class="py-3 px-3"><span class="px-2 py-0.5 rounded-lg text-[11px] font-bold ${p.is_active ? 'bg-[#DCFCE7] text-[#15803D]' : 'bg-[#FEE2E2] text-[#B91C1C]'}">${p.is_active ? 'Aktif' : 'Nonaktif'}</span></td>
                    <td class="py-3 pl-3 pr-5 text-right whitespace-nowrap space-x-1">
                      ${
                        canUpdate || canDelete
                          ? `${canUpdate ? `<button data-edit="${p.id}" class="m-edit inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-[#F3ECE1] hover:bg-[#E5DACB] text-[#3E2415] font-semibold"><i data-lucide="pencil" class="w-3.5 h-3.5"></i> Edit</button>` : ''}
                             ${canDelete ? `<button data-del="${p.id}" class="m-del inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-[#FEE2E2] hover:bg-[#B91C1C] hover:text-white text-[#B91C1C] font-semibold transition-colors"><i data-lucide="trash-2" class="w-3.5 h-3.5"></i> Delete</button>` : ''}`
                          : '<span class="text-[#6E5849]">-</span>'
                      }
                    </td>
                  </tr>`
                )
                .join('')}
            </tbody>
          </table>
        </div>`;
      addBtn?.addEventListener('click', () => openPromoModal(null, reload));
      document.getElementById('masterPromosTable')?.addEventListener('click', (e) => {
        const editBtn = e.target.closest('.m-edit');
        if (editBtn) {
          openPromoModal(items.find((x) => String(x.id) === editBtn.dataset.edit), reload);
          return;
        }
        const delBtn = e.target.closest('.m-del');
        if (delBtn) {
          const item = items.find((x) => String(x.id) === delBtn.dataset.del);
          openConfirmDeleteModal({
            title: 'Hapus Promo',
            message: `Yakin ingin menghapus promo "${item?.name || ''}" (${item?.code || ''})?`,
            onConfirm: async () => {
              await apiFetch(`/api/master/promos/${delBtn.dataset.del}`, { method: 'DELETE' });
              showToast('Promo dihapus.', 'success');
              reload();
            },
          });
        }
      });
    } else if (section === 'suppliers') {
      const resp = await apiFetch('/api/master/suppliers');
      const items = resp.suppliers || [];
      body.innerHTML = `
        <div class="overflow-x-auto">
          <table id="masterSuppliersTable" class="w-full text-left border-collapse">
            <thead><tr class="bg-[#F3ECE1] border-b border-[#E5DACB] text-[11px] font-bold text-[#6E5849] uppercase">
              <th class="py-3 pl-5 pr-3">Nama Supplier</th><th class="py-3 px-3">Telepon</th><th class="py-3 px-3">Kategori Pasokan</th><th class="py-3 px-3">Alamat</th><th class="py-3 pl-3 pr-5 text-right">Action</th>
            </tr></thead>
            <tbody class="divide-y divide-[#E5DACB]/60 text-xs">
              ${items
                .map(
                  (s) => `<tr class="hover:bg-[#FAF6F0]">
                    <td class="py-3 pl-5 pr-3 font-bold text-[#3E2415]">${escapeHtml(s.name)}</td>
                    <td class="py-3 px-3 font-finance">${escapeHtml(s.phone || '-')}</td>
                    <td class="py-3 px-3">${escapeHtml(s.supply_category || '-')}</td>
                    <td class="py-3 px-3 text-[#6E5849]">${escapeHtml(s.address || '-')}</td>
                    <td class="py-3 pl-3 pr-5 text-right whitespace-nowrap space-x-1">${
                      canUpdate || canDelete
                        ? `${canUpdate ? `<button data-edit="${s.id}" class="m-edit inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-[#F3ECE1] hover:bg-[#E5DACB] text-[#3E2415] font-semibold"><i data-lucide="pencil" class="w-3.5 h-3.5"></i> Edit</button>` : ''}
                           ${canDelete ? `<button data-del="${s.id}" class="m-del inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-[#FEE2E2] hover:bg-[#B91C1C] hover:text-white text-[#B91C1C] font-semibold transition-colors"><i data-lucide="trash-2" class="w-3.5 h-3.5"></i> Delete</button>` : ''}`
                        : '<span class="text-[#6E5849]">-</span>'
                    }</td>
                  </tr>`
                )
                .join('')}
            </tbody>
          </table>
        </div>`;
      addBtn?.addEventListener('click', () => openSupplierModal(null, reload));
      document.getElementById('masterSuppliersTable')?.addEventListener('click', (e) => {
        const editBtn = e.target.closest('.m-edit');
        if (editBtn) {
          openSupplierModal(items.find((x) => String(x.id) === editBtn.dataset.edit), reload);
          return;
        }
        const delBtn = e.target.closest('.m-del');
        if (delBtn) {
          const item = items.find((x) => String(x.id) === delBtn.dataset.del);
          openConfirmDeleteModal({
            title: 'Hapus Supplier',
            message: `Yakin ingin menghapus supplier "${item?.name || ''}"?`,
            onConfirm: async () => {
              await apiFetch(`/api/master/suppliers/${delBtn.dataset.del}`, { method: 'DELETE' });
              showToast('Supplier dihapus.', 'success');
              reload();
            },
          });
        }
      });
    } else if (section === 'payment_methods') {
      const resp = await apiFetch('/api/master/payment-methods');
      const items = resp.payment_methods || [];
      const accounts = resp.cash_bank_accounts || [];
      body.innerHTML = `
        <div class="overflow-x-auto">
          <table id="masterPaymentMethodsTable" class="w-full text-left border-collapse">
            <thead><tr class="bg-[#F3ECE1] border-b border-[#E5DACB] text-[11px] font-bold text-[#6E5849] uppercase">
              <th class="py-3 pl-5 pr-3">Nama Metode Bayar</th><th class="py-3 px-3">Aliran Dana</th><th class="py-3 px-3">Status</th><th class="py-3 pl-3 pr-5 text-right">Action</th>
            </tr></thead>
            <tbody class="divide-y divide-[#E5DACB]/60 text-xs">
              ${items
                .map(
                  (pm) => `<tr class="hover:bg-[#FAF6F0]">
                    <td class="py-3 pl-5 pr-3 font-bold text-[#3E2415]">${escapeHtml(pm.name)}</td>
                    <td class="py-3 px-3">${pm.cash_flow_type === 'cash_drawer' ? 'Tunai — Masuk Laci Kasir' : 'Non-Tunai — Langsung ke Owner'}</td>
                    <td class="py-3 px-3"><span class="px-2 py-0.5 rounded-lg text-[11px] font-bold ${pm.is_active ? 'bg-[#DCFCE7] text-[#15803D]' : 'bg-[#FEE2E2] text-[#B91C1C]'}">${pm.is_active ? 'Aktif' : 'Nonaktif'}</span></td>
                    <td class="py-3 pl-3 pr-5 text-right whitespace-nowrap space-x-1">${
                      canUpdate || canDelete
                        ? `${canUpdate ? `<button data-edit="${pm.id}" class="m-edit inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-[#F3ECE1] hover:bg-[#E5DACB] text-[#3E2415] font-semibold"><i data-lucide="pencil" class="w-3.5 h-3.5"></i> Edit</button>` : ''}
                           ${canDelete ? `<button data-del="${pm.id}" class="m-del inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-[#FEE2E2] hover:bg-[#B91C1C] hover:text-white text-[#B91C1C] font-semibold transition-colors"><i data-lucide="trash-2" class="w-3.5 h-3.5"></i> Delete</button>` : ''}`
                        : '<span class="text-[#6E5849]">-</span>'
                    }</td>
                  </tr>`
                )
                .join('')}
            </tbody>
          </table>
        </div>`;
      addBtn?.addEventListener('click', () => openPaymentMethodModal(null, accounts, reload));
      document.getElementById('masterPaymentMethodsTable')?.addEventListener('click', (e) => {
        const editBtn = e.target.closest('.m-edit');
        if (editBtn) {
          openPaymentMethodModal(items.find((x) => String(x.id) === editBtn.dataset.edit), accounts, reload);
          return;
        }
        const delBtn = e.target.closest('.m-del');
        if (delBtn) {
          const item = items.find((x) => String(x.id) === delBtn.dataset.del);
          openConfirmDeleteModal({
            title: 'Hapus Metode Bayar',
            message: `Yakin ingin menghapus metode bayar "${item?.name || ''}"?`,
            onConfirm: async () => {
              await apiFetch(`/api/master/payment-methods/${delBtn.dataset.del}`, { method: 'DELETE' });
              showToast('Metode bayar dihapus.', 'success');
              reload();
            },
          });
        }
      });
    }
  } catch (err) {
    if (isAbortError(err) || isViewRenderStale(renderId)) return;
    body.innerHTML = `<div class="p-8 text-center text-xs text-[#B91C1C]">${escapeHtml(err.message)}</div>`;
  }

  if (isViewRenderStale(renderId)) return;
  refreshIcons(container);
  initDataTables(body);
}

function openProductModal(product, categories, onDone) {
  const showHpp = canSeeHpp();
  let compressedFile = null;

  openModal(`
    <div class="px-6 py-4 bg-[#F3ECE1] border-b border-[#E5DACB] flex items-center justify-between">
      <h3 class="font-bold text-base text-[#3E2415]">${product ? 'Edit Produk Menu' : 'Tambah Produk Baru'}</h3>
      <button onclick="window.KlassiekApp.closeModal()" class="p-1.5 rounded-xl text-[#6E5849]"><i data-lucide="x" class="w-4 h-4"></i></button>
    </div>
    <form id="masterProductForm" class="p-6 space-y-3.5 text-xs overflow-y-auto">
      <div class="grid grid-cols-2 gap-3">
        <div>
          <label class="block font-bold text-[#3E2415] mb-1">Nama Menu *</label>
          <input name="name" required value="${escapeHtml(product?.name || '')}" class="w-full px-3 py-2 rounded-xl bg-[#FAF6F0] border border-[#E5DACB] outline-none" />
        </div>
        <div>
          <label class="block font-bold text-[#3E2415] mb-1">Kode SKU *</label>
          <input name="sku" required value="${escapeHtml(product?.sku || 'KLS-' + Math.floor(100 + Math.random() * 899))}" class="w-full px-3 py-2 rounded-xl bg-[#FAF6F0] border border-[#E5DACB] font-finance outline-none" />
        </div>
      </div>

      <div class="grid grid-cols-2 gap-3">
        <div>
          <label class="block font-bold text-[#3E2415] mb-1">Kategori *</label>
          <select name="category_id" class="w-full px-3 py-2 rounded-xl bg-[#FAF6F0] border border-[#E5DACB]">
            ${categories.map((c) => `<option value="${c.id}" ${String(product?.category_id) === String(c.id) ? 'selected' : ''}>${escapeHtml(c.name)}</option>`).join('')}
          </select>
        </div>
        <div>
          <label class="block font-bold text-[#3E2415] mb-1">Harga Jual (Rp) *</label>
          <input id="mpPriceInput" name="price" type="text" inputmode="decimal" data-an="currency" required value="${product?.price ?? ''}" class="w-full px-3 py-2 rounded-xl bg-[#FAF6F0] border border-[#E5DACB] font-finance font-bold" />
        </div>
      </div>

      ${
        showHpp
          ? `<div class="p-3 rounded-xl bg-[#F3ECE1] border border-[#E5DACB] space-y-2.5">
               <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
                 <div>
                   <label class="block font-bold text-[#3E2415] mb-1">Harga HPP Dasar (Modal) *</label>
                   <input id="mpHppInput" name="hpp_price" type="text" inputmode="decimal" data-an="currency" required value="${product?.hpp_price ?? 0}" class="w-full px-3 py-2 rounded-xl bg-white border border-[#E5DACB] font-finance font-bold" />
                 </div>
                 <div>
                   <label class="block font-bold text-[#3E2415] mb-1">Buffer HPP (% Up) <span class="font-normal text-[#6E5849]">(Opsional)</span></label>
                   <input id="mpBufferInput" name="hpp_buffer_pct" type="number" step="0.1" min="0" max="100" value="${product?.hpp_buffer_pct ?? ''}" placeholder="Default global (${store.settings?.default_hpp_buffer_pct ?? 0}%)" class="w-full px-3 py-2 rounded-xl bg-white border border-[#E5DACB] font-finance font-bold" />
                 </div>
               </div>
               <div class="flex flex-wrap items-center justify-between gap-2 text-[11px] pt-1 border-t border-[#E5DACB]/70">
                 <span class="text-[#6E5849]">Margin Kotor: <strong id="mpMarginPreview" class="font-finance text-[#15803D]">-</strong></span>
                 <span id="mpSafeMarginWrap" class="text-[#6E5849] hidden">Acuan +Buffer: <strong id="mpSafeMarginPreview" class="font-finance text-[#92400E]">-</strong></span>
               </div>
             </div>`
          : ''
      }

      <div>
        <label class="block font-bold text-[#3E2415] mb-1">Foto Produk (Otomatis Kompres ≤ 100 KB)</label>
        <div class="flex items-center gap-3 p-3 rounded-xl bg-[#FAF6F0] border border-[#E5DACB]">
          <img id="mpImagePreview" src="${escapeHtml(product?.image_url || productFallbackSvg(product?.name || 'KL'))}" class="w-14 h-14 rounded-xl object-cover border border-[#E5DACB]" />
          <div class="flex-1">
            <input id="mpImageInput" type="file" accept="image/png,image/jpeg,image/webp" class="w-full text-[11px]" />
            <p id="mpImageMeta" class="text-[10.5px] text-[#6E5849] mt-1">
              ${product?.image_size_kb ? `Tersimpan: ${product.image_size_kb} KB` : 'Format JPG/PNG/WEBP, otomatis resize maks 800×800 & kompres ≤ 100 KB via Canvas.'}
            </p>
          </div>
        </div>
      </div>

      <div class="flex items-center gap-6 pt-1">
        <label class="inline-flex items-center gap-2 font-semibold text-[#3E2415]">
          <input name="has_variants" type="checkbox" ${product ? (product.has_variants ? 'checked' : '') : 'checked'} class="accent-[#B87A3D]" /> Aktifkan Kustomisasi Varian
        </label>
        <label class="inline-flex items-center gap-2 font-semibold text-[#3E2415]">
          <input name="is_available" type="checkbox" ${product ? (product.is_available ? 'checked' : '') : 'checked'} class="accent-[#15803D]" /> Tersedia (Stok Ada)
        </label>
      </div>

      <div class="flex justify-end gap-2 pt-3 border-t border-[#E5DACB]">
        <button type="button" onclick="window.KlassiekApp.closeModal()" class="px-4 py-2 rounded-xl border border-[#E5DACB] font-semibold">Batal</button>
        <button id="mpSaveBtn" type="submit" class="px-5 py-2 rounded-xl bg-[#3E2415] hover:bg-[#2A170D] text-white font-semibold">Simpan Produk</button>
      </div>
    </form>
  `);

  const updateMargin = () => {
    const hppEl = document.getElementById('mpHppInput');
    const prEl = document.getElementById('mpPriceInput');
    const bufEl = document.getElementById('mpBufferInput');
    const mEl = document.getElementById('mpMarginPreview');
    const safeWrap = document.getElementById('mpSafeMarginWrap');
    const safeEl = document.getElementById('mpSafeMarginPreview');
    if (hppEl && prEl && mEl) {
      const p = getNumericValue(prEl, 0);
      const h = getNumericValue(hppEl, 0);
      const mg = p - h;
      const pct = p > 0 ? ((mg / p) * 100).toFixed(1) : '0.0';
      mEl.textContent = `${formatRupiah(mg)} (${pct}%)`;
      if (bufEl && safeWrap && safeEl) {
        const rawBuf = bufEl.value.trim();
        const effBuf = rawBuf === '' ? Number(store.settings?.default_hpp_buffer_pct || 0) : Math.max(0, Number(rawBuf) || 0);
        if (effBuf > 0) {
          const hBuf = h * (1 + effBuf / 100);
          const sMg = p - hBuf;
          const sPct = p > 0 ? ((sMg / p) * 100).toFixed(1) : '0.0';
          safeEl.textContent = `HPP ${formatRupiah(hBuf)} · Margin ${formatRupiah(sMg)} (${sPct}%)`;
          safeWrap.classList.remove('hidden');
        } else {
          safeWrap.classList.add('hidden');
        }
      }
    }
  };
  updateMargin();
  document.getElementById('mpPriceInput')?.addEventListener('input', updateMargin);
  document.getElementById('mpHppInput')?.addEventListener('input', updateMargin);
  document.getElementById('mpBufferInput')?.addEventListener('input', updateMargin);

  document.getElementById('mpImageInput')?.addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const meta = document.getElementById('mpImageMeta');
    if (meta) meta.textContent = 'Mengompresi gambar di browser...';
    try {
      const res = await compressProductImage(file);
      compressedFile = res.file;
      document.getElementById('mpImagePreview').src = res.dataUrl;
      if (meta) {
        meta.textContent = `Terkompresi: ${res.sizeKb} KB (${res.width}×${res.height}px, ${res.file.type})`;
        meta.className = 'text-[10.5px] font-bold text-[#15803D] mt-1';
      }
    } catch (err) {
      showToast(err.message, 'error');
    }
  });

  document.getElementById('masterProductForm')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const f = e.target;
    await withSubmitGuard(f, async () => {
      const fd = new FormData();
      fd.append('name', f.name.value.trim());
      fd.append('sku', f.sku.value.trim());
      fd.append('category_id', f.category_id.value);
      fd.append('price', String(getNumericValue(f.price, 0)));
      if (showHpp && f.hpp_price) fd.append('hpp_price', String(getNumericValue(f.hpp_price, 0)));
      if (showHpp && f.hpp_buffer_pct) fd.append('hpp_buffer_pct', f.hpp_buffer_pct.value.trim());
      fd.append('has_variants', f.has_variants.checked ? '1' : '0');
      fd.append('is_available', f.is_available.checked ? '1' : '0');
      if (compressedFile) fd.append('image', compressedFile);

      try {
        const url = product ? `/api/master/products/${product.id}` : '/api/master/products';
        const resp = await apiFetch(url, { method: 'POST', body: fd });
        closeModal();
        showToast(resp.message, 'success');
        onDone();
      } catch (err) {
        showToast(err.message, 'error');
      }
    });
  });
}

function openCategoryModal(item, onDone) {
  openModal(`
    <div class="px-6 py-4 bg-[#F3ECE1] border-b border-[#E5DACB] flex justify-between items-center">
      <h3 class="font-bold text-base text-[#3E2415]">${item ? 'Edit Kategori' : 'Tambah Kategori'}</h3>
      <button onclick="window.KlassiekApp.closeModal()"><i data-lucide="x" class="w-4 h-4"></i></button>
    </div>
    <form id="mCatForm" class="p-6 space-y-3 text-xs">
      <div><label class="block font-bold mb-1">Nama Kategori *</label><input name="name" required value="${escapeHtml(item?.name || '')}" class="w-full px-3 py-2 rounded-xl bg-[#FAF6F0] border border-[#E5DACB]" /></div>
      <div class="grid grid-cols-2 gap-3">
        <div><label class="block font-bold mb-1">Warna Label</label><input name="badge_color" type="color" value="${escapeHtml(item?.badge_color || '#B87A3D')}" class="w-full h-9 rounded-xl border border-[#E5DACB]" /></div>
        <div><label class="block font-bold mb-1">Urutan Tampil</label><input name="sort_order" type="text" inputmode="decimal" data-an="integer" value="${item?.sort_order ?? 1}" class="w-full px-3 py-2 rounded-xl bg-[#FAF6F0] border border-[#E5DACB]" /></div>
      </div>
      <div class="flex justify-end gap-2 pt-2"><button type="button" onclick="window.KlassiekApp.closeModal()" class="px-4 py-2 rounded-xl border border-[#E5DACB]">Batal</button><button type="submit" class="px-4 py-2 rounded-xl bg-[#3E2415] text-white font-semibold">Simpan</button></div>
    </form>`);
  document.getElementById('mCatForm')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const f = e.target;
    await withSubmitGuard(f, async () => {
      try {
        await apiFetch(item ? `/api/master/categories/${item.id}` : '/api/master/categories', {
          method: item ? 'PUT' : 'POST',
          body: JSON.stringify({ name: f.name.value.trim(), badge_color: f.badge_color.value, sort_order: getNumericValue(f.sort_order, 0) }),
        });
        closeModal();
        showToast('Kategori disimpan.', 'success');
        onDone();
      } catch (err) {
        showToast(err.message, 'error');
      }
    });
  });
}

function openAddonModal(item, onDone) {
  const showHpp = canSeeHpp();
  openModal(`
    <div class="px-6 py-4 bg-[#F3ECE1] border-b border-[#E5DACB] flex justify-between items-center">
      <h3 class="font-bold text-base text-[#3E2415]">${item ? 'Edit Varian & Add-On' : 'Tambah Varian & Add-On'}</h3>
      <button onclick="window.KlassiekApp.closeModal()"><i data-lucide="x" class="w-4 h-4"></i></button>
    </div>
    <form id="mAddonForm" class="p-6 space-y-3 text-xs">
      <div><label class="block font-bold mb-1">Nama Add-On *</label><input name="name" required value="${escapeHtml(item?.name || '')}" class="w-full px-3 py-2 rounded-xl bg-[#FAF6F0] border border-[#E5DACB]" /></div>
      <div class="grid ${showHpp ? 'grid-cols-1 sm:grid-cols-3' : 'grid-cols-1'} gap-3">
        ${showHpp ? `<div><label class="block font-bold mb-1">Harga HPP Dasar</label><input name="hpp_price" type="text" inputmode="decimal" data-an="currency" required value="${item?.hpp_price ?? 0}" class="w-full px-3 py-2 rounded-xl bg-[#FAF6F0] border border-[#E5DACB] font-finance" /></div>` : ''}
        ${showHpp ? `<div><label class="block font-bold mb-1">Buffer HPP (% Up)</label><input name="hpp_buffer_pct" type="number" step="0.1" min="0" max="100" value="${item?.hpp_buffer_pct ?? ''}" placeholder="Default (${store.settings?.default_hpp_buffer_pct ?? 0}%)" class="w-full px-3 py-2 rounded-xl bg-[#FAF6F0] border border-[#E5DACB] font-finance" /></div>` : ''}
        <div><label class="block font-bold mb-1">Harga Jual Tambahan</label><input name="sell_price" type="text" inputmode="decimal" data-an="currency" required value="${item?.sell_price ?? 0}" class="w-full px-3 py-2 rounded-xl bg-[#FAF6F0] border border-[#E5DACB] font-finance" /></div>
      </div>
      <label class="inline-flex items-center gap-2 font-semibold"><input name="is_active" type="checkbox" ${item ? (item.is_active ? 'checked' : '') : 'checked'} class="accent-[#B87A3D]" /> Aktif</label>
      <div class="flex justify-end gap-2 pt-2"><button type="button" onclick="window.KlassiekApp.closeModal()" class="px-4 py-2 rounded-xl border border-[#E5DACB]">Batal</button><button type="submit" class="px-4 py-2 rounded-xl bg-[#3E2415] text-white font-semibold">Simpan</button></div>
    </form>`);
  document.getElementById('mAddonForm')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const f = e.target;
    const payload = {
      name: f.name.value.trim(),
      sell_price: getNumericValue(f.sell_price, 0),
      is_active: f.is_active.checked,
    };
    if (showHpp && f.hpp_price) payload.hpp_price = getNumericValue(f.hpp_price, 0);
    if (showHpp && f.hpp_buffer_pct) {
      const rawBuf = f.hpp_buffer_pct.value.trim();
      payload.hpp_buffer_pct = rawBuf === '' ? null : Number(rawBuf);
    }
    await withSubmitGuard(f, async () => {
      try {
        await apiFetch(item ? `/api/master/addons/${item.id}` : '/api/master/addons', {
          method: item ? 'PUT' : 'POST',
          body: JSON.stringify(payload),
        });
        closeModal();
        showToast('Add-On disimpan.', 'success');
        onDone();
      } catch (err) {
        showToast(err.message, 'error');
      }
    });
  });
}

function openRawMaterialModal(item, onDone) {
  const isOwnerOrAdmin = ['owner', 'superadmin'].includes(store.user?.role);
  const canManageCost = canSeeHpp() || can('special.manage_recipes');
  openModal(`
    <div class="px-6 py-4 bg-[#F3ECE1] border-b border-[#E5DACB] flex justify-between items-center">
      <h3 class="font-bold text-base text-[#3E2415]">${item ? 'Edit Bahan Baku' : 'Tambah Bahan Baku'}</h3>
      <button onclick="window.KlassiekApp.closeModal()"><i data-lucide="x" class="w-4 h-4"></i></button>
    </div>
    <form id="mRawForm" class="p-6 space-y-3 text-xs">
      <div class="grid grid-cols-2 gap-3">
        <div><label class="block font-bold mb-1">Kode *</label><input name="code" required value="${escapeHtml(item?.code || 'BHN-' + Math.floor(100 + Math.random() * 899))}" class="w-full px-3 py-2 rounded-xl bg-[#FAF6F0] border border-[#E5DACB] font-finance" /></div>
        <div><label class="block font-bold mb-1">Satuan *</label><select name="unit" required class="w-full px-3 py-2 rounded-xl bg-[#FAF6F0] border border-[#E5DACB]">${renderUnitOptions(item?.unit || 'gram')}</select></div>
      </div>
      <div><label class="block font-bold mb-1">Nama Bahan Baku *</label><input name="name" required value="${escapeHtml(item?.name || '')}" class="w-full px-3 py-2 rounded-xl bg-[#FAF6F0] border border-[#E5DACB]" /></div>
      <div class="grid ${!item && isOwnerOrAdmin ? 'grid-cols-2' : 'grid-cols-1'} gap-3">
        ${!item && isOwnerOrAdmin ? `<div><label class="block font-bold mb-1">Stok Awal</label><input name="current_stock" type="text" inputmode="decimal" data-an="qty" value="0" class="w-full px-2.5 py-2 rounded-xl bg-[#FAF6F0] border border-[#E5DACB] font-finance" /></div>` : ''}
        <div><label class="block font-bold mb-1">Batas Min Stok *</label><input name="min_stock" type="text" inputmode="decimal" data-an="qty" required value="${item?.min_stock ?? 0}" class="w-full px-2.5 py-2 rounded-xl bg-[#FAF6F0] border border-[#E5DACB] font-finance" /></div>
      </div>
      ${
        canManageCost
          ? `<div class="p-3 rounded-xl bg-[#F3ECE1] border border-[#E5DACB] space-y-2">
               <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
                 <div>
                   <label class="block font-bold text-[#3E2415] mb-1">Harga Standar HPP / Satuan *</label>
                   <input name="standard_cost" type="number" step="any" min="0" required value="${item?.standard_cost ?? item?.last_buy_price ?? 0}" class="w-full px-2.5 py-2 rounded-xl bg-white border border-[#E5DACB] font-finance font-bold" />
                   <p class="text-[10px] text-[#6E5849] mt-0.5">Dipakai untuk kalkulasi HPP Resep.</p>
                 </div>
                 <div>
                   <label class="block font-bold text-[#6E5849] mb-1">Harga Beli Aktual (Stock In)</label>
                   <input name="last_buy_price" type="number" step="any" min="0" value="${item?.last_buy_price ?? 0}" class="w-full px-2.5 py-2 rounded-xl bg-white border border-[#E5DACB] font-finance" />
                   <p class="text-[10px] text-[#6E5849] mt-0.5">Otomatis ter-update dari nota Stock In.</p>
                 </div>
               </div>
             </div>`
          : ''
      }
      <div class="flex justify-end gap-2 pt-2"><button type="button" onclick="window.KlassiekApp.closeModal()" class="px-4 py-2 rounded-xl border border-[#E5DACB]">Batal</button><button type="submit" class="px-4 py-2 rounded-xl bg-[#3E2415] text-white font-semibold">Simpan</button></div>
    </form>`);
  document.getElementById('mRawForm')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const f = e.target;
    const payload = {
      code: f.code.value.trim(),
      name: f.name.value.trim(),
      unit: f.unit.value.trim(),
      min_stock: getNumericValue(f.min_stock, 0),
    };
    if (canManageCost && f.standard_cost) payload.standard_cost = Number(f.standard_cost.value) || 0;
    if (canManageCost && f.last_buy_price) payload.last_buy_price = Number(f.last_buy_price.value) || 0;
    if (!item && isOwnerOrAdmin && f.current_stock) payload.current_stock = getNumericValue(f.current_stock, 0);
    await withSubmitGuard(f, async () => {
      try {
        await apiFetch(item ? `/api/master/raw-materials/${item.id}` : '/api/master/raw-materials', {
          method: item ? 'PUT' : 'POST',
          body: JSON.stringify(payload),
        });
        closeModal();
        showToast('Bahan baku disimpan.', 'success');
        onDone();
      } catch (err) {
        showToast(err.message, 'error');
      }
    });
  });
}

function openPromoModal(item, onDone) {
  openModal(`
    <div class="px-6 py-4 bg-[#F3ECE1] border-b border-[#E5DACB] flex justify-between items-center">
      <h3 class="font-bold text-base text-[#3E2415]">${item ? 'Edit Promo' : 'Tambah Promo'}</h3>
      <button onclick="window.KlassiekApp.closeModal()"><i data-lucide="x" class="w-4 h-4"></i></button>
    </div>
    <form id="mPromoForm" class="p-6 space-y-3 text-xs">
      <div class="grid grid-cols-2 gap-3">
        <div><label class="block font-bold mb-1">Kode Promo *</label><input name="code" required value="${escapeHtml(item?.code || '')}" class="w-full px-3 py-2 rounded-xl bg-[#FAF6F0] border border-[#E5DACB] uppercase font-finance" /></div>
        <div><label class="block font-bold mb-1">Nama Promo *</label><input name="name" required value="${escapeHtml(item?.name || '')}" class="w-full px-3 py-2 rounded-xl bg-[#FAF6F0] border border-[#E5DACB]" /></div>
      </div>
      <div class="grid grid-cols-3 gap-2">
        <div><label class="block font-bold mb-1">Tipe</label><select name="discount_type" class="w-full px-2.5 py-2 rounded-xl bg-[#FAF6F0] border border-[#E5DACB]"><option value="percentage" ${item?.discount_type === 'percentage' ? 'selected' : ''}>Persentase (%)</option><option value="fixed" ${item?.discount_type === 'fixed' ? 'selected' : ''}>Nominal (Rp)</option></select></div>
        <div><label class="block font-bold mb-1">Nilai *</label><input name="discount_value" type="text" inputmode="decimal" data-an="decimal" required value="${item?.discount_value ?? 10}" class="w-full px-2.5 py-2 rounded-xl bg-[#FAF6F0] border border-[#E5DACB] font-finance" /></div>
        <div><label class="block font-bold mb-1">Min Belanja</label><input name="min_purchase" type="text" inputmode="decimal" data-an="currency" value="${item?.min_purchase ?? 0}" class="w-full px-2.5 py-2 rounded-xl bg-[#FAF6F0] border border-[#E5DACB] font-finance" /></div>
      </div>
      <div class="grid grid-cols-2 gap-3">
        <div><label class="block font-bold mb-1">Berlaku Dari</label><input name="valid_from" type="date" value="${item?.valid_from || ''}" class="w-full px-3 py-2 rounded-xl bg-[#FAF6F0] border border-[#E5DACB]" /></div>
        <div><label class="block font-bold mb-1">Berlaku Sampai</label><input name="valid_until" type="date" value="${item?.valid_until || ''}" class="w-full px-3 py-2 rounded-xl bg-[#FAF6F0] border border-[#E5DACB]" /></div>
      </div>
      <label class="inline-flex items-center gap-2 font-semibold"><input name="is_active" type="checkbox" ${item ? (item.is_active ? 'checked' : '') : 'checked'} class="accent-[#B87A3D]" /> Aktif</label>
      <div class="flex justify-end gap-2 pt-2"><button type="button" onclick="window.KlassiekApp.closeModal()" class="px-4 py-2 rounded-xl border border-[#E5DACB]">Batal</button><button type="submit" class="px-4 py-2 rounded-xl bg-[#3E2415] text-white font-semibold">Simpan</button></div>
    </form>`);
  document.getElementById('mPromoForm')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const f = e.target;
    await withSubmitGuard(f, async () => {
      try {
        await apiFetch(item ? `/api/master/promos/${item.id}` : '/api/master/promos', {
          method: item ? 'PUT' : 'POST',
          body: JSON.stringify({
            code: f.code.value.trim().toUpperCase(),
            name: f.name.value.trim(),
            discount_type: f.discount_type.value,
            discount_value: getNumericValue(f.discount_value, 0),
            min_purchase: getNumericValue(f.min_purchase, 0),
            valid_from: f.valid_from.value || null,
            valid_until: f.valid_until.value || null,
            is_active: f.is_active.checked,
          }),
        });
        closeModal();
        showToast('Promo disimpan.', 'success');
        onDone();
      } catch (err) {
        showToast(err.message, 'error');
      }
    });
  });
}

function openSupplierModal(item, onDone) {
  openModal(`
    <div class="px-6 py-4 bg-[#F3ECE1] border-b border-[#E5DACB] flex justify-between items-center">
      <h3 class="font-bold text-base text-[#3E2415]">${item ? 'Edit Supplier' : 'Tambah Supplier'}</h3>
      <button onclick="window.KlassiekApp.closeModal()"><i data-lucide="x" class="w-4 h-4"></i></button>
    </div>
    <form id="mSupForm" class="p-6 space-y-3 text-xs">
      <div><label class="block font-bold mb-1">Nama Supplier *</label><input name="name" required value="${escapeHtml(item?.name || '')}" class="w-full px-3 py-2 rounded-xl bg-[#FAF6F0] border border-[#E5DACB]" /></div>
      <div class="grid grid-cols-2 gap-3">
        <div><label class="block font-bold mb-1">Telepon</label><input name="phone" value="${escapeHtml(item?.phone || '')}" class="w-full px-3 py-2 rounded-xl bg-[#FAF6F0] border border-[#E5DACB]" /></div>
        <div><label class="block font-bold mb-1">Kategori Pasokan</label><input name="supply_category" value="${escapeHtml(item?.supply_category || '')}" class="w-full px-3 py-2 rounded-xl bg-[#FAF6F0] border border-[#E5DACB]" /></div>
      </div>
      <div><label class="block font-bold mb-1">Alamat</label><textarea name="address" rows="2" class="w-full px-3 py-2 rounded-xl bg-[#FAF6F0] border border-[#E5DACB]">${escapeHtml(item?.address || '')}</textarea></div>
      <div class="flex justify-end gap-2 pt-2"><button type="button" onclick="window.KlassiekApp.closeModal()" class="px-4 py-2 rounded-xl border border-[#E5DACB]">Batal</button><button type="submit" class="px-4 py-2 rounded-xl bg-[#3E2415] text-white font-semibold">Simpan</button></div>
    </form>`);
  document.getElementById('mSupForm')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const f = e.target;
    await withSubmitGuard(f, async () => {
      try {
        await apiFetch(item ? `/api/master/suppliers/${item.id}` : '/api/master/suppliers', {
          method: item ? 'PUT' : 'POST',
          body: JSON.stringify({
            name: f.name.value.trim(),
            phone: f.phone.value.trim() || null,
            supply_category: f.supply_category.value.trim() || null,
            address: f.address.value.trim() || null,
          }),
        });
        closeModal();
        showToast('Supplier disimpan.', 'success');
        onDone();
      } catch (err) {
        showToast(err.message, 'error');
      }
    });
  });
}

function openPaymentMethodModal(item, accounts, onDone) {
  openModal(`
    <div class="px-6 py-4 bg-[#F3ECE1] border-b border-[#E5DACB] flex justify-between items-center">
      <h3 class="font-bold text-base text-[#3E2415]">${item ? 'Edit Metode Bayar' : 'Tambah Metode Bayar'}</h3>
      <button onclick="window.KlassiekApp.closeModal()"><i data-lucide="x" class="w-4 h-4"></i></button>
    </div>
    <form id="mPmForm" class="p-6 space-y-3 text-xs">
      <div><label class="block font-bold mb-1">Nama Metode Bayar *</label><input name="name" required value="${escapeHtml(item?.name || '')}" class="w-full px-3 py-2 rounded-xl bg-[#FAF6F0] border border-[#E5DACB]" /></div>
      <div><label class="block font-bold mb-1">Aliran Dana</label><select name="cash_flow_type" class="w-full px-3 py-2 rounded-xl bg-[#FAF6F0] border border-[#E5DACB]"><option value="cash_drawer" ${item?.cash_flow_type === 'cash_drawer' ? 'selected' : ''}>Tunai — Masuk Laci Kasir</option><option value="non_cash" ${item?.cash_flow_type === 'non_cash' ? 'selected' : ''}>Non-Tunai — Langsung ke Owner</option></select></div>
      <label class="inline-flex items-center gap-2 font-semibold"><input name="is_active" type="checkbox" ${item ? (item.is_active ? 'checked' : '') : 'checked'} class="accent-[#B87A3D]" /> Aktif</label>
      <div class="flex justify-end gap-2 pt-2"><button type="button" onclick="window.KlassiekApp.closeModal()" class="px-4 py-2 rounded-xl border border-[#E5DACB]">Batal</button><button type="submit" class="px-4 py-2 rounded-xl bg-[#3E2415] text-white font-semibold">Simpan</button></div>
    </form>`);
  document.getElementById('mPmForm')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const f = e.target;
    await withSubmitGuard(f, async () => {
      try {
        await apiFetch(item ? `/api/master/payment-methods/${item.id}` : '/api/master/payment-methods', {
          method: item ? 'PUT' : 'POST',
          body: JSON.stringify({
            name: f.name.value.trim(),
            cash_flow_type: f.cash_flow_type.value,
            is_active: f.is_active.checked,
          }),
        });
        closeModal();
        showToast('Metode bayar disimpan.', 'success');
        onDone();
      } catch (err) {
        showToast(err.message, 'error');
      }
    });
  });
}

// ================= RECIPE (BOM) MODAL =================
function normalizeRecipeUnit(unit) {
  const u = String(unit || '').trim().toLowerCase();
  if (['g', 'gr', 'grm', 'gram', 'grams'].includes(u)) return 'gram';
  if (['kg', 'kgs', 'kilo', 'kilogram', 'kilograms'].includes(u)) return 'kg';
  if (['ml', 'cc', 'milliliter', 'milliliters'].includes(u)) return 'ml';
  if (['l', 'lt', 'ltr', 'liter', 'liters', 'litre', 'litres'].includes(u)) return 'liter';
  return u;
}

function getCompatibleRecipeUnits(stockUnit) {
  const norm = normalizeRecipeUnit(stockUnit);
  if (norm === 'kg' || norm === 'gram') return ['gram', 'kg'];
  if (norm === 'liter' || norm === 'ml') return ['ml', 'liter'];
  return [stockUnit];
}

function convertRecipeQty(qty, fromUnit, toUnit) {
  const from = normalizeRecipeUnit(fromUnit);
  const to = normalizeRecipeUnit(toUnit);
  if (from === to) return qty;
  if (from === 'gram' && to === 'kg') return qty / 1000;
  if (from === 'kg' && to === 'gram') return qty * 1000;
  if (from === 'ml' && to === 'liter') return qty / 1000;
  if (from === 'liter' && to === 'ml') return qty * 1000;
  return qty;
}

async function openRecipeModal(ownerType, item, onDone) {
  const endpoint = ownerType === 'product'
    ? `/api/master/products/${item.id}/recipe`
    : `/api/master/addons/${item.id}/recipe`;
  const ownerLabel = ownerType === 'product' ? 'Produk' : 'Add-On';

  let recipeData;
  let materials;
  try {
    const [rResp, mResp] = await Promise.all([
      apiFetch(endpoint),
      apiFetch('/api/master/raw-materials'),
    ]);
    recipeData = rResp.recipe;
    materials = mResp.raw_materials || [];
  } catch (err) {
    showToast(err.message || 'Gagal memuat data resep.', 'error');
    return;
  }

  const sellPrice = Number(recipeData?.sell_price ?? (ownerType === 'product' ? item.price : item.sell_price) ?? 0);
  const defaultBufferPct = Number(recipeData?.default_hpp_buffer_pct ?? store.settings?.default_hpp_buffer_pct ?? 0);
  let customBufferPct = recipeData?.hpp_buffer_pct !== null && recipeData?.hpp_buffer_pct !== undefined
    ? String(recipeData.hpp_buffer_pct)
    : '';

  const matMap = new Map(materials.map((m) => [String(m.id), { ...m }]));

  const rows = (recipeData?.items || []).map((r) => {
    const mat = matMap.get(String(r.raw_material_id));
    const stdCost = r.standard_cost !== undefined ? Number(r.standard_cost) : Number(mat?.standard_cost ?? mat?.last_buy_price ?? 0);
    return {
      raw_material_id: String(r.raw_material_id),
      qty: String(r.qty),
      unit: r.unit,
      variant_temperature: r.variant_temperature || 'all',
      standard_cost: String(stdCost),
    };
  });

  const fmtUnitPrice = (val) => {
    const num = Number(val) || 0;
    const hasFrac = num < 100 && Math.abs(num - Math.round(num)) > 0.001;
    return `Rp ${num.toLocaleString('id-ID', { minimumFractionDigits: hasFrac ? 2 : 0, maximumFractionDigits: 2 })}`;
  };

  openModal(
    `
    <div class="px-6 py-4 bg-[#F3ECE1] border-b border-[#E5DACB] flex justify-between items-center">
      <div>
        <h3 class="font-bold text-base text-[#3E2415] flex items-center gap-2">
          <i data-lucide="flask-conical" class="w-4 h-4 text-[#B87A3D]"></i>
          Atur Resep & HPP ${ownerLabel} — ${escapeHtml(item.name)}
        </h3>
        <p class="text-[11px] text-[#6E5849] mt-0.5">
          Harga Jual: <strong class="font-finance text-[#3E2415]">${formatRupiah(sellPrice)}</strong> ·
          HPP Dasar Saat Ini: <strong class="font-finance text-[#3E2415]">${formatRupiah(recipeData?.current_hpp_price || 0)}</strong>
        </p>
      </div>
      <button onclick="window.KlassiekApp.closeModal()" class="p-1.5 rounded-xl hover:bg-white/60"><i data-lucide="x" class="w-4 h-4"></i></button>
    </div>

    <form id="mRecipeForm" class="p-4 sm:p-6 space-y-4 text-xs overflow-y-auto flex-1">
      <!-- Buffer Pengaman HPP Bar -->
      <div class="p-3 rounded-2xl bg-[#FEF9EC] border border-[#F3D79B] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div class="space-y-0.5">
          <p class="font-bold text-[#92400E] flex items-center gap-1.5">
            <i data-lucide="shield-check" class="w-3.5 h-3.5"></i>
            Buffer Pengaman HPP (% Up)
          </p>
          <p class="text-[10.5px] text-[#6E5849]">
            Untuk acuan harga jual & margin aman. <strong>Laba Rugi & POS tetap mencatat HPP Dasar</strong>.
          </p>
        </div>
        <div class="flex items-center gap-2 shrink-0">
          <input id="recipeBufferInput" type="number" step="0.1" min="0" max="100" value="${escapeHtml(customBufferPct)}" placeholder="Default (${defaultBufferPct}%)" class="w-32 px-2.5 py-1.5 rounded-xl bg-white border border-[#E5DACB] font-finance font-bold text-right text-xs text-[#3E2415] outline-none focus:border-[#B87A3D]" />
          <span id="recipeBufferBadge" class="px-2 py-1 rounded-lg bg-[#FEF3C7] text-[#92400E] font-finance font-bold text-[11px] whitespace-nowrap">Aktif: 0%</span>
        </div>
      </div>

      <!-- Real-time HPP & Margin Preview -->
      <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <div class="p-3.5 rounded-2xl bg-[#FAF6F0] border border-[#E5DACB] space-y-1.5">
          <p class="text-[10.5px] font-bold text-[#6E5849] uppercase tracking-wider">Varian Hot / Default</p>
          <div class="flex items-baseline justify-between">
            <div>
              <span class="text-[10px] text-[#6E5849] block">HPP Dasar (Laba Rugi)</span>
              <span id="recipeHppHot" class="font-finance font-bold text-lg text-[#3E2415]">Rp 0</span>
            </div>
            <span id="recipeMarginHot" class="font-finance font-bold text-[11px] text-[#15803D]">Margin Rp 0 (0%)</span>
          </div>
          <div id="recipeBufHotRow" class="pt-1.5 border-t border-[#E5DACB]/70 flex items-baseline justify-between text-[11px]">
            <span class="text-[#92400E] font-semibold">HPP Pengaman (<span data-buf-pct-lbl>0%</span>): <strong id="recipeHppBufHot" class="font-finance">Rp 0</strong></span>
            <span id="recipeSafeMarginHot" class="font-finance font-bold text-[#92400E]">Aman Rp 0</span>
          </div>
          <div id="recipeActualHotRow" class="text-[10.5px] text-[#6E5849] flex justify-between">
            <span>Estimasi Aktual (Stock In):</span>
            <strong id="recipeActualHot" class="font-finance">Rp 0</strong>
          </div>
        </div>

        <div class="p-3.5 rounded-2xl bg-[#FAF6F0] border border-[#E5DACB] space-y-1.5">
          <p class="text-[10.5px] font-bold text-[#6E5849] uppercase tracking-wider">Varian Ice</p>
          <div class="flex items-baseline justify-between">
            <div>
              <span class="text-[10px] text-[#6E5849] block">HPP Dasar (Laba Rugi)</span>
              <span id="recipeHppIce" class="font-finance font-bold text-lg text-[#3E2415]">Rp 0</span>
            </div>
            <span id="recipeMarginIce" class="font-finance font-bold text-[11px] text-[#15803D]">Margin Rp 0 (0%)</span>
          </div>
          <div id="recipeBufIceRow" class="pt-1.5 border-t border-[#E5DACB]/70 flex items-baseline justify-between text-[11px]">
            <span class="text-[#92400E] font-semibold">HPP Pengaman (<span data-buf-pct-lbl>0%</span>): <strong id="recipeHppBufIce" class="font-finance">Rp 0</strong></span>
            <span id="recipeSafeMarginIce" class="font-finance font-bold text-[#92400E]">Aman Rp 0</span>
          </div>
          <div id="recipeActualIceRow" class="text-[10.5px] text-[#6E5849] flex justify-between">
            <span>Estimasi Aktual (Stock In):</span>
            <strong id="recipeActualIce" class="font-finance">Rp 0</strong>
          </div>
        </div>
      </div>

      <div class="flex items-center justify-between">
        <div>
          <p class="font-bold text-[#3E2415]">Komposisi Bahan Baku & Harga Standar HPP</p>
          <p class="text-[10.5px] text-[#6E5849]">Ubah Harga Standar langsung di sini (tersimpan terpusat untuk semua resep berbahan sama).</p>
        </div>
        <button type="button" id="recipeAddRowBtn" class="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl bg-[#F3ECE1] hover:bg-[#E5DACB] text-[#3E2415] font-semibold shrink-0">
          <i data-lucide="plus" class="w-3.5 h-3.5 text-[#B87A3D]"></i> Tambah Bahan
        </button>
      </div>

      <div id="recipeRowsContainer" class="space-y-2.5 max-h-[320px] overflow-y-auto pr-1"></div>

      <div id="recipeEmptyHint" class="hidden p-4 rounded-xl bg-[#FAF6F0] border border-dashed border-[#E5DACB] text-center text-[#6E5849]">
        Belum ada bahan baku di resep ini. Jika disimpan kosong, ${ownerLabel.toLowerCase()} akan memakai <strong>HPP manual</strong> dan <strong>tidak memotong stok otomatis</strong> saat transaksi POS.
      </div>

      <p class="text-[11px] text-[#6E5849] leading-relaxed">
        Konversi satuan otomatis didukung untuk <code class="font-finance">kg ↔ gram</code> dan <code class="font-finance">liter ↔ ml</code>.
        Pembelian Stock In baru hanya memperbarui <em>info pembanding</em> dan <strong>tidak menimpa</strong> Harga Standar HPP secara otomatis.
      </p>

      <div class="flex justify-end gap-2 pt-3 border-t border-[#E5DACB]">
        <button type="button" onclick="window.KlassiekApp.closeModal()" class="px-4 py-2 rounded-xl border border-[#E5DACB] font-semibold text-[#6E5849]">Batal</button>
        <button type="submit" class="px-4 py-2 rounded-xl bg-[#3E2415] hover:bg-[#2A170D] text-white font-semibold">Simpan Resep & Sinkronkan HPP</button>
      </div>
    </form>
  `,
    'max-w-4xl'
  );

  const rowsContainer = document.getElementById('recipeRowsContainer');
  const emptyHint = document.getElementById('recipeEmptyHint');
  const bufferInput = document.getElementById('recipeBufferInput');

  const getEffectiveBufferPct = () => {
    const raw = (bufferInput?.value ?? customBufferPct).trim();
    if (raw === '') return defaultBufferPct;
    return Math.min(100, Math.max(0, Number(raw) || 0));
  };

  function updateSummary() {
    const hasRows = rows.length > 0;
    emptyHint?.classList.toggle('hidden', hasRows);

    const effBuf = getEffectiveBufferPct();
    const bufBadge = document.getElementById('recipeBufferBadge');
    if (bufBadge) {
      const isGlobal = (bufferInput?.value ?? '').trim() === '';
      bufBadge.textContent = isGlobal ? `Global: +${effBuf}%` : `Khusus: +${effBuf}%`;
    }
    document.querySelectorAll('[data-buf-pct-lbl]').forEach((el) => {
      el.textContent = `+${effBuf}%`;
    });

    let hotTotal = 0;
    let iceTotal = 0;
    let hotActual = 0;
    let iceActual = 0;

    rows.forEach((row, idx) => {
      const mat = matMap.get(String(row.raw_material_id));
      const qtyNum = Math.max(0, Number(row.qty) || 0);
      const stdPrice = Math.max(0, Number(row.standard_cost) || 0);
      let estCost = 0;
      let actCost = 0;
      if (mat && qtyNum > 0) {
        const qtyStock = convertRecipeQty(qtyNum, row.unit, mat.unit);
        estCost = qtyStock * stdPrice;
        actCost = qtyStock * Number(mat.last_buy_price || 0);
      }

      const costEl = rowsContainer?.querySelector(`[data-row-cost="${idx}"]`);
      if (costEl) costEl.textContent = formatRupiah(estCost);

      if (row.variant_temperature === 'all' || row.variant_temperature === 'hot') {
        hotTotal += estCost;
        hotActual += actCost;
      }
      if (row.variant_temperature === 'all' || row.variant_temperature === 'ice') {
        iceTotal += estCost;
        iceActual += actCost;
      }
    });

    const hotDisplay = hasRows ? hotTotal : Number(recipeData?.current_hpp_price || 0);
    const iceDisplay = hasRows ? iceTotal : Number(recipeData?.current_hpp_price || 0);
    const hotBuffered = hotDisplay * (1 + effBuf / 100);
    const iceBuffered = iceDisplay * (1 + effBuf / 100);

    const hotMargin = sellPrice - hotDisplay;
    const iceMargin = sellPrice - iceDisplay;
    const hotPct = sellPrice > 0 ? ((hotMargin / sellPrice) * 100).toFixed(1) : '0.0';
    const icePct = sellPrice > 0 ? ((iceMargin / sellPrice) * 100).toFixed(1) : '0.0';

    const hotSafeMargin = sellPrice - hotBuffered;
    const iceSafeMargin = sellPrice - iceBuffered;
    const hotSafePct = sellPrice > 0 ? ((hotSafeMargin / sellPrice) * 100).toFixed(1) : '0.0';
    const iceSafePct = sellPrice > 0 ? ((iceSafeMargin / sellPrice) * 100).toFixed(1) : '0.0';

    const hppHotEl = document.getElementById('recipeHppHot');
    const hppIceEl = document.getElementById('recipeHppIce');
    const mHotEl = document.getElementById('recipeMarginHot');
    const mIceEl = document.getElementById('recipeMarginIce');
    if (hppHotEl) hppHotEl.textContent = formatRupiah(hotDisplay);
    if (hppIceEl) hppIceEl.textContent = formatRupiah(iceDisplay);
    if (mHotEl) {
      mHotEl.textContent = `Margin ${formatRupiah(hotMargin)} (${hotPct}%)`;
      mHotEl.className = `font-finance font-bold text-[11px] ${hotMargin >= 0 ? 'text-[#15803D]' : 'text-[#B91C1C]'}`;
    }
    if (mIceEl) {
      mIceEl.textContent = `Margin ${formatRupiah(iceMargin)} (${icePct}%)`;
      mIceEl.className = `font-finance font-bold text-[11px] ${iceMargin >= 0 ? 'text-[#15803D]' : 'text-[#B91C1C]'}`;
    }

    const bufHotEl = document.getElementById('recipeHppBufHot');
    const bufIceEl = document.getElementById('recipeHppBufIce');
    const sHotEl = document.getElementById('recipeSafeMarginHot');
    const sIceEl = document.getElementById('recipeSafeMarginIce');
    if (bufHotEl) bufHotEl.textContent = formatRupiah(hotBuffered);
    if (bufIceEl) bufIceEl.textContent = formatRupiah(iceBuffered);
    if (sHotEl) {
      sHotEl.textContent = `Aman ${formatRupiah(hotSafeMargin)} (${hotSafePct}%)`;
      sHotEl.className = `font-finance font-bold ${hotSafeMargin >= 0 ? 'text-[#92400E]' : 'text-[#B91C1C]'}`;
    }
    if (sIceEl) {
      sIceEl.textContent = `Aman ${formatRupiah(iceSafeMargin)} (${iceSafePct}%)`;
      sIceEl.className = `font-finance font-bold ${iceSafeMargin >= 0 ? 'text-[#92400E]' : 'text-[#B91C1C]'}`;
    }

    const actHotEl = document.getElementById('recipeActualHot');
    const actIceEl = document.getElementById('recipeActualIce');
    if (actHotEl) {
      actHotEl.textContent = hasRows ? formatRupiah(hotActual) : '-';
      actHotEl.className = `font-finance ${hasRows && hotActual > hotBuffered + 0.01 ? 'text-[#B91C1C]' : hasRows && hotActual > hotDisplay + 0.01 ? 'text-[#B45309]' : 'text-[#3E2415]'}`;
    }
    if (actIceEl) {
      actIceEl.textContent = hasRows ? formatRupiah(iceActual) : '-';
      actIceEl.className = `font-finance ${hasRows && iceActual > iceBuffered + 0.01 ? 'text-[#B91C1C]' : hasRows && iceActual > iceDisplay + 0.01 ? 'text-[#B45309]' : 'text-[#3E2415]'}`;
    }
  }

  function renderRows() {
    if (!rowsContainer) return;
    if (rows.length === 0) {
      rowsContainer.innerHTML = '';
      updateSummary();
      return;
    }

    rowsContainer.innerHTML = rows
      .map((row, idx) => {
        const selectedMat = matMap.get(String(row.raw_material_id)) || materials[0];
        const compatUnits = selectedMat ? getCompatibleRecipeUnits(selectedMat.unit) : [row.unit];
        if (!compatUnits.includes(row.unit) && compatUnits.length > 0) {
          row.unit = compatUnits[0];
        }
        const stdVal = Number(row.standard_cost) || 0;
        const lastBuy = Number(selectedMat?.last_buy_price || 0);
        const isActualHigher = lastBuy > stdVal + 0.0001;
        const isActualDiff = Math.abs(lastBuy - stdVal) > 0.0001 && lastBuy > 0;
        const diffPct = stdVal > 0 && isActualHigher ? (((lastBuy - stdVal) / stdVal) * 100).toFixed(1) : null;

        return `
          <div class="p-3 rounded-xl bg-[#FAF6F0] border border-[#E5DACB] space-y-2" data-row-idx="${idx}">
            <div class="grid grid-cols-12 gap-2 items-center">
              <div class="col-span-12 sm:col-span-4">
                <label class="block text-[10px] font-bold text-[#6E5849] mb-0.5 sm:hidden">Bahan Baku</label>
                <select data-field="raw_material_id" data-idx="${idx}" class="w-full px-2.5 py-2 rounded-lg bg-white border border-[#E5DACB] text-xs font-semibold text-[#3E2415] outline-none">
                  ${materials
                    .map(
                      (m) =>
                        `<option value="${m.id}" ${String(m.id) === String(row.raw_material_id) ? 'selected' : ''}>${escapeHtml(m.name)} (${escapeHtml(m.unit)})</option>`
                    )
                    .join('')}
                </select>
              </div>
              <div class="col-span-4 sm:col-span-2">
                <label class="block text-[10px] font-bold text-[#6E5849] mb-0.5 sm:hidden">Qty</label>
                <input data-field="qty" data-idx="${idx}" type="number" step="0.001" min="0.001" required value="${escapeHtml(row.qty)}" placeholder="Qty" class="w-full px-2.5 py-2 rounded-lg bg-white border border-[#E5DACB] font-finance text-xs text-right outline-none" />
              </div>
              <div class="col-span-4 sm:col-span-2">
                <label class="block text-[10px] font-bold text-[#6E5849] mb-0.5 sm:hidden">Satuan</label>
                <select data-field="unit" data-idx="${idx}" class="w-full px-2 py-2 rounded-lg bg-white border border-[#E5DACB] text-xs font-semibold text-[#3E2415] outline-none">
                  ${compatUnits.map((u) => `<option value="${escapeHtml(u)}" ${row.unit === u ? 'selected' : ''}>${escapeHtml(u)}</option>`).join('')}
                </select>
              </div>
              <div class="col-span-4 sm:col-span-2">
                <label class="block text-[10px] font-bold text-[#6E5849] mb-0.5 sm:hidden">Varian</label>
                <select data-field="variant_temperature" data-idx="${idx}" class="w-full px-2 py-2 rounded-lg bg-white border border-[#E5DACB] text-xs font-semibold text-[#3E2415] outline-none">
                  <option value="all" ${row.variant_temperature === 'all' ? 'selected' : ''}>Semua</option>
                  <option value="hot" ${row.variant_temperature === 'hot' ? 'selected' : ''}>Hot saja</option>
                  <option value="ice" ${row.variant_temperature === 'ice' ? 'selected' : ''}>Ice saja</option>
                </select>
              </div>
              <div class="col-span-10 sm:col-span-1 text-right">
                <span data-row-cost="${idx}" class="font-finance font-bold text-[11px] text-[#3E2415] whitespace-nowrap">Rp 0</span>
              </div>
              <div class="col-span-2 sm:col-span-1 text-right">
                <button type="button" data-remove-idx="${idx}" class="p-1.5 rounded-lg text-[#B91C1C] hover:bg-[#FEE2E2]" title="Hapus Bahan">
                  <i data-lucide="trash-2" class="w-3.5 h-3.5"></i>
                </button>
              </div>
            </div>

            <div class="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-[#E5DACB]/60 text-[11px]">
              <div class="flex items-center gap-2">
                <label class="text-[#6E5849] font-semibold whitespace-nowrap">Harga Standar / ${escapeHtml(selectedMat?.unit || '-')}:</label>
                <input data-field="standard_cost" data-idx="${idx}" type="number" step="any" min="0" required value="${escapeHtml(row.standard_cost)}" class="w-28 px-2 py-1 rounded-lg bg-white border border-[#E5DACB] font-finance font-bold text-right text-xs text-[#3E2415] outline-none focus:border-[#B87A3D]" />
              </div>
              <div class="flex items-center gap-2 flex-wrap">
                <span class="text-[#6E5849]">
                  Stock In terakhir: <strong class="font-finance ${isActualHigher ? 'text-[#B45309]' : 'text-[#3E2415]'}">${fmtUnitPrice(lastBuy)} / ${escapeHtml(selectedMat?.unit || '-')}</strong>
                </span>
                ${
                  isActualHigher
                    ? `<span class="px-1.5 py-0.5 rounded bg-[#FEF3C7] text-[#B45309] text-[10px] font-bold">⚠ ${diffPct ? `+${diffPct}%` : 'Lebih tinggi'}</span>`
                    : ''
                }
                ${
                  isActualDiff
                    ? `<button type="button" data-adopt-idx="${idx}" class="px-2 py-0.5 rounded-md bg-[#F3ECE1] hover:bg-[#B87A3D] hover:text-white text-[#3E2415] font-semibold text-[10.5px] transition-colors">Pakai Harga Beli</button>`
                    : ''
                }
              </div>
            </div>
          </div>
        `;
      })
      .join('');

    refreshIcons();
    updateSummary();
  }

  bufferInput?.addEventListener('input', () => {
    customBufferPct = bufferInput.value;
    updateSummary();
  });

  document.getElementById('recipeAddRowBtn')?.addEventListener('click', () => {
    if (materials.length === 0) {
      showToast('Tambahkan data Bahan Baku terlebih dahulu.', 'warning');
      return;
    }
    const firstMat = materials[0];
    const compat = getCompatibleRecipeUnits(firstMat.unit);
    rows.push({
      raw_material_id: String(firstMat.id),
      qty: '1',
      unit: compat[0],
      variant_temperature: 'all',
      standard_cost: String(Number(firstMat.standard_cost ?? firstMat.last_buy_price ?? 0)),
    });
    renderRows();
  });

  rowsContainer?.addEventListener('change', (e) => {
    const el = e.target;
    const idx = el.dataset.idx;
    const field = el.dataset.field;
    if (idx === undefined || !field || !rows[idx]) return;

    rows[idx][field] = el.value;
    if (field === 'raw_material_id') {
      const mat = matMap.get(String(el.value));
      if (mat) {
        rows[idx].unit = getCompatibleRecipeUnits(mat.unit)[0];
        rows[idx].standard_cost = String(Number(mat.standard_cost ?? mat.last_buy_price ?? 0));
      }
      renderRows();
    } else if (field === 'standard_cost') {
      const matId = rows[idx].raw_material_id;
      const mat = matMap.get(String(matId));
      if (mat) mat.standard_cost = Number(el.value) || 0;
      rows.forEach((r) => {
        if (String(r.raw_material_id) === String(matId)) {
          r.standard_cost = el.value;
        }
      });
      renderRows();
    } else {
      updateSummary();
    }
  });

  rowsContainer?.addEventListener('input', (e) => {
    const el = e.target;
    const idx = el.dataset.idx;
    const field = el.dataset.field;
    if (idx === undefined || !rows[idx]) return;
    if (field === 'qty') {
      rows[idx].qty = el.value;
      updateSummary();
    } else if (field === 'standard_cost') {
      const matId = rows[idx].raw_material_id;
      rows[idx].standard_cost = el.value;
      rows.forEach((r, otherIdx) => {
        if (otherIdx !== Number(idx) && String(r.raw_material_id) === String(matId)) {
          r.standard_cost = el.value;
          const otherInput = rowsContainer.querySelector(`[data-field="standard_cost"][data-idx="${otherIdx}"]`);
          if (otherInput) otherInput.value = el.value;
        }
      });
      updateSummary();
    }
  });

  rowsContainer?.addEventListener('click', (e) => {
    const adoptBtn = e.target.closest('[data-adopt-idx]');
    if (adoptBtn) {
      const idx = Number(adoptBtn.dataset.adoptIdx);
      const row = rows[idx];
      const mat = row ? matMap.get(String(row.raw_material_id)) : null;
      if (mat) {
        const adopted = String(Number(mat.last_buy_price || 0));
        mat.standard_cost = Number(mat.last_buy_price || 0);
        rows.forEach((r) => {
          if (String(r.raw_material_id) === String(row.raw_material_id)) {
            r.standard_cost = adopted;
          }
        });
        renderRows();
      }
      return;
    }

    const rmBtn = e.target.closest('[data-remove-idx]');
    if (!rmBtn) return;
    const idx = Number(rmBtn.dataset.removeIdx);
    rows.splice(idx, 1);
    renderRows();
  });

  renderRows();

  document.getElementById('mRecipeForm')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const rawBuf = (bufferInput?.value ?? '').trim();
    const payloadItems = rows.map((r) => ({
      raw_material_id: Number(r.raw_material_id),
      qty: Number(r.qty),
      unit: r.unit,
      variant_temperature: r.variant_temperature || 'all',
      standard_cost: Number(r.standard_cost) || 0,
    }));

    await withSubmitGuard(e.target, async () => {
      try {
        const resp = await apiFetch(endpoint, {
          method: 'PUT',
          body: JSON.stringify({
            hpp_buffer_pct: rawBuf === '' ? null : Number(rawBuf),
            items: payloadItems,
          }),
        });
        showToast(resp.message || 'Resep disimpan.', 'success');
        closeModal();
        onDone();
      } catch (err) {
        showToast(err.message || 'Gagal menyimpan resep.', 'error');
      }
    }, { loadingText: 'Menyimpan...' });
  });
}
