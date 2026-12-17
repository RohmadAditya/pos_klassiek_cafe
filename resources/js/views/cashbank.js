import { apiFetch } from '../api.js';
import { hasRole, refreshIcons, store } from '../state.js';
import { cleanupContainerUI, enhanceContainerUI, getNumericValue, withSubmitGuard } from '../ui/plugins.js';
import { closeModal, openConfirmDeleteModal, openModal, showToast } from '../ui/shell.js';
import { escapeHtml, formatDateTime, formatRupiah } from '../utils/format.js';

async function fetchCashBankData() {
  try {
    return await apiFetch('/api/cash-bank');
  } catch (err) {
    showToast(err.message, 'error');
    return { accounts: [], total_liquidity: 0, transactions: [], non_cashier_categories: [] };
  }
}

function openAccountModal(account, onDone) {
  const isEdit = Boolean(account);
  openModal(`
    <div class="px-6 py-4 bg-[#F3ECE1] border-b border-[#E5DACB] flex items-center justify-between">
      <h3 class="font-bold text-base text-[#3E2415]">${isEdit ? 'Edit Rekening Kas / Bank' : 'Tambah Rekening Kas / Bank'}</h3>
      <button onclick="window.KlassiekApp.closeModal()" class="p-1.5 rounded-xl text-[#6E5849]"><i data-lucide="x" class="w-4 h-4"></i></button>
    </div>
    <form id="cbAccountModalForm" class="p-6 space-y-3.5 text-xs">
      <div>
        <label class="block font-bold text-[#3E2415] mb-1">Nama Akun / Bank *</label>
        <input name="name" required value="${escapeHtml(account?.name || '')}" placeholder="Contoh: Rekening Bank Mandiri" class="w-full px-3 py-2 rounded-xl bg-[#FAF6F0] border border-[#E5DACB] outline-none" />
      </div>
      <div class="grid grid-cols-2 gap-3">
        ${
          !isEdit
            ? `<div>
                 <label class="block font-bold text-[#3E2415] mb-1">Kelompok</label>
                 <select name="account_type" class="w-full px-3 py-2 rounded-xl bg-[#FAF6F0] border border-[#E5DACB]">
                   <option value="bank_account">Rekening Bank (1103)</option>
                   <option value="central_cash">Kas Pusat / Brankas (1102)</option>
                 </select>
               </div>`
            : `<div>
                 <label class="block font-bold text-[#3E2415] mb-1">Kelompok</label>
                 <input type="text" disabled value="${account.account_type === 'cash_drawer' ? 'Laci Kasir (1101)' : account.account_type === 'central_cash' ? 'Brankas Tunai (1102)' : 'Rekening Bank (1103)'}" class="w-full px-3 py-2 rounded-xl bg-[#F3ECE1] border border-[#E5DACB] text-[#6E5849]" />
               </div>`
        }
        <div>
          <label class="block font-bold text-[#3E2415] mb-1">No. Rekening</label>
          <input name="account_number" value="${escapeHtml(account?.account_number || '')}" placeholder="Opsional" class="w-full px-3 py-2 rounded-xl bg-[#FAF6F0] border border-[#E5DACB] font-finance" />
        </div>
      </div>
      ${
        !isEdit
          ? `<div>
               <label class="block font-bold text-[#3E2415] mb-1">Saldo Awal (Rp)</label>
               <input name="current_balance" type="text" inputmode="decimal" data-an="currency" value="0" class="w-full px-3 py-2 rounded-xl bg-[#FAF6F0] border border-[#E5DACB] font-finance" />
             </div>`
          : `<label class="inline-flex items-center gap-2 font-semibold text-[#3E2415]">
               <input name="is_active" type="checkbox" ${account.is_active ? 'checked' : ''} class="accent-[#15803D]" /> Rekening Aktif
             </label>`
      }
      <div class="flex justify-end gap-2 pt-2 border-t border-[#E5DACB]">
        <button type="button" onclick="window.KlassiekApp.closeModal()" class="px-4 py-2 rounded-xl border border-[#E5DACB] font-semibold">Batal</button>
        <button type="submit" class="px-4 py-2 rounded-xl bg-[#3E2415] text-white font-semibold">Simpan Akun</button>
      </div>
    </form>
  `);

  document.getElementById('cbAccountModalForm')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const f = e.target;
    await withSubmitGuard(f, async () => {
      try {
        const payload = isEdit
          ? {
              name: f.name.value.trim(),
              account_number: f.account_number.value.trim() || null,
              is_active: f.is_active.checked,
            }
          : {
              name: f.name.value.trim(),
              account_type: f.account_type.value,
              account_number: f.account_number.value.trim() || null,
              current_balance: getNumericValue(f.current_balance, 0),
            };

        const resp = await apiFetch(isEdit ? `/api/cash-bank/accounts/${account.id}` : '/api/cash-bank/accounts', {
          method: isEdit ? 'PUT' : 'POST',
          body: JSON.stringify(payload),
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

function openTransferModal(trx, accounts, prefill, onDone) {
  const isEdit = Boolean(trx);
  const fromId = trx?.from_account_id ?? prefill?.from_account_id ?? accounts.find((a) => a.account_type === 'cash_drawer')?.id ?? '';
  const toId = trx?.to_account_id ?? (accounts.find((a) => a.account_type === 'bank_account')?.id || accounts[1]?.id || '');
  const amountVal = trx?.amount ?? prefill?.amount ?? '';
  const descVal = trx?.description ?? prefill?.description ?? '';

  openModal(`
    <div class="px-6 py-4 bg-[#3E2415] text-[#FAF6F0] flex items-center justify-between">
      <h3 class="font-bold text-base">${isEdit ? `Edit Mutasi Kas — ${escapeHtml(trx.trx_no)}` : 'Catat Mutasi / Setor Kas'}</h3>
      <button onclick="window.KlassiekApp.closeModal()" class="p-1.5 rounded-xl text-[#E5DACB] hover:bg-white/10"><i data-lucide="x" class="w-4 h-4"></i></button>
    </div>
    <form id="cbTransferModalForm" class="p-6 space-y-3.5 text-xs">
      ${
        !isEdit && prefill
          ? `<div class="p-3 rounded-xl bg-[#FEF3C7] border border-[#B45309]/25 text-[11.5px] text-[#B45309] font-semibold">
               Nilai pra-isi otomatis dari Kelebihan Kas Tutup Shift: ${formatRupiah(prefill.amount)}
             </div>`
          : ''
      }
      <div>
        <label class="block font-bold text-[#3E2415] mb-1">Dari Akun (Sumber) *</label>
        <select name="from_account_id" required class="w-full px-3 py-2 rounded-xl bg-[#FAF6F0] border border-[#E5DACB] outline-none">
          ${accounts
            .map(
              (a) =>
                `<option value="${a.id}" ${String(fromId) === String(a.id) ? 'selected' : ''}>${escapeHtml(a.name)} (${formatRupiah(a.current_balance)})</option>`
            )
            .join('')}
        </select>
      </div>
      <div>
        <label class="block font-bold text-[#3E2415] mb-1">Ke Akun (Tujuan Setor) *</label>
        <select name="to_account_id" required class="w-full px-3 py-2 rounded-xl bg-[#FAF6F0] border border-[#E5DACB] outline-none">
          ${accounts
            .map(
              (a) =>
                `<option value="${a.id}" ${String(toId) === String(a.id) ? 'selected' : ''}>${escapeHtml(a.name)} (${formatRupiah(a.current_balance)})</option>`
            )
            .join('')}
        </select>
      </div>
      <div>
        <label class="block font-bold text-[#3E2415] mb-1">Nominal Mutasi / Setor (Rp) *</label>
        <input name="amount" type="text" inputmode="decimal" data-an="currency" required value="${amountVal}" placeholder="Contoh: 1.500.000" class="w-full px-3 py-2 rounded-xl bg-[#FAF6F0] border border-[#E5DACB] font-finance font-bold outline-none focus:border-[#B87A3D]" />
      </div>
      <div>
        <label class="block font-bold text-[#3E2415] mb-1">Catatan Referensi</label>
        <input name="description" type="text" value="${escapeHtml(descVal)}" placeholder="Contoh: Setoran kas laci tutup shift ke Bank" class="w-full px-3 py-2 rounded-xl bg-[#FAF6F0] border border-[#E5DACB] outline-none focus:border-[#B87A3D]" />
      </div>
      <div class="flex justify-end gap-2 pt-2 border-t border-[#E5DACB]">
        <button type="button" onclick="window.KlassiekApp.closeModal()" class="px-4 py-2 rounded-xl border border-[#E5DACB] font-semibold">Batal</button>
        <button type="submit" class="px-5 py-2 rounded-xl bg-[#3E2415] hover:bg-[#2A170D] text-white font-semibold">Simpan Mutasi</button>
      </div>
    </form>
  `);

  document.getElementById('cbTransferModalForm')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const f = e.target;
    await withSubmitGuard(f, async () => {
      try {
        const resp = await apiFetch(isEdit ? `/api/cash-bank/transactions/${trx.id}` : '/api/cash-bank/transfer', {
          method: isEdit ? 'PUT' : 'POST',
          body: JSON.stringify({
            from_account_id: Number(f.from_account_id.value),
            to_account_id: Number(f.to_account_id.value),
            amount: getNumericValue(f.amount, 0),
            description: f.description.value.trim() || null,
          }),
        });
        store.prefillTransfer = null;
        closeModal();
        showToast(resp.message, 'success');
        onDone();
      } catch (err) {
        showToast(err.message, 'error');
      }
    });
  });
}

function openNonCashierModal(trx, accounts, categories, onDone) {
  const isEdit = Boolean(trx);
  const currentType = trx?.type || 'cash_out';
  const currentAccountId = trx ? (trx.type === 'cash_in' ? trx.to_account_id : trx.from_account_id) : accounts[0]?.id;

  const coaCodesByType = {
    cash_out: ['5201', '5202', '3102'],
    cash_in: ['3101', '4201'],
  };

  const renderCategoryOptions = (type, selectedId) => {
    const allowedCodes = coaCodesByType[type] || [];
    const filtered = (categories || []).filter(
      (c) => allowedCodes.includes(String(c.code)) || String(c.id) === String(selectedId)
    );
    const list = filtered.length ? filtered : (categories || []);
    return list
      .map((c) => `<option value="${c.id}" ${String(selectedId) === String(c.id) ? 'selected' : ''}>${escapeHtml(c.code)} — ${escapeHtml(c.name)}</option>`)
      .join('');
  };

  openModal(`
    <div class="px-6 py-4 bg-[#3E2415] text-[#FAF6F0] flex items-center justify-between">
      <h3 class="font-bold text-base">${isEdit ? `Edit Transaksi Non-Kasir — ${escapeHtml(trx.trx_no)}` : 'Catat Transaksi Kas Non-Kasir'}</h3>
      <button onclick="window.KlassiekApp.closeModal()" class="p-1.5 rounded-xl text-[#E5DACB] hover:bg-white/10"><i data-lucide="x" class="w-4 h-4"></i></button>
    </div>
    <form id="cbNonCashierModalForm" class="p-6 space-y-3.5 text-xs">
      <div>
        <label class="block font-bold text-[#3E2415] mb-1">Jenis Transaksi</label>
        <div class="grid grid-cols-2 gap-2">
          <label class="flex items-center gap-2 p-2.5 rounded-xl border border-[#E5DACB] bg-[#FAF6F0] cursor-pointer has-[:checked]:border-[#B87A3D] has-[:checked]:bg-[#F3ECE1]">
            <input type="radio" name="type" value="cash_out" ${currentType === 'cash_out' ? 'checked' : ''} class="accent-[#B87A3D]" />
            <span class="font-bold text-[#3E2415]">Pengeluaran Kas</span>
          </label>
          <label class="flex items-center gap-2 p-2.5 rounded-xl border border-[#E5DACB] bg-[#FAF6F0] cursor-pointer has-[:checked]:border-[#15803D] has-[:checked]:bg-[#DCFCE7]/50">
            <input type="radio" name="type" value="cash_in" ${currentType === 'cash_in' ? 'checked' : ''} class="accent-[#15803D]" />
            <span class="font-bold text-[#3E2415]">Pemasukan Kas</span>
          </label>
        </div>
      </div>
      <div>
        <label class="block font-bold text-[#3E2415] mb-1">Kategori Akun Keuangan</label>
        <select name="coa_id" required class="w-full px-3 py-2 rounded-xl bg-[#FAF6F0] border border-[#E5DACB] outline-none">
          ${renderCategoryOptions(currentType, trx?.coa_id)}
        </select>
        <p class="text-[10.5px] text-[#6E5849] mt-1">Penarikan profit pemilik gunakan <strong>3102 — Prive / Penarikan Pemilik</strong> agar tidak mengurangi Laba Bersih usaha.</p>
      </div>
      <div>
        <label class="block font-bold text-[#3E2415] mb-1">Akun Kas / Bank Terdampak</label>
        <select name="account_id" required class="w-full px-3 py-2 rounded-xl bg-[#FAF6F0] border border-[#E5DACB] outline-none">
          ${accounts
            .map((a) => `<option value="${a.id}" ${String(currentAccountId) === String(a.id) ? 'selected' : ''}>${escapeHtml(a.name)} (${formatRupiah(a.current_balance)})</option>`)
            .join('')}
        </select>
      </div>
      <div>
        <label class="block font-bold text-[#3E2415] mb-1">Nominal (Rp) *</label>
        <input name="amount" type="text" inputmode="decimal" data-an="currency" required value="${trx?.amount ?? ''}" placeholder="Contoh: 650.000" class="w-full px-3 py-2 rounded-xl bg-[#FAF6F0] border border-[#E5DACB] font-finance font-bold outline-none focus:border-[#B87A3D]" />
      </div>
      <div>
        <label class="block font-bold text-[#3E2415] mb-1">Keterangan *</label>
        <input name="description" type="text" required value="${escapeHtml(trx?.description || '')}" placeholder="Contoh: Tagihan Listrik & Internet / Penarikan Profit" class="w-full px-3 py-2 rounded-xl bg-[#FAF6F0] border border-[#E5DACB] outline-none focus:border-[#B87A3D]" />
      </div>
      <div class="flex justify-end gap-2 pt-2 border-t border-[#E5DACB]">
        <button type="button" onclick="window.KlassiekApp.closeModal()" class="px-4 py-2 rounded-xl border border-[#E5DACB] font-semibold">Batal</button>
        <button type="submit" class="px-5 py-2 rounded-xl bg-[#B87A3D] hover:bg-[#9E652E] text-white font-semibold">Simpan Transaksi</button>
      </div>
    </form>
  `);

  const formEl = document.getElementById('cbNonCashierModalForm');
  const coaSelect = formEl?.querySelector('select[name="coa_id"]');
  formEl?.querySelectorAll('input[name="type"]').forEach((radio) => {
    radio.addEventListener('change', (e) => {
      if (!coaSelect) return;
      coaSelect.innerHTML = renderCategoryOptions(e.target.value, null);
    });
  });

  formEl?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const f = e.target;
    await withSubmitGuard(f, async () => {
      try {
        const resp = await apiFetch(isEdit ? `/api/cash-bank/transactions/${trx.id}` : '/api/cash-bank/non-cashier', {
          method: isEdit ? 'PUT' : 'POST',
          body: JSON.stringify({
            type: f.type.value,
            coa_id: Number(f.coa_id.value),
            account_id: Number(f.account_id.value),
            amount: getNumericValue(f.amount, 0),
            description: f.description.value.trim(),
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

// 1. REKENING KAS & BANK
export async function renderCashBankAccountsView(container) {
  const isOwnerOrSuper = hasRole('superadmin', 'owner');
  const data = await fetchCashBankData();
  const accounts = data.accounts || [];
  const reload = () => renderCashBankAccountsView(container);

  cleanupContainerUI(container);
  container.innerHTML = `
    <section class="flex flex-col sm:flex-row sm:items-center justify-between gap-3 animate-fade-up">
      <div>
        <h1 class="font-brand font-bold text-2xl text-[#3E2415]">Rekening Kas & Bank</h1>
        <p class="text-xs text-[#6E5849]">Kelola saldo Kas Laci Kasir, Brankas Tunai, dan Rekening Bank aktif secara real-time.</p>
      </div>
      ${
        isOwnerOrSuper
          ? `<button id="cbAddAccountBtn" class="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#3E2415] hover:bg-[#2A170D] text-white text-xs font-semibold shadow-xs self-start">
               <i data-lucide="plus" class="w-4 h-4 text-[#B87A3D]"></i> Tambah Rekening
             </button>`
          : ''
      }
    </section>

    <section class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 animate-fade-up">
      <div class="kpi-card bg-[#3E2415] text-[#FAF6F0] rounded-2xl p-5 shadow-card">
        <p class="text-xs text-[#E5DACB]/80">Total Likuiditas Kas & Bank</p>
        <p class="font-finance font-bold text-2xl text-[#B87A3D] mt-2">${formatRupiah(data.total_liquidity || 0)}</p>
        <p class="text-[11px] text-[#E5DACB]/70 mt-2">Gabungan seluruh rekening aktif</p>
      </div>
      ${accounts
        .slice(0, 3)
        .map(
          (a) => `
          <div class="kpi-card bg-white rounded-2xl p-5 border border-[#E5DACB] shadow-card">
            <span class="text-[11px] font-bold uppercase text-[#B87A3D]">${escapeHtml(a.coa?.code || '')} · ${
              a.account_type === 'cash_drawer' ? 'Laci Kasir' : a.account_type === 'central_cash' ? 'Brankas Tunai' : 'Bank'
            }</span>
            <p class="text-xs font-bold text-[#3E2415] mt-1">${escapeHtml(a.name)}</p>
            <p class="font-finance font-bold text-xl text-[#3E2415] mt-2">${formatRupiah(a.current_balance)}</p>
          </div>`
        )
        .join('')}
    </section>

    <section class="bg-white rounded-2xl border border-[#E5DACB] shadow-card overflow-hidden animate-fade-up">
      <div class="overflow-x-auto">
        <table id="cbAccountsTable" class="w-full text-left border-collapse min-w-[700px]">
          <thead>
            <tr class="bg-[#F3ECE1] border-b border-[#E5DACB] text-[11px] font-bold text-[#6E5849] uppercase">
              <th class="py-3 pl-5 pr-3">Kode COA</th>
              <th class="py-3 px-3">Nama Rekening</th>
              <th class="py-3 px-3">Kelompok</th>
              <th class="py-3 px-3">No. Rekening</th>
              <th class="py-3 px-3 text-right">Saldo Saat Ini</th>
              <th class="py-3 px-3">Status</th>
              <th class="py-3 pl-3 pr-5 text-right">Action</th>
            </tr>
          </thead>
          <tbody class="divide-y divide-[#E5DACB]/60 text-xs">
            ${accounts
              .map(
                (a) => `
                <tr class="hover:bg-[#FAF6F0]/80">
                  <td class="py-3 pl-5 pr-3 font-finance font-bold text-[#B87A3D]">${escapeHtml(a.coa?.code || '-')}</td>
                  <td class="py-3 px-3 font-bold text-[#3E2415]">${escapeHtml(a.name)}</td>
                  <td class="py-3 px-3">${a.account_type === 'cash_drawer' ? 'Laci Kasir' : a.account_type === 'central_cash' ? 'Brankas Tunai' : 'Rekening Bank'}</td>
                  <td class="py-3 px-3 font-finance text-[#6E5849]">${escapeHtml(a.account_number || '-')}</td>
                  <td class="py-3 px-3 text-right font-finance font-bold text-[#3E2415]" data-order="${Number(a.current_balance) || 0}">${formatRupiah(a.current_balance)}</td>
                  <td class="py-3 px-3"><span class="px-2 py-0.5 rounded-lg text-[11px] font-bold ${a.is_active ? 'bg-[#DCFCE7] text-[#15803D]' : 'bg-[#FEE2E2] text-[#B91C1C]'}">${a.is_active ? 'Aktif' : 'Nonaktif'}</span></td>
                  <td class="py-3 pl-3 pr-5 text-right whitespace-nowrap space-x-1">
                    ${
                      isOwnerOrSuper
                        ? `<button data-edit="${a.id}" class="cb-acc-edit inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-[#F3ECE1] hover:bg-[#E5DACB] text-[#3E2415] font-semibold">
                             <i data-lucide="pencil" class="w-3.5 h-3.5"></i> Edit
                           </button>
                           ${
                             a.account_type !== 'cash_drawer'
                               ? `<button data-del="${a.id}" class="cb-acc-del inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-[#FEE2E2] hover:bg-[#B91C1C] hover:text-white text-[#B91C1C] font-semibold transition-colors">
                                    <i data-lucide="trash-2" class="w-3.5 h-3.5"></i> Delete
                                  </button>`
                               : ''
                           }`
                        : '<span class="text-[#6E5849]">-</span>'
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

  document.getElementById('cbAddAccountBtn')?.addEventListener('click', () => openAccountModal(null, reload));
  document.getElementById('cbAccountsTable')?.addEventListener('click', (e) => {
    const editBtn = e.target.closest('.cb-acc-edit');
    if (editBtn) {
      const acc = accounts.find((x) => String(x.id) === String(editBtn.dataset.edit));
      if (acc) openAccountModal(acc, reload);
      return;
    }
    const delBtn = e.target.closest('.cb-acc-del');
    if (delBtn) {
      const acc = accounts.find((x) => String(x.id) === String(delBtn.dataset.del));
      openConfirmDeleteModal({
        title: 'Hapus Rekening Kas / Bank',
        message: `Yakin ingin menghapus rekening "${acc?.name || ''}"?`,
        onConfirm: async () => {
          await apiFetch(`/api/cash-bank/accounts/${delBtn.dataset.del}`, { method: 'DELETE' });
          showToast('Rekening dihapus.', 'success');
          reload();
        },
      });
    }
  });
}

// 2. MUTASI / SETOR KAS
export async function renderCashBankTransfersView(container) {
  const data = await fetchCashBankData();
  const accounts = data.accounts || [];
  const transfers = (data.transactions || []).filter((t) => t.type === 'transfer');
  const reload = () => renderCashBankTransfersView(container);

  cleanupContainerUI(container);
  container.innerHTML = `
    <section class="flex flex-col sm:flex-row sm:items-center justify-between gap-3 animate-fade-up">
      <div>
        <h1 class="font-brand font-bold text-2xl text-[#3E2415]">Mutasi / Setor Kas</h1>
        <p class="text-xs text-[#6E5849]">Pemindahan atau penyetoran dana antar akun Kas Laci Kasir, Brankas Tunai, dan Rekening Bank.</p>
      </div>
      <button id="cbAddTransferBtn" class="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#3E2415] hover:bg-[#2A170D] text-white text-xs font-semibold shadow-xs self-start">
        <i data-lucide="plus" class="w-4 h-4 text-[#B87A3D]"></i> Catat Mutasi / Setor Kas
      </button>
    </section>

    <section class="bg-white rounded-2xl border border-[#E5DACB] shadow-card overflow-hidden animate-fade-up">
      <div class="overflow-x-auto">
        <table id="cbTransfersTable" class="w-full text-left border-collapse min-w-[700px]">
          <thead>
            <tr class="bg-[#F3ECE1] border-b border-[#E5DACB] text-[11px] font-bold text-[#6E5849] uppercase">
              <th class="py-3 pl-5 pr-3">No. Referensi</th>
              <th class="py-3 px-3">Dari Akun</th>
              <th class="py-3 px-3">Ke Akun</th>
              <th class="py-3 px-3">Keterangan</th>
              <th class="py-3 px-3 text-right">Nominal</th>
              <th class="py-3 pl-3 pr-5 text-right">Action</th>
            </tr>
          </thead>
          <tbody class="divide-y divide-[#E5DACB]/60 text-xs">
            ${transfers
              .map(
                (t) => `
                <tr class="hover:bg-[#FAF6F0]/80">
                  <td class="py-3 pl-5 pr-3" data-order="${Date.parse(t.trx_date) || 0}">
                    <span class="font-finance font-bold text-[#3E2415]">${escapeHtml(t.trx_no)}</span>
                    <span class="block text-[10.5px] text-[#6E5849]">${escapeHtml(formatDateTime(t.trx_date))}</span>
                  </td>
                  <td class="py-3 px-3 font-semibold">${escapeHtml(t.from_account?.name || '-')}</td>
                  <td class="py-3 px-3 font-semibold text-[#B87A3D]">${escapeHtml(t.to_account?.name || '-')}</td>
                  <td class="py-3 px-3 text-[#6E5849]">${escapeHtml(t.description || '-')}</td>
                  <td class="py-3 px-3 text-right font-finance font-bold text-[#3E2415]" data-order="${Number(t.amount) || 0}">${formatRupiah(t.amount)}</td>
                  <td class="py-3 pl-3 pr-5 text-right whitespace-nowrap space-x-1">
                    <button data-edit="${t.id}" class="cb-trf-edit inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-[#F3ECE1] hover:bg-[#E5DACB] text-[#3E2415] font-semibold">
                      <i data-lucide="pencil" class="w-3.5 h-3.5"></i> Edit
                    </button>
                    <button data-del="${t.id}" class="cb-trf-del inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-[#FEE2E2] hover:bg-[#B91C1C] hover:text-white text-[#B91C1C] font-semibold transition-colors">
                      <i data-lucide="trash-2" class="w-3.5 h-3.5"></i> Delete
                    </button>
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

  document.getElementById('cbAddTransferBtn')?.addEventListener('click', () => openTransferModal(null, accounts, null, reload));

  if (store.prefillTransfer) {
    const pf = store.prefillTransfer;
    store.prefillTransfer = null;
    openTransferModal(null, accounts, pf, reload);
  }

  document.getElementById('cbTransfersTable')?.addEventListener('click', (e) => {
    const editBtn = e.target.closest('.cb-trf-edit');
    if (editBtn) {
      const trx = transfers.find((x) => String(x.id) === String(editBtn.dataset.edit));
      if (trx) openTransferModal(trx, accounts, null, reload);
      return;
    }
    const delBtn = e.target.closest('.cb-trf-del');
    if (delBtn) {
      const trx = transfers.find((x) => String(x.id) === String(delBtn.dataset.del));
      openConfirmDeleteModal({
        title: 'Hapus Mutasi Kas',
        message: `Menghapus mutasi "${trx?.trx_no || ''}" (${formatRupiah(trx?.amount || 0)}) akan mengembalikan saldo kedua akun.`,
        onConfirm: async () => {
          await apiFetch(`/api/cash-bank/transactions/${delBtn.dataset.del}`, { method: 'DELETE' });
          showToast('Mutasi kas dihapus & saldo dikembalikan.', 'success');
          reload();
        },
      });
    }
  });
}

// 3. TRANSAKSI KAS NON-KASIR
export async function renderCashBankNonCashierView(container) {
  const data = await fetchCashBankData();
  const accounts = data.accounts || [];
  const categories = data.non_cashier_categories || [];
  const list = (data.transactions || []).filter((t) => t.type === 'cash_in' || t.type === 'cash_out');
  const reload = () => renderCashBankNonCashierView(container);

  cleanupContainerUI(container);
  container.innerHTML = `
    <section class="flex flex-col sm:flex-row sm:items-center justify-between gap-3 animate-fade-up">
      <div>
        <h1 class="font-brand font-bold text-2xl text-[#3E2415]">Transaksi Kas Non-Kasir</h1>
        <p class="text-xs text-[#6E5849]">Catat pemasukan atau pengeluaran non-kasir (listrik, sewa, gaji, modal, atau prive penarikan pemilik).</p>
      </div>
      <button id="cbAddNonCashierBtn" class="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#B87A3D] hover:bg-[#9E652E] text-white text-xs font-semibold shadow-xs self-start">
        <i data-lucide="plus" class="w-4 h-4"></i> Tambah Transaksi Non-Kasir
      </button>
    </section>

    <section class="bg-white rounded-2xl border border-[#E5DACB] shadow-card overflow-hidden animate-fade-up">
      <div class="overflow-x-auto">
        <table id="cbNonCashierTable" class="w-full text-left border-collapse min-w-[720px]">
          <thead>
            <tr class="bg-[#F3ECE1] border-b border-[#E5DACB] text-[11px] font-bold text-[#6E5849] uppercase">
              <th class="py-3 pl-5 pr-3">No. Referensi</th>
              <th class="py-3 px-3">Jenis</th>
              <th class="py-3 px-3">Akun Kas / Bank</th>
              <th class="py-3 px-3">Kategori COA</th>
              <th class="py-3 px-3">Keterangan</th>
              <th class="py-3 px-3 text-right">Nominal</th>
              <th class="py-3 pl-3 pr-5 text-right">Action</th>
            </tr>
          </thead>
          <tbody class="divide-y divide-[#E5DACB]/60 text-xs">
            ${list
              .map((t) => {
                const accName = t.type === 'cash_in' ? t.to_account?.name : t.from_account?.name;
                return `
                <tr class="hover:bg-[#FAF6F0]/80">
                  <td class="py-3 pl-5 pr-3" data-order="${Date.parse(t.trx_date) || 0}">
                    <span class="font-finance font-bold text-[#3E2415]">${escapeHtml(t.trx_no)}</span>
                    <span class="block text-[10.5px] text-[#6E5849]">${escapeHtml(formatDateTime(t.trx_date))}</span>
                  </td>
                  <td class="py-3 px-3">
                    <span class="px-2 py-0.5 rounded-lg text-[10.5px] font-bold ${
                      t.type === 'cash_in' ? 'bg-[#DCFCE7] text-[#15803D]' : 'bg-[#FEE2E2] text-[#B91C1C]'
                    }">${t.type === 'cash_in' ? 'Pemasukan' : 'Pengeluaran'}</span>
                  </td>
                  <td class="py-3 px-3 font-semibold text-[#3E2415]">${escapeHtml(accName || '-')}</td>
                  <td class="py-3 px-3">${escapeHtml(t.coa?.code || '')} ${escapeHtml(t.coa?.name || '')}</td>
                  <td class="py-3 px-3 text-[#6E5849]">${escapeHtml(t.description || '-')}</td>
                  <td class="py-3 px-3 text-right font-finance font-bold text-[#3E2415]" data-order="${Number(t.amount) || 0}">${formatRupiah(t.amount)}</td>
                  <td class="py-3 pl-3 pr-5 text-right whitespace-nowrap space-x-1">
                    <button data-edit="${t.id}" class="cb-nc-edit inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-[#F3ECE1] hover:bg-[#E5DACB] text-[#3E2415] font-semibold">
                      <i data-lucide="pencil" class="w-3.5 h-3.5"></i> Edit
                    </button>
                    <button data-del="${t.id}" class="cb-nc-del inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-[#FEE2E2] hover:bg-[#B91C1C] hover:text-white text-[#B91C1C] font-semibold transition-colors">
                      <i data-lucide="trash-2" class="w-3.5 h-3.5"></i> Delete
                    </button>
                  </td>
                </tr>`;
              })
              .join('')}
          </tbody>
        </table>
      </div>
    </section>
  `;

  refreshIcons();
  enhanceContainerUI(container);

  document.getElementById('cbAddNonCashierBtn')?.addEventListener('click', () => openNonCashierModal(null, accounts, categories, reload));
  document.getElementById('cbNonCashierTable')?.addEventListener('click', (e) => {
    const editBtn = e.target.closest('.cb-nc-edit');
    if (editBtn) {
      const trx = list.find((x) => String(x.id) === String(editBtn.dataset.edit));
      if (trx) openNonCashierModal(trx, accounts, categories, reload);
      return;
    }
    const delBtn = e.target.closest('.cb-nc-del');
    if (delBtn) {
      const trx = list.find((x) => String(x.id) === String(delBtn.dataset.del));
      openConfirmDeleteModal({
        title: 'Hapus Transaksi Non-Kasir',
        message: `Menghapus transaksi "${trx?.trx_no || ''}" (${formatRupiah(trx?.amount || 0)}) akan mengembalikan saldo akun dan menghapus jurnal terkait.`,
        onConfirm: async () => {
          await apiFetch(`/api/cash-bank/transactions/${delBtn.dataset.del}`, { method: 'DELETE' });
          showToast('Transaksi non-kasir dihapus.', 'success');
          reload();
        },
      });
    }
  });
}
