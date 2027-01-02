import { apiFetch, isAbortError } from '../api.js';
import { idbSet } from '../pwa/idb.js';
import { enqueueOfflineAction } from '../pwa/sync.js';
import { can, canAny, getViewRenderState, isViewRenderStale, refreshIcons, store } from '../state.js';
import { cleanupContainerUI, enhanceContainerUI, getNumericValue, withSubmitGuard } from '../ui/plugins.js';
import { closeModal, openConfirmDeleteModal, openModal, showToast, updateTopbarStatus } from '../ui/shell.js';
import { escapeHtml, formatDateOnly, formatDateTime, formatRupiah, renderUnitOptions } from '../utils/format.js';

const movementsFilter = {
  page: 1,
  perPage: 25,
  type: 'all',
  rawMaterialId: 'all',
  startDate: '',
  endDate: '',
  search: '',
};

async function fetchOverview(isKasir, signal) {
  let overview = {
    raw_materials: store.rawMaterials || [],
    total_asset_value: 0,
    movements: [],
  };

  if (store.isOnline) {
    try {
      overview = await apiFetch('/api/warehouse/overview', { signal });
      store.rawMaterials = overview.raw_materials || [];
      idbSet('raw_materials', store.rawMaterials).catch(() => {});
    } catch (err) {
      if (isAbortError(err)) throw err;
    }
  }
  return overview;
}

function openCreateStockOutModal(materials, preselectedId = '', onDone) {
  let rows = [{ raw_material_id: preselectedId ? String(preselectedId) : '', qty: '' }];

  const renderModal = () => {
    openModal(
      `
      <div class="px-6 py-4 bg-[#3E2415] text-[#FAF6F0] flex items-center justify-between shrink-0">
        <div>
          <h3 class="font-bold text-base">Catat Stock Out (Bahan Siap Digunakan)</h3>
          <p class="text-[11px] text-[#E5DACB]/80">Pengambilan bahan baku dari gudang ke area bar/dapur.</p>
        </div>
        <button onclick="window.KlassiekApp.closeModal()" class="p-1.5 rounded-xl text-[#E5DACB] hover:bg-white/10"><i data-lucide="x" class="w-4 h-4"></i></button>
      </div>
      <form id="stockOutModalForm" class="p-6 space-y-4 text-xs overflow-y-auto">
        <div class="flex items-center justify-between">
          <label class="font-bold text-[#3E2415]">Daftar Bahan Diambil</label>
          <button type="button" id="soModalAddRowBtn" class="font-bold text-[#B87A3D] hover:underline">+ Tambah Baris</button>
        </div>
        <div class="space-y-2">
          ${rows
            .map(
              (row, idx) => `
              <div class="p-3 rounded-xl bg-[#FAF6F0] border border-[#E5DACB] grid grid-cols-12 gap-2 items-center">
                <div class="col-span-7 min-w-0">
                  <select data-so-mat="${idx}" class="w-full px-3 py-2 rounded-lg bg-white border border-[#E5DACB] text-xs outline-none">
                    <option value="">Pilih Bahan Baku...</option>
                    ${materials
                      .map(
                        (m) =>
                          `<option value="${m.id}" ${String(row.raw_material_id) === String(m.id) ? 'selected' : ''}>${escapeHtml(m.name)} (Stok: ${m.current_stock} ${escapeHtml(m.unit)})</option>`
                      )
                      .join('')}
                  </select>
                </div>
                <input data-so-qty="${idx}" type="text" inputmode="decimal" data-an="qty" value="${escapeHtml(row.qty)}" placeholder="Qty" class="col-span-4 px-3 py-2 rounded-lg bg-white border border-[#E5DACB] font-finance outline-none" />
                <button type="button" data-so-rm="${idx}" class="col-span-1 text-[#B91C1C] flex justify-center"><i data-lucide="trash-2" class="w-4 h-4"></i></button>
              </div>`
            )
            .join('')}
        </div>
        <div>
          <label class="block font-bold text-[#3E2415] mb-1">Keterangan Pemakaian</label>
          <input name="notes" type="text" placeholder="Contoh: Pengambilan shift pagi bar espresso" class="w-full px-3.5 py-2 rounded-xl bg-[#FAF6F0] border border-[#E5DACB] outline-none focus:border-[#B87A3D]" />
        </div>
        <div class="flex justify-end gap-2 pt-2 border-t border-[#E5DACB]">
          <button type="button" onclick="window.KlassiekApp.closeModal()" class="px-4 py-2 rounded-xl border border-[#E5DACB] font-semibold">Batal</button>
          <button type="submit" class="px-5 py-2 rounded-xl bg-[#B87A3D] hover:bg-[#9E652E] text-white font-semibold">Simpan Stock Out</button>
        </div>
      </form>`,
      'max-w-xl'
    );

    const dialog = document.getElementById('modalDialog');
    document.getElementById('soModalAddRowBtn')?.addEventListener('click', () => {
      rows.push({ raw_material_id: '', qty: '' });
      renderModal();
    });
    dialog?.querySelectorAll('[data-so-mat]').forEach((s) =>
      s.addEventListener('change', (e) => {
        rows[Number(s.dataset.soMat)].raw_material_id = e.target.value;
      })
    );
    dialog?.querySelectorAll('[data-so-qty]').forEach((i) =>
      i.addEventListener('input', (e) => {
        rows[Number(i.dataset.soQty)].qty = e.target.value.trim() === '' ? '' : getNumericValue(e.target, 0);
      })
    );
    dialog?.querySelectorAll('[data-so-rm]').forEach((b) =>
      b.addEventListener('click', () => {
        if (rows.length > 1) {
          rows.splice(Number(b.dataset.soRm), 1);
          renderModal();
        }
      })
    );

    document.getElementById('stockOutModalForm')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const f = e.target;
      const items = rows
        .filter((r) => r.raw_material_id && Number(r.qty) > 0)
        .map((r) => ({ raw_material_id: Number(r.raw_material_id), qty: Number(r.qty) }));

      if (items.length === 0) {
        showToast('Pilih bahan baku dan kuantitas yang valid.', 'warning');
        return;
      }

      const payload = { items, notes: f.notes.value.trim() || null };

      await withSubmitGuard(f, async () => {
        if (store.isOnline) {
          try {
            const resp = await apiFetch('/api/warehouse/stock-out', {
              method: 'POST',
              body: JSON.stringify(payload),
            });
            closeModal();
            showToast(resp.message, 'success');
            onDone();
            return;
          } catch (err) {
            if (!err.isNetwork) {
              showToast(err.message, 'error');
              return;
            }
            store.isOnline = false;
          }
        }

        await enqueueOfflineAction('stock_out', payload);
        items.forEach((it) => {
          const m = store.rawMaterials.find((x) => Number(x.id) === it.raw_material_id);
          if (m) m.current_stock = Math.max(0, Number(m.current_stock) - it.qty);
        });
        await idbSet('raw_materials', store.rawMaterials);
        updateTopbarStatus();
        closeModal();
        showToast('Stock Out dicatat offline & masuk antrean sync.', 'warning');
        onDone();
      });
    });
  };

  renderModal();
}

function openEditStockOutModal(mv, onDone) {
  openModal(`
    <div class="px-6 py-4 bg-[#F3ECE1] border-b border-[#E5DACB] flex justify-between items-center">
      <h3 class="font-bold text-base text-[#3E2415]">Edit Stock Out — ${escapeHtml(mv.raw_material?.name || '')}</h3>
      <button onclick="window.KlassiekApp.closeModal()"><i data-lucide="x" class="w-4 h-4"></i></button>
    </div>
    <form id="whEditStockOutForm" class="p-6 space-y-3.5 text-xs">
      <div>
        <label class="block font-bold text-[#3E2415] mb-1">Kuantitas Diambil (${escapeHtml(mv.raw_material?.unit || '')}) *</label>
        <input name="qty" type="text" inputmode="decimal" data-an="qty" required value="${mv.qty}" class="w-full px-3 py-2 rounded-xl bg-[#FAF6F0] border border-[#E5DACB] font-finance font-bold" />
      </div>
      <div>
        <label class="block font-bold text-[#3E2415] mb-1">Keterangan</label>
        <input name="notes" type="text" value="${escapeHtml(mv.notes || '')}" class="w-full px-3 py-2 rounded-xl bg-[#FAF6F0] border border-[#E5DACB]" />
      </div>
      <div class="flex justify-end gap-2 pt-2 border-t border-[#E5DACB]">
        <button type="button" onclick="window.KlassiekApp.closeModal()" class="px-4 py-2 rounded-xl border border-[#E5DACB] font-semibold">Batal</button>
        <button type="submit" class="px-4 py-2 rounded-xl bg-[#3E2415] text-white font-semibold">Simpan Perubahan</button>
      </div>
    </form>
  `);

  document.getElementById('whEditStockOutForm')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const f = e.target;
    await withSubmitGuard(f, async () => {
      try {
        const resp = await apiFetch(`/api/warehouse/stock-out/${mv.id}`, {
          method: 'PUT',
          body: JSON.stringify({
            qty: getNumericValue(f.qty, 0),
            notes: f.notes.value.trim() || null,
          }),
        });
        closeModal();
        showToast(resp.message, 'success');
        onDone();
      } catch (err) {
        showToast(err.message, 'error');
      }
    });
  });
}

function openRawMaterialEditModal(item, onDone) {
  const canManageCost = canAny('special.see_hpp', 'special.manage_recipes');
  openModal(`
    <div class="px-6 py-4 bg-[#F3ECE1] border-b border-[#E5DACB] flex justify-between items-center">
      <h3 class="font-bold text-base text-[#3E2415]">Edit Bahan Baku Gudang</h3>
      <button onclick="window.KlassiekApp.closeModal()"><i data-lucide="x" class="w-4 h-4"></i></button>
    </div>
    <form id="whRawEditForm" class="p-6 space-y-3 text-xs">
      <div class="grid grid-cols-2 gap-3">
        <div><label class="block font-bold mb-1">Kode *</label><input name="code" required value="${escapeHtml(item.code)}" class="w-full px-3 py-2 rounded-xl bg-[#FAF6F0] border border-[#E5DACB] font-finance" /></div>
        <div><label class="block font-bold mb-1">Satuan *</label><select name="unit" required class="w-full px-3 py-2 rounded-xl bg-[#FAF6F0] border border-[#E5DACB]">${renderUnitOptions(item.unit)}</select></div>
      </div>
      <div><label class="block font-bold mb-1">Nama Bahan Baku *</label><input name="name" required value="${escapeHtml(item.name)}" class="w-full px-3 py-2 rounded-xl bg-[#FAF6F0] border border-[#E5DACB]" /></div>
      <div class="grid ${canManageCost ? 'grid-cols-2' : 'grid-cols-1'} gap-3">
        <div><label class="block font-bold mb-1">Batas Minimum *</label><input name="min_stock" type="text" inputmode="decimal" data-an="qty" required value="${item.min_stock}" class="w-full px-3 py-2 rounded-xl bg-[#FAF6F0] border border-[#E5DACB] font-finance" /></div>
        ${canManageCost ? `<div><label class="block font-bold mb-1">Harga Beli Terakhir *</label><input name="last_buy_price" type="number" step="any" min="0" required value="${item.last_buy_price ?? 0}" class="w-full px-3 py-2 rounded-xl bg-[#FAF6F0] border border-[#E5DACB] font-finance" /></div>` : ''}
      </div>
      <div class="flex justify-end gap-2 pt-2 border-t border-[#E5DACB]">
        <button type="button" onclick="window.KlassiekApp.closeModal()" class="px-4 py-2 rounded-xl border border-[#E5DACB] font-semibold">Batal</button>
        <button type="submit" class="px-4 py-2 rounded-xl bg-[#3E2415] text-white font-semibold">Simpan</button>
      </div>
    </form>
  `);

  document.getElementById('whRawEditForm')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const f = e.target;
    const payload = {
      code: f.code.value.trim(),
      name: f.name.value.trim(),
      unit: f.unit.value.trim(),
      min_stock: getNumericValue(f.min_stock, 0),
    };
    if (canManageCost && f.last_buy_price) {
      payload.last_buy_price = Number(f.last_buy_price.value) || 0;
    }
    await withSubmitGuard(f, async () => {
      try {
        await apiFetch(`/api/master/raw-materials/${item.id}`, {
          method: 'PUT',
          body: JSON.stringify(payload),
        });
        closeModal();
        showToast('Bahan baku diperbarui.', 'success');
        onDone();
      } catch (err) {
        showToast(err.message, 'error');
      }
    });
  });
}

function openCreateOpnameModal(onCreated) {
  openModal(`
    <div class="px-6 py-4 bg-[#3E2415] text-[#FAF6F0] flex justify-between items-center">
      <h3 class="font-bold text-base">Buat Sesi Stok Opname Baru</h3>
      <button onclick="window.KlassiekApp.closeModal()" class="p-1.5 rounded-xl text-[#E5DACB] hover:bg-white/10"><i data-lucide="x" class="w-4 h-4"></i></button>
    </div>
    <form id="createOpnameModalForm" class="p-6 space-y-3.5 text-xs">
      <div>
        <label class="block font-bold text-[#3E2415] mb-1">Tanggal Opname *</label>
        <input name="opname_date" type="date" required value="${new Date().toISOString().slice(0, 10)}" class="w-full px-3 py-2 rounded-xl bg-[#FAF6F0] border border-[#E5DACB]" />
      </div>
      <div>
        <label class="block font-bold text-[#3E2415] mb-1">Keterangan Sesi</label>
        <input name="notes" type="text" placeholder="Contoh: Stok Opname Mingguan" class="w-full px-3 py-2 rounded-xl bg-[#FAF6F0] border border-[#E5DACB]" />
      </div>
      <div class="flex justify-end gap-2 pt-2 border-t border-[#E5DACB]">
        <button type="button" onclick="window.KlassiekApp.closeModal()" class="px-4 py-2 rounded-xl border border-[#E5DACB] font-semibold">Batal</button>
        <button type="submit" class="px-5 py-2 rounded-xl bg-[#3E2415] text-white font-semibold">Buat & Input Fisik</button>
      </div>
    </form>
  `);

  document.getElementById('createOpnameModalForm')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const f = e.target;
    await withSubmitGuard(f, async () => {
      try {
        const resp = await apiFetch('/api/warehouse/opnames', {
          method: 'POST',
          body: JSON.stringify({
            opname_date: f.opname_date.value,
            notes: f.notes.value.trim() || 'Stok Opname Berkala',
          }),
        });
        closeModal();
        showToast(resp.message, 'success');
        onCreated(resp.opname);
      } catch (err) {
        showToast(err.message, 'error');
      }
    });
  });
}

function openOpnameDetailModal(opname, onDone) {
  const isDraft = opname.status === 'draft';
  const draftValues = new Map((opname.items || []).map((it) => [Number(it.raw_material_id), Number(it.physical_stock) || 0]));

  openModal(
    `
    <div class="px-6 py-4 bg-[#F3ECE1] border-b border-[#E5DACB] flex items-center justify-between shrink-0">
      <div>
        <h3 class="font-bold text-base text-[#3E2415]">${isDraft ? 'Edit / Input Fisik' : 'Rincian'} Stok Opname — ${escapeHtml(opname.opname_no)}</h3>
        <p class="text-[11px] text-[#6E5849]">${escapeHtml(formatDateOnly(opname.opname_date))} · Total Selisih: <strong class="font-finance text-[#3E2415]">${formatRupiah(opname.total_variance_value)}</strong></p>
      </div>
      <button onclick="window.KlassiekApp.closeModal()" class="p-1.5 rounded-xl text-[#6E5849] hover:bg-white/60"><i data-lucide="x" class="w-4 h-4"></i></button>
    </div>
    <div class="p-5 space-y-3 overflow-y-auto text-xs">
      <div>
        <label class="block font-bold text-[#3E2415] mb-1">Keterangan Sesi</label>
        <input id="opModalNotesInput" type="text" ${isDraft ? '' : 'disabled'} value="${escapeHtml(opname.notes || '')}" class="w-full px-3 py-2 rounded-xl bg-[#FAF6F0] border border-[#E5DACB] outline-none" />
      </div>
      <div class="overflow-x-auto border border-[#E5DACB] rounded-xl">
        <table class="w-full text-left border-collapse min-w-[600px]" data-dt-skip>
          <thead>
            <tr class="bg-[#F3ECE1] border-b border-[#E5DACB] text-[11px] font-bold text-[#6E5849] uppercase">
              <th class="py-2.5 pl-4 pr-3">Bahan Baku</th>
              <th class="py-2.5 px-3 text-right">Stok Sistem</th>
              <th class="py-2.5 px-3 text-right">Stok Fisik Aktual</th>
              <th class="py-2.5 px-3 text-right">Selisih Qty</th>
              <th class="py-2.5 pl-3 pr-4 text-right">Nilai Selisih</th>
            </tr>
          </thead>
          <tbody class="divide-y divide-[#E5DACB]/60">
            ${(opname.items || [])
              .map(
                (item) => `
                <tr>
                  <td class="py-2.5 pl-4 pr-3 font-semibold text-[#3E2415]">${escapeHtml(item.raw_material?.name || '-')} <span class="text-[#6E5849] font-normal">(${escapeHtml(item.raw_material?.unit || '')})</span></td>
                  <td class="py-2.5 px-3 text-right font-finance">${item.system_stock}</td>
                  <td class="py-2.5 px-3 text-right">
                    ${
                      isDraft
                        ? `<input data-op-item="${item.raw_material_id}" type="text" inputmode="decimal" data-an="qty" value="${item.physical_stock}" class="op-phys-input w-28 text-right px-2.5 py-1 rounded-lg bg-[#FAF6F0] border border-[#E5DACB] font-finance font-bold outline-none focus:border-[#B87A3D]" />`
                        : `<span class="font-finance font-bold">${item.physical_stock}</span>`
                    }
                  </td>
                  <td class="py-2.5 px-3 text-right font-finance font-bold ${
                    Number(item.variance_qty) < 0 ? 'text-[#B91C1C]' : Number(item.variance_qty) > 0 ? 'text-[#15803D]' : 'text-[#6E5849]'
                  }">${item.variance_qty}</td>
                  <td class="py-2.5 pl-3 pr-4 text-right font-finance font-bold ${
                    Number(item.variance_value) < 0 ? 'text-[#B91C1C]' : Number(item.variance_value) > 0 ? 'text-[#15803D]' : 'text-[#6E5849]'
                  }">${formatRupiah(item.variance_value)}</td>
                </tr>`
              )
              .join('')}
          </tbody>
        </table>
      </div>
    </div>
    <div class="px-6 py-3.5 bg-white border-t border-[#E5DACB] flex justify-end gap-2 shrink-0 text-xs">
      <button type="button" onclick="window.KlassiekApp.closeModal()" class="px-4 py-2 rounded-xl border border-[#E5DACB] font-semibold">Tutup</button>
      ${
        isDraft
          ? `${can('warehouse_opname.update') ? `<button id="saveOpnameModalDraftBtn" type="button" class="px-4 py-2 rounded-xl border border-[#3E2415] text-[#3E2415] hover:bg-[#F3ECE1] font-semibold">Simpan Hitungan</button>` : ''}
             ${can('special.approve_opname') ? `<button id="approveOpnameModalBtn" type="button" class="px-4 py-2 rounded-xl bg-[#B87A3D] hover:bg-[#9E652E] text-white font-semibold">Sahkan Stok Opname</button>` : ''}`
          : `<span class="px-3 py-2 rounded-xl bg-[#DCFCE7] text-[#15803D] font-bold">Telah Disahkan (${escapeHtml(opname.approved_by_user?.name || '-')})</span>`
      }
    </div>`,
    'max-w-4xl'
  );

  const dialog = document.getElementById('modalDialog');
  dialog?.addEventListener('input', (e) => {
    const inp = e.target.closest('.op-phys-input');
    if (inp) draftValues.set(Number(inp.dataset.opItem), getNumericValue(inp, 0));
  });

  const gatherPayload = () => ({
    notes: document.getElementById('opModalNotesInput')?.value.trim() || opname.notes,
    items: Array.from(draftValues.entries()).map(([raw_material_id, physical_stock]) => ({
      raw_material_id,
      physical_stock,
    })),
  });

  const saveDraftBtn = document.getElementById('saveOpnameModalDraftBtn');
  const approveOpBtn = document.getElementById('approveOpnameModalBtn');

  saveDraftBtn?.addEventListener('click', async () => {
    await withSubmitGuard([saveDraftBtn, approveOpBtn], async () => {
      try {
        const resp = await apiFetch(`/api/warehouse/opnames/${opname.id}`, {
          method: 'PUT',
          body: JSON.stringify(gatherPayload()),
        });
        closeModal();
        showToast(resp.message, 'success');
        onDone();
      } catch (err) {
        showToast(err.message, 'error');
      }
    });
  });

  approveOpBtn?.addEventListener('click', async () => {
    await withSubmitGuard([approveOpBtn, saveDraftBtn], async () => {
      try {
        await apiFetch(`/api/warehouse/opnames/${opname.id}`, {
          method: 'PUT',
          body: JSON.stringify(gatherPayload()),
        });
        const resp = await apiFetch(`/api/warehouse/opnames/${opname.id}/approve`, { method: 'POST' });
        closeModal();
        showToast(resp.message, 'success');
        onDone();
      } catch (err) {
        showToast(err.message, 'error');
      }
    }, { loadingText: 'Mengesahkan...' });
  });
}

function openOpeningStockModal(materials, onDone) {
  const nowDate = new Date();
  let openingDate = `${nowDate.getFullYear()}-${String(nowDate.getMonth() + 1).padStart(2, '0')}-${String(nowDate.getDate()).padStart(2, '0')}`;
  let notes = '';
  let rows = [{ raw_material_id: '', qty: '', unit_cost: '' }];

  const getMat = (id) => materials.find((m) => String(m.id) === String(id)) || null;

  const updateSummary = () => {
    const dialog = document.getElementById('modalDialog');
    if (!dialog) return;
    let grandTotal = 0;
    rows.forEach((r, idx) => {
      const q = Number(r.qty) || 0;
      const c = Number(r.unit_cost) || 0;
      const val = Math.round(q * c);
      grandTotal += val;
      const el = dialog.querySelector(`[data-os-val="${idx}"]`);
      if (el) el.textContent = formatRupiah(val);
    });
    const totalEl = document.getElementById('osGrandTotal');
    if (totalEl) totalEl.textContent = formatRupiah(grandTotal);
  };

  const renderModal = () => {
    openModal(
      `
      <div class="px-4 sm:px-6 py-3.5 sm:py-4 bg-[#3E2415] text-[#FAF6F0] flex items-start sm:items-center justify-between gap-3 shrink-0">
        <div class="min-w-0">
          <h3 class="font-bold text-sm sm:text-base leading-tight">Input Stok Awal Bahan Baku</h3>
          <p class="text-[11px] text-[#E5DACB]/80 mt-0.5 leading-snug">Menambah saldo awal persediaan (+qty) dan otomatis menjurnal Debit 1201 Persediaan / Kredit 3101 Modal Pemilik.</p>
        </div>
        <button type="button" onclick="window.KlassiekApp.closeModal()" class="p-1.5 rounded-xl text-[#E5DACB] hover:bg-white/10 shrink-0"><i data-lucide="x" class="w-4 h-4"></i></button>
      </div>
      <form id="openingStockModalForm" class="p-4 sm:p-6 space-y-4 text-xs overflow-y-auto">
        <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label class="block font-bold text-[#3E2415] mb-1">Tanggal Stok Awal</label>
            <input name="opening_date" type="date" value="${escapeHtml(openingDate)}" class="w-full px-3 py-2.5 sm:py-2 rounded-xl bg-[#FAF6F0] border border-[#E5DACB] outline-none focus:border-[#B87A3D]" />
          </div>
          <div>
            <label class="block font-bold text-[#3E2415] mb-1">Keterangan (Opsional)</label>
            <input name="notes" type="text" value="${escapeHtml(notes)}" placeholder="Contoh: Saldo awal gudang per pembukaan sistem" class="w-full px-3 py-2.5 sm:py-2 rounded-xl bg-[#FAF6F0] border border-[#E5DACB] outline-none focus:border-[#B87A3D]" />
          </div>
        </div>

        <div class="flex items-center justify-between pt-1">
          <label class="font-bold text-[#3E2415]">Daftar Bahan Baku</label>
          <button type="button" id="osAddRowBtn" class="px-2.5 py-1 rounded-lg bg-[#B87A3D]/10 text-[#B87A3D] font-bold hover:bg-[#B87A3D]/20">+ Tambah Baris</button>
        </div>

        <div class="space-y-3">
          ${rows
            .map((row, idx) => {
              const mat = getMat(row.raw_material_id);
              const hasExisting = mat && (Number(mat.current_stock) > 0 || mat.has_movements);
              const lineVal = Math.round((Number(row.qty) || 0) * (Number(row.unit_cost) || 0));
              return `
              <div class="p-3 sm:p-3.5 rounded-xl bg-[#FAF6F0] border ${hasExisting ? 'border-[#F59E0B]/70' : 'border-[#E5DACB]'} space-y-2.5">
                <div class="grid grid-cols-12 gap-2.5 sm:gap-2 items-end">
                  <div class="col-span-10 sm:col-span-5 min-w-0 order-1">
                    <label class="block text-[10px] font-bold text-[#6E5849] mb-1">Bahan Baku</label>
                    <select data-os-mat="${idx}" class="w-full px-2.5 py-2.5 sm:py-2 rounded-lg bg-white border border-[#E5DACB] text-xs outline-none focus:border-[#B87A3D]">
                      <option value="">Pilih Bahan Baku...</option>
                      ${materials
                        .map(
                          (m) =>
                            `<option value="${m.id}" ${String(row.raw_material_id) === String(m.id) ? 'selected' : ''}>${escapeHtml(m.name)} (Stok: ${m.current_stock} ${escapeHtml(m.unit)})</option>`
                        )
                        .join('')}
                    </select>
                  </div>
                  <div class="col-span-2 sm:col-span-1 flex justify-end sm:justify-center pb-2 order-2 sm:order-5">
                    <button type="button" data-os-rm="${idx}" class="p-1.5 rounded-lg text-[#B91C1C] hover:bg-[#FEE2E2] transition-colors ${rows.length <= 1 ? 'opacity-40 pointer-events-none' : ''}" title="Hapus baris">
                      <i data-lucide="trash-2" class="w-4 h-4"></i>
                    </button>
                  </div>
                  <div class="col-span-5 sm:col-span-2 order-3 sm:order-2">
                    <label class="block text-[10px] font-bold text-[#6E5849] mb-1 truncate">Qty Awal${mat ? ` (${escapeHtml(mat.unit)})` : ''}</label>
                    <input data-os-qty="${idx}" type="text" inputmode="decimal" data-an="qty" value="${escapeHtml(row.qty)}" placeholder="0" class="w-full px-2.5 py-2.5 sm:py-2 rounded-lg bg-white border border-[#E5DACB] font-finance outline-none focus:border-[#B87A3D]" />
                  </div>
                  <div class="col-span-7 sm:col-span-2 order-4 sm:order-3">
                    <label class="block text-[10px] font-bold text-[#6E5849] mb-1">Harga / Satuan</label>
                    <input data-os-cost="${idx}" type="number" step="any" min="0" value="${escapeHtml(row.unit_cost)}" placeholder="0" class="w-full px-2.5 py-2.5 sm:py-2 rounded-lg bg-white border border-[#E5DACB] font-finance outline-none focus:border-[#B87A3D]" />
                  </div>
                  <div class="col-span-12 sm:col-span-2 flex sm:block items-center justify-between pt-2 mt-0.5 border-t border-[#E5DACB]/70 sm:border-0 sm:pt-0 sm:mt-0 sm:text-right order-5 sm:order-4">
                    <label class="block text-[10px] font-bold text-[#6E5849] sm:mb-1">Nilai Aset</label>
                    <div data-os-val="${idx}" class="sm:py-2 font-finance font-bold text-sm sm:text-xs text-[#3E2415] whitespace-nowrap">${formatRupiah(lineVal)}</div>
                  </div>
                </div>
                ${
                  hasExisting
                    ? `<div class="flex items-start gap-1.5 px-2.5 py-2 rounded-lg bg-[#FEF3C7] text-[#92400E] text-[11px] leading-snug">
                         <i data-lucide="alert-triangle" class="w-3.5 h-3.5 shrink-0 mt-0.5"></i>
                         <span>Bahan ini sudah memiliki stok (${mat.current_stock} ${escapeHtml(mat.unit)}) atau riwayat mutasi. Input ini akan <strong>menambah (+qty)</strong> ke stok saat ini.</span>
                       </div>`
                    : ''
                }
              </div>`;
            })
            .join('')}
        </div>

        <div class="p-3.5 rounded-xl bg-[#F3ECE1] border border-[#E5DACB] flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
          <div class="text-[11px] text-[#6E5849] leading-snug">
            <strong class="text-[#3E2415]">Jurnal Otomatis:</strong> Debit <code>1201 Persediaan</code> / Kredit <code>3101 Modal Pemilik</code> (tidak memotong Kas/Bank &amp; tidak mengubah Laba Rugi).
          </div>
          <div class="flex sm:block items-center justify-between gap-2 pt-2 border-t border-[#E5DACB]/80 sm:border-0 sm:pt-0 sm:text-right shrink-0">
            <span class="block text-[10px] text-[#6E5849] uppercase font-bold">Total Nilai Awal</span>
            <span id="osGrandTotal" class="font-finance font-bold text-base text-[#3E2415] whitespace-nowrap">Rp 0</span>
          </div>
        </div>

        <div class="flex flex-col-reverse sm:flex-row sm:justify-end gap-2 pt-2 border-t border-[#E5DACB]">
          <button type="button" onclick="window.KlassiekApp.closeModal()" class="w-full sm:w-auto px-4 py-2.5 sm:py-2 rounded-xl border border-[#E5DACB] font-semibold">Batal</button>
          <button type="submit" class="w-full sm:w-auto px-5 py-2.5 sm:py-2 rounded-xl bg-[#0F766E] hover:bg-[#115E59] text-white font-semibold">Simpan Stok Awal</button>
        </div>
      </form>`,
      'max-w-3xl'
    );

    const dialog = document.getElementById('modalDialog');
    const osForm = document.getElementById('openingStockModalForm');
    updateSummary();

    osForm?.opening_date?.addEventListener('change', (e) => {
      openingDate = e.target.value;
    });
    osForm?.notes?.addEventListener('input', (e) => {
      notes = e.target.value;
    });

    document.getElementById('osAddRowBtn')?.addEventListener('click', () => {
      rows.push({ raw_material_id: '', qty: '', unit_cost: '' });
      renderModal();
    });

    dialog?.querySelectorAll('[data-os-mat]').forEach((s) =>
      s.addEventListener('change', (e) => {
        const idx = Number(s.dataset.osMat);
        rows[idx].raw_material_id = e.target.value;
        const m = getMat(e.target.value);
        if (m) {
          const defaultCost = Number(m.last_buy_price) > 0 ? Number(m.last_buy_price) : Number(m.standard_cost || 0);
          rows[idx].unit_cost = defaultCost > 0 ? String(defaultCost) : '';
        }
        renderModal();
      })
    );

    dialog?.querySelectorAll('[data-os-qty]').forEach((i) =>
      i.addEventListener('input', (e) => {
        const idx = Number(i.dataset.osQty);
        rows[idx].qty = e.target.value.trim() === '' ? '' : getNumericValue(e.target, 0);
        updateSummary();
      })
    );

    dialog?.querySelectorAll('[data-os-cost]').forEach((i) =>
      i.addEventListener('input', (e) => {
        const idx = Number(i.dataset.osCost);
        rows[idx].unit_cost = e.target.value.trim() === '' ? '' : Math.max(0, Number(e.target.value) || 0);
        updateSummary();
      })
    );

    dialog?.querySelectorAll('[data-os-rm]').forEach((b) =>
      b.addEventListener('click', () => {
        if (rows.length > 1) {
          rows.splice(Number(b.dataset.osRm), 1);
          renderModal();
        }
      })
    );

    document.getElementById('openingStockModalForm')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const f = e.target;
      const items = rows
        .filter((r) => r.raw_material_id && Number(r.qty) > 0)
        .map((r) => ({
          raw_material_id: Number(r.raw_material_id),
          qty: Number(r.qty),
          unit_cost: r.unit_cost === '' ? null : Number(r.unit_cost),
        }));

      if (items.length === 0) {
        showToast('Pilih minimal 1 bahan baku dengan Qty Awal lebih dari 0.', 'warning');
        return;
      }

      const payload = {
        opening_date: f.opening_date.value || null,
        notes: f.notes.value.trim() || null,
        items,
      };

      await withSubmitGuard(f, async () => {
        try {
          const resp = await apiFetch('/api/warehouse/opening-stock', {
            method: 'POST',
            body: JSON.stringify(payload),
          });
          closeModal();
          showToast(resp.message, 'success');
          onDone();
        } catch (err) {
          showToast(err.message, 'error');
        }
      }, { loadingText: 'Menyimpan...' });
    });
  };

  renderModal();
}

// 1. STOK GUDANG SAAT INI
export async function renderWarehouseStockView(container) {
  const { renderId, signal } = getViewRenderState();
  const canSeeAsset = canAny('warehouse_movements.read', 'purchases_stock_in.read', 'reports.read');
  const canCreateStockOut = can('warehouse_stock_out.create');
  const canInputOpeningStock = ['owner', 'superadmin'].includes(store.user?.role) && can('special.approve_opname');
  const canUpdateMat = can('master_raw_materials.update');
  const canDeleteMat = can('master_raw_materials.delete');
  let overview;
  try {
    overview = await fetchOverview(!canSeeAsset, signal);
  } catch (err) {
    if (isAbortError(err) || isViewRenderStale(renderId)) return;
    overview = { raw_materials: store.rawMaterials || [], total_asset_value: 0, movements: [] };
  }
  if (isViewRenderStale(renderId)) return;
  const materials = overview.raw_materials || [];
  const reload = () => renderWarehouseStockView(container);

  cleanupContainerUI(container);
  container.innerHTML = `
    <section class="flex flex-col sm:flex-row sm:items-center justify-between gap-3 animate-fade-up">
      <div>
        <h1 class="font-brand font-bold text-2xl text-[#3E2415]">Stok Gudang Saat Ini</h1>
        <p class="text-xs text-[#6E5849]">Pantau saldo stok bahan baku real-time, batas stok minimum, dan estimasi nilai aset gudang.</p>
      </div>
      <div class="w-full sm:w-auto flex flex-col sm:flex-row sm:flex-wrap sm:items-center gap-2 sm:gap-2.5">
        ${
          canSeeAsset
            ? `<div class="w-full sm:w-auto px-4 py-2.5 sm:py-2 rounded-xl bg-white border border-[#E5DACB] shadow-card flex sm:block items-center justify-between gap-2">
                 <span class="text-[11px] sm:text-[10.5px] text-[#6E5849] block">Estimasi Nilai Aset Gudang</span>
                 <span class="font-finance font-bold text-sm text-[#3E2415] whitespace-nowrap">${formatRupiah(overview.total_asset_value || 0)}</span>
               </div>`
            : ''
        }
        ${
          canInputOpeningStock || canCreateStockOut
            ? `<div class="grid ${canInputOpeningStock && canCreateStockOut ? 'grid-cols-2' : 'grid-cols-1'} sm:flex sm:items-center gap-2">
                 ${
                   canInputOpeningStock
                     ? `<button id="whOpeningStockBtn" class="inline-flex items-center justify-center gap-1.5 px-3 sm:px-4 py-2.5 rounded-xl bg-[#0F766E] hover:bg-[#115E59] text-white text-xs font-semibold shadow-xs whitespace-nowrap">
                          <i data-lucide="package-plus" class="w-4 h-4 shrink-0"></i> <span>Input Stok Awal</span>
                        </button>`
                     : ''
                 }
                 ${
                   canCreateStockOut
                     ? `<button id="whQuickStockOutBtn" class="inline-flex items-center justify-center gap-1.5 px-3 sm:px-4 py-2.5 rounded-xl bg-[#3E2415] hover:bg-[#2A170D] text-white text-xs font-semibold shadow-xs whitespace-nowrap">
                          <i data-lucide="arrow-up-right" class="w-4 h-4 text-[#B87A3D] shrink-0"></i> <span>Catat Stock Out</span>
                        </button>`
                     : ''
                 }
               </div>`
            : ''
        }
      </div>
    </section>

    <section class="bg-white rounded-2xl border border-[#E5DACB] shadow-card overflow-hidden animate-fade-up">
      <div class="overflow-x-auto">
        <table id="whOverviewTable" class="w-full text-left border-collapse min-w-[780px]">
          <thead>
            <tr class="bg-[#F3ECE1] border-b border-[#E5DACB] text-[11px] font-bold text-[#6E5849] uppercase">
              <th class="py-3 pl-5 pr-3">Kode</th>
              <th class="py-3 px-3">Bahan Baku</th>
              <th class="py-3 px-3">Satuan</th>
              <th class="py-3 px-3 text-right">Stok Saat Ini</th>
              <th class="py-3 px-3 text-right">Batas Min</th>
              ${canSeeAsset ? '<th class="py-3 px-3 text-right">Harga Beli</th><th class="py-3 px-3 text-right">Nilai Aset</th>' : ''}
              <th class="py-3 px-3">Status</th>
              <th class="py-3 pl-3 pr-5 text-right">Action</th>
            </tr>
          </thead>
          <tbody class="divide-y divide-[#E5DACB]/60 text-xs">
            ${materials
              .map(
                (m) => `
                <tr class="hover:bg-[#FAF6F0]/80">
                  <td class="py-3 pl-5 pr-3 font-finance font-bold text-[#6E5849]">${escapeHtml(m.code)}</td>
                  <td class="py-3 px-3 font-bold text-[#3E2415]">${escapeHtml(m.name)}</td>
                  <td class="py-3 px-3 text-[#6E5849]">${escapeHtml(m.unit)}</td>
                  <td class="py-3 px-3 text-right font-finance font-bold text-[#3E2415]" data-order="${Number(m.current_stock) || 0}">${m.current_stock}</td>
                  <td class="py-3 px-3 text-right font-finance text-[#6E5849]" data-order="${Number(m.min_stock) || 0}">${m.min_stock}</td>
                  ${
                    canSeeAsset
                      ? `<td class="py-3 px-3 text-right font-finance" data-order="${Number(m.last_buy_price) || 0}">${formatRupiah(m.last_buy_price)}</td>
                         <td class="py-3 px-3 text-right font-finance font-bold text-[#3E2415]" data-order="${Number(m.asset_value) || 0}">${formatRupiah(m.asset_value)}</td>`
                      : ''
                  }
                  <td class="py-3 px-3">
                    <span class="px-2.5 py-0.5 rounded-lg text-[11px] font-bold ${
                      m.status === 'Habis'
                        ? 'bg-[#FEE2E2] text-[#B91C1C]'
                        : m.status === 'Menipis'
                          ? 'bg-[#FEF3C7] text-[#B45309]'
                          : 'bg-[#DCFCE7] text-[#15803D]'
                    }">${escapeHtml(m.status)}</span>
                  </td>
                  <td class="py-3 pl-3 pr-5 text-right whitespace-nowrap space-x-1">
                    ${
                      canCreateStockOut
                        ? `<button data-so-id="${m.id}" class="wh-row-so inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-[#FAF6F0] border border-[#E5DACB] hover:bg-[#F3ECE1] text-[#3E2415] font-semibold">
                             <i data-lucide="arrow-up-right" class="w-3.5 h-3.5 text-[#B87A3D]"></i> Stock Out
                           </button>`
                        : ''
                    }
                    ${
                      canUpdateMat
                        ? `<button data-edit-id="${m.id}" class="wh-row-edit inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-[#F3ECE1] hover:bg-[#E5DACB] text-[#3E2415] font-semibold">
                             <i data-lucide="pencil" class="w-3.5 h-3.5"></i> Edit
                           </button>`
                        : ''
                    }
                    ${
                      canDeleteMat
                        ? `<button data-del-id="${m.id}" class="wh-row-del inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-[#FEE2E2] hover:bg-[#B91C1C] hover:text-white text-[#B91C1C] font-semibold transition-colors">
                             <i data-lucide="trash-2" class="w-3.5 h-3.5"></i> Delete
                           </button>`
                        : ''
                    }
                    ${!canCreateStockOut && !canUpdateMat && !canDeleteMat ? '<span class="text-[#6E5849]">-</span>' : ''}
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

  document.getElementById('whOpeningStockBtn')?.addEventListener('click', () => openOpeningStockModal(materials, reload));
  document.getElementById('whQuickStockOutBtn')?.addEventListener('click', () => window.KlassiekApp.navigateTo('warehouse-stock-out'));
  document.getElementById('whOverviewTable')?.addEventListener('click', (e) => {
    const soBtn = e.target.closest('.wh-row-so');
    if (soBtn) {
      openCreateStockOutModal(materials, soBtn.dataset.soId, reload);
      return;
    }
    const editBtn = e.target.closest('.wh-row-edit');
    if (editBtn) {
      const mat = materials.find((x) => String(x.id) === String(editBtn.dataset.editId));
      if (mat) openRawMaterialEditModal(mat, reload);
      return;
    }
    const delBtn = e.target.closest('.wh-row-del');
    if (delBtn) {
      const mat = materials.find((x) => String(x.id) === String(delBtn.dataset.delId));
      openConfirmDeleteModal({
        title: 'Hapus Bahan Baku',
        message: `Yakin ingin menghapus bahan baku "${mat?.name || ''}"?`,
        onConfirm: async () => {
          await apiFetch(`/api/master/raw-materials/${delBtn.dataset.delId}`, { method: 'DELETE' });
          showToast('Bahan baku dihapus.', 'success');
          reload();
        },
      });
    }
  });
}

// 2. STOCK OUT BAHAN BAKU
export async function renderWarehouseStockOutView(container) {
  const { renderId, signal } = getViewRenderState();
  const canSeeAsset = canAny('warehouse_movements.read', 'purchases_stock_in.read', 'reports.read');
  const canCreateSo = can('warehouse_stock_out.create');
  const canUpdateSo = can('warehouse_stock_out.update');
  const canDeleteSo = can('warehouse_stock_out.delete');
  let overview;
  try {
    overview = await fetchOverview(!canSeeAsset, signal);
  } catch (err) {
    if (isAbortError(err) || isViewRenderStale(renderId)) return;
    overview = { raw_materials: store.rawMaterials || [], total_asset_value: 0, movements: [] };
  }
  if (isViewRenderStale(renderId)) return;
  const materials = overview.raw_materials || [];
  const stockOutMoves = (overview.movements || []).filter((mv) => mv.type === 'stock_out' && mv.reference_type === 'stock_out_manual');
  const reload = () => renderWarehouseStockOutView(container);

  cleanupContainerUI(container);
  container.innerHTML = `
    <section class="flex flex-col sm:flex-row sm:items-center justify-between gap-3 animate-fade-up">
      <div>
        <h1 class="font-brand font-bold text-2xl text-[#3E2415]">Stock Out Bahan Baku</h1>
        <p class="text-xs text-[#6E5849]">Daftar catatan pengambilan bahan baku dari gudang ke area bar/dapur.</p>
      </div>
      ${
        canCreateSo
          ? `<button id="whAddStockOutBtn" class="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#3E2415] hover:bg-[#2A170D] text-white text-xs font-semibold shadow-xs self-start">
               <i data-lucide="plus" class="w-4 h-4 text-[#B87A3D]"></i> Catat Stock Out
             </button>`
          : ''
      }
    </section>

    <section class="bg-white rounded-2xl border border-[#E5DACB] shadow-card overflow-hidden animate-fade-up">
      <div class="overflow-x-auto">
        <table id="whStockOutTable" class="w-full text-left border-collapse min-w-[740px]">
          <thead>
            <tr class="bg-[#F3ECE1] border-b border-[#E5DACB] text-[11px] font-bold text-[#6E5849] uppercase">
              <th class="py-3 pl-5 pr-3">Waktu</th>
              <th class="py-3 px-3">Bahan Baku</th>
              <th class="py-3 px-3 text-right">Qty Keluar</th>
              <th class="py-3 px-3 text-right">Stok Sebelum</th>
              <th class="py-3 px-3 text-right">Stok Sesudah</th>
              <th class="py-3 px-3">Petugas</th>
              <th class="py-3 px-3">Keterangan</th>
              <th class="py-3 pl-3 pr-5 text-right">Action</th>
            </tr>
          </thead>
          <tbody class="divide-y divide-[#E5DACB]/60 text-xs">
            ${stockOutMoves
              .map(
                (mv) => `
                <tr class="hover:bg-[#FAF6F0]/80">
                  <td class="py-3 pl-5 pr-3 text-[#6E5849] whitespace-nowrap" data-order="${Date.parse(mv.created_at) || 0}">${escapeHtml(formatDateTime(mv.created_at))}</td>
                  <td class="py-3 px-3 font-bold text-[#3E2415]">${escapeHtml(mv.raw_material?.name || '-')}</td>
                  <td class="py-3 px-3 text-right font-finance font-bold text-[#B45309]" data-order="${Number(mv.qty) || 0}">${mv.qty} ${escapeHtml(mv.raw_material?.unit || '')}</td>
                  <td class="py-3 px-3 text-right font-finance text-[#6E5849]" data-order="${Number(mv.stock_before) || 0}">${mv.stock_before}</td>
                  <td class="py-3 px-3 text-right font-finance font-bold text-[#3E2415]" data-order="${Number(mv.stock_after) || 0}">${mv.stock_after}</td>
                  <td class="py-3 px-3">${escapeHtml(mv.user?.name || '-')}</td>
                  <td class="py-3 px-3 text-[#6E5849]">${escapeHtml(mv.notes || '-')}</td>
                  <td class="py-3 pl-3 pr-5 text-right whitespace-nowrap space-x-1">
                    ${
                      canUpdateSo
                        ? `<button data-edit="${mv.id}" class="so-edit inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-[#F3ECE1] hover:bg-[#E5DACB] text-[#3E2415] font-semibold">
                             <i data-lucide="pencil" class="w-3.5 h-3.5"></i> Edit
                           </button>`
                        : ''
                    }
                    ${
                      canDeleteSo
                        ? `<button data-del="${mv.id}" class="so-del inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-[#FEE2E2] hover:bg-[#B91C1C] hover:text-white text-[#B91C1C] font-semibold transition-colors">
                             <i data-lucide="trash-2" class="w-3.5 h-3.5"></i> Delete
                           </button>`
                        : ''
                    }
                    ${!canUpdateSo && !canDeleteSo ? '<span class="text-[#6E5849]">-</span>' : ''}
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

  document.getElementById('whAddStockOutBtn')?.addEventListener('click', () => openCreateStockOutModal(materials, '', reload));
  document.getElementById('whStockOutTable')?.addEventListener('click', (e) => {
    const editBtn = e.target.closest('.so-edit');
    if (editBtn) {
      const mv = stockOutMoves.find((x) => String(x.id) === String(editBtn.dataset.edit));
      if (mv) openEditStockOutModal(mv, reload);
      return;
    }
    const delBtn = e.target.closest('.so-del');
    if (delBtn) {
      const mv = stockOutMoves.find((x) => String(x.id) === String(delBtn.dataset.del));
      openConfirmDeleteModal({
        title: 'Hapus Catatan Stock Out',
        message: `Menghapus Stock Out "${mv?.raw_material?.name || ''}" (${mv?.qty || 0} ${mv?.raw_material?.unit || ''}) akan mengembalikan stok gudang.`,
        onConfirm: async () => {
          await apiFetch(`/api/warehouse/stock-out/${delBtn.dataset.del}`, { method: 'DELETE' });
          showToast('Catatan Stock Out dihapus & stok dikembalikan.', 'success');
          reload();
        },
      });
    }
  });
}

// 3. STOK OPNAME
export async function renderWarehouseOpnameView(container) {
  const { renderId, signal } = getViewRenderState();
  const canCreateOp = can('warehouse_opname.create');
  const canUpdateOp = can('warehouse_opname.update');
  const canDeleteOp = can('warehouse_opname.delete');
  let opnames = [];
  try {
    const opResp = await apiFetch('/api/warehouse/opnames', { signal });
    if (isViewRenderStale(renderId)) return;
    opnames = opResp.opnames || [];
  } catch (err) {
    if (isAbortError(err) || isViewRenderStale(renderId)) return;
    showToast(err.message, 'error');
  }
  if (isViewRenderStale(renderId)) return;
  const reload = () => renderWarehouseOpnameView(container);

  cleanupContainerUI(container);
  container.innerHTML = `
    <section class="flex flex-col sm:flex-row sm:items-center justify-between gap-3 animate-fade-up">
      <div>
        <h1 class="font-brand font-bold text-2xl text-[#3E2415]">Stok Opname Gudang</h1>
        <p class="text-xs text-[#6E5849]">Audit stok fisik gudang berkala, hitung selisih nilai persediaan, dan sahkan penyesuaian ke buku besar.</p>
      </div>
      ${
        canCreateOp
          ? `<button id="whCreateOpnameBtn" class="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#3E2415] hover:bg-[#2A170D] text-white text-xs font-semibold shadow-xs self-start">
               <i data-lucide="plus" class="w-4 h-4 text-[#B87A3D]"></i> Buat Sesi Opname
             </button>`
          : ''
      }
    </section>

    <section class="bg-white rounded-2xl border border-[#E5DACB] shadow-card overflow-hidden animate-fade-up">
      <div class="overflow-x-auto">
        <table id="whOpnamesIndexTable" class="w-full text-left border-collapse min-w-[740px]">
          <thead>
            <tr class="bg-[#F3ECE1] border-b border-[#E5DACB] text-[11px] font-bold text-[#6E5849] uppercase">
              <th class="py-3 pl-5 pr-3">No. Opname</th>
              <th class="py-3 px-3">Tanggal</th>
              <th class="py-3 px-3">Petugas</th>
              <th class="py-3 px-3">Keterangan</th>
              <th class="py-3 px-3 text-right">Total Nilai Selisih</th>
              <th class="py-3 px-3">Status</th>
              <th class="py-3 pl-3 pr-5 text-right">Action</th>
            </tr>
          </thead>
          <tbody class="divide-y divide-[#E5DACB]/60 text-xs">
            ${opnames
              .map(
                (op) => `
                <tr class="hover:bg-[#FAF6F0]/80">
                  <td class="py-3 pl-5 pr-3 font-finance font-bold text-[#3E2415]">${escapeHtml(op.opname_no)}</td>
                  <td class="py-3 px-3 whitespace-nowrap" data-order="${Date.parse(op.opname_date) || 0}">${escapeHtml(formatDateOnly(op.opname_date))}</td>
                  <td class="py-3 px-3">${escapeHtml(op.user?.name || '-')}</td>
                  <td class="py-3 px-3 text-[#6E5849]">${escapeHtml(op.notes || '-')}</td>
                  <td class="py-3 px-3 text-right font-finance font-bold ${
                    Number(op.total_variance_value) < 0 ? 'text-[#B91C1C]' : Number(op.total_variance_value) > 0 ? 'text-[#15803D]' : 'text-[#3E2415]'
                  }" data-order="${Number(op.total_variance_value) || 0}">${formatRupiah(op.total_variance_value)}</td>
                  <td class="py-3 px-3">
                    <span class="px-2 py-0.5 rounded-lg text-[10.5px] font-bold ${
                      op.status === 'approved' ? 'bg-[#DCFCE7] text-[#15803D]' : 'bg-[#FEF3C7] text-[#B45309]'
                    }">${op.status === 'approved' ? 'Disahkan' : 'Draft'}</span>
                  </td>
                  <td class="py-3 pl-3 pr-5 text-right whitespace-nowrap space-x-1">
                    <button data-edit="${op.id}" class="op-edit inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-[#F3ECE1] hover:bg-[#E5DACB] text-[#3E2415] font-semibold">
                      <i data-lucide="${op.status === 'draft' && canUpdateOp ? 'pencil' : 'eye'}" class="w-3.5 h-3.5"></i> ${op.status === 'draft' && canUpdateOp ? 'Edit / Hitung' : 'Detail'}
                    </button>
                    ${
                      op.status === 'draft' && canDeleteOp
                        ? `<button data-del="${op.id}" class="op-del inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-[#FEE2E2] hover:bg-[#B91C1C] hover:text-white text-[#B91C1C] font-semibold transition-colors">
                             <i data-lucide="trash-2" class="w-3.5 h-3.5"></i> Delete
                           </button>`
                        : ''
                    }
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

  document.getElementById('whCreateOpnameBtn')?.addEventListener('click', () => {
    openCreateOpnameModal((created) => {
      if (created) {
        openOpnameDetailModal(created, reload);
      } else {
        reload();
      }
    });
  });

  document.getElementById('whOpnamesIndexTable')?.addEventListener('click', (e) => {
    const editBtn = e.target.closest('.op-edit');
    if (editBtn) {
      const op = opnames.find((x) => String(x.id) === String(editBtn.dataset.edit));
      if (op) openOpnameDetailModal(op, reload);
      return;
    }
    const delBtn = e.target.closest('.op-del');
    if (delBtn) {
      const op = opnames.find((x) => String(x.id) === String(delBtn.dataset.del));
      openConfirmDeleteModal({
        title: 'Hapus Draft Stok Opname',
        message: `Yakin ingin menghapus sesi draft Stok Opname "${op?.opname_no || ''}"?`,
        onConfirm: async () => {
          await apiFetch(`/api/warehouse/opnames/${delBtn.dataset.del}`, { method: 'DELETE' });
          showToast('Draft Stok Opname dihapus.', 'success');
          reload();
        },
      });
    }
  });
}

// 4. KARTU MUTASI GUDANG
function getMovementTargetView(mv) {
  if (mv.reference_type === 'sale' || mv.reference_type === 'sale_void') {
    return { view: 'history', label: 'Lihat Riwayat POS' };
  }
  if (mv.reference_type === 'purchase' || mv.reference_type === 'purchase_void' || mv.type === 'stock_in') {
    return { view: 'purchases-stock-in', label: 'Lihat Stock In' };
  }
  if (mv.type === 'stock_opname' || mv.reference_type === 'stock_opname') {
    return { view: 'warehouse-opname', label: 'Lihat Opname' };
  }
  if (mv.type === 'stock_out') {
    return { view: 'warehouse-stock-out', label: 'Lihat Stock Out' };
  }
  return { view: 'warehouse', label: 'Lihat Gudang' };
}

function getMovementBadge(mv) {
  if (mv.type === 'opening_stock' || mv.reference_type === 'opening_stock') {
    return { cls: 'bg-[#CCFBF1] text-[#0F766E]', text: 'STOK AWAL' };
  }
  if (mv.reference_type === 'sale') {
    return { cls: 'bg-[#E0E7FF] text-[#3730A3]', text: 'OTOMATIS POS' };
  }
  if (mv.reference_type === 'sale_void') {
    return { cls: 'bg-[#DCFCE7] text-[#15803D]', text: 'BATAL POS (VOID)' };
  }
  if (mv.type === 'stock_in') {
    return { cls: 'bg-[#DCFCE7] text-[#15803D]', text: 'STOCK IN' };
  }
  if (mv.type === 'stock_out') {
    return { cls: 'bg-[#FEF3C7] text-[#B45309]', text: 'STOCK OUT' };
  }
  return { cls: 'bg-[#F3ECE1] text-[#3E2415]', text: String(mv.type || '').toUpperCase().replace('_', ' ') };
}

export async function renderWarehouseMovementsView(container) {
  const { renderId, signal } = getViewRenderState();
  let moves = [];
  let materials = store.rawMaterials || [];
  let pagination = { current_page: 1, last_page: 1, per_page: movementsFilter.perPage, total: 0, from: 0, to: 0 };

  if (store.isOnline) {
    try {
      const qs = new URLSearchParams({
        page: String(movementsFilter.page),
        per_page: String(movementsFilter.perPage),
        type: movementsFilter.type,
        raw_material_id: movementsFilter.rawMaterialId,
        start_date: movementsFilter.startDate,
        end_date: movementsFilter.endDate,
        search: movementsFilter.search,
      }).toString();
      const resp = await apiFetch(`/api/warehouse/movements?${qs}`, { signal });
      if (isViewRenderStale(renderId)) return;
      moves = resp.movements || [];
      pagination = resp.pagination || pagination;
      if (Array.isArray(resp.raw_materials) && resp.raw_materials.length > 0) {
        materials = resp.raw_materials;
      }
    } catch (err) {
      if (isAbortError(err) || isViewRenderStale(renderId)) return;
      showToast(err.message, 'error');
    }
  } else {
    showToast('Mutasi gudang lengkap memerlukan koneksi online.', 'warning');
  }

  if (isViewRenderStale(renderId)) return;

  const reload = () => renderWarehouseMovementsView(container);

  cleanupContainerUI(container);
  container.innerHTML = `
    <section class="flex flex-col sm:flex-row sm:items-center justify-between gap-3 animate-fade-up">
      <div>
        <h1 class="font-brand font-bold text-2xl text-[#3E2415]">Kartu Mutasi Gudang</h1>
        <p class="text-xs text-[#6E5849]">Histori lengkap pergerakan bahan baku (Stock In pembelian, pemotongan otomatis POS, Stock Out manual, Void, dan Opname).</p>
      </div>
      <div class="px-3.5 py-2 rounded-xl bg-white border border-[#E5DACB] shadow-card text-xs self-start">
        <span class="text-[#6E5849]">Total Mutasi:</span>
        <strong class="font-finance text-[#3E2415] ml-1">${pagination.total} baris</strong>
      </div>
    </section>

    <section class="bg-white rounded-2xl border border-[#E5DACB] shadow-card p-4 animate-fade-up">
      <form id="whMovementsFilterForm" class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-2.5 text-xs">
        <input name="search" type="text" placeholder="Cari bahan, petugas, catatan..." value="${escapeHtml(movementsFilter.search)}" class="lg:col-span-2 px-3 py-2 rounded-xl bg-[#FAF6F0] border border-[#E5DACB] outline-none focus:border-[#B87A3D]" />
        <select name="raw_material_id" data-s2-skip class="px-3 py-2 rounded-xl bg-[#FAF6F0] border border-[#E5DACB] outline-none focus:border-[#B87A3D]">
          <option value="all">Semua Bahan Baku</option>
          ${materials.map((m) => `<option value="${m.id}" ${String(movementsFilter.rawMaterialId) === String(m.id) ? 'selected' : ''}>${escapeHtml(m.name)} (${escapeHtml(m.unit)})</option>`).join('')}
        </select>
        <select name="type" data-s2-skip class="px-3 py-2 rounded-xl bg-[#FAF6F0] border border-[#E5DACB] outline-none focus:border-[#B87A3D]">
          <option value="all" ${movementsFilter.type === 'all' ? 'selected' : ''}>Semua Tipe</option>
          <option value="opening_stock" ${movementsFilter.type === 'opening_stock' ? 'selected' : ''}>Stok Awal</option>
          <option value="stock_in" ${movementsFilter.type === 'stock_in' ? 'selected' : ''}>Stock In (Beli/Void)</option>
          <option value="stock_out" ${movementsFilter.type === 'stock_out' ? 'selected' : ''}>Stock Out (POS/Manual)</option>
          <option value="stock_opname" ${movementsFilter.type === 'stock_opname' ? 'selected' : ''}>Stok Opname</option>
        </select>
        <input name="start_date" type="date" value="${escapeHtml(movementsFilter.startDate)}" title="Tanggal mulai" class="px-2.5 py-2 rounded-xl bg-[#FAF6F0] border border-[#E5DACB] outline-none focus:border-[#B87A3D]" />
        <div class="flex gap-1.5">
          <input name="end_date" type="date" value="${escapeHtml(movementsFilter.endDate)}" title="Tanggal selesai" class="min-w-0 flex-1 px-2.5 py-2 rounded-xl bg-[#FAF6F0] border border-[#E5DACB] outline-none focus:border-[#B87A3D]" />
          <button type="submit" class="px-3 py-2 rounded-xl bg-[#3E2415] hover:bg-[#2A170D] text-white font-semibold shrink-0">Filter</button>
          <button id="whMoveResetBtn" type="button" title="Reset Filter" class="px-2.5 py-2 rounded-xl border border-[#E5DACB] hover:bg-[#F3ECE1] text-[#6E5849] shrink-0">
            <i data-lucide="rotate-ccw" class="w-3.5 h-3.5"></i>
          </button>
        </div>
      </form>
    </section>

    <section class="bg-white rounded-2xl border border-[#E5DACB] shadow-card overflow-hidden animate-fade-up">
      <div class="overflow-x-auto">
        <table id="whMovementsTable" data-dt-skip class="w-full text-left border-collapse min-w-[780px]">
          <thead>
            <tr class="bg-[#F3ECE1] border-b border-[#E5DACB] text-[11px] font-bold text-[#6E5849] uppercase">
              <th class="py-3 pl-5 pr-3">Waktu</th>
              <th class="py-3 px-3">Bahan Baku</th>
              <th class="py-3 px-3">Tipe</th>
              <th class="py-3 px-3 text-right">Qty Mutasi</th>
              <th class="py-3 px-3 text-right">Sebelum</th>
              <th class="py-3 px-3 text-right">Sesudah</th>
              <th class="py-3 px-3">Petugas</th>
              <th class="py-3 px-3">Keterangan</th>
              <th class="py-3 pl-3 pr-5 text-right">Action</th>
            </tr>
          </thead>
          <tbody class="divide-y divide-[#E5DACB]/60 text-xs">
            ${
              moves.length === 0
                ? `<tr><td colspan="9" class="py-10 text-center text-[#6E5849]">Tidak ada mutasi gudang yang cocok dengan filter.</td></tr>`
                : moves
                    .map((mv) => {
                      const target = getMovementTargetView(mv);
                      const badge = getMovementBadge(mv);
                      return `
                      <tr class="hover:bg-[#FAF6F0]/80">
                        <td class="py-3 pl-5 pr-3 text-[#6E5849] whitespace-nowrap">${escapeHtml(formatDateTime(mv.created_at))}</td>
                        <td class="py-3 px-3 font-bold text-[#3E2415]">${escapeHtml(mv.raw_material?.name || '-')}</td>
                        <td class="py-3 px-3">
                          <span class="px-2 py-0.5 rounded-lg text-[10.5px] font-bold whitespace-nowrap ${badge.cls}">${badge.text}</span>
                        </td>
                        <td class="py-3 px-3 text-right font-finance font-bold">${mv.qty} ${escapeHtml(mv.raw_material?.unit || '')}</td>
                        <td class="py-3 px-3 text-right font-finance text-[#6E5849]">${mv.stock_before}</td>
                        <td class="py-3 px-3 text-right font-finance font-bold text-[#3E2415]">${mv.stock_after}</td>
                        <td class="py-3 px-3">${escapeHtml(mv.user?.name || '-')}</td>
                        <td class="py-3 px-3 text-[#6E5849]">${escapeHtml(mv.notes || '-')}</td>
                        <td class="py-3 pl-3 pr-5 text-right whitespace-nowrap">
                          <button data-nav-view="${target.view}" class="mv-nav inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-[#FAF6F0] border border-[#E5DACB] hover:bg-[#F3ECE1] text-[#3E2415] font-semibold transition-colors">
                            <i data-lucide="arrow-up-right" class="w-3.5 h-3.5 text-[#B87A3D]"></i> ${target.label}
                          </button>
                        </td>
                      </tr>`;
                    })
                    .join('')
            }
          </tbody>
        </table>
      </div>
      <div class="px-5 py-3 bg-[#FAF6F0] border-t border-[#E5DACB] flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs text-[#6E5849]">
        <span>Menampilkan <strong class="text-[#3E2415] font-finance">${pagination.from}–${pagination.to}</strong> dari <strong class="text-[#3E2415] font-finance">${pagination.total}</strong> mutasi</span>
        <div class="flex items-center gap-2">
          <button id="whMovePrevBtn" type="button" ${pagination.current_page <= 1 ? 'disabled' : ''} class="px-3 py-1.5 rounded-lg border border-[#E5DACB] bg-white hover:bg-[#F3ECE1] disabled:opacity-40 font-semibold text-[#3E2415]">Sebelumnya</button>
          <span class="font-finance font-bold text-[#3E2415]">Hal ${pagination.current_page} / ${pagination.last_page}</span>
          <button id="whMoveNextBtn" type="button" ${pagination.current_page >= pagination.last_page ? 'disabled' : ''} class="px-3 py-1.5 rounded-lg border border-[#E5DACB] bg-white hover:bg-[#F3ECE1] disabled:opacity-40 font-semibold text-[#3E2415]">Berikutnya</button>
        </div>
      </div>
    </section>
  `;

  refreshIcons();

  document.getElementById('whMovementsFilterForm')?.addEventListener('submit', (e) => {
    e.preventDefault();
    const f = e.target;
    movementsFilter.search = f.search.value.trim();
    movementsFilter.rawMaterialId = f.raw_material_id.value;
    movementsFilter.type = f.type.value;
    movementsFilter.startDate = f.start_date.value;
    movementsFilter.endDate = f.end_date.value;
    movementsFilter.page = 1;
    reload();
  });

  document.getElementById('whMoveResetBtn')?.addEventListener('click', () => {
    movementsFilter.search = '';
    movementsFilter.rawMaterialId = 'all';
    movementsFilter.type = 'all';
    movementsFilter.startDate = '';
    movementsFilter.endDate = '';
    movementsFilter.page = 1;
    reload();
  });

  document.getElementById('whMovePrevBtn')?.addEventListener('click', () => {
    if (movementsFilter.page > 1) {
      movementsFilter.page--;
      reload();
    }
  });

  document.getElementById('whMoveNextBtn')?.addEventListener('click', () => {
    if (movementsFilter.page < pagination.last_page) {
      movementsFilter.page++;
      reload();
    }
  });

  document.getElementById('whMovementsTable')?.addEventListener('click', (e) => {
    const navBtn = e.target.closest('.mv-nav');
    if (navBtn && navBtn.dataset.navView) {
      window.KlassiekApp.navigateTo(navBtn.dataset.navView);
    }
  });
}
