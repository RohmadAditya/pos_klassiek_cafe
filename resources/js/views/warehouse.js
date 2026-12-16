import { apiFetch } from '../api.js';
import { idbSet } from '../pwa/idb.js';
import { enqueueOfflineAction } from '../pwa/sync.js';
import { hasRole, refreshIcons, store } from '../state.js';
import { showToast, updateTopbarStatus } from '../ui/shell.js';
import { escapeHtml, formatDateOnly, formatDateTime, formatRupiah } from '../utils/format.js';

let stockOutRows = [{ raw_material_id: '', qty: '' }];
let selectedOpnameId = null;

export async function renderWarehouseView(container) {
  const isKasir = hasRole('kasir');
  if (isKasir && store.warehouseTab !== 'stock_out' && store.warehouseTab !== 'overview') {
    store.warehouseTab = 'stock_out';
  }

  let overview = {
    raw_materials: store.rawMaterials || [],
    total_asset_value: 0,
    movements: [],
  };
  let opnames = [];

  if (store.isOnline) {
    try {
      overview = await apiFetch('/api/warehouse/overview');
      store.rawMaterials = overview.raw_materials || [];
      await idbSet('raw_materials', store.rawMaterials);

      if (!isKasir) {
        const opResp = await apiFetch('/api/warehouse/opnames');
        opnames = opResp.opnames || [];
      }
    } catch (_) {}
  }

  const materials = overview.raw_materials || [];
  const tabs = isKasir
    ? [
        { id: 'stock_out', label: 'Form Stock Out (Bahan Siap Digunakan)' },
        { id: 'overview', label: 'Stok Saat Ini' },
      ]
    : [
        { id: 'overview', label: 'Stok Saat Ini' },
        { id: 'stock_out', label: 'Form Stock Out' },
        { id: 'opname', label: 'Stok Opname' },
        { id: 'movements', label: 'Kartu Mutasi Gudang' },
      ];

  container.innerHTML = `
    <section class="flex flex-col sm:flex-row sm:items-center justify-between gap-3 animate-fade-up">
      <div>
        <h1 class="font-brand font-bold text-2xl text-[#3E2415]">Gudang & Pengendalian Stok Bahan Baku</h1>
        <p class="text-xs text-[#6E5849]">Pantau Stok Saat Ini secara real-time, catat Stock Out harian, dan lakukan audit Stok Opname berkala.</p>
      </div>
      ${
        !isKasir
          ? `<div class="px-4 py-2.5 rounded-2xl bg-white border border-[#E5DACB] shadow-card">
               <span class="text-[11px] text-[#6E5849] block">Estimasi Nilai Aset Gudang</span>
               <span class="font-finance font-bold text-base text-[#3E2415]">${formatRupiah(overview.total_asset_value || 0)}</span>
             </div>`
          : ''
      }
    </section>

    <div class="flex flex-wrap gap-2">
      ${tabs
        .map(
          (t) => `
          <button data-wh-tab="${t.id}" class="wh-tab-btn px-4 py-2 rounded-xl text-xs font-semibold transition-all ${
            store.warehouseTab === t.id
              ? 'bg-[#3E2415] text-white shadow-xs'
              : 'bg-white border border-[#E5DACB] text-[#6E5849] hover:text-[#3E2415]'
          }">${t.label}</button>`
        )
        .join('')}
    </div>

    <div id="warehouseTabBody"></div>
  `;

  container.querySelectorAll('.wh-tab-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      store.warehouseTab = btn.dataset.whTab;
      renderWarehouseView(container);
    });
  });

  const body = document.getElementById('warehouseTabBody');
  if (!body) return;

  if (store.warehouseTab === 'overview') {
    body.innerHTML = `
      <div class="bg-white rounded-2xl border border-[#E5DACB] shadow-card overflow-hidden animate-fade-up">
        <div class="overflow-x-auto">
          <table class="w-full text-left border-collapse min-w-[740px]">
            <thead>
              <tr class="bg-[#F3ECE1] border-b border-[#E5DACB] text-[11px] font-bold text-[#6E5849] uppercase">
                <th class="py-3 pl-5 pr-3">Kode</th>
                <th class="py-3 px-3">Bahan Baku</th>
                <th class="py-3 px-3">Satuan</th>
                <th class="py-3 px-3 text-right">Stok Saat Ini</th>
                <th class="py-3 px-3 text-right">Batas Min</th>
                ${!isKasir ? '<th class="py-3 px-3 text-right">Harga Beli Terakhir</th><th class="py-3 px-3 text-right">Nilai Aset</th>' : ''}
                <th class="py-3 pl-3 pr-5 text-right">Status</th>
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
                    <td class="py-3 px-3 text-right font-finance font-bold text-[#3E2415]">${m.current_stock}</td>
                    <td class="py-3 px-3 text-right font-finance text-[#6E5849]">${m.min_stock}</td>
                    ${
                      !isKasir
                        ? `<td class="py-3 px-3 text-right font-finance">${formatRupiah(m.last_buy_price)}</td>
                           <td class="py-3 px-3 text-right font-finance font-bold text-[#3E2415]">${formatRupiah(m.asset_value)}</td>`
                        : ''
                    }
                    <td class="py-3 pl-3 pr-5 text-right">
                      <span class="px-2.5 py-0.5 rounded-lg text-[11px] font-bold ${
                        m.status === 'Habis'
                          ? 'bg-[#FEE2E2] text-[#B91C1C]'
                          : m.status === 'Menipis'
                            ? 'bg-[#FEF3C7] text-[#B45309]'
                            : 'bg-[#DCFCE7] text-[#15803D]'
                      }">${escapeHtml(m.status)}</span>
                    </td>
                  </tr>`
                )
                .join('')}
            </tbody>
          </table>
        </div>
      </div>`;
  } else if (store.warehouseTab === 'stock_out') {
    body.innerHTML = `
      <div class="max-w-2xl bg-white rounded-2xl border border-[#E5DACB] shadow-card overflow-hidden animate-fade-up">
        <div class="px-5 py-4 bg-[#3E2415] text-[#FAF6F0]">
          <h2 class="font-bold text-base">Form Stock Out (Pengambilan Bahan Siap Digunakan)</h2>
          <p class="text-[11px] text-[#E5DACB]/80">Catat pengambilan biji kopi, susu, gula aren, atau bahan baku dari gudang ke area bar/dapur.</p>
        </div>
        <form id="stockOutForm" class="p-5 space-y-4 text-xs">
          <div class="flex items-center justify-between">
            <label class="font-bold text-[#3E2415]">Daftar Bahan Diambil</label>
            <button type="button" id="soAddRowBtn" class="font-bold text-[#B87A3D] hover:underline">+ Tambah Bahan</button>
          </div>
          <div class="space-y-2">
            ${stockOutRows
              .map(
                (row, idx) => `
                <div class="p-3 rounded-xl bg-[#FAF6F0] border border-[#E5DACB] grid grid-cols-12 gap-2 items-center">
                  <select data-so-mat="${idx}" class="col-span-7 px-3 py-2 rounded-lg bg-white border border-[#E5DACB] text-xs outline-none">
                    <option value="">Pilih Bahan Baku...</option>
                    ${materials
                      .map(
                        (m) =>
                          `<option value="${m.id}" ${String(row.raw_material_id) === String(m.id) ? 'selected' : ''}>${escapeHtml(m.name)} (Stok: ${m.current_stock} ${escapeHtml(m.unit)})</option>`
                      )
                      .join('')}
                  </select>
                  <input data-so-qty="${idx}" type="number" step="0.001" min="0.001" value="${escapeHtml(row.qty)}" placeholder="Qty" class="col-span-4 px-3 py-2 rounded-lg bg-white border border-[#E5DACB] font-finance outline-none" />
                  <button type="button" data-so-rm="${idx}" class="col-span-1 text-[#B91C1C] flex justify-center"><i data-lucide="trash-2" class="w-4 h-4"></i></button>
                </div>`
              )
              .join('')}
          </div>
          <div>
            <label class="block font-bold text-[#3E2415] mb-1">Keterangan Pemakaian</label>
            <input name="notes" type="text" placeholder="Contoh: Pengambilan shift pagi bar espresso" class="w-full px-3.5 py-2 rounded-xl bg-[#FAF6F0] border border-[#E5DACB] outline-none focus:border-[#B87A3D]" />
          </div>
          <button type="submit" class="px-5 py-2.5 rounded-xl bg-[#B87A3D] hover:bg-[#9E652E] text-white font-semibold shadow-sm">
            Catat Stock Out Gudang
          </button>
        </form>
      </div>`;

    document.getElementById('soAddRowBtn')?.addEventListener('click', () => {
      stockOutRows.push({ raw_material_id: '', qty: '' });
      renderWarehouseView(container);
    });
    body.querySelectorAll('[data-so-mat]').forEach((s) =>
      s.addEventListener('change', (e) => {
        stockOutRows[Number(s.dataset.soMat)].raw_material_id = e.target.value;
      })
    );
    body.querySelectorAll('[data-so-qty]').forEach((i) =>
      i.addEventListener('input', (e) => {
        stockOutRows[Number(i.dataset.soQty)].qty = e.target.value;
      })
    );
    body.querySelectorAll('[data-so-rm]').forEach((b) =>
      b.addEventListener('click', () => {
        if (stockOutRows.length > 1) {
          stockOutRows.splice(Number(b.dataset.soRm), 1);
          renderWarehouseView(container);
        }
      })
    );

    document.getElementById('stockOutForm')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const items = stockOutRows
        .filter((r) => r.raw_material_id && Number(r.qty) > 0)
        .map((r) => ({ raw_material_id: Number(r.raw_material_id), qty: Number(r.qty) }));

      if (items.length === 0) {
        showToast('Pilih bahan baku dan kuantitas yang valid.', 'warning');
        return;
      }

      const payload = { items, notes: e.target.notes.value.trim() || null };

      if (store.isOnline) {
        try {
          const resp = await apiFetch('/api/warehouse/stock-out', {
            method: 'POST',
            body: JSON.stringify(payload),
          });
          showToast(resp.message, 'success');
          stockOutRows = [{ raw_material_id: '', qty: '' }];
          renderWarehouseView(container);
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
      stockOutRows = [{ raw_material_id: '', qty: '' }];
      showToast('Stock Out dicatat offline & masuk antrean sync.', 'warning');
      renderWarehouseView(container);
    });
  } else if (store.warehouseTab === 'opname' && !isKasir) {
    if (!selectedOpnameId && opnames.length > 0) selectedOpnameId = opnames[0].id;
    const activeOpname = opnames.find((o) => String(o.id) === String(selectedOpnameId)) || null;

    body.innerHTML = `
      <div class="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start animate-fade-up">
        <div class="lg:col-span-4 space-y-4">
          <div class="bg-white rounded-2xl border border-[#E5DACB] shadow-card p-5 space-y-3 text-xs">
            <h2 class="font-bold text-sm text-[#3E2415]">Buat Sesi Stok Opname Baru</h2>
            <form id="createOpnameForm" class="space-y-3">
              <div>
                <label class="block font-semibold text-[#3E2415] mb-1">Tanggal Opname</label>
                <input name="opname_date" type="date" value="${new Date().toISOString().slice(0, 10)}" class="w-full px-3 py-2 rounded-xl bg-[#FAF6F0] border border-[#E5DACB]" />
              </div>
              <div>
                <label class="block font-semibold text-[#3E2415] mb-1">Keterangan Sesi</label>
                <input name="notes" type="text" placeholder="Contoh: Stok Opname Mingguan" class="w-full px-3 py-2 rounded-xl bg-[#FAF6F0] border border-[#E5DACB]" />
              </div>
              <button type="submit" class="w-full py-2 px-4 rounded-xl bg-[#3E2415] hover:bg-[#2A170D] text-white font-semibold">+ Buat Sesi Stok Opname</button>
            </form>
          </div>

          <div class="bg-white rounded-2xl border border-[#E5DACB] shadow-card overflow-hidden">
            <div class="px-4 py-3 bg-[#F3ECE1] border-b border-[#E5DACB] font-bold text-xs text-[#3E2415]">Daftar Sesi Opname</div>
            <div class="divide-y divide-[#E5DACB]/60 max-h-80 overflow-y-auto">
              ${
                opnames.length === 0
                  ? '<p class="p-4 text-xs text-[#6E5849]">Belum ada sesi Stok Opname.</p>'
                  : opnames
                      .map(
                        (op) => `
                      <button data-select-op="${op.id}" class="op-select-btn w-full text-left px-4 py-3 hover:bg-[#FAF6F0] ${
                        String(selectedOpnameId) === String(op.id) ? 'bg-[#FAF6F0] border-l-4 border-[#B87A3D]' : ''
                      }">
                        <div class="flex items-center justify-between text-xs">
                          <span class="font-finance font-bold text-[#3E2415]">${escapeHtml(op.opname_no)}</span>
                          <span class="px-2 py-0.5 rounded text-[10px] font-bold ${
                            op.status === 'approved' ? 'bg-[#DCFCE7] text-[#15803D]' : 'bg-[#FEF3C7] text-[#B45309]'
                          }">${op.status === 'approved' ? 'Disahkan' : 'Draft'}</span>
                        </div>
                        <p class="text-[11px] text-[#6E5849] mt-0.5">${escapeHtml(formatDateOnly(op.opname_date))} · ${escapeHtml(op.notes || '-')}</p>
                      </button>`
                      )
                      .join('')
              }
            </div>
          </div>
        </div>

        <div class="lg:col-span-8 bg-white rounded-2xl border border-[#E5DACB] shadow-card overflow-hidden">
          ${
            !activeOpname
              ? '<div class="p-10 text-center text-xs text-[#6E5849]">Pilih atau buat sesi Stok Opname di sebelah kiri.</div>'
              : `<div class="px-5 py-4 border-b border-[#E5DACB] flex flex-wrap items-center justify-between gap-2">
                   <div>
                     <h3 class="font-bold text-base text-[#3E2415]">${escapeHtml(activeOpname.opname_no)}</h3>
                     <p class="text-[11px] text-[#6E5849]">${escapeHtml(activeOpname.notes || '-')} · Total Nilai Selisih: <strong class="font-finance text-[#3E2415]">${formatRupiah(activeOpname.total_variance_value)}</strong></p>
                   </div>
                   ${
                     activeOpname.status === 'draft'
                       ? `<div class="flex gap-2">
                            <button id="saveOpnameDraftBtn" class="px-3.5 py-2 rounded-xl border border-[#E5DACB] hover:bg-[#F3ECE1] text-xs font-semibold text-[#3E2415]">Simpan Hitungan</button>
                            <button id="approveOpnameBtn" class="px-4 py-2 rounded-xl bg-[#B87A3D] hover:bg-[#9E652E] text-white text-xs font-semibold shadow-sm">Sahkan Stok Opname</button>
                          </div>`
                       : `<span class="px-3 py-1.5 rounded-xl bg-[#DCFCE7] text-[#15803D] text-xs font-bold">Telah Disahkan (${escapeHtml(activeOpname.approved_by_user?.name || '-')})</span>`
                   }
                 </div>
                 <div class="overflow-x-auto">
                   <table class="w-full text-left border-collapse min-w-[640px]">
                     <thead>
                       <tr class="bg-[#F3ECE1] border-b border-[#E5DACB] text-[11px] font-bold text-[#6E5849] uppercase">
                         <th class="py-3 pl-5 pr-3">Bahan Baku</th>
                         <th class="py-3 px-3 text-right">Stok Sistem</th>
                         <th class="py-3 px-3 text-right">Stok Fisik Aktual</th>
                         <th class="py-3 px-3 text-right">Selisih Qty</th>
                         <th class="py-3 pl-3 pr-5 text-right">Nilai Selisih (Rp)</th>
                       </tr>
                     </thead>
                     <tbody class="divide-y divide-[#E5DACB]/60 text-xs">
                       ${(activeOpname.items || [])
                         .map(
                           (item) => `
                           <tr>
                             <td class="py-3 pl-5 pr-3 font-semibold text-[#3E2415]">${escapeHtml(item.raw_material?.name || '-')} <span class="text-[11px] text-[#6E5849]">(${escapeHtml(item.raw_material?.unit || '')})</span></td>
                             <td class="py-3 px-3 text-right font-finance">${item.system_stock}</td>
                             <td class="py-3 px-3 text-right">
                               ${
                                 activeOpname.status === 'draft'
                                   ? `<input data-op-item="${item.raw_material_id}" type="number" step="0.001" min="0" value="${item.physical_stock}" class="op-phys-input w-28 text-right px-2.5 py-1 rounded-lg bg-[#FAF6F0] border border-[#E5DACB] font-finance font-bold outline-none focus:border-[#B87A3D]" />`
                                   : `<span class="font-finance font-bold">${item.physical_stock}</span>`
                               }
                             </td>
                             <td class="py-3 px-3 text-right font-finance font-bold ${
                               Number(item.variance_qty) < 0 ? 'text-[#B91C1C]' : Number(item.variance_qty) > 0 ? 'text-[#15803D]' : 'text-[#6E5849]'
                             }">${item.variance_qty}</td>
                             <td class="py-3 pl-3 pr-5 text-right font-finance font-bold ${
                               Number(item.variance_value) < 0 ? 'text-[#B91C1C]' : Number(item.variance_value) > 0 ? 'text-[#15803D]' : 'text-[#6E5849]'
                             }">${formatRupiah(item.variance_value)}</td>
                           </tr>`
                         )
                         .join('')}
                     </tbody>
                   </table>
                 </div>`
          }
        </div>
      </div>`;

    document.getElementById('createOpnameForm')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      try {
        const resp = await apiFetch('/api/warehouse/opnames', {
          method: 'POST',
          body: JSON.stringify({
            opname_date: e.target.opname_date.value,
            notes: e.target.notes.value.trim() || 'Stok Opname Berkala',
          }),
        });
        selectedOpnameId = resp.opname.id;
        showToast(resp.message, 'success');
        renderWarehouseView(container);
      } catch (err) {
        showToast(err.message, 'error');
      }
    });

    body.querySelectorAll('.op-select-btn').forEach((btn) =>
      btn.addEventListener('click', () => {
        selectedOpnameId = Number(btn.dataset.selectOp);
        renderWarehouseView(container);
      })
    );

    const gatherOpnameItems = () =>
      Array.from(body.querySelectorAll('.op-phys-input')).map((inp) => ({
        raw_material_id: Number(inp.dataset.opItem),
        physical_stock: Number(inp.value) || 0,
      }));

    document.getElementById('saveOpnameDraftBtn')?.addEventListener('click', async () => {
      try {
        const resp = await apiFetch(`/api/warehouse/opnames/${activeOpname.id}`, {
          method: 'PUT',
          body: JSON.stringify({ items: gatherOpnameItems() }),
        });
        showToast(resp.message, 'success');
        renderWarehouseView(container);
      } catch (err) {
        showToast(err.message, 'error');
      }
    });

    document.getElementById('approveOpnameBtn')?.addEventListener('click', async () => {
      try {
        await apiFetch(`/api/warehouse/opnames/${activeOpname.id}`, {
          method: 'PUT',
          body: JSON.stringify({ items: gatherOpnameItems() }),
        });
        const resp = await apiFetch(`/api/warehouse/opnames/${activeOpname.id}/approve`, { method: 'POST' });
        showToast(resp.message, 'success');
        renderWarehouseView(container);
      } catch (err) {
        showToast(err.message, 'error');
      }
    });
  } else if (store.warehouseTab === 'movements' && !isKasir) {
    const moves = overview.movements || [];
    body.innerHTML = `
      <div class="bg-white rounded-2xl border border-[#E5DACB] shadow-card overflow-hidden animate-fade-up">
        <div class="overflow-x-auto">
          <table class="w-full text-left border-collapse min-w-[760px]">
            <thead>
              <tr class="bg-[#F3ECE1] border-b border-[#E5DACB] text-[11px] font-bold text-[#6E5849] uppercase">
                <th class="py-3 pl-5 pr-3">Waktu</th>
                <th class="py-3 px-3">Bahan Baku</th>
                <th class="py-3 px-3">Tipe</th>
                <th class="py-3 px-3 text-right">Qty Mutasi</th>
                <th class="py-3 px-3 text-right">Sebelum</th>
                <th class="py-3 px-3 text-right">Sesudah</th>
                <th class="py-3 px-3">Petugas</th>
                <th class="py-3 pl-3 pr-5">Keterangan</th>
              </tr>
            </thead>
            <tbody class="divide-y divide-[#E5DACB]/60 text-xs">
              ${
                moves.length === 0
                  ? '<tr><td colspan="8" class="py-10 text-center text-[#6E5849]">Belum ada kartu mutasi gudang.</td></tr>'
                  : moves
                      .map(
                        (mv) => `
                      <tr class="hover:bg-[#FAF6F0]/80">
                        <td class="py-3 pl-5 pr-3 text-[#6E5849] whitespace-nowrap">${escapeHtml(formatDateTime(mv.created_at))}</td>
                        <td class="py-3 px-3 font-bold text-[#3E2415]">${escapeHtml(mv.raw_material?.name || '-')}</td>
                        <td class="py-3 px-3">
                          <span class="px-2 py-0.5 rounded-lg text-[10.5px] font-bold ${
                            mv.type === 'stock_in'
                              ? 'bg-[#DCFCE7] text-[#15803D]'
                              : mv.type === 'stock_out'
                                ? 'bg-[#FEF3C7] text-[#B45309]'
                                : 'bg-[#F3ECE1] text-[#3E2415]'
                          }">${mv.type.toUpperCase().replace('_', ' ')}</span>
                        </td>
                        <td class="py-3 px-3 text-right font-finance font-bold">${mv.qty} ${escapeHtml(mv.raw_material?.unit || '')}</td>
                        <td class="py-3 px-3 text-right font-finance text-[#6E5849]">${mv.stock_before}</td>
                        <td class="py-3 px-3 text-right font-finance font-bold text-[#3E2415]">${mv.stock_after}</td>
                        <td class="py-3 px-3">${escapeHtml(mv.user?.name || '-')}</td>
                        <td class="py-3 pl-3 pr-5 text-[#6E5849]">${escapeHtml(mv.notes || '-')}</td>
                      </tr>`
                      )
                      .join('')
              }
            </tbody>
          </table>
        </div>
      </div>`;
  }

  refreshIcons();
}
