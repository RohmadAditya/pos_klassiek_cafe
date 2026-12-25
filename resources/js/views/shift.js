import { apiFetch, isAbortError } from '../api.js';
import { buildShiftZReportLines } from '../pos/printer58mm.js';
import { idbSet } from '../pwa/idb.js';
import { enqueueOfflineAction } from '../pwa/sync.js';
import { can, getViewRenderState, isViewRenderStale, refreshIcons, store } from '../state.js';
import { cleanupContainerUI, getNumericValue, initDataTables, setNumericValue, withSubmitGuard } from '../ui/plugins.js';
import { closeModal, openConfirmDeleteModal, openModal, openReceiptPreviewModal, renderSidebar, renderSidebarShiftCard, showToast, updateTopbarStatus } from '../ui/shell.js';
import { escapeHtml, formatDateTime, formatRupiah, generateUuid } from '../utils/format.js';

let lastClosedSummary = null;
let lastShiftsList = [];

function getNonCashBreakdown(shift) {
  return (shift?.payment_method_breakdown || []).filter((pm) => pm.cash_flow_type === 'non_cash' && Number(pm.total) > 0);
}

function openShiftModal(drawerBalance, defaultFloat, onDone) {
  openModal(`
    <div class="px-6 py-4 bg-[#3E2415] text-[#FAF6F0] flex items-center justify-between">
      <div>
        <h3 class="font-bold text-base">Buka Shift Baru</h3>
        <p class="text-[11px] text-[#E5DACB]/80">Mendukung pola Modal Tetap (Fixed Float) maupun Estafet Antar-Shift.</p>
      </div>
      <button onclick="window.KlassiekApp.closeModal()" class="p-1.5 rounded-xl text-[#E5DACB] hover:bg-white/10"><i data-lucide="x" class="w-4 h-4"></i></button>
    </div>
    <form id="openShiftModalForm" class="p-6 space-y-4 text-xs">
      <div class="p-3.5 rounded-xl bg-[#F3ECE1] border border-[#E5DACB] flex items-center justify-between gap-2">
        <div>
          <p class="text-[11px] text-[#6E5849] font-medium">Saldo Laci Sistem</p>
          <p class="font-finance font-bold text-base text-[#3E2415]">${formatRupiah(drawerBalance)}</p>
        </div>
        <button type="button" id="useSystemDrawerBtn" class="px-3 py-2 rounded-xl bg-[#B87A3D] hover:bg-[#9E652E] text-white font-semibold text-[11px] shadow-xs">
          Gunakan Saldo Laci Sistem
        </button>
      </div>
      <div>
        <label class="block font-bold text-[#3E2415] mb-1">Modal Awal Laci (Rp) *</label>
        <input id="openCashInput" name="opening_cash" type="text" inputmode="decimal" data-an="currency" required value="${defaultFloat}" class="w-full px-3.5 py-2.5 rounded-xl bg-[#FAF6F0] border border-[#E5DACB] font-finance font-bold text-sm text-[#3E2415] outline-none focus:border-[#B87A3D]" />
        <p id="openCashDiffHint" class="mt-1.5 text-[11px] font-medium text-[#6E5849] hidden"></p>
      </div>
      <div>
        <label class="block font-bold text-[#3E2415] mb-1">Catatan Buka Shift (Opsional)</label>
        <input name="notes" type="text" placeholder="Contoh: Shift 1 Pagi" class="w-full px-3.5 py-2 rounded-xl bg-[#FAF6F0] border border-[#E5DACB] outline-none focus:border-[#B87A3D]" />
      </div>
      <div class="flex justify-end gap-2 pt-2 border-t border-[#E5DACB]">
        <button type="button" onclick="window.KlassiekApp.closeModal()" class="px-4 py-2 rounded-xl border border-[#E5DACB] font-semibold">Batal</button>
        <button type="submit" class="px-5 py-2 rounded-xl bg-[#3E2415] hover:bg-[#2A170D] text-white font-semibold">Buka Shift Kasir</button>
      </div>
    </form>
  `);

  const openCashInput = document.getElementById('openCashInput');
  const diffHint = document.getElementById('openCashDiffHint');
  const updateOpenDiffHint = () => {
    if (!openCashInput || !diffHint) return;
    const diff = getNumericValue(openCashInput, 0) - Number(drawerBalance || 0);
    if (Math.abs(diff) < 0.01) {
      diffHint.className = 'mt-1.5 text-[11px] font-medium text-[#15803D]';
      diffHint.textContent = 'Sesuai dengan saldo laci sistem.';
    } else if (diff > 0) {
      diffHint.className = 'mt-1.5 text-[11px] font-semibold text-[#B45309]';
      diffHint.textContent = `Selisih +${formatRupiah(diff)} akan otomatis dicatat sebagai Tambah Modal Laci dari Owner.`;
    } else {
      diffHint.className = 'mt-1.5 text-[11px] font-semibold text-[#B91C1C]';
      diffHint.textContent = `Selisih ${formatRupiah(diff)} akan otomatis dicatat sebagai Tarik / Setor Modal ke Owner.`;
    }
  };
  openCashInput?.addEventListener('input', updateOpenDiffHint);
  updateOpenDiffHint();

  document.getElementById('useSystemDrawerBtn')?.addEventListener('click', () => {
    if (openCashInput) {
      setNumericValue(openCashInput, drawerBalance);
      updateOpenDiffHint();
      showToast(`Modal awal diisi sesuai Saldo Laci Sistem (${formatRupiah(drawerBalance)}).`, 'info');
    }
  });

  document.getElementById('openShiftModalForm')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const f = e.target;
    await withSubmitGuard(f, async () => {
      const clientUuid = generateUuid();
      const payload = {
        client_uuid: clientUuid,
        opening_cash: getNumericValue(f.opening_cash, 0),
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
          if (typeof resp.drawer_balance === 'number') {
            store.drawerBalance = resp.drawer_balance;
            await idbSet('drawer_balance', resp.drawer_balance);
          }
          await idbSet('active_shift', store.activeShift);
          lastClosedSummary = null;
          renderSidebar();
          updateTopbarStatus();
          closeModal();
          showToast(resp.message, 'success');
          await onDone();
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
      closeModal();
      showToast('Shift dibuka secara offline dan masuk antrean sync.', 'warning');
      onDone();
    });
  });
}

function openCloseShiftModal(active, defaultFloat, onDone) {
  openModal(`
    <div class="px-6 py-4 bg-[#3E2415] text-[#FAF6F0] flex items-center justify-between">
      <div>
        <h3 class="font-bold text-base">Tutup Shift ${escapeHtml(active.shift_code)}</h3>
        <p class="text-[11px] text-[#E5DACB]/80">Petugas: ${escapeHtml(active.user_name || '-')} · Buka: ${escapeHtml(formatDateTime(active.opened_at))}</p>
      </div>
      <button onclick="window.KlassiekApp.closeModal()" class="p-1.5 rounded-xl text-[#E5DACB] hover:bg-white/10"><i data-lucide="x" class="w-4 h-4"></i></button>
    </div>
    <form id="closeShiftModalForm" class="p-6 space-y-4 text-xs overflow-y-auto">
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
        ${getNonCashBreakdown(active)
          .map(
            (pm) => `<div class="flex justify-between pl-4 text-[11px] text-[#6E5849]/90">
                       <span>↳ ${escapeHtml(pm.name)} (${pm.trx_count || 0}x)</span>
                       <span class="font-finance">${formatRupiah(pm.total)}</span>
                     </div>`
          )
          .join('')}
        <div class="flex justify-between text-[#6E5849]">
          <span>Stock In / Operasional Harian dari Laci</span>
          <span class="font-finance font-semibold text-[#B91C1C]">-${formatRupiah(active.cash_drawer_purchases_total || 0)}</span>
        </div>
        ${
          Number(active.cash_top_up_total || 0) > 0
            ? `<div class="flex justify-between text-[#6E5849]">
                 <span>Tambah Modal Tengah Shift</span>
                 <span class="font-finance font-semibold text-[#15803D]">+${formatRupiah(active.cash_top_up_total)}</span>
               </div>`
            : ''
        }
        ${
          Number(active.cash_drop_total || 0) > 0
            ? `<div class="flex justify-between text-[#6E5849]">
                 <span>Setor Kas Tengah Shift ke Owner</span>
                 <span class="font-finance font-semibold text-[#B91C1C]">-${formatRupiah(active.cash_drop_total)}</span>
               </div>`
            : ''
        }
        <div class="flex justify-between text-sm font-bold text-[#3E2415] pt-2 border-t border-[#E5DACB]">
          <span>Kas Laci Sistem</span>
          <span class="font-finance">${formatRupiah(active.expected_cash)}</span>
        </div>
      </div>

      <div>
        <label class="block font-bold text-[#3E2415] mb-1">Total Uang Fisik Aktual di Laci (Rp) *</label>
        <input id="closeActualCashInput" name="actual_cash" type="text" inputmode="decimal" data-an="currency" required value="${active.expected_cash}" class="w-full px-3.5 py-2.5 rounded-xl bg-[#FAF6F0] border border-[#E5DACB] font-finance font-bold text-base text-[#3E2415] outline-none focus:border-[#B87A3D]" />
        <p id="closeDiscrepancyHint" class="mt-1.5 text-[11.5px] font-semibold text-[#15803D]">Selisih: Rp 0 (Pas)</p>
      </div>
      <div>
        <label class="block font-bold text-[#3E2415] mb-1">Catatan Tutup Shift</label>
        <textarea name="notes" rows="2" placeholder="Catatan serah terima atau keterangan selisih..." class="w-full px-3.5 py-2 rounded-xl bg-[#FAF6F0] border border-[#E5DACB] outline-none focus:border-[#B87A3D]">${escapeHtml(active.notes || '')}</textarea>
      </div>
      <div class="flex justify-end gap-2 pt-2 border-t border-[#E5DACB]">
        <button type="button" onclick="window.KlassiekApp.closeModal()" class="px-4 py-2 rounded-xl border border-[#E5DACB] font-semibold">Batal</button>
        <button type="submit" class="px-5 py-2 rounded-xl bg-[#B87A3D] hover:bg-[#9E652E] text-white font-semibold">Sahkan Tutup Shift</button>
      </div>
    </form>
  `);

  const actualInput = document.getElementById('closeActualCashInput');
  const hint = document.getElementById('closeDiscrepancyHint');
  if (actualInput && hint) {
    actualInput.addEventListener('input', () => {
      const diff = getNumericValue(actualInput, 0) - Number(active.expected_cash || 0);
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

  document.getElementById('closeShiftModalForm')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const f = e.target;
    await withSubmitGuard(f, async () => {
      const actualCash = getNumericValue(f.actual_cash, 0);
      const notes = f.notes.value.trim() || null;

      if (store.isOnline && active.id) {
        try {
          const resp = await apiFetch(`/api/shifts/${active.id}/close`, {
            method: 'POST',
            body: JSON.stringify({ actual_cash: actualCash, notes }),
          });
          const nextDrawerBalance =
            typeof resp.drawer_balance === 'number'
              ? resp.drawer_balance
              : Math.min(actualCash, Number(resp.default_drawer_float || defaultFloat));
          lastClosedSummary = {
            shift: resp.shift,
            default_drawer_float: resp.default_drawer_float,
            retained_drawer_float:
              typeof resp.retained_drawer_float === 'number'
                ? resp.retained_drawer_float
                : Math.min(actualCash, Number(resp.default_drawer_float || defaultFloat)),
            excess_cash: resp.owner_handover_cash ?? resp.excess_cash ?? 0,
            auto_transferred_to_owner: Boolean(resp.auto_transferred_to_owner),
          };
          store.activeShift = null;
          store.drawerBalance = nextDrawerBalance;
          await idbSet('active_shift', null);
          await idbSet('drawer_balance', nextDrawerBalance);
          renderSidebar();
          updateTopbarStatus();
          closeModal();
          showToast(resp.message, 'success');
          await onDone();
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
      const retainedLocal = Math.min(actualCash, defaultFloat);
      lastClosedSummary = {
        shift: closedLocal,
        default_drawer_float: defaultFloat,
        retained_drawer_float: retainedLocal,
        excess_cash: Math.max(0, actualCash - defaultFloat),
        auto_transferred_to_owner: actualCash > defaultFloat,
      };
      store.activeShift = null;
      store.drawerBalance = retainedLocal;
      await idbSet('active_shift', null);
      await idbSet('drawer_balance', retainedLocal);
      updateTopbarStatus();
      closeModal();
      showToast('Tutup shift dicatat offline dan masuk antrean sync.', 'warning');
      onDone();
    });
  });
}

function openAdjustShiftCashModal(active, onDone) {
  openModal(`
    <div class="px-6 py-4 bg-[#3E2415] text-[#FAF6F0] flex items-center justify-between">
      <div>
        <h3 class="font-bold text-base">Tambah / Setor Kas — Shift ${escapeHtml(active.shift_code)}</h3>
        <p class="text-[11px] text-[#E5DACB]/80">Catat penambahan uang receh/modal atau setor sebagian kas ke Owner di tengah shift.</p>
      </div>
      <button onclick="window.KlassiekApp.closeModal()" class="p-1.5 rounded-xl text-[#E5DACB] hover:bg-white/10"><i data-lucide="x" class="w-4 h-4"></i></button>
    </div>
    <form id="adjustShiftCashForm" class="p-6 space-y-4 text-xs">
      <div class="p-3.5 rounded-xl bg-[#F3ECE1] border border-[#E5DACB] flex items-center justify-between">
        <span class="text-[#6E5849] font-medium">Kas Laci Sistem Saat Ini</span>
        <span class="font-finance font-bold text-base text-[#3E2415]">${formatRupiah(active.expected_cash)}</span>
      </div>

      <div>
        <label class="block font-bold text-[#3E2415] mb-1">Jenis Mutasi Kas *</label>
        <select id="adjustCashTypeSelect" name="type" class="w-full px-3 py-2.5 rounded-xl bg-[#FAF6F0] border border-[#E5DACB] font-semibold text-[#3E2415] outline-none focus:border-[#B87A3D]">
          <option value="drop">Setor Sebagian ke Owner (Cash Drop)</option>
          <option value="top_up">Tambah Modal ke Laci (Top-Up)</option>
        </select>
      </div>

      <div>
        <label class="block font-bold text-[#3E2415] mb-1">Nominal (Rp) *</label>
        <input id="adjustCashAmountInput" name="amount" type="text" inputmode="decimal" data-an="currency" required placeholder="Contoh: 100.000" class="w-full px-3.5 py-2.5 rounded-xl bg-[#FAF6F0] border border-[#E5DACB] font-finance font-bold text-sm text-[#3E2415] outline-none focus:border-[#B87A3D]" />
        <p id="adjustCashPreview" class="mt-1.5 text-[11px] font-medium text-[#6E5849]"></p>
      </div>

      <div>
        <label class="block font-bold text-[#3E2415] mb-1">Keterangan / Alasan *</label>
        <input name="note" type="text" required minlength="2" placeholder="Contoh: Amankan uang besar / tambah receh kembalian" class="w-full px-3.5 py-2 rounded-xl bg-[#FAF6F0] border border-[#E5DACB] outline-none focus:border-[#B87A3D]" />
      </div>

      <div class="flex justify-end gap-2 pt-2 border-t border-[#E5DACB]">
        <button type="button" onclick="window.KlassiekApp.closeModal()" class="px-4 py-2 rounded-xl border border-[#E5DACB] font-semibold">Batal</button>
        <button type="submit" class="px-5 py-2 rounded-xl bg-[#3E2415] hover:bg-[#2A170D] text-white font-semibold">Simpan Mutasi Kas</button>
      </div>
    </form>
  `);

  const typeSel = document.getElementById('adjustCashTypeSelect');
  const amtInp = document.getElementById('adjustCashAmountInput');
  const preview = document.getElementById('adjustCashPreview');
  const updatePreview = () => {
    if (!typeSel || !amtInp || !preview) return;
    const amt = getNumericValue(amtInp, 0);
    const before = Number(active.expected_cash || 0);
    if (amt <= 0) {
      preview.textContent = '';
      return;
    }
    const isDrop = typeSel.value === 'drop';
    const after = isDrop ? before - amt : before + amt;
    if (isDrop && after < 0) {
      preview.className = 'mt-1.5 text-[11px] font-semibold text-[#B91C1C]';
      preview.textContent = `Nominal melebihi Kas Laci Sistem (${formatRupiah(before)}).`;
    } else {
      preview.className = `mt-1.5 text-[11px] font-semibold ${isDrop ? 'text-[#B45309]' : 'text-[#15803D]'}`;
      preview.textContent = `Perkiraan Kas Laci Sistem setelah transaksi: ${formatRupiah(after)}`;
    }
  };
  typeSel?.addEventListener('change', updatePreview);
  amtInp?.addEventListener('input', updatePreview);

  document.getElementById('adjustShiftCashForm')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const f = e.target;
    await withSubmitGuard(f, async () => {
      const amount = getNumericValue(f.amount, 0);
      if (amount <= 0) {
        showToast('Nominal harus lebih dari 0.', 'warning');
        return;
      }
      try {
        const resp = await apiFetch(`/api/shifts/${active.id}/adjust-cash`, {
          method: 'POST',
          body: JSON.stringify({
            type: f.type.value,
            amount,
            note: f.note.value.trim(),
          }),
        });
        store.activeShift = resp.shift;
        store.drawerBalance = Number(resp.drawer_balance ?? store.drawerBalance);
        await idbSet('active_shift', store.activeShift);
        await idbSet('drawer_balance', store.drawerBalance);
        renderSidebar();
        updateTopbarStatus();
        closeModal();
        showToast(resp.message, 'success');
        await onDone();
      } catch (err) {
        showToast(err.message, 'error');
      }
    });
  });
}

function openEditShiftNotesModal(sh, onDone) {
  openModal(`
    <div class="px-6 py-4 bg-[#F3ECE1] border-b border-[#E5DACB] flex justify-between items-center">
      <h3 class="font-bold text-base text-[#3E2415]">Edit Catatan Shift ${escapeHtml(sh.shift_code)}</h3>
      <button onclick="window.KlassiekApp.closeModal()"><i data-lucide="x" class="w-4 h-4"></i></button>
    </div>
    <form id="editShiftNotesForm" class="p-6 space-y-3.5 text-xs">
      <div class="p-3 rounded-xl bg-[#FAF6F0] border border-[#E5DACB] space-y-1">
        <p><span class="text-[#6E5849]">Petugas:</span> <strong>${escapeHtml(sh.user_name || '-')}</strong></p>
        <p><span class="text-[#6E5849]">Modal Awal:</span> <strong class="font-finance">${formatRupiah(sh.opening_cash)}</strong> · <span class="text-[#6E5849]">Kas Sistem:</span> <strong class="font-finance">${formatRupiah(sh.expected_cash)}</strong></p>
      </div>
      <div>
        <label class="block font-bold text-[#3E2415] mb-1">Catatan Shift</label>
        <textarea name="notes" rows="3" placeholder="Tambahkan catatan shift..." class="w-full px-3.5 py-2 rounded-xl bg-[#FAF6F0] border border-[#E5DACB] outline-none focus:border-[#B87A3D]">${escapeHtml(sh.notes || '')}</textarea>
      </div>
      <div class="flex justify-end gap-2 pt-2 border-t border-[#E5DACB]">
        <button type="button" onclick="window.KlassiekApp.closeModal()" class="px-4 py-2 rounded-xl border border-[#E5DACB] font-semibold">Batal</button>
        <button type="submit" class="px-4 py-2 rounded-xl bg-[#3E2415] text-white font-semibold">Simpan Catatan</button>
      </div>
    </form>
  `);

  document.getElementById('editShiftNotesForm')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const f = e.target;
    await withSubmitGuard(f, async () => {
      try {
        const resp = await apiFetch(`/api/shifts/${sh.id}`, {
          method: 'PUT',
          body: JSON.stringify({ notes: f.notes.value.trim() || null }),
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

export async function renderShiftView(container) {
  const { renderId, signal } = getViewRenderState();
  let shiftsList = lastShiftsList;
  let drawerBalance = store.drawerBalance || 0;
  let defaultFloat = Number(store.settings?.default_drawer_float || 300000);

  if (store.isOnline) {
    try {
      const [curResp, listResp] = await Promise.all([
        apiFetch('/api/shifts/current', { signal }),
        apiFetch('/api/shifts', { signal }),
      ]);
      if (isViewRenderStale(renderId)) return;
      store.activeShift = curResp.active_shift;
      drawerBalance = Number(curResp.drawer_balance || 0);
      defaultFloat = Number(curResp.default_drawer_float || 300000);
      store.drawerBalance = drawerBalance;
      shiftsList = listResp.shifts || [];
      lastShiftsList = shiftsList;
      idbSet('active_shift', store.activeShift).catch(() => {});
      idbSet('drawer_balance', drawerBalance).catch(() => {});
      renderSidebarShiftCard();
      updateTopbarStatus();
    } catch (err) {
      if (isAbortError(err) || isViewRenderStale(renderId)) return;
    }
  }

  if (isViewRenderStale(renderId)) return;

  const active = store.activeShift;
  const canCreateShift = can('shift.create');
  const canUpdateShift = can('shift.update');
  const canDeleteShift = can('shift.delete');
  const reload = () => renderShiftView(container);

  cleanupContainerUI(container);
  container.innerHTML = `
    <section class="flex flex-col sm:flex-row sm:items-center justify-between gap-3 animate-fade-up">
      <div>
        <h1 class="font-brand font-bold text-2xl text-[#3E2415]">Buka / Tutup Shift Kasir</h1>
        <p class="text-xs text-[#6E5849]">Kendali modal laci kasir, rekonsiliasi fisik akhir shift, Z-Report 58mm, dan setor otomatis ke Owner.</p>
      </div>
      <div class="flex flex-wrap items-center gap-2.5">
        <div class="px-4 py-2 rounded-xl bg-white border border-[#E5DACB] shadow-card flex items-center gap-2">
          <span class="text-xs text-[#6E5849]">Saldo Laci:</span>
          <span class="font-finance font-bold text-sm text-[#3E2415]">${formatRupiah(drawerBalance)}</span>
        </div>
        ${
          !active
            ? canCreateShift
              ? `<button id="openShiftTriggerBtn" class="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-[#3E2415] hover:bg-[#2A170D] text-white text-xs font-semibold shadow-xs">
                   <i data-lucide="plus" class="w-4 h-4 text-[#B87A3D]"></i> Buka Shift Baru
                 </button>`
              : ''
            : `${
                canUpdateShift
                  ? `<button id="adjustShiftCashBtn" class="inline-flex items-center gap-1.5 px-3.5 py-2.5 rounded-xl bg-white border border-[#E5DACB] hover:bg-[#F3ECE1] text-[#3E2415] text-xs font-semibold">
                       <i data-lucide="arrow-left-right" class="w-3.5 h-3.5 text-[#B87A3D]"></i> Tambah / Setor Kas
                     </button>`
                  : ''
              }
               <button id="previewActiveZBtn" class="inline-flex items-center gap-1.5 px-3.5 py-2.5 rounded-xl bg-white border border-[#E5DACB] hover:bg-[#F3ECE1] text-[#3E2415] text-xs font-semibold">
                 <i data-lucide="printer" class="w-3.5 h-3.5 text-[#B87A3D]"></i> Pratinjau Z-Report
               </button>
               ${
                 canUpdateShift
                   ? `<button id="closeShiftTriggerBtn" class="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-[#B87A3D] hover:bg-[#9E652E] text-white text-xs font-semibold shadow-xs">
                        <i data-lucide="lock" class="w-3.5 h-3.5"></i> Tutup Shift ${escapeHtml(active.shift_code)}
                      </button>`
                   : ''
               }`
        }
      </div>
    </section>

    ${
      active
        ? `<section class="bg-[#3E2415] text-[#FAF6F0] rounded-2xl p-5 flex flex-wrap items-center justify-between gap-4 shadow-card animate-fade-up">
             <div class="space-y-1">
               <div class="flex items-center gap-2">
                 <span class="px-2.5 py-0.5 rounded-full bg-[#DCFCE7] text-[#15803D] text-[10.5px] font-bold">SHIFT AKTIF</span>
                 <h2 class="font-bold text-base">Shift ${escapeHtml(active.shift_code)} — ${escapeHtml(active.user_name || '-')}</h2>
               </div>
               <p class="text-[11.5px] text-[#E5DACB]/80">Dibuka: ${escapeHtml(formatDateTime(active.opened_at))}</p>
             </div>
             <div class="flex flex-wrap gap-5 text-xs">
               <div><span class="text-[#E5DACB]/70 block text-[10.5px]">Modal Awal</span><span class="font-finance font-bold text-sm">${formatRupiah(active.opening_cash)}</span></div>
               <div><span class="text-[#E5DACB]/70 block text-[10.5px]">Penjualan Tunai</span><span class="font-finance font-bold text-sm text-[#DCFCE7]">+${formatRupiah(active.cash_sales_total || 0)}</span></div>
               <div><span class="text-[#E5DACB]/70 block text-[10.5px]">Non-Tunai</span><span class="font-finance font-bold text-sm">${formatRupiah(active.non_cash_sales_total || 0)}</span></div>
               ${
                 Number(active.cash_top_up_total || 0) > 0
                   ? `<div><span class="text-[#E5DACB]/70 block text-[10.5px]">Tambah Modal</span><span class="font-finance font-bold text-sm text-[#DCFCE7]">+${formatRupiah(active.cash_top_up_total)}</span></div>`
                   : ''
               }
               ${
                 Number(active.cash_drop_total || 0) > 0
                   ? `<div><span class="text-[#E5DACB]/70 block text-[10.5px]">Setor Shift</span><span class="font-finance font-bold text-sm text-[#FEE2E2]">-${formatRupiah(active.cash_drop_total)}</span></div>`
                   : ''
               }
               <div><span class="text-[#E5DACB]/70 block text-[10.5px]">Kas Laci Sistem</span><span class="font-finance font-bold text-base text-[#B87A3D]">${formatRupiah(active.expected_cash)}</span></div>
             </div>
             ${
               getNonCashBreakdown(active).length > 0
                 ? `<div class="w-full pt-3 mt-1 border-t border-white/10 flex flex-wrap items-center gap-2 text-[11px]">
                      <span class="text-[#E5DACB]/70 font-medium">Rincian Non-Tunai:</span>
                      ${getNonCashBreakdown(active)
                        .map(
                          (pm) => `<span class="px-2.5 py-1 rounded-lg bg-white/10 text-[#FAF6F0] font-medium">
                                     ${escapeHtml(pm.name)} (${pm.trx_count || 0}x): <strong class="font-finance">${formatRupiah(pm.total)}</strong>
                                   </span>`
                        )
                        .join('')}
                    </div>`
                 : ''
             }
           </section>
           ${
             Array.isArray(active.cash_adjustments) && active.cash_adjustments.length > 0
               ? `<section class="bg-white rounded-2xl border border-[#E5DACB] shadow-card overflow-hidden animate-fade-up">
                    <div class="px-5 py-3.5 border-b border-[#E5DACB] flex items-center justify-between">
                      <h3 class="font-bold text-sm text-[#3E2415]">Mutasi Kas Tengah Shift (${escapeHtml(active.shift_code)})</h3>
                      <span class="text-xs text-[#6E5849]">${active.cash_adjustments.length} catatan</span>
                    </div>
                    <div class="divide-y divide-[#E5DACB]/60 text-xs">
                      ${active.cash_adjustments
                        .map(
                          (adj) => `
                        <div class="px-5 py-3 flex flex-wrap items-center justify-between gap-2">
                          <div class="min-w-0">
                            <div class="flex items-center gap-2">
                              <span class="px-2 py-0.5 rounded-lg text-[10.5px] font-bold ${
                                adj.type === 'top_up' ? 'bg-[#DCFCE7] text-[#15803D]' : 'bg-[#FEF3C7] text-[#B45309]'
                              }">${adj.type === 'top_up' ? 'Tambah Modal' : 'Setor ke Owner'}</span>
                              <span class="font-finance text-[11px] font-semibold text-[#6E5849]">${escapeHtml(adj.trx_no)}</span>
                            </div>
                            <p class="text-[#3E2415] mt-0.5">${escapeHtml(adj.description || '-')}</p>
                            <p class="text-[10.5px] text-[#6E5849]">${escapeHtml(formatDateTime(adj.trx_date))} · ${escapeHtml(adj.user_name || '-')}</p>
                          </div>
                          <span class="font-finance font-bold text-sm ${adj.type === 'top_up' ? 'text-[#15803D]' : 'text-[#B91C1C]'}">
                            ${adj.type === 'top_up' ? '+' : '-'}${formatRupiah(adj.amount)}
                          </span>
                        </div>`
                        )
                        .join('')}
                    </div>
                  </section>`
               : ''
           }`
        : ''
    }

    ${
      lastClosedSummary
        ? `<section class="bg-[#DCFCE7] border border-[#15803D]/30 rounded-2xl p-5 flex flex-col md:flex-row md:items-center justify-between gap-4 animate-fade-up">
             <div class="space-y-1">
               <p class="text-sm font-bold text-[#15803D]">Shift ${escapeHtml(lastClosedSummary.shift.shift_code)} Ditutup</p>
               <p class="text-xs text-[#3E2415]">
                 Uang Fisik Aktual: <strong class="font-finance">${formatRupiah(lastClosedSummary.shift.actual_cash)}</strong> ·
                 Sisa Modal Laci: <strong class="font-finance">${formatRupiah(lastClosedSummary.retained_drawer_float ?? Math.min(Number(lastClosedSummary.shift.actual_cash || 0), Number(lastClosedSummary.default_drawer_float || 300000)))}</strong> ·
                 Setor Tunai ke Owner: <strong class="font-finance text-[#15803D]">${formatRupiah(lastClosedSummary.excess_cash || 0)}</strong>
                 ${lastClosedSummary.excess_cash > 0 ? ' <span class="text-[#15803D] font-semibold">(otomatis tercatat)</span>' : ''}
               </p>
               ${
                 Number(lastClosedSummary.shift.non_cash_sales_total || 0) > 0
                   ? `<p class="text-[11.5px] text-[#6E5849]">
                        Penjualan Non-Tunai: <strong class="font-finance text-[#3E2415]">${formatRupiah(lastClosedSummary.shift.non_cash_sales_total)}</strong>
                        ${
                          getNonCashBreakdown(lastClosedSummary.shift).length > 0
                            ? `(${getNonCashBreakdown(lastClosedSummary.shift)
                                .map((pm) => `${escapeHtml(pm.name)} ${pm.trx_count || 0}x: ${formatRupiah(pm.total)}`)
                                .join(' · ')})`
                            : ''
                        }
                        <span class="text-[#15803D] font-semibold">(langsung masuk ke Owner)</span>
                      </p>`
                   : ''
               }
             </div>
             <div class="flex flex-wrap gap-2">
               <button id="shiftPrintLastZBtn" class="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-white border border-[#15803D]/30 text-xs font-bold text-[#3E2415]">
                 <i data-lucide="printer" class="w-3.5 h-3.5"></i> Cetak Z-Report 58mm
               </button>
             </div>
           </section>`
        : ''
    }

    <section class="bg-white rounded-2xl border border-[#E5DACB] shadow-card overflow-hidden animate-fade-up">
      <div class="px-5 py-4 border-b border-[#E5DACB] flex items-center justify-between">
        <h2 class="font-bold text-base text-[#3E2415]">Riwayat Sesi Shift</h2>
        <span class="text-xs text-[#6E5849]">${shiftsList.length} sesi tercatat</span>
      </div>
      <div class="overflow-x-auto">
        <table id="shiftHistoryTable" class="w-full text-left border-collapse min-w-[760px]">
          <thead>
            <tr class="bg-[#F3ECE1] border-b border-[#E5DACB] text-[11px] font-bold text-[#6E5849] uppercase">
              <th class="py-3 pl-5 pr-3">Shift</th>
              <th class="py-3 px-3">Kasir</th>
              <th class="py-3 px-3 text-right">Modal Awal</th>
              <th class="py-3 px-3 text-right">Kas Sistem</th>
              <th class="py-3 px-3 text-right">Fisik Aktual</th>
              <th class="py-3 px-3 text-right">Selisih</th>
              <th class="py-3 px-3">Catatan</th>
              <th class="py-3 pl-3 pr-5 text-right">Action</th>
            </tr>
          </thead>
          <tbody class="divide-y divide-[#E5DACB]/60 text-xs">
            ${shiftsList
              .map(
                (sh) => `
                <tr class="hover:bg-[#FAF6F0]/80">
                  <td class="py-3 pl-5 pr-3" data-order="${Date.parse(sh.opened_at) || 0}">
                    <span class="font-finance font-bold text-[#3E2415]">${escapeHtml(sh.shift_code)}</span>
                    <span class="block text-[10.5px] text-[#6E5849] whitespace-nowrap">Buka: ${escapeHtml(formatDateTime(sh.opened_at))}</span>
                    <span class="block text-[10.5px] whitespace-nowrap ${sh.closed_at ? 'text-[#6E5849]' : 'text-[#15803D] font-semibold'}">Tutup: ${sh.closed_at ? escapeHtml(formatDateTime(sh.closed_at)) : 'Aktif'}</span>
                  </td>
                  <td class="py-3 px-3 font-medium text-[#3E2415]">${escapeHtml(sh.user_name || '-')}</td>
                  <td class="py-3 px-3 text-right font-finance" data-order="${Number(sh.opening_cash) || 0}">${formatRupiah(sh.opening_cash)}</td>
                  <td class="py-3 px-3 text-right font-finance" data-order="${Number(sh.expected_cash) || 0}">${formatRupiah(sh.expected_cash)}</td>
                  <td class="py-3 px-3 text-right font-finance font-bold text-[#3E2415]" data-order="${sh.actual_cash !== null ? Number(sh.actual_cash) : -1}">${sh.actual_cash !== null ? formatRupiah(sh.actual_cash) : '-'}</td>
                  <td class="py-3 px-3 text-right font-finance font-bold ${
                    Number(sh.discrepancy) === 0
                      ? 'text-[#15803D]'
                      : Number(sh.discrepancy) > 0
                        ? 'text-[#B45309]'
                        : 'text-[#B91C1C]'
                  }" data-order="${sh.status === 'closed' ? Number(sh.discrepancy) || 0 : 0}">${sh.status === 'closed' ? formatRupiah(sh.discrepancy) : 'Aktif'}</td>
                  <td class="py-3 px-3 text-[#6E5849] max-w-[180px] truncate">${escapeHtml(sh.notes || '-')}</td>
                  <td class="py-3 pl-3 pr-5 text-right whitespace-nowrap space-x-1">
                    <button data-zreport-id="${sh.id}" title="Cetak Z-Report" class="shift-z-btn inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-[#FAF6F0] border border-[#E5DACB] hover:bg-[#F3ECE1] text-[#3E2415] font-semibold">
                      <i data-lucide="printer" class="w-3.5 h-3.5"></i> Z-Report
                    </button>
                    ${
                      canUpdateShift
                        ? `<button data-edit-id="${sh.id}" title="Edit Catatan" class="shift-edit-btn inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-[#F3ECE1] hover:bg-[#E5DACB] text-[#3E2415] font-semibold">
                             <i data-lucide="pencil" class="w-3.5 h-3.5"></i> Edit
                           </button>`
                        : ''
                    }
                    ${
                      canDeleteShift && sh.status === 'closed'
                        ? `<button data-del-id="${sh.id}" title="Hapus Sesi" class="shift-del-btn inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-[#FEE2E2] hover:bg-[#B91C1C] hover:text-white text-[#B91C1C] font-semibold transition-colors">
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
  initDataTables(container);

  document.getElementById('openShiftTriggerBtn')?.addEventListener('click', () => {
    openShiftModal(drawerBalance, defaultFloat, reload);
  });

  document.getElementById('adjustShiftCashBtn')?.addEventListener('click', () => {
    if (active) openAdjustShiftCashModal(active, reload);
  });

  document.getElementById('closeShiftTriggerBtn')?.addEventListener('click', () => {
    if (active) openCloseShiftModal(active, defaultFloat, reload);
  });

  document.getElementById('previewActiveZBtn')?.addEventListener('click', () => {
    if (!active) return;
    openReceiptPreviewModal({
      title: `Z-Report Shift ${active.shift_code} (58mm)`,
      lines: buildShiftZReportLines(active, store.settings),
    });
  });

  document.getElementById('shiftPrintLastZBtn')?.addEventListener('click', () => {
    if (!lastClosedSummary) return;
    openReceiptPreviewModal({
      title: `Z-Report Shift ${lastClosedSummary.shift.shift_code}`,
      lines: buildShiftZReportLines(lastClosedSummary.shift, store.settings),
    });
  });

  document.getElementById('shiftHistoryTable')?.addEventListener('click', (e) => {
    const zBtn = e.target.closest('.shift-z-btn');
    if (zBtn) {
      const sh = shiftsList.find((x) => String(x.id) === String(zBtn.dataset.zreportId));
      if (sh) {
        openReceiptPreviewModal({
          title: `Z-Report Shift ${sh.shift_code}`,
          lines: buildShiftZReportLines(sh, store.settings),
        });
      }
      return;
    }

    const editBtn = e.target.closest('.shift-edit-btn');
    if (editBtn) {
      const sh = shiftsList.find((x) => String(x.id) === String(editBtn.dataset.editId));
      if (sh) openEditShiftNotesModal(sh, reload);
      return;
    }

    const delBtn = e.target.closest('.shift-del-btn');
    if (delBtn) {
      const sh = shiftsList.find((x) => String(x.id) === String(delBtn.dataset.delId));
      openConfirmDeleteModal({
        title: 'Hapus Sesi Shift',
        message: `Yakin ingin menghapus sesi Shift "${sh?.shift_code || ''}"? (Hanya shift kosong tanpa penjualan/pembelian yang dapat dihapus.)`,
        onConfirm: async () => {
          await apiFetch(`/api/shifts/${delBtn.dataset.delId}`, { method: 'DELETE' });
          showToast('Sesi Shift berhasil dihapus.', 'success');
          reload();
        },
      });
    }
  });
}
