import { apiFetch } from '../api.js';
import { buildShiftZReportLines } from '../pos/printer58mm.js';
import { idbSet } from '../pwa/idb.js';
import { enqueueOfflineAction } from '../pwa/sync.js';
import { hasRole, refreshIcons, store } from '../state.js';
import { openReceiptPreviewModal, showToast, updateTopbarStatus } from '../ui/shell.js';
import { escapeHtml, formatDateTime, formatRupiah, generateUuid } from '../utils/format.js';

let lastClosedSummary = null;

export async function renderShiftView(container) {
  let shiftsList = [];
  let drawerBalance = store.drawerBalance || 0;
  let defaultFloat = Number(store.settings?.default_drawer_float || 300000);

  if (store.isOnline) {
    try {
      const [curResp, listResp] = await Promise.all([apiFetch('/api/shifts/current'), apiFetch('/api/shifts')]);
      store.activeShift = curResp.active_shift;
      drawerBalance = Number(curResp.drawer_balance || 0);
      defaultFloat = Number(curResp.default_drawer_float || 300000);
      store.drawerBalance = drawerBalance;
      shiftsList = listResp.shifts || [];
      await idbSet('active_shift', store.activeShift);
      await idbSet('drawer_balance', drawerBalance);
    } catch (_) {}
  }

  const active = store.activeShift;

  container.innerHTML = `
    <section class="flex flex-col sm:flex-row sm:items-center justify-between gap-3 animate-fade-up">
      <div>
        <h1 class="font-brand font-bold text-2xl text-[#3E2415]">Buka / Tutup Shift Kasir</h1>
        <p class="text-xs text-[#6E5849]">Kendali modal laci kasir, rekonsiliasi fisik akhir shift, Z-Report 58mm, dan estafet setor kelebihan kas.</p>
      </div>
      <div class="px-4 py-2.5 rounded-2xl bg-white border border-[#E5DACB] shadow-card flex items-center gap-3">
        <span class="text-xs text-[#6E5849]">Saldo Laci Sistem (1101):</span>
        <span class="font-finance font-bold text-sm text-[#3E2415]">${formatRupiah(drawerBalance)}</span>
      </div>
    </section>

    ${
      lastClosedSummary
        ? `<section class="bg-[#DCFCE7] border border-[#15803D]/30 rounded-2xl p-5 flex flex-col md:flex-row md:items-center justify-between gap-4 animate-fade-up">
             <div class="space-y-1">
               <p class="text-sm font-bold text-[#15803D]">Shift ${escapeHtml(lastClosedSummary.shift.shift_code)} Ditutup</p>
               <p class="text-xs text-[#3E2415]">
                 Uang Fisik Aktual: <strong class="font-finance">${formatRupiah(lastClosedSummary.shift.actual_cash)}</strong> ·
                 Standar Modal Tetap Laci: <strong class="font-finance">${formatRupiah(lastClosedSummary.default_drawer_float)}</strong> ·
                 Kelebihan Kas: <strong class="font-finance">${formatRupiah(lastClosedSummary.excess_cash)}</strong>
               </p>
             </div>
             <div class="flex flex-wrap gap-2">
               <button id="shiftPrintLastZBtn" class="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-white border border-[#15803D]/30 text-xs font-bold text-[#3E2415]">
                 <i data-lucide="printer" class="w-3.5 h-3.5"></i> Cetak Z-Report 58mm
               </button>
               ${
                 lastClosedSummary.excess_cash > 0
                   ? `<button id="shiftExcessTransferBtn" class="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#3E2415] hover:bg-[#2A170D] text-white text-xs font-semibold shadow-sm">
                        <i data-lucide="arrow-left-right" class="w-3.5 h-3.5 text-[#B87A3D]"></i> Setor Kelebihan Kas ke Brankas / Bank (${formatRupiah(lastClosedSummary.excess_cash)})
                      </button>`
                   : ''
               }
             </div>
           </section>`
        : ''
    }

    <section class="grid grid-cols-1 lg:grid-cols-12 gap-4">
      <!-- Left 5 cols: Active Shift Form (Open or Close) -->
      <div class="lg:col-span-5 bg-white rounded-2xl border border-[#E5DACB] shadow-card overflow-hidden animate-fade-up">
        ${
          !active
            ? `<div class="px-5 py-4 bg-[#3E2415] text-[#FAF6F0]">
                 <h2 class="font-bold text-base">Buka Shift Baru</h2>
                 <p class="text-[11px] text-[#E5DACB]/80">Mendukung pola Modal Tetap (Fixed Float) maupun Estafet Antar-Shift.</p>
               </div>
               <form id="openShiftForm" class="p-5 space-y-4 text-xs">
                 <div class="p-3.5 rounded-xl bg-[#F3ECE1] border border-[#E5DACB] flex items-center justify-between gap-2">
                   <div>
                     <p class="text-[11px] text-[#6E5849] font-medium">Saldo Laci Sistem (1101)</p>
                     <p class="font-finance font-bold text-base text-[#3E2415]">${formatRupiah(drawerBalance)}</p>
                   </div>
                   <button type="button" id="useSystemDrawerBtn" class="px-3 py-2 rounded-xl bg-[#B87A3D] hover:bg-[#9E652E] text-white font-semibold text-[11px] shadow-xs">
                     Gunakan Saldo Laci Sistem
                   </button>
                 </div>
                 <div>
                   <label class="block font-bold text-[#3E2415] mb-1">Modal Awal Laci (Rp) *</label>
                   <input id="openCashInput" name="opening_cash" type="number" min="0" required value="${defaultFloat}" class="w-full px-3.5 py-2.5 rounded-xl bg-[#FAF6F0] border border-[#E5DACB] font-finance font-bold text-sm text-[#3E2415] outline-none focus:border-[#B87A3D]" />
                 </div>
                 <div>
                   <label class="block font-bold text-[#3E2415] mb-1">Catatan Buka Shift (Opsional)</label>
                   <input name="notes" type="text" placeholder="Contoh: Shift 1 Pagi" class="w-full px-3.5 py-2 rounded-xl bg-[#FAF6F0] border border-[#E5DACB] outline-none focus:border-[#B87A3D]" />
                 </div>
                 <button type="submit" class="w-full py-2.5 px-4 rounded-xl bg-[#3E2415] hover:bg-[#2A170D] text-white font-semibold text-xs shadow-sm">
                   Buka Shift Kasir
                 </button>
               </form>`
            : `<div class="px-5 py-4 bg-[#3E2415] text-[#FAF6F0] flex items-center justify-between">
                 <div>
                   <h2 class="font-bold text-base">Tutup Shift ${escapeHtml(active.shift_code)}</h2>
                   <p class="text-[11px] text-[#E5DACB]/80">Petugas: ${escapeHtml(active.user_name || '-')} · Buka: ${escapeHtml(formatDateTime(active.opened_at))}</p>
                 </div>
                 <span class="px-2.5 py-1 rounded-full bg-[#DCFCE7] text-[#15803D] text-[10.5px] font-bold">AKTIF</span>
               </div>
               <form id="closeShiftForm" class="p-5 space-y-4 text-xs">
                 <div class="p-4 rounded-xl bg-[#F3ECE1] border border-[#E5DACB] space-y-2">
                   <div class="flex justify-between text-[#6E5849]">
                     <span>Modal Awal Laci</span>
                     <span class="font-finance font-semibold text-[#3E2415]">${formatRupiah(active.opening_cash)}</span>
                   </div>
                   <div class="flex justify-between text-[#6E5849]">
                     <span>Penjualan Tunai (Masuk Laci)</span>
                     <span class="font-finance font-semibold text-[#15803D]">+${formatRupiah(active.cash_sales_total || 0)}</span>
                   </div>
                   <div class="flex justify-between text-[#6E5849]">
                     <span>Penjualan Non-Tunai (QRIS/Bank)</span>
                     <span class="font-finance font-semibold text-[#3E2415]">${formatRupiah(active.non_cash_sales_total || 0)}</span>
                   </div>
                   <div class="flex justify-between text-[#6E5849]">
                     <span>Pembelian / Petty Cash dari Laci</span>
                     <span class="font-finance font-semibold text-[#B91C1C]">-${formatRupiah(active.cash_drawer_purchases_total || 0)}</span>
                   </div>
                   <div class="flex justify-between text-sm font-bold text-[#3E2415] pt-2 border-t border-[#E5DACB]">
                     <span>Target Uang Fisik Sistem</span>
                     <span class="font-finance">${formatRupiah(active.expected_cash)}</span>
                   </div>
                 </div>

                 <div>
                   <label class="block font-bold text-[#3E2415] mb-1">Total Uang Fisik Aktual di Laci (Rp) *</label>
                   <input id="closeActualCashInput" name="actual_cash" type="number" min="0" required value="${active.expected_cash}" class="w-full px-3.5 py-2.5 rounded-xl bg-[#FAF6F0] border border-[#E5DACB] font-finance font-bold text-base text-[#3E2415] outline-none focus:border-[#B87A3D]" />
                   <p id="closeDiscrepancyHint" class="mt-1.5 text-[11.5px] font-semibold text-[#15803D]">Selisih: Rp 0 (Pas)</p>
                 </div>
                 <div>
                   <label class="block font-bold text-[#3E2415] mb-1">Catatan Tutup Shift</label>
                   <textarea name="notes" rows="2" placeholder="Catatan serah terima atau keterangan selisih..." class="w-full px-3.5 py-2 rounded-xl bg-[#FAF6F0] border border-[#E5DACB] outline-none focus:border-[#B87A3D]"></textarea>
                 </div>
                 <div class="flex gap-2">
                   <button type="button" id="previewActiveZBtn" class="px-3.5 py-2.5 rounded-xl border border-[#E5DACB] hover:bg-[#F3ECE1] font-semibold text-[#3E2415]">
                     Pratinjau Z-Report
                   </button>
                   <button type="submit" class="flex-1 py-2.5 px-4 rounded-xl bg-[#B87A3D] hover:bg-[#9E652E] text-white font-semibold shadow-sm">
                     Sahkan Tutup Shift
                   </button>
                 </div>
               </form>`
        }
      </div>

      <!-- Right 7 cols: Shift History -->
      <div class="lg:col-span-7 bg-white rounded-2xl border border-[#E5DACB] shadow-card overflow-hidden animate-fade-up">
        <div class="px-5 py-4 border-b border-[#E5DACB] flex items-center justify-between">
          <h2 class="font-bold text-base text-[#3E2415]">Riwayat Sesi Shift</h2>
          <span class="text-xs text-[#6E5849]">${shiftsList.length} sesi tercatat</span>
        </div>
        <div class="overflow-x-auto">
          <table class="w-full text-left border-collapse min-w-[600px]">
            <thead>
              <tr class="bg-[#F3ECE1] border-b border-[#E5DACB] text-[11px] font-bold text-[#6E5849] uppercase">
                <th class="py-3 pl-5 pr-3">Shift</th>
                <th class="py-3 px-3">Kasir</th>
                <th class="py-3 px-3">Modal Awal</th>
                <th class="py-3 px-3">Target</th>
                <th class="py-3 px-3">Fisik Aktual</th>
                <th class="py-3 px-3">Selisih</th>
                <th class="py-3 pl-3 pr-5 text-right">Z-Report</th>
              </tr>
            </thead>
            <tbody class="divide-y divide-[#E5DACB]/60 text-xs">
              ${
                shiftsList.length === 0
                  ? '<tr><td colspan="7" class="py-10 text-center text-[#6E5849]">Belum ada riwayat shift.</td></tr>'
                  : shiftsList
                      .map(
                        (sh) => `
                      <tr class="hover:bg-[#FAF6F0]/80">
                        <td class="py-3 pl-5 pr-3">
                          <span class="font-finance font-bold text-[#3E2415]">${escapeHtml(sh.shift_code)}</span>
                          <span class="block text-[10.5px] text-[#6E5849]">${escapeHtml(formatDateTime(sh.opened_at))}</span>
                        </td>
                        <td class="py-3 px-3 font-medium text-[#3E2415]">${escapeHtml(sh.user_name || '-')}</td>
                        <td class="py-3 px-3 font-finance">${formatRupiah(sh.opening_cash)}</td>
                        <td class="py-3 px-3 font-finance">${formatRupiah(sh.expected_cash)}</td>
                        <td class="py-3 px-3 font-finance font-bold text-[#3E2415]">${sh.actual_cash !== null ? formatRupiah(sh.actual_cash) : '-'}</td>
                        <td class="py-3 px-3 font-finance font-bold ${
                          Number(sh.discrepancy) === 0
                            ? 'text-[#15803D]'
                            : Number(sh.discrepancy) > 0
                              ? 'text-[#B45309]'
                              : 'text-[#B91C1C]'
                        }">${sh.status === 'closed' ? formatRupiah(sh.discrepancy) : 'Aktif'}</td>
                        <td class="py-3 pl-3 pr-5 text-right">
                          <button data-zreport-id="${sh.id}" class="shift-z-btn p-1.5 rounded-lg bg-[#F3ECE1] hover:bg-[#E5DACB] text-[#3E2415]">
                            <i data-lucide="printer" class="w-3.5 h-3.5"></i>
                          </button>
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

  document.getElementById('useSystemDrawerBtn')?.addEventListener('click', () => {
    const inp = document.getElementById('openCashInput');
    if (inp) {
      inp.value = String(drawerBalance);
      showToast(`Modal awal diisi sesuai Saldo Laci Sistem (${formatRupiah(drawerBalance)}).`, 'info');
    }
  });

  document.getElementById('openShiftForm')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const f = e.target;
    const clientUuid = generateUuid();
    const payload = {
      client_uuid: clientUuid,
      opening_cash: Number(f.opening_cash.value) || 0,
      notes: f.notes.value.trim() || null,
      opened_at: new Date().toISOString(),
    };

    if (store.isOnline) {
      try {
        const resp = await apiFetch('/api/shifts/open', {
          method: 'POST',
          body: JSON.stringify(payload),
        });
        store.activeShift = resp.shift;
        await idbSet('active_shift', store.activeShift);
        lastClosedSummary = null;
        updateTopbarStatus();
        showToast(resp.message, 'success');
        renderShiftView(container);
        return;
      } catch (err) {
        if (!err.isNetwork) {
          showToast(err.message, 'error');
          return;
        }
        store.isOnline = false;
      }
    }

    await enqueueOfflineAction('open_shift', payload, clientUuid);
    store.activeShift = {
      id: null,
      client_uuid: clientUuid,
      shift_code: 'S01',
      user_name: store.user?.name,
      opened_at: payload.opened_at,
      opening_cash: payload.opening_cash,
      expected_cash: payload.opening_cash,
      cash_sales_total: 0,
      non_cash_sales_total: 0,
      cash_drawer_purchases_total: 0,
      status: 'open',
    };
    await idbSet('active_shift', store.activeShift);
    lastClosedSummary = null;
    updateTopbarStatus();
    showToast('Shift dibuka secara offline dan masuk antrean sync.', 'warning');
    renderShiftView(container);
  });

  const actualInput = document.getElementById('closeActualCashInput');
  const hint = document.getElementById('closeDiscrepancyHint');
  if (actualInput && hint && active) {
    actualInput.addEventListener('input', () => {
      const diff = (Number(actualInput.value) || 0) - Number(active.expected_cash || 0);
      if (diff === 0) {
        hint.className = 'mt-1.5 text-[11.5px] font-semibold text-[#15803D]';
        hint.textContent = 'Selisih: Rp 0 (Pas)';
      } else if (diff > 0) {
        hint.className = 'mt-1.5 text-[11.5px] font-semibold text-[#B45309]';
        hint.textContent = `Selisih: +${formatRupiah(diff)} (Lebih)`;
      } else {
        hint.className = 'mt-1.5 text-[11.5px] font-semibold text-[#B91C1C]';
        hint.textContent = `Selisih: ${formatRupiah(diff)} (Kurang)`;
      }
    });
  }

  document.getElementById('previewActiveZBtn')?.addEventListener('click', () => {
    if (!active) return;
    const previewShift = {
      ...active,
      actual_cash: Number(document.getElementById('closeActualCashInput')?.value || active.expected_cash),
      discrepancy: (Number(document.getElementById('closeActualCashInput')?.value || active.expected_cash)) - Number(active.expected_cash),
    };
    openReceiptPreviewModal({
      title: `Z-Report Shift ${active.shift_code} (58mm)`,
      lines: buildShiftZReportLines(previewShift, store.settings),
    });
  });

  document.getElementById('closeShiftForm')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const f = e.target;
    const actualCash = Number(f.actual_cash.value) || 0;
    const notes = f.notes.value.trim() || null;

    if (store.isOnline && active.id) {
      try {
        const resp = await apiFetch(`/api/shifts/${active.id}/close`, {
          method: 'POST',
          body: JSON.stringify({ actual_cash: actualCash, notes }),
        });
        lastClosedSummary = {
          shift: resp.shift,
          default_drawer_float: resp.default_drawer_float,
          excess_cash: resp.excess_cash,
          drawer_account_id: resp.drawer_account_id,
          transfer_destinations: resp.transfer_destinations,
        };
        store.activeShift = null;
        store.drawerBalance = actualCash;
        await idbSet('active_shift', null);
        await idbSet('drawer_balance', actualCash);
        updateTopbarStatus();
        showToast(resp.message, 'success');
        renderShiftView(container);
        return;
      } catch (err) {
        if (!err.isNetwork) {
          showToast(err.message, 'error');
          return;
        }
        store.isOnline = false;
      }
    }

    await enqueueOfflineAction('close_shift', {
      shift_id: active.id || null,
      shift_client_uuid: active.client_uuid,
      actual_cash: actualCash,
      closed_at: new Date().toISOString(),
      notes,
    });
    const closedLocal = {
      ...active,
      actual_cash: actualCash,
      discrepancy: actualCash - Number(active.expected_cash || 0),
      closed_at: new Date().toISOString(),
      status: 'closed',
    };
    lastClosedSummary = {
      shift: closedLocal,
      default_drawer_float: defaultFloat,
      excess_cash: Math.max(0, actualCash - defaultFloat),
    };
    store.activeShift = null;
    store.drawerBalance = actualCash;
    await idbSet('active_shift', null);
    await idbSet('drawer_balance', actualCash);
    updateTopbarStatus();
    showToast('Tutup shift dicatat offline dan masuk antrean sync.', 'warning');
    renderShiftView(container);
  });

  document.getElementById('shiftPrintLastZBtn')?.addEventListener('click', () => {
    if (!lastClosedSummary) return;
    openReceiptPreviewModal({
      title: `Z-Report Shift ${lastClosedSummary.shift.shift_code}`,
      lines: buildShiftZReportLines(lastClosedSummary.shift, store.settings),
    });
  });

  document.getElementById('shiftExcessTransferBtn')?.addEventListener('click', () => {
    if (!lastClosedSummary) return;
    if (!hasRole('superadmin', 'owner', 'spv')) {
      showToast('Pintasan setor kas hanya dapat dieksekusi oleh SPV, Owner, atau Superadmin di modul Kas & Bank.', 'warning');
      return;
    }
    store.prefillTransfer = {
      from_account_id: lastClosedSummary.drawer_account_id || null,
      amount: lastClosedSummary.excess_cash,
      description: `Setor kelebihan kas akhir Shift ${lastClosedSummary.shift.shift_code}`,
    };
    store.cashBankTab = 'transfer';
    window.KlassiekApp.navigateTo('cashbank');
  });

  container.querySelectorAll('.shift-z-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const sh = shiftsList.find((x) => String(x.id) === String(btn.dataset.zreportId));
      if (sh) {
        openReceiptPreviewModal({
          title: `Z-Report Shift ${sh.shift_code}`,
          lines: buildShiftZReportLines(sh, store.settings),
        });
      }
    });
  });
}
