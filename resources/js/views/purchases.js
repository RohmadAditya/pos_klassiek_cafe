import { apiFetch } from '../api.js';
import { refreshIcons, store } from '../state.js';
import { closeModal, openModal, showToast } from '../ui/shell.js';
import { escapeHtml, formatDateTime, formatRupiah } from '../utils/format.js';

let purchaseFormState = {
  expenseType: 'raw_material_stock',
  fundingSource: 'cash_drawer',
  items: [{ raw_material_id: '', qty: 1, unit_cost: 0 }],
};

export async function renderPurchasesView(container) {
  let purchases = [];
  let accounts = [];
  let rawMaterials = store.rawMaterials || [];
  let suppliers = store.suppliers || [];

  try {
    const resp = await apiFetch('/api/purchases');
    purchases = resp.purchases || [];
    accounts = resp.accounts || [];
    if (store.rawMaterials.length === 0) {
      const wResp = await apiFetch('/api/warehouse/overview');
      rawMaterials = wResp.raw_materials || [];
      store.rawMaterials = rawMaterials;
    }
  } catch (err) {
    showToast(err.message, 'error');
  }

  const centralAccounts = accounts.filter((a) => a.account_type !== 'cash_drawer');
  const isRaw = purchaseFormState.expenseType === 'raw_material_stock';

  container.innerHTML = `
    <section class="flex flex-col sm:flex-row sm:items-center justify-between gap-3 animate-fade-up">
      <div>
        <h1 class="font-brand font-bold text-2xl text-[#3E2415]">Pembelian Bahan Baku & Petty Cash</h1>
        <p class="text-xs text-[#6E5849]">Pembelian bahan otomatis memicu Stock In Gudang; pengeluaran non-stok (Petty Cash) langsung tercatat sebagai Beban Operasional.</p>
      </div>
    </section>

    <section class="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
      <!-- Form -->
      <div class="lg:col-span-5 bg-white rounded-2xl border border-[#E5DACB] shadow-card overflow-hidden animate-fade-up">
        <div class="px-5 py-4 bg-[#3E2415] text-[#FAF6F0]">
          <h2 class="font-bold text-base">Catat Nota Pengeluaran / Pembelian</h2>
        </div>

        <form id="purchaseCreateForm" class="p-5 space-y-4 text-xs">
          <div>
            <label class="block font-bold text-[#3E2415] mb-1.5">Kategori Pengeluaran</label>
            <div class="grid grid-cols-2 gap-2">
              <button type="button" data-exp-type="raw_material_stock" class="pur-type-btn py-2 px-3 rounded-xl border font-semibold ${
                isRaw ? 'bg-[#3E2415] border-[#3E2415] text-white' : 'bg-[#FAF6F0] border-[#E5DACB] text-[#6E5849]'
              }">Bahan Baku (Stock In)</button>
              <button type="button" data-exp-type="operational_petty_cash" class="pur-type-btn py-2 px-3 rounded-xl border font-semibold ${
                !isRaw ? 'bg-[#B87A3D] border-[#B87A3D] text-white' : 'bg-[#FAF6F0] border-[#E5DACB] text-[#6E5849]'
              }">Operasional Non-Stok (Petty Cash)</button>
            </div>
          </div>

          <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label class="block font-bold text-[#3E2415] mb-1">Sumber Dana</label>
              <select id="purFundingSelect" name="funding_source" class="w-full px-3 py-2 rounded-xl bg-[#FAF6F0] border border-[#E5DACB] outline-none focus:border-[#B87A3D]">
                <option value="cash_drawer" ${purchaseFormState.fundingSource === 'cash_drawer' ? 'selected' : ''}>Kas Laci Kasir (1101)</option>
                <option value="central_transfer" ${purchaseFormState.fundingSource === 'central_transfer' ? 'selected' : ''}>Transfer / Kas Pusat</option>
              </select>
            </div>

            ${
              purchaseFormState.fundingSource === 'central_transfer'
                ? `<div>
                     <label class="block font-bold text-[#3E2415] mb-1">Akun Kas / Bank</label>
                     <select name="cash_bank_account_id" class="w-full px-3 py-2 rounded-xl bg-[#FAF6F0] border border-[#E5DACB] outline-none">
                       ${centralAccounts.map((a) => `<option value="${a.id}">${escapeHtml(a.name)} (${formatRupiah(a.current_balance)})</option>`).join('')}
                     </select>
                   </div>`
                : `<div>
                     <label class="block font-bold text-[#3E2415] mb-1">Supplier (Opsional)</label>
                     <select name="supplier_id" class="w-full px-3 py-2 rounded-xl bg-[#FAF6F0] border border-[#E5DACB] outline-none">
                       <option value="">— Belanja Umum / Langsung —</option>
                       ${suppliers.map((s) => `<option value="${s.id}">${escapeHtml(s.name)}</option>`).join('')}
                     </select>
                   </div>`
            }
          </div>

          ${
            purchaseFormState.fundingSource === 'central_transfer'
              ? `<div>
                   <label class="block font-bold text-[#3E2415] mb-1">Supplier (Opsional)</label>
                   <select name="supplier_id" class="w-full px-3 py-2 rounded-xl bg-[#FAF6F0] border border-[#E5DACB] outline-none">
                     <option value="">— Belanja Umum / Langsung —</option>
                     ${suppliers.map((s) => `<option value="${s.id}">${escapeHtml(s.name)}</option>`).join('')}
                   </select>
                 </div>`
              : ''
          }

          ${
            isRaw
              ? `<div class="space-y-2">
                   <div class="flex items-center justify-between">
                     <label class="font-bold text-[#3E2415]">Rincian Bahan Baku</label>
                     <button type="button" id="purAddItemBtn" class="text-[11px] font-bold text-[#B87A3D] hover:underline">+ Tambah Baris</button>
                   </div>
                   <div class="space-y-2">
                     ${purchaseFormState.items
                       .map(
                         (row, idx) => `
                         <div class="p-2.5 rounded-xl bg-[#FAF6F0] border border-[#E5DACB] grid grid-cols-12 gap-2 items-center">
                           <select data-pur-mat="${idx}" class="col-span-5 px-2 py-1.5 rounded-lg bg-white border border-[#E5DACB] text-[11px]">
                             <option value="">Pilih Bahan...</option>
                             ${rawMaterials
                               .map(
                                 (m) =>
                                   `<option value="${m.id}" ${String(row.raw_material_id) === String(m.id) ? 'selected' : ''}>${escapeHtml(m.name)} (${escapeHtml(m.unit)})</option>`
                               )
                               .join('')}
                           </select>
                           <input data-pur-qty="${idx}" type="number" step="0.001" min="0.001" value="${row.qty}" placeholder="Qty" class="col-span-3 px-2 py-1.5 rounded-lg bg-white border border-[#E5DACB] font-finance text-[11px]" />
                           <input data-pur-cost="${idx}" type="number" min="0" value="${row.unit_cost}" placeholder="Harga/satuan" class="col-span-3 px-2 py-1.5 rounded-lg bg-white border border-[#E5DACB] font-finance text-[11px]" />
                           <button type="button" data-pur-rm="${idx}" class="col-span-1 text-[#B91C1C] flex justify-center"><i data-lucide="trash-2" class="w-3.5 h-3.5"></i></button>
                         </div>`
                       )
                       .join('')}
                   </div>
                   <div class="p-3 rounded-xl bg-[#F3ECE1] flex justify-between font-bold text-[#3E2415]">
                     <span>Total Nota Pembelian</span>
                     <span id="purTotalPreview" class="font-finance">${formatRupiah(
                       purchaseFormState.items.reduce((s, r) => s + (Number(r.qty) || 0) * (Number(r.unit_cost) || 0), 0)
                     )}</span>
                   </div>
                 </div>`
              : `<div>
                   <label class="block font-bold text-[#3E2415] mb-1">Nominal Pengeluaran Petty Cash (Rp) *</label>
                   <input name="total_amount" type="number" min="1" required placeholder="Contoh: 75000" class="w-full px-3.5 py-2.5 rounded-xl bg-[#FAF6F0] border border-[#E5DACB] font-finance font-bold text-sm outline-none focus:border-[#B87A3D]" />
                 </div>`
          }

          <div>
            <label class="block font-bold text-[#3E2415] mb-1">${isRaw ? 'Catatan Nota (Opsional)' : 'Deskripsi Pengeluaran (Wajib, cth: Gas LPG & Es Batu) *'}</label>
            <input name="expense_notes" type="text" ${!isRaw ? 'required' : ''} placeholder="${isRaw ? 'Keterangan pembelian...' : 'Contoh: Beli Gas LPG 12kg & Es Batu Kristal'}" class="w-full px-3.5 py-2 rounded-xl bg-[#FAF6F0] border border-[#E5DACB] outline-none focus:border-[#B87A3D]" />
          </div>

          <button type="submit" class="w-full py-2.5 px-4 rounded-xl bg-[#3E2415] hover:bg-[#2A170D] text-white font-semibold shadow-sm">
            Simpan ${isRaw ? 'Pembelian (Stock In)' : 'Pengeluaran Petty Cash'}
          </button>
        </form>
      </div>

      <!-- History Table -->
      <div class="lg:col-span-7 bg-white rounded-2xl border border-[#E5DACB] shadow-card overflow-hidden animate-fade-up">
        <div class="px-5 py-4 border-b border-[#E5DACB] flex items-center justify-between">
          <h2 class="font-bold text-base text-[#3E2415]">Daftar Nota Pembelian & Petty Cash</h2>
          <span class="text-xs text-[#6E5849]">${purchases.length} nota</span>
        </div>
        <div class="overflow-x-auto">
          <table class="w-full text-left border-collapse min-w-[650px]">
            <thead>
              <tr class="bg-[#F3ECE1] border-b border-[#E5DACB] text-[11px] font-bold text-[#6E5849] uppercase">
                <th class="py-3 pl-5 pr-3">No. Nota</th>
                <th class="py-3 px-3">Kategori</th>
                <th class="py-3 px-3">Sumber Dana</th>
                <th class="py-3 px-3">Keterangan / Item</th>
                <th class="py-3 px-3 text-right">Total</th>
                <th class="py-3 pl-3 pr-5 text-right">Aksi</th>
              </tr>
            </thead>
            <tbody class="divide-y divide-[#E5DACB]/60 text-xs">
              ${
                purchases.length === 0
                  ? '<tr><td colspan="6" class="py-10 text-center text-[#6E5849]">Belum ada data pembelian.</td></tr>'
                  : purchases
                      .map(
                        (p) => `
                      <tr class="hover:bg-[#FAF6F0]/80 ${p.status === 'void' ? 'opacity-60' : ''}">
                        <td class="py-3 pl-5 pr-3">
                          <span class="font-finance font-bold text-[#3E2415]">${escapeHtml(p.purchase_no)}</span>
                          <span class="block text-[10.5px] text-[#6E5849]">${escapeHtml(formatDateTime(p.purchase_date))}</span>
                        </td>
                        <td class="py-3 px-3">
                          <span class="px-2 py-0.5 rounded-lg text-[10.5px] font-bold ${
                            p.expense_type === 'operational_petty_cash' ? 'bg-[#FEF3C7] text-[#B45309]' : 'bg-[#DCFCE7] text-[#15803D]'
                          }">${p.expense_type === 'operational_petty_cash' ? 'Petty Cash' : 'Stock In'}</span>
                          ${p.status === 'void' ? '<span class="ml-1 px-1.5 py-0.5 rounded bg-[#FEE2E2] text-[#B91C1C] text-[10px] font-bold">VOID</span>' : ''}
                        </td>
                        <td class="py-3 px-3 text-[#6E5849]">${p.funding_source === 'cash_drawer' ? 'Kas Laci Kasir' : escapeHtml(p.cash_bank_account?.name || 'Pusat/Bank')}</td>
                        <td class="py-3 px-3">
                          ${
                            p.expense_type === 'raw_material_stock'
                              ? (p.items || []).map((i) => `${escapeHtml(i.raw_material?.name)} (${i.qty} ${escapeHtml(i.raw_material?.unit)})`).join(', ')
                              : escapeHtml(p.expense_notes || '-')
                          }
                        </td>
                        <td class="py-3 px-3 text-right font-finance font-bold text-[#3E2415]">${formatRupiah(p.total_amount)}</td>
                        <td class="py-3 pl-3 pr-5 text-right">
                          ${
                            p.status === 'active'
                              ? `<button data-void-pur="${p.id}" data-pur-no="${escapeHtml(p.purchase_no)}" class="pur-void-btn px-2.5 py-1 rounded-lg bg-[#FEE2E2] hover:bg-[#B91C1C] hover:text-white text-[#B91C1C] font-semibold">Void</button>`
                              : `<span class="text-[10.5px] text-[#B91C1C]">Void</span>`
                          }
                        </td>
                      </tr>`
                      )
                      .join('')
              }
            </tbody>
          </table>
        </div>
      </div>
    </section>
  `;

  refreshIcons();

  container.querySelectorAll('.pur-type-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      purchaseFormState.expenseType = btn.dataset.expType;
      renderPurchasesView(container);
    });
  });

  document.getElementById('purFundingSelect')?.addEventListener('change', (e) => {
    purchaseFormState.fundingSource = e.target.value;
    renderPurchasesView(container);
  });

  document.getElementById('purAddItemBtn')?.addEventListener('click', () => {
    purchaseFormState.items.push({ raw_material_id: '', qty: 1, unit_cost: 0 });
    renderPurchasesView(container);
  });

  container.querySelectorAll('[data-pur-mat]').forEach((sel) => {
    sel.addEventListener('change', (e) => {
      const idx = Number(sel.dataset.purMat);
      const matId = e.target.value;
      purchaseFormState.items[idx].raw_material_id = matId;
      const mat = rawMaterials.find((m) => String(m.id) === String(matId));
      if (mat && !purchaseFormState.items[idx].unit_cost) {
        purchaseFormState.items[idx].unit_cost = Number(mat.last_buy_price || 0);
        renderPurchasesView(container);
      }
    });
  });

  const refreshTotal = () => {
    const el = document.getElementById('purTotalPreview');
    if (el) {
      const tot = purchaseFormState.items.reduce((s, r) => s + (Number(r.qty) || 0) * (Number(r.unit_cost) || 0), 0);
      el.textContent = formatRupiah(tot);
    }
  };

  container.querySelectorAll('[data-pur-qty]').forEach((inp) => {
    inp.addEventListener('input', (e) => {
      purchaseFormState.items[Number(inp.dataset.purQty)].qty = Number(e.target.value) || 0;
      refreshTotal();
    });
  });

  container.querySelectorAll('[data-pur-cost]').forEach((inp) => {
    inp.addEventListener('input', (e) => {
      purchaseFormState.items[Number(inp.dataset.purCost)].unit_cost = Number(e.target.value) || 0;
      refreshTotal();
    });
  });

  container.querySelectorAll('[data-pur-rm]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const idx = Number(btn.dataset.purRm);
      if (purchaseFormState.items.length > 1) {
        purchaseFormState.items.splice(idx, 1);
        renderPurchasesView(container);
      }
    });
  });

  document.getElementById('purchaseCreateForm')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const f = e.target;
    const payload = {
      expense_type: purchaseFormState.expenseType,
      funding_source: purchaseFormState.fundingSource,
      cash_bank_account_id: f.cash_bank_account_id ? Number(f.cash_bank_account_id.value) : null,
      supplier_id: f.supplier_id?.value ? Number(f.supplier_id.value) : null,
      expense_notes: f.expense_notes.value.trim() || null,
    };

    if (isRaw) {
      const validItems = purchaseFormState.items.filter((i) => i.raw_material_id && Number(i.qty) > 0);
      if (validItems.length === 0) {
        showToast('Pilih minimal 1 bahan baku dan kuantitas.', 'warning');
        return;
      }
      payload.items = validItems.map((i) => ({
        raw_material_id: Number(i.raw_material_id),
        qty: Number(i.qty),
        unit_cost: Number(i.unit_cost) || 0,
      }));
    } else {
      payload.total_amount = Number(f.total_amount.value) || 0;
    }

    try {
      const resp = await apiFetch('/api/purchases', {
        method: 'POST',
        body: JSON.stringify(payload),
      });
      showToast(resp.message, 'success');
      purchaseFormState.items = [{ raw_material_id: '', qty: 1, unit_cost: 0 }];
      renderPurchasesView(container);
    } catch (err) {
      showToast(err.message, 'error');
    }
  });

  container.querySelectorAll('.pur-void-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const id = btn.dataset.voidPur;
      const purNo = btn.dataset.purNo;
      openModal(`
        <div class="px-6 py-4 bg-[#FEE2E2] border-b border-[#B91C1C]/20 flex items-center justify-between">
          <h3 class="font-bold text-base text-[#B91C1C]">Void Nota Pembelian — ${escapeHtml(purNo)}</h3>
          <button onclick="window.KlassiekApp.closeModal()" class="p-1.5 rounded-xl text-[#B91C1C]"><i data-lucide="x" class="w-4 h-4"></i></button>
        </div>
        <form id="voidPurchaseForm" class="p-6 space-y-4 text-xs">
          <div>
            <label class="block font-bold text-[#3E2415] mb-1">PIN Otorisasi Void (4-6 digit) *</label>
            <input name="pin" type="password" inputmode="numeric" maxlength="6" required class="w-full px-3.5 py-2 rounded-xl bg-[#FAF6F0] border border-[#E5DACB] font-finance outline-none" />
          </div>
          <div>
            <label class="block font-bold text-[#3E2415] mb-1">Alasan Void *</label>
            <textarea name="reason" rows="2" required minlength="3" class="w-full px-3.5 py-2 rounded-xl bg-[#FAF6F0] border border-[#E5DACB] outline-none"></textarea>
          </div>
          <div class="flex justify-end gap-2">
            <button type="button" onclick="window.KlassiekApp.closeModal()" class="px-4 py-2 rounded-xl border border-[#E5DACB] font-semibold">Batal</button>
            <button type="submit" class="px-4 py-2 rounded-xl bg-[#B91C1C] text-white font-semibold">Sahkan Void Nota</button>
          </div>
        </form>
      `);
      document.getElementById('voidPurchaseForm')?.addEventListener('submit', async (ev) => {
        ev.preventDefault();
        try {
          await apiFetch(`/api/purchases/${id}/void`, {
            method: 'POST',
            body: JSON.stringify({
              pin: ev.target.pin.value.trim(),
              reason: ev.target.reason.value.trim(),
            }),
          });
          closeModal();
          showToast(`Nota ${purNo} berhasil di-VOID.`, 'success');
          renderPurchasesView(container);
        } catch (err) {
          showToast(err.message, 'error');
        }
      });
    });
  });
}
