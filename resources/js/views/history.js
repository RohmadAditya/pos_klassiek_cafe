import { apiFetch, isAbortError } from '../api.js';
import { idbSet } from '../pwa/idb.js';
import { enqueueOfflineAction } from '../pwa/sync.js';
import { can, getViewRenderState, isViewRenderStale, refreshIcons, store } from '../state.js';
import { cleanupContainerUI, enhanceContainerUI, withSubmitGuard } from '../ui/plugins.js';
import { closeModal, openModal, openSalePrintModal, showToast, syncActiveShiftState, updateTopbarStatus } from '../ui/shell.js';
import { escapeHtml, formatDateTime, formatRupiah } from '../utils/format.js';

const historyFilter = {
  page: 1,
  perPage: 25,
  search: '',
  startDate: '',
  endDate: '',
  shiftId: 'all',
  status: 'all',
  sync: 'all',
};

let cachedShifts = [];

function hasActiveHistoryFilter() {
  return Boolean(
    historyFilter.search ||
      historyFilter.startDate ||
      historyFilter.endDate ||
      historyFilter.shiftId !== 'all' ||
      historyFilter.status !== 'all' ||
      historyFilter.sync !== 'all'
  );
}

function toLocalYmd(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export async function renderHistoryView(container) {
  const { renderId, signal } = getViewRenderState();
  let salesList = store.recentSales || [];
  let pagination = {
    current_page: 1,
    last_page: 1,
    per_page: historyFilter.perPage,
    total: salesList.length,
    from: salesList.length ? 1 : 0,
    to: salesList.length,
  };

  if (store.isOnline && historyFilter.sync !== 'pending') {
    try {
      const qs = new URLSearchParams({
        page: String(historyFilter.page),
        per_page: String(historyFilter.perPage),
      });
      if (historyFilter.search) qs.set('search', historyFilter.search);
      if (historyFilter.status !== 'all') qs.set('status', historyFilter.status);
      if (historyFilter.shiftId !== 'all') qs.set('shift_id', historyFilter.shiftId);
      if (historyFilter.startDate) qs.set('start_date', historyFilter.startDate);
      if (historyFilter.endDate) qs.set('end_date', historyFilter.endDate);

      const [salesResp, shiftsResp] = await Promise.all([
        apiFetch(`/api/sales?${qs.toString()}`, { signal }),
        cachedShifts.length === 0 ? apiFetch('/api/shifts', { signal }).catch(() => ({ shifts: [] })) : Promise.resolve({ shifts: cachedShifts }),
      ]);

      if (isViewRenderStale(renderId)) return;

      if (shiftsResp?.shifts && shiftsResp.shifts.length > 0) {
        cachedShifts = shiftsResp.shifts;
      }

      const serverSales = (salesResp.sales || []).map((s) => ({ ...s, sync_status: 'synced' }));
      if (salesResp.pagination) pagination = salesResp.pagination;

      if (historyFilter.page === 1 && historyFilter.sync === 'all') {
        const pendingOffline = (store.recentSales || []).filter((s) => s.sync_status === 'pending');
        const serverUuids = new Set(serverSales.map((s) => s.client_uuid));
        salesList = [...pendingOffline.filter((s) => !serverUuids.has(s.client_uuid)), ...serverSales];
      } else {
        salesList = serverSales;
      }

      if (!hasActiveHistoryFilter() && historyFilter.page === 1) {
        store.recentSales = salesList;
        idbSet('recent_sales', salesList).catch(() => {});
      }
    } catch (err) {
      if (isAbortError(err) || isViewRenderStale(renderId)) return;
    }
  }

  if (isViewRenderStale(renderId)) return;

  const filtered = salesList.filter((s) => {
    if (historyFilter.status !== 'all' && s.status !== historyFilter.status) return false;
    const syncState = s.sync_status === 'pending' ? 'pending' : 'synced';
    if (historyFilter.sync !== 'all' && syncState !== historyFilter.sync) return false;
    if (historyFilter.shiftId !== 'all' && String(s.shift_id) !== String(historyFilter.shiftId)) return false;
    if (historyFilter.search && !store.isOnline) {
      const q = historyFilter.search.toLowerCase();
      const hay = `${s.invoice_no || ''} ${s.customer_name || ''} ${s.customer_whatsapp || ''} ${s.table_no || ''}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    if (historyFilter.startDate || historyFilter.endDate) {
      const ymd = toLocalYmd(s.created_at);
      if (historyFilter.startDate && (!ymd || ymd < historyFilter.startDate)) return false;
      if (historyFilter.endDate && (!ymd || ymd > historyFilter.endDate)) return false;
    }
    return true;
  });

  const completedTotal = filtered
    .filter((s) => s.status === 'completed')
    .reduce((sum, s) => sum + (Number(s.grand_total) || 0), 0);

  const isLocalOnly = !store.isOnline || historyFilter.sync === 'pending';

  cleanupContainerUI(container);
  container.innerHTML = `
    <section class="flex flex-col sm:flex-row sm:items-center justify-between gap-3 animate-fade-up">
      <div>
        <h1 class="font-brand font-bold text-2xl text-[#3E2415]">Riwayat Transaksi & Otorisasi Void</h1>
        <p class="text-xs text-[#6E5849]">Cetak ulang struk 58mm, pantau status sinkronisasi offline, atau void transaksi dengan PIN SPV/Owner.</p>
      </div>
      <div class="flex flex-wrap items-center gap-2 text-xs">
        <div class="px-3.5 py-2 rounded-xl bg-white border border-[#E5DACB] shadow-card">
          <span class="text-[#6E5849]">Total Data:</span>
          <strong class="font-finance text-[#3E2415] ml-1">${isLocalOnly ? filtered.length : pagination.total} transaksi</strong>
        </div>
        <div class="px-3.5 py-2 rounded-xl bg-white border border-[#E5DACB] shadow-card">
          <span class="text-[#6E5849]">Total Hal. Ini:</span>
          <strong class="font-finance text-[#15803D] ml-1">${formatRupiah(completedTotal)}</strong>
        </div>
      </div>
    </section>

    <section class="bg-white rounded-2xl border border-[#E5DACB] shadow-card overflow-hidden animate-fade-up">
      <form id="histFilterForm" class="p-4 sm:px-5 border-b border-[#E5DACB] flex flex-wrap items-center justify-between gap-2.5">
        <div class="flex flex-wrap items-center gap-2 flex-1">
          <input id="histSearchInput" type="text" placeholder="Cari invoice, pelanggan, WA, meja..." value="${escapeHtml(historyFilter.search)}" class="w-full sm:w-56 px-3 py-2 rounded-xl bg-[#FAF6F0] border border-[#E5DACB] text-xs text-[#3E2415] outline-none focus:border-[#B87A3D]" />
          <div class="flex items-center gap-1.5">
            <label for="histStartDate" class="text-[11px] font-semibold text-[#6E5849]">Dari</label>
            <input id="histStartDate" type="date" value="${escapeHtml(historyFilter.startDate)}" class="px-2.5 py-2 rounded-xl bg-[#FAF6F0] border border-[#E5DACB] text-xs text-[#3E2415] outline-none focus:border-[#B87A3D]" />
          </div>
          <div class="flex items-center gap-1.5">
            <label for="histEndDate" class="text-[11px] font-semibold text-[#6E5849]">s/d</label>
            <input id="histEndDate" type="date" value="${escapeHtml(historyFilter.endDate)}" class="px-2.5 py-2 rounded-xl bg-[#FAF6F0] border border-[#E5DACB] text-xs text-[#3E2415] outline-none focus:border-[#B87A3D]" />
          </div>
          <select id="histShiftFilter" data-s2-skip class="w-48 px-3 py-2 rounded-xl bg-[#FAF6F0] border border-[#E5DACB] text-xs font-semibold text-[#3E2415] outline-none">
            <option value="all" ${historyFilter.shiftId === 'all' ? 'selected' : ''}>Semua Shift</option>
            ${cachedShifts
              .map(
                (sh) =>
                  `<option value="${sh.id}" ${String(historyFilter.shiftId) === String(sh.id) ? 'selected' : ''}>${escapeHtml(sh.shift_code)} — ${escapeHtml(sh.user_name || '-')} (${escapeHtml(toLocalYmd(sh.opened_at))})</option>`
              )
              .join('')}
          </select>
          <select id="histStatusFilter" data-s2-skip class="w-36 px-3 py-2 rounded-xl bg-[#FAF6F0] border border-[#E5DACB] text-xs font-semibold text-[#3E2415] outline-none">
            <option value="all" ${historyFilter.status === 'all' ? 'selected' : ''}>Semua Status</option>
            <option value="completed" ${historyFilter.status === 'completed' ? 'selected' : ''}>Selesai</option>
            <option value="void" ${historyFilter.status === 'void' ? 'selected' : ''}>Void</option>
          </select>
          <select id="histSyncFilter" data-s2-skip class="w-44 px-3 py-2 rounded-xl bg-[#FAF6F0] border border-[#E5DACB] text-xs font-semibold text-[#3E2415] outline-none">
            <option value="all" ${historyFilter.sync === 'all' ? 'selected' : ''}>Semua Sinkronisasi</option>
            <option value="synced" ${historyFilter.sync === 'synced' ? 'selected' : ''}>Tersinkron</option>
            <option value="pending" ${historyFilter.sync === 'pending' ? 'selected' : ''}>Menunggu Sync Offline</option>
          </select>
          <button type="submit" class="px-3.5 py-2 rounded-xl bg-[#3E2415] hover:bg-[#2A170D] text-white text-xs font-semibold shrink-0">Filter</button>
        </div>
        ${
          hasActiveHistoryFilter()
            ? `<button id="histResetFilterBtn" type="button" class="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-[#B87A3D]/40 bg-[#FEF3C7]/40 hover:bg-[#B87A3D] hover:text-white hover:border-[#B87A3D] text-xs font-semibold text-[#3E2415] transition-colors shrink-0">
                 <i data-lucide="rotate-ccw" class="w-3.5 h-3.5"></i> Reset Filter
               </button>`
            : ''
        }
      </form>

      <div class="overflow-x-auto">
        <table id="historySalesTable" data-dt-skip class="w-full text-left border-collapse min-w-[820px]">
          <thead>
            <tr class="bg-[#F3ECE1] border-b border-[#E5DACB] text-[11px] font-bold text-[#6E5849] uppercase">
              <th class="py-3 pl-5 pr-3">No. Invoice</th>
              <th class="py-3 px-3">Waktu</th>
              <th class="py-3 px-3">Order & Pelanggan</th>
              <th class="py-3 px-3">Metode</th>
              <th class="py-3 px-3">Status</th>
              <th class="py-3 px-3">Sync PWA</th>
              <th class="py-3 px-3 text-right">Total</th>
              <th class="py-3 pl-3 pr-5 text-right">Action</th>
            </tr>
          </thead>
          <tbody class="divide-y divide-[#E5DACB]/60 text-xs">
            ${
              filtered.length === 0
                ? `<tr><td colspan="8" class="py-10 text-center text-xs text-[#6E5849]">Tidak ada transaksi yang sesuai dengan filter.</td></tr>`
                : filtered
                    .map(
                      (s) => `
              <tr class="hover:bg-[#FAF6F0]/80">
                <td class="py-3.5 pl-5 pr-3 font-finance font-bold text-[#3E2415]">${escapeHtml(s.invoice_no)}</td>
                <td class="py-3.5 px-3 text-[#6E5849] whitespace-nowrap">${escapeHtml(formatDateTime(s.created_at))}</td>
                <td class="py-3.5 px-3">
                  <p class="font-semibold text-[#3E2415]">${
                    s.order_type === 'dine_in'
                      ? `Dine-In${s.table_no ? ' · Meja ' + escapeHtml(s.table_no) : ''}${s.pax_count ? ' · ' + s.pax_count + ' org' : ''}`
                      : `Takeaway${s.takeaway_channel ? ' · ' + escapeHtml(s.takeaway_channel) : ''}`
                  }</p>
                  ${s.customer_name ? `<p class="text-[11px] text-[#6E5849]">${escapeHtml(s.customer_name)}</p>` : ''}
                  ${s.customer_whatsapp ? `<p class="text-[10.5px] text-[#6E5849]/80 font-finance">WA: ${escapeHtml(s.customer_whatsapp)}</p>` : ''}
                </td>
                <td class="py-3.5 px-3 text-[#6E5849]">${escapeHtml(s.payment_method_name || '-')}</td>
                <td class="py-3.5 px-3">
                  <span class="px-2 py-0.5 rounded-lg text-[11px] font-bold ${
                    s.status === 'void' ? 'bg-[#FEE2E2] text-[#B91C1C]' : 'bg-[#DCFCE7] text-[#15803D]'
                  }">${s.status === 'void' ? 'VOID' : 'Selesai'}</span>
                  ${s.status === 'void' && s.void_authorized_by_name ? `<p class="text-[10px] text-[#B91C1C] mt-0.5">Oleh: ${escapeHtml(s.void_authorized_by_name)}</p>` : ''}
                </td>
                <td class="py-3.5 px-3">
                  <span class="px-2 py-0.5 rounded-lg text-[11px] font-bold ${
                    s.sync_status === 'pending' ? 'bg-[#FEF3C7] text-[#B45309]' : 'bg-[#DCFCE7] text-[#15803D]'
                  }">${s.sync_status === 'pending' ? 'Menunggu Sync' : 'Tersinkron'}</span>
                </td>
                <td class="py-3.5 px-3 text-right font-finance font-bold text-[#3E2415]">${formatRupiah(s.grand_total)}</td>
                <td class="py-3.5 pl-3 pr-5 text-right whitespace-nowrap space-x-1">
                  <button data-reprint-uuid="${escapeHtml(s.client_uuid)}" class="hist-reprint-btn inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-[#F3ECE1] hover:bg-[#E5DACB] text-[#3E2415] font-semibold">
                    <i data-lucide="printer" class="w-3.5 h-3.5"></i> Cetak 58mm
                  </button>
                  ${
                    s.status !== 'void' && can('history.delete')
                      ? `<button data-void-uuid="${escapeHtml(s.client_uuid)}" class="hist-void-btn inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-[#FEE2E2] hover:bg-[#B91C1C] hover:text-white text-[#B91C1C] font-semibold transition-colors">
                           <i data-lucide="ban" class="w-3.5 h-3.5"></i> Void
                         </button>`
                      : ''
                  }
                </td>
              </tr>`
                    )
                    .join('')
            }
          </tbody>
        </table>
      </div>
      ${
        !isLocalOnly
          ? `<div class="px-5 py-3 bg-[#FAF6F0] border-t border-[#E5DACB] flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs text-[#6E5849]">
               <span>Menampilkan <strong class="text-[#3E2415] font-finance">${pagination.from}–${pagination.to}</strong> dari <strong class="text-[#3E2415] font-finance">${pagination.total}</strong> transaksi</span>
               <div class="flex items-center gap-2">
                 <button id="histPrevPageBtn" type="button" ${pagination.current_page <= 1 ? 'disabled' : ''} class="px-3 py-1.5 rounded-lg border border-[#E5DACB] bg-white hover:bg-[#F3ECE1] disabled:opacity-40 font-semibold text-[#3E2415]">Sebelumnya</button>
                 <span class="font-finance font-bold text-[#3E2415]">Hal ${pagination.current_page} / ${pagination.last_page}</span>
                 <button id="histNextPageBtn" type="button" ${pagination.current_page >= pagination.last_page ? 'disabled' : ''} class="px-3 py-1.5 rounded-lg border border-[#E5DACB] bg-white hover:bg-[#F3ECE1] disabled:opacity-40 font-semibold text-[#3E2415]">Berikutnya</button>
               </div>
             </div>`
          : ''
      }
    </section>
  `;

  refreshIcons();

  const applyFilters = () => {
    historyFilter.search = document.getElementById('histSearchInput')?.value.trim() || '';
    historyFilter.startDate = document.getElementById('histStartDate')?.value || '';
    historyFilter.endDate = document.getElementById('histEndDate')?.value || '';
    historyFilter.shiftId = document.getElementById('histShiftFilter')?.value || 'all';
    historyFilter.status = document.getElementById('histStatusFilter')?.value || 'all';
    historyFilter.sync = document.getElementById('histSyncFilter')?.value || 'all';
    historyFilter.page = 1;
    renderHistoryView(container);
  };

  document.getElementById('histFilterForm')?.addEventListener('submit', (e) => {
    e.preventDefault();
    applyFilters();
  });

  ['histStartDate', 'histEndDate', 'histShiftFilter', 'histStatusFilter', 'histSyncFilter'].forEach((id) => {
    document.getElementById(id)?.addEventListener('change', applyFilters);
  });

  document.getElementById('histResetFilterBtn')?.addEventListener('click', () => {
    historyFilter.search = '';
    historyFilter.startDate = '';
    historyFilter.endDate = '';
    historyFilter.shiftId = 'all';
    historyFilter.status = 'all';
    historyFilter.sync = 'all';
    historyFilter.page = 1;
    renderHistoryView(container);
  });

  document.getElementById('histPrevPageBtn')?.addEventListener('click', () => {
    if (historyFilter.page > 1) {
      historyFilter.page--;
      renderHistoryView(container);
    }
  });

  document.getElementById('histNextPageBtn')?.addEventListener('click', () => {
    if (historyFilter.page < pagination.last_page) {
      historyFilter.page++;
      renderHistoryView(container);
    }
  });

  document.getElementById('historySalesTable')?.addEventListener('click', (e) => {
    const reprintBtn = e.target.closest('.hist-reprint-btn');
    if (reprintBtn) {
      const sale = salesList.find((x) => x.client_uuid === reprintBtn.dataset.reprintUuid);
      if (sale) openSalePrintModal(sale, { isReprint: true, includeKitchen: true });
      return;
    }
    const voidBtn = e.target.closest('.hist-void-btn');
    if (voidBtn) {
      const sale = salesList.find((x) => x.client_uuid === voidBtn.dataset.voidUuid);
      if (sale) openVoidSaleModal(sale, () => renderHistoryView(container));
    }
  });
}

function openVoidSaleModal(sale, onDone) {
  openModal(`
    <div class="px-6 py-4 bg-[#FEE2E2] border-b border-[#B91C1C]/20 flex items-center justify-between">
      <div class="flex items-center gap-2 text-[#B91C1C]">
        <i data-lucide="shield-check" class="w-4 h-4"></i>
        <h3 class="font-bold text-base">Otorisasi PIN Void — ${escapeHtml(sale.invoice_no)}</h3>
      </div>
      <button onclick="window.KlassiekApp.closeModal()" class="p-1.5 rounded-xl text-[#B91C1C] hover:bg-white/50"><i data-lucide="x" class="w-4 h-4"></i></button>
    </div>
    <form id="voidSaleForm" class="p-6 space-y-4 text-xs">
      <div class="p-3 rounded-xl bg-[#FAF6F0] border border-[#E5DACB] flex items-center justify-between">
        <span class="text-[#6E5849]">Total Transaksi:</span>
        <span class="font-finance font-bold text-sm text-[#3E2415]">${formatRupiah(sale.grand_total)}</span>
      </div>
      <div>
        <label class="block font-bold text-[#3E2415] mb-1">PIN Otorisasi (SPV / Owner / Superadmin, 4–6 digit) *</label>
        <input name="pin" type="password" inputmode="numeric" pattern="\\d{4,6}" maxlength="6" required placeholder="Masukkan 4-6 digit PIN" class="w-full px-3.5 py-2.5 rounded-xl bg-[#FAF6F0] border border-[#E5DACB] font-finance text-sm outline-none focus:border-[#B91C1C]" />
      </div>
      <div>
        <label class="block font-bold text-[#3E2415] mb-1">Alasan Pembatalan (Wajib) *</label>
        <textarea name="reason" rows="2" required minlength="3" placeholder="Contoh: Salah input menu / pelanggan batal..." class="w-full px-3.5 py-2 rounded-xl bg-[#FAF6F0] border border-[#E5DACB] outline-none focus:border-[#B91C1C]"></textarea>
      </div>
      <label class="flex items-start gap-2.5 p-3 rounded-xl bg-[#FAF6F0] border border-[#E5DACB] cursor-pointer">
        <input name="restore_stock" type="checkbox" checked class="mt-0.5 accent-[#3E2415]" />
        <span class="leading-snug">
          <strong class="block text-[#3E2415]">Kembalikan stok bahan baku ke gudang?</strong>
          <span class="text-[11px] text-[#6E5849]">Centang jika salah input (belum dibuat). Hapus centang jika minuman sudah terlanjur dibuat / waste (jurnal HPP tidak dibalik).</span>
        </span>
      </label>
      <div class="flex justify-end gap-2 pt-2 border-t border-[#E5DACB]">
        <button type="button" onclick="window.KlassiekApp.closeModal()" class="px-4 py-2 rounded-xl border border-[#E5DACB] font-semibold text-[#6E5849]">Batal</button>
        <button type="submit" class="px-4 py-2 rounded-xl bg-[#B91C1C] hover:bg-red-800 text-white font-semibold">Eksekusi Void Transaksi</button>
      </div>
    </form>
  `);

  document.getElementById('voidSaleForm')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const f = e.target;
    const pin = f.pin.value.trim();
    const reason = f.reason.value.trim();
    const restoreStock = Boolean(f.restore_stock?.checked);

    await withSubmitGuard(f, async () => {
      if (store.isOnline && sale.id) {
        try {
          const resp = await apiFetch(`/api/sales/${sale.id}/void`, {
            method: 'POST',
            body: JSON.stringify({ pin, reason, restore_stock: restoreStock }),
          });
          await syncActiveShiftState();
          showToast(resp.message || `Transaksi ${sale.invoice_no} berhasil di-VOID.`, 'success');
          closeModal();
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

      await enqueueOfflineAction('void_sale', {
        sale_id: sale.id || null,
        sale_client_uuid: sale.client_uuid,
        pin,
        reason,
        restore_stock: restoreStock,
      });
      sale.status = 'void';
      sale.void_reason = reason;
      sale.voided_at = new Date().toISOString();
      await idbSet('recent_sales', store.recentSales);
      updateTopbarStatus();
      closeModal();
      showToast(`Void ${sale.invoice_no} masuk antrean offline (akan diverifikasi saat sync).`, 'warning');
      onDone();
    }, { loadingText: 'Memproses...' });
  });
}
