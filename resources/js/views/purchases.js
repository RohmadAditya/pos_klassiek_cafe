import { apiFetch, isAbortError } from '../api.js';
import { can, getViewRenderState, hasRole, isViewRenderStale, refreshIcons, store } from '../state.js';
import { cleanupContainerUI, enhanceContainerUI, getNumericValue, withSubmitGuard } from '../ui/plugins.js';
import { closeModal, openConfirmDeleteModal, openModal, showToast, syncActiveShiftState } from '../ui/shell.js';
import { escapeHtml, formatDateTime, formatRupiah } from '../utils/format.js';

function openPurchaseModal(purchase, defaultExpenseType, accounts, rawMaterials, suppliers, onDone) {
  const isEdit = Boolean(purchase);
  const isKasir = hasRole('kasir') && !can('purchases_stock_in.create');
  const expenseType = purchase?.expense_type || defaultExpenseType || 'raw_material_stock';
  const isRaw = expenseType === 'raw_material_stock';
  const centralAccounts = accounts.filter((a) => a.account_type !== 'cash_drawer');

  const state = {
    expenseType,
    fundingSource: isKasir ? 'cash_drawer' : (purchase?.funding_source || 'cash_drawer'),
    cashBankAccountId: purchase?.cash_bank_account_id || (centralAccounts[0]?.id ?? ''),
    supplierId: purchase?.supplier_id || '',
    totalAmount: purchase?.total_amount || '',
    expenseNotes: purchase?.expense_notes || '',
    items:
      purchase?.items && purchase.items.length > 0
        ? purchase.items.map((it) => ({
            raw_material_id: String(it.raw_material_id),
            qty: Number(it.qty) || 0,
            subtotal: Number(it.subtotal ?? (Number(it.qty) || 0) * (Number(it.unit_cost) || 0)) || 0,
          }))
        : [{ raw_material_id: '', qty: 1, subtotal: 0 }],
  };

  const formatUnitCostBadge = (qty, subtotal, unit) => {
    const q = Number(qty) || 0;
    const sub = Number(subtotal) || 0;
    if (q <= 0 || sub <= 0) return `Rp 0${unit ? ` / ${unit}` : ''}`;
    const uc = sub / q;
    const formatted = uc.toLocaleString('id-ID', {
      minimumFractionDigits: uc < 100 && Math.abs(uc - Math.round(uc)) > 0.001 ? 2 : 0,
      maximumFractionDigits: 2,
    });
    return `Rp ${formatted}${unit ? ` / ${unit}` : ''}`;
  };

  const renderFormModal = () => {
    const modalTitle = isRaw
      ? isEdit
        ? `Edit Nota Stock In — ${escapeHtml(purchase.purchase_no)}`
        : 'Catat Stock In Bahan Baku'
      : isEdit
        ? `Edit Operasional Harian — ${escapeHtml(purchase.purchase_no)}`
        : 'Catat Operasional Harian';
    const modalSubtitle = isRaw
      ? 'Input Qty & Harga Beli total. Harga / Satuan dihitung otomatis & tidak mengubah HPP Standar Resep.'
      : 'Pengeluaran operasional harian non-stok (gas, es batu, perlengkapan, dll.).';

    openModal(
      `
      <div class="px-6 py-4 bg-[#3E2415] text-[#FAF6F0] flex items-center justify-between shrink-0">
        <div>
          <h3 class="font-bold text-base">${modalTitle}</h3>
          <p class="text-[11px] text-[#E5DACB]/80">${modalSubtitle}</p>
        </div>
        <button onclick="window.KlassiekApp.closeModal()" class="p-1.5 rounded-xl text-[#E5DACB] hover:bg-white/10"><i data-lucide="x" class="w-4 h-4"></i></button>
      </div>
      <form id="purchaseModalForm" class="p-6 space-y-4 text-xs overflow-y-auto">
        <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label class="block font-bold text-[#3E2415] mb-1">Sumber Dana</label>
            <select id="purModalFundingSelect" name="funding_source" class="w-full px-3 py-2 rounded-xl bg-[#FAF6F0] border border-[#E5DACB] outline-none">
              <option value="cash_drawer" ${state.fundingSource === 'cash_drawer' ? 'selected' : ''}>Kas Laci Kasir</option>
              ${!isKasir ? `<option value="central_transfer" ${state.fundingSource === 'central_transfer' ? 'selected' : ''}>Dana Owner</option>` : ''}
            </select>
          </div>
          <div>
            <label class="block font-bold text-[#3E2415] mb-1">Supplier (Opsional)</label>
            <select id="purModalSupplierSelect" name="supplier_id" class="w-full px-3 py-2 rounded-xl bg-[#FAF6F0] border border-[#E5DACB] outline-none">
              <option value="">— Belanja Umum / Langsung —</option>
              ${suppliers
                .map((s) => `<option value="${s.id}" ${String(state.supplierId) === String(s.id) ? 'selected' : ''}>${escapeHtml(s.name)}</option>`)
                .join('')}
            </select>
          </div>
        </div>

        ${
          isRaw
            ? `<div class="space-y-2">
                 <div class="flex items-center justify-between">
                   <label class="font-bold text-[#3E2415]">Rincian Bahan Baku</label>
                   <button type="button" id="purModalAddItemBtn" class="text-[11px] font-bold text-[#B87A3D] hover:underline">+ Tambah Baris</button>
                 </div>
                 <div class="hidden sm:grid grid-cols-12 gap-2 px-2.5 text-[10.5px] font-bold text-[#6E5849] uppercase tracking-wide">
                   <span class="col-span-4">Bahan Baku</span>
                   <span class="col-span-2">Qty</span>
                   <span class="col-span-3">Harga Beli (Total)</span>
                   <span class="col-span-2 text-right">Harga / Satuan</span>
                   <span class="col-span-1 text-center">Aksi</span>
                 </div>
                 <div class="space-y-2">
                   ${state.items
                     .map((row, idx) => {
                       const mat = rawMaterials.find((m) => String(m.id) === String(row.raw_material_id));
                       const unitLabel = mat?.unit || '';
                       return `
                       <div class="p-2.5 rounded-xl bg-[#FAF6F0] border border-[#E5DACB] grid grid-cols-12 gap-2 items-center">
                         <div class="col-span-12 sm:col-span-4 min-w-0">
                           <label class="block sm:hidden text-[10px] font-bold text-[#6E5849] mb-1">Bahan Baku</label>
                           <select data-pur-mat="${idx}" class="w-full px-2 py-1.5 rounded-lg bg-white border border-[#E5DACB] text-[11px]">
                             <option value="">Pilih Bahan...</option>
                             ${rawMaterials
                               .map(
                                 (m) =>
                                   `<option value="${m.id}" ${String(row.raw_material_id) === String(m.id) ? 'selected' : ''}>${escapeHtml(m.name)} (${escapeHtml(m.unit)})</option>`
                               )
                               .join('')}
                           </select>
                         </div>
                         <div class="col-span-4 sm:col-span-2">
                           <label class="block sm:hidden text-[10px] font-bold text-[#6E5849] mb-1">Qty${unitLabel ? ` (${escapeHtml(unitLabel)})` : ''}</label>
                           <input data-pur-qty="${idx}" type="text" inputmode="decimal" data-an="qty" value="${row.qty}" placeholder="Qty" class="w-full px-2 py-1.5 rounded-lg bg-white border border-[#E5DACB] font-finance text-[11px]" />
                         </div>
                         <div class="col-span-5 sm:col-span-3">
                           <label class="block sm:hidden text-[10px] font-bold text-[#6E5849] mb-1">Harga Beli (Total)</label>
                           <input data-pur-sub="${idx}" type="text" inputmode="decimal" data-an="currency" value="${row.subtotal}" placeholder="Harga beli total" class="w-full px-2 py-1.5 rounded-lg bg-white border border-[#E5DACB] font-finance text-[11px]" />
                         </div>
                         <div class="col-span-10 sm:col-span-2 text-left sm:text-right">
                           <label class="block sm:hidden text-[10px] font-bold text-[#6E5849] mb-0.5">Harga / Satuan (Auto)</label>
                           <span data-pur-uc="${idx}" class="inline-block px-2 py-1 rounded-lg bg-[#EFE7DB] text-[#3E2415] font-finance font-bold text-[10.5px] whitespace-nowrap">${formatUnitCostBadge(row.qty, row.subtotal, unitLabel)}</span>
                         </div>
                         <button type="button" data-pur-rm="${idx}" title="Hapus Baris" class="col-span-2 sm:col-span-1 text-[#B91C1C] flex justify-center"><i data-lucide="trash-2" class="w-3.5 h-3.5"></i></button>
                       </div>`;
                     })
                     .join('')}
                 </div>
                 <div class="p-3 rounded-xl bg-[#F3ECE1] flex justify-between font-bold text-[#3E2415]">
                   <span>Total Nota Stock In</span>
                   <span id="purModalTotalPreview" class="font-finance">${formatRupiah(
                     state.items.reduce((s, r) => s + (Number(r.subtotal) || 0), 0)
                   )}</span>
                 </div>
               </div>`
            : `<div>
                 <label class="block font-bold text-[#3E2415] mb-1">Nominal Pengeluaran (Rp) *</label>
                 <input id="purModalTotalInput" name="total_amount" type="text" inputmode="decimal" data-an="currency" required value="${state.totalAmount}" placeholder="Contoh: 75.000" class="w-full px-3.5 py-2.5 rounded-xl bg-[#FAF6F0] border border-[#E5DACB] font-finance font-bold text-sm outline-none focus:border-[#B87A3D]" />
               </div>`
        }

        <div>
          <label class="block font-bold text-[#3E2415] mb-1">${isRaw ? 'Catatan Nota (Opsional)' : 'Deskripsi Pengeluaran (Wajib, cth: Gas LPG & Es Batu) *'}</label>
          <input id="purModalNotesInput" name="expense_notes" type="text" ${!isRaw ? 'required' : ''} value="${escapeHtml(state.expenseNotes)}" placeholder="${isRaw ? 'Keterangan pembelian / no. surat jalan...' : 'Contoh: Beli Gas LPG 12kg & Es Batu Kristal'}" class="w-full px-3.5 py-2 rounded-xl bg-[#FAF6F0] border border-[#E5DACB] outline-none focus:border-[#B87A3D]" />
        </div>

        <div class="flex justify-end gap-2 pt-2 border-t border-[#E5DACB]">
          <button type="button" onclick="window.KlassiekApp.closeModal()" class="px-4 py-2 rounded-xl border border-[#E5DACB] font-semibold">Batal</button>
          <button type="submit" class="px-5 py-2 rounded-xl bg-[#3E2415] hover:bg-[#2A170D] text-white font-semibold">
            Simpan ${isRaw ? 'Stock In' : 'Operasional Harian'}
          </button>
        </div>
      </form>`,
      isRaw ? 'max-w-2xl' : 'max-w-xl'
    );

    const dialog = document.getElementById('modalDialog');
    const syncStateFromDom = () => {
      const sup = document.getElementById('purModalSupplierSelect');
      if (sup) state.supplierId = sup.value;
      const acc = document.getElementById('purModalAccountSelect');
      if (acc) state.cashBankAccountId = acc.value;
      const tot = document.getElementById('purModalTotalInput');
      if (tot) state.totalAmount = tot.value.trim() === '' ? '' : getNumericValue(tot, 0);
      const notes = document.getElementById('purModalNotesInput');
      if (notes) state.expenseNotes = notes.value;
    };

    document.getElementById('purModalFundingSelect')?.addEventListener('change', (e) => {
      syncStateFromDom();
      state.fundingSource = e.target.value;
      renderFormModal();
    });

    document.getElementById('purModalAddItemBtn')?.addEventListener('click', () => {
      syncStateFromDom();
      state.items.push({ raw_material_id: '', qty: 1, subtotal: 0 });
      renderFormModal();
    });

    dialog?.querySelectorAll('[data-pur-mat]').forEach((sel) => {
      sel.addEventListener('change', (e) => {
        const idx = Number(sel.dataset.purMat);
        const matId = e.target.value;
        state.items[idx].raw_material_id = matId;
        const mat = rawMaterials.find((m) => String(m.id) === String(matId));
        if (mat && (!state.items[idx].subtotal || Number(state.items[idx].subtotal) === 0)) {
          state.items[idx].subtotal = Math.round((Number(state.items[idx].qty) || 0) * (Number(mat.last_buy_price) || 0));
        }
        syncStateFromDom();
        renderFormModal();
      });
    });

    const refreshRowAndTotal = (idx) => {
      const row = state.items[idx];
      if (row) {
        const mat = rawMaterials.find((m) => String(m.id) === String(row.raw_material_id));
        const ucEl = dialog?.querySelector(`[data-pur-uc="${idx}"]`);
        if (ucEl) {
          ucEl.textContent = formatUnitCostBadge(row.qty, row.subtotal, mat?.unit || '');
        }
      }
      const el = document.getElementById('purModalTotalPreview');
      if (el) {
        const tot = state.items.reduce((s, r) => s + (Number(r.subtotal) || 0), 0);
        el.textContent = formatRupiah(tot);
      }
    };

    dialog?.querySelectorAll('[data-pur-qty]').forEach((inp) => {
      inp.addEventListener('input', (e) => {
        const idx = Number(inp.dataset.purQty);
        state.items[idx].qty = getNumericValue(e.target, 0);
        refreshRowAndTotal(idx);
      });
    });

    dialog?.querySelectorAll('[data-pur-sub]').forEach((inp) => {
      inp.addEventListener('input', (e) => {
        const idx = Number(inp.dataset.purSub);
        state.items[idx].subtotal = getNumericValue(e.target, 0);
        refreshRowAndTotal(idx);
      });
    });

    dialog?.querySelectorAll('[data-pur-rm]').forEach((btn) => {
      btn.addEventListener('click', () => {
        syncStateFromDom();
        const idx = Number(btn.dataset.purRm);
        if (state.items.length > 1) {
          state.items.splice(idx, 1);
          renderFormModal();
        }
      });
    });

    document.getElementById('purchaseModalForm')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const f = e.target;
      const payload = {
        expense_type: state.expenseType,
        funding_source: state.fundingSource,
        cash_bank_account_id: f.cash_bank_account_id ? Number(f.cash_bank_account_id.value) : null,
        supplier_id: f.supplier_id?.value ? Number(f.supplier_id.value) : null,
        expense_notes: f.expense_notes.value.trim() || null,
      };

      if (isRaw) {
        const validItems = state.items.filter((i) => i.raw_material_id && Number(i.qty) > 0);
        if (validItems.length === 0) {
          showToast('Pilih minimal 1 bahan baku dan kuantitas.', 'warning');
          return;
        }
        payload.items = validItems.map((i) => {
          const qty = Number(i.qty);
          const subtotal = Number(i.subtotal) || 0;
          return {
            raw_material_id: Number(i.raw_material_id),
            qty,
            subtotal,
            unit_cost: qty > 0 ? Number((subtotal / qty).toFixed(4)) : 0,
          };
        });
      } else {
        payload.total_amount = getNumericValue(f.total_amount, 0);
      }

      await withSubmitGuard(f, async () => {
        try {
          const resp = await apiFetch(isEdit ? `/api/purchases/${purchase.id}` : '/api/purchases', {
            method: isEdit ? 'PUT' : 'POST',
            body: JSON.stringify(payload),
          });
          await syncActiveShiftState();
          closeModal();
          showToast(resp.message, 'success');
          onDone();
        } catch (err) {
          showToast(err.message, 'error');
        }
      });
    });
  };

  renderFormModal();
}

async function renderPurchaseSectionView(container, expenseType) {
  const isRaw = expenseType === 'raw_material_stock';
  const tableId = isRaw ? 'stockInPurchasesTable' : 'nonStockPurchasesTable';
  const docLabel = isRaw ? 'Nota Stock In Bahan Baku' : 'Nota Operasional Harian';

  const { renderId, signal } = getViewRenderState();
  let purchases = [];
  let accounts = [];
  let rawMaterials = store.rawMaterials || [];
  let suppliers = store.suppliers || [];

  try {
    const needWarehouse = isRaw && store.rawMaterials.length === 0;
    const [resp, wResp] = await Promise.all([
      apiFetch(`/api/purchases?expense_type=${encodeURIComponent(expenseType)}`, { signal }),
      needWarehouse ? apiFetch('/api/warehouse/overview', { signal }) : Promise.resolve(null),
    ]);
    if (isViewRenderStale(renderId)) return;
    purchases = resp.purchases || [];
    accounts = resp.accounts || [];
    if (wResp) {
      rawMaterials = wResp.raw_materials || [];
      store.rawMaterials = rawMaterials;
    }
  } catch (err) {
    if (isAbortError(err) || isViewRenderStale(renderId)) return;
    showToast(err.message, 'error');
  }

  if (isViewRenderStale(renderId)) return;

  const reload = () => renderPurchaseSectionView(container, expenseType);
  const permPrefix = isRaw ? 'purchases_stock_in' : 'purchases_non_stock';
  const canCreate = can(`${permPrefix}.create`);
  const canUpdate = can(`${permPrefix}.update`);
  const canDelete = can(`${permPrefix}.delete`);

  cleanupContainerUI(container);
  container.innerHTML = `
    <section class="flex flex-col sm:flex-row sm:items-center justify-between gap-3 animate-fade-up">
      <div>
        <h1 class="font-brand font-bold text-2xl text-[#3E2415]">${isRaw ? 'Stock In Bahan Baku' : 'Operasional Harian'}</h1>
        <p class="text-xs text-[#6E5849]">${
          isRaw
            ? 'Pembelian bahan baku otomatis memicu Stock In Gudang dan memperbarui stok bahan.'
            : 'Pengeluaran operasional non-stok (gas, es batu, perlengkapan, dll.) langsung tercatat sebagai Beban Operasional.'
        }</p>
      </div>
      ${
        canCreate
          ? `<button id="purAddBtn" class="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#3E2415] hover:bg-[#2A170D] text-white text-xs font-semibold shadow-xs self-start">
               <i data-lucide="plus" class="w-4 h-4 text-[#B87A3D]"></i> ${isRaw ? 'Catat Stock In Bahan Baku' : 'Catat Operasional Harian'}
             </button>`
          : ''
      }
    </section>

    <section class="bg-white rounded-2xl border border-[#E5DACB] shadow-card overflow-hidden animate-fade-up">
      <div class="overflow-x-auto">
        <table id="${tableId}" data-dt-order="0:desc" class="w-full text-left border-collapse min-w-[740px]">
          <thead>
            <tr class="bg-[#F3ECE1] border-b border-[#E5DACB] text-[11px] font-bold text-[#6E5849] uppercase">
              <th class="py-3 pl-5 pr-3">No. Nota</th>
              <th class="py-3 px-3">Sumber Dana</th>
              <th class="py-3 px-3">${isRaw ? 'Supplier & Rincian Bahan Baku' : 'Keterangan / Supplier'}</th>
              <th class="py-3 px-3 text-right">Total</th>
              <th class="py-3 px-3">Status</th>
              <th class="py-3 pl-3 pr-5 text-right">Action</th>
            </tr>
          </thead>
          <tbody class="divide-y divide-[#E5DACB]/60 text-xs">
            ${purchases
              .map(
                (p) => `
                <tr class="hover:bg-[#FAF6F0]/80 ${p.status === 'void' ? 'opacity-65' : ''}">
                  <td class="py-3 pl-5 pr-3" data-order="${Date.parse(p.purchase_date) || 0}">
                    <span class="font-finance font-bold text-[#3E2415]">${escapeHtml(p.purchase_no)}</span>
                    <span class="block text-[10.5px] text-[#6E5849]">${escapeHtml(formatDateTime(p.purchase_date))}</span>
                  </td>
                  <td class="py-3 px-3 text-[#6E5849]">${p.funding_source === 'cash_drawer' ? 'Kas Laci Kasir' : 'Dana Owner'}</td>
                  <td class="py-3 px-3">
                    ${p.supplier?.name ? `<p class="font-semibold text-[#3E2415]">${escapeHtml(p.supplier.name)}</p>` : ''}
                    ${
                      isRaw
                        ? `<p class="text-[#6E5849]">${(p.items || [])
                            .map((i) => `${escapeHtml(i.raw_material?.name)} (${i.qty} ${escapeHtml(i.raw_material?.unit)})`)
                            .join(', ')}</p>
                           ${p.expense_notes ? `<p class="text-[11px] text-[#6E5849]/80 italic mt-0.5">${escapeHtml(p.expense_notes)}</p>` : ''}`
                        : `<p class="text-[#6E5849]">${escapeHtml(p.expense_notes || '-')}</p>`
                    }
                  </td>
                  <td class="py-3 px-3 text-right font-finance font-bold text-[#3E2415]" data-order="${Number(p.total_amount) || 0}">${formatRupiah(p.total_amount)}</td>
                  <td class="py-3 px-3">
                    <span class="px-2 py-0.5 rounded-lg text-[10.5px] font-bold ${
                      p.status === 'void' ? 'bg-[#FEE2E2] text-[#B91C1C]' : 'bg-[#DCFCE7] text-[#15803D]'
                    }">${p.status === 'void' ? 'VOID' : 'Aktif'}</span>
                  </td>
                  <td class="py-3 pl-3 pr-5 text-right whitespace-nowrap space-x-1">
                    ${
                      p.status === 'active'
                        ? `${
                            canUpdate
                              ? `<button data-edit-pur="${p.id}" class="pur-edit-btn inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-[#F3ECE1] hover:bg-[#E5DACB] text-[#3E2415] font-semibold">
                                   <i data-lucide="pencil" class="w-3.5 h-3.5"></i> Edit
                                 </button>`
                              : ''
                          }
                          ${
                            canDelete
                              ? `<button data-void-pur="${p.id}" data-pur-no="${escapeHtml(p.purchase_no)}" class="pur-void-btn inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-[#FEF3C7] hover:bg-[#B45309] hover:text-white text-[#B45309] font-semibold transition-colors">
                                   <i data-lucide="ban" class="w-3.5 h-3.5"></i> Void
                                 </button>`
                              : ''
                          }`
                        : ''
                    }
                    ${
                      canDelete && hasRole('superadmin', 'owner') && p.status === 'active'
                        ? `<button data-del-pur="${p.id}" data-pur-no="${escapeHtml(p.purchase_no)}" class="pur-del-btn inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-[#FEE2E2] hover:bg-[#B91C1C] hover:text-white text-[#B91C1C] font-semibold transition-colors">
                             <i data-lucide="trash-2" class="w-3.5 h-3.5"></i> Delete
                           </button>`
                        : ''
                    }
                    ${!canUpdate && !canDelete ? '<span class="text-[#6E5849]">-</span>' : ''}
                  </td>
                </tr>`
              )
              .join('')}
          </tbody>
        </table>
      </div>
    </section>
  `;

  refreshIcons();
  enhanceContainerUI(container);

  document.getElementById('purAddBtn')?.addEventListener('click', () => {
    openPurchaseModal(null, expenseType, accounts, rawMaterials, suppliers, reload);
  });

  document.getElementById(tableId)?.addEventListener('click', (e) => {
    const editBtn = e.target.closest('.pur-edit-btn');
    if (editBtn) {
      const p = purchases.find((x) => String(x.id) === String(editBtn.dataset.editPur));
      if (p) openPurchaseModal(p, expenseType, accounts, rawMaterials, suppliers, reload);
      return;
    }

    const delBtn = e.target.closest('.pur-del-btn');
    if (delBtn) {
      const id = delBtn.dataset.delPur;
      const purNo = delBtn.dataset.purNo;
      openConfirmDeleteModal({
        title: `Hapus ${docLabel}`,
        message: `Menghapus nota "${purNo}" akan membatalkan/mengembalikan ${
          isRaw ? 'stok gudang, saldo rekening, dan jurnal terkait' : 'saldo rekening dan jurnal terkait'
        } jika masih aktif.`,
        onConfirm: async () => {
          await apiFetch(`/api/purchases/${id}`, { method: 'DELETE' });
          await syncActiveShiftState();
          showToast(`Nota ${purNo} berhasil dihapus.`, 'success');
          reload();
        },
      });
      return;
    }

    const voidBtn = e.target.closest('.pur-void-btn');
    if (!voidBtn) return;
    const id = voidBtn.dataset.voidPur;
    const purNo = voidBtn.dataset.purNo;
    openModal(`
      <div class="px-6 py-4 bg-[#FEE2E2] border-b border-[#B91C1C]/20 flex items-center justify-between">
        <h3 class="font-bold text-base text-[#B91C1C]">Void ${docLabel} — ${escapeHtml(purNo)}</h3>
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
      const f = ev.target;
      await withSubmitGuard(f, async () => {
        try {
          await apiFetch(`/api/purchases/${id}/void`, {
            method: 'POST',
            body: JSON.stringify({
              pin: f.pin.value.trim(),
              reason: f.reason.value.trim(),
            }),
          });
          await syncActiveShiftState();
          closeModal();
          showToast(`Nota ${purNo} berhasil di-VOID.`, 'success');
          reload();
        } catch (err) {
          showToast(err.message, 'error');
        }
      }, { loadingText: 'Memproses...' });
    });
  });
}

export async function renderStockInPurchasesView(container) {
  return renderPurchaseSectionView(container, 'raw_material_stock');
}

export async function renderNonStockPurchasesView(container) {
  return renderPurchaseSectionView(container, 'operational_petty_cash');
}

export async function renderPurchasesView(container) {
  return renderStockInPurchasesView(container);
}
