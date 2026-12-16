import { apiFetch } from '../api.js';
import { idbSet } from '../pwa/idb.js';
import { enqueueOfflineAction } from '../pwa/sync.js';
import { refreshIcons, store } from '../state.js';
import { closeModal, openModal, openSalePrintModal, showToast, updateTopbarStatus } from '../ui/shell.js';
import { escapeHtml, formatDateTime, formatRupiah } from '../utils/format.js';

const historyFilter = {
  search: '',
  status: 'all',
  sync: 'all',
};

export async function renderHistoryView(container) {
  let salesList = store.recentSales || [];

  if (store.isOnline) {
    try {
      const resp = await apiFetch('/api/sales');
      const serverSales = (resp.sales || []).map((s) => ({ ...s, sync_status: 'synced' }));
      const pendingOffline = (store.recentSales || []).filter((s) => s.sync_status === 'pending');
      const serverUuids = new Set(serverSales.map((s) => s.client_uuid));
      salesList = [...pendingOffline.filter((s) => !serverUuids.has(s.client_uuid)), ...serverSales];
      store.recentSales = salesList;
      await idbSet('recent_sales', salesList);
    } catch (_) {}
  }

  const filtered = salesList.filter((s) => {
    if (historyFilter.status !== 'all' && s.status !== historyFilter.status) return false;
    const syncState = s.sync_status === 'pending' ? 'pending' : 'synced';
    if (historyFilter.sync !== 'all' && syncState !== historyFilter.sync) return false;
    if (historyFilter.search.trim()) {
      const q = historyFilter.search.trim().toLowerCase();
      if (!`${s.invoice_no} ${s.customer_name || ''} ${s.table_no || ''}`.toLowerCase().includes(q)) return false;
    }
    return true;
  });

  container.innerHTML = `
    <section class="flex flex-col sm:flex-row sm:items-center justify-between gap-3 animate-fade-up">
      <div>
        <h1 class="font-brand font-bold text-2xl text-[#3E2415]">Riwayat Transaksi & Otorisasi Void</h1>
        <p class="text-xs text-[#6E5849]">Cetak ulang struk 58mm, pantau status sinkronisasi offline, atau void transaksi dengan PIN SPV/Owner.</p>
      </div>
    </section>

    <section class="bg-white rounded-2xl border border-[#E5DACB] shadow-card overflow-hidden animate-fade-up">
      <div class="p-4 sm:px-5 border-b border-[#E5DACB] flex flex-wrap items-center justify-between gap-3">
        <div class="relative flex-1 min-w-[200px] max-w-xs">
          <i data-lucide="search" class="w-4 h-4 text-[#6E5849] absolute left-3 top-1/2 -translate-y-1/2"></i>
          <input id="histSearchInput" type="text" value="${escapeHtml(historyFilter.search)}" placeholder="Cari No. Invoice / Meja / Pelanggan..." class="w-full pl-9 pr-3 py-2 rounded-xl bg-[#FAF6F0] border border-[#E5DACB] text-xs outline-none focus:border-[#B87A3D]" />
        </div>
        <div class="flex flex-wrap items-center gap-2">
          <select id="histStatusFilter" class="px-3 py-2 rounded-xl bg-[#FAF6F0] border border-[#E5DACB] text-xs font-semibold text-[#3E2415] outline-none">
            <option value="all" ${historyFilter.status === 'all' ? 'selected' : ''}>Semua Status</option>
            <option value="completed" ${historyFilter.status === 'completed' ? 'selected' : ''}>Selesai</option>
            <option value="void" ${historyFilter.status === 'void' ? 'selected' : ''}>Void</option>
          </select>
          <select id="histSyncFilter" class="px-3 py-2 rounded-xl bg-[#FAF6F0] border border-[#E5DACB] text-xs font-semibold text-[#3E2415] outline-none">
            <option value="all" ${historyFilter.sync === 'all' ? 'selected' : ''}>Semua Sinkronisasi</option>
            <option value="synced" ${historyFilter.sync === 'synced' ? 'selected' : ''}>Tersinkron</option>
            <option value="pending" ${historyFilter.sync === 'pending' ? 'selected' : ''}>Menunggu Sync Offline</option>
          </select>
        </div>
      </div>

      <div class="overflow-x-auto">
        <table class="w-full text-left border-collapse min-w-[820px]">
          <thead>
            <tr class="bg-[#F3ECE1] border-b border-[#E5DACB] text-[11px] font-bold text-[#6E5849] uppercase">
              <th class="py-3 pl-5 pr-3">No. Invoice</th>
              <th class="py-3 px-3">Waktu</th>
              <th class="py-3 px-3">Order & Pelanggan</th>
              <th class="py-3 px-3">Metode</th>
              <th class="py-3 px-3">Status</th>
              <th class="py-3 px-3">Sync PWA</th>
              <th class="py-3 px-3 text-right">Total</th>
              <th class="py-3 pl-3 pr-5 text-right">Aksi</th>
            </tr>
          </thead>
          <tbody class="divide-y divide-[#E5DACB]/60 text-xs">
            ${
              filtered.length === 0
                ? '<tr><td colspan="8" class="py-12 text-center text-[#6E5849]">Tidak ada transaksi yang cocok.</td></tr>'
                : filtered
                    .map(
                      (s) => `
                    <tr class="hover:bg-[#FAF6F0]/80">
                      <td class="py-3.5 pl-5 pr-3 font-finance font-bold text-[#3E2415]">${escapeHtml(s.invoice_no)}</td>
                      <td class="py-3.5 px-3 text-[#6E5849] whitespace-nowrap">${escapeHtml(formatDateTime(s.created_at))}</td>
                      <td class="py-3.5 px-3">
                        <p class="font-semibold text-[#3E2415]">${s.order_type === 'dine_in' ? `Dine-In${s.table_no ? ' · Meja ' + escapeHtml(s.table_no) : ''}` : 'Takeaway'}</p>
                        ${s.customer_name ? `<p class="text-[11px] text-[#6E5849]">${escapeHtml(s.customer_name)}</p>` : ''}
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
                          s.status !== 'void'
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
    </section>
  `;

  refreshIcons();

  document.getElementById('histSearchInput')?.addEventListener('input', (e) => {
    historyFilter.search = e.target.value;
    renderHistoryView(container);
    const el = document.getElementById('histSearchInput');
    if (el) {
      el.focus();
      el.setSelectionRange(el.value.length, el.value.length);
    }
  });

  document.getElementById('histStatusFilter')?.addEventListener('change', (e) => {
    historyFilter.status = e.target.value;
    renderHistoryView(container);
  });

  document.getElementById('histSyncFilter')?.addEventListener('change', (e) => {
    historyFilter.sync = e.target.value;
    renderHistoryView(container);
  });

  container.querySelectorAll('.hist-reprint-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const sale = salesList.find((x) => x.client_uuid === btn.dataset.reprintUuid);
      if (sale) openSalePrintModal(sale, { isReprint: true, includeKitchen: true });
    });
  });

  container.querySelectorAll('.hist-void-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const sale = salesList.find((x) => x.client_uuid === btn.dataset.voidUuid);
      if (sale) openVoidSaleModal(sale, () => renderHistoryView(container));
    });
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

    if (store.isOnline && sale.id) {
      try {
        await apiFetch(`/api/sales/${sale.id}/void`, {
          method: 'POST',
          body: JSON.stringify({ pin, reason }),
        });
        showToast(`Transaksi ${sale.invoice_no} berhasil di-VOID.`, 'success');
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
    });
    sale.status = 'void';
    sale.void_reason = reason;
    sale.voided_at = new Date().toISOString();
    await idbSet('recent_sales', store.recentSales);
    updateTopbarStatus();
    closeModal();
    showToast(`Void ${sale.invoice_no} masuk antrean offline (akan diverifikasi saat sync).`, 'warning');
    onDone();
  });
}
