import { apiFetch } from '../api.js';
import { hasRole, refreshIcons, store } from '../state.js';
import { closeModal, openModal, showToast } from '../ui/shell.js';
import { escapeHtml, formatDateTime, formatRupiah } from '../utils/format.js';

export async function renderCashBankView(container) {
  const isOwnerOrSuper = hasRole('superadmin', 'owner');
  let data = { accounts: [], total_liquidity: 0, transactions: [], non_cashier_categories: [] };

  try {
    data = await apiFetch('/api/cash-bank');
  } catch (err) {
    showToast(err.message, 'error');
  }

  const accounts = data.accounts || [];
  const prefill = store.prefillTransfer;

  if (!isOwnerOrSuper && store.cashBankTab === 'non_cashier') {
    store.cashBankTab = 'transfer';
  }

  container.innerHTML = `
    <section class="flex flex-col sm:flex-row sm:items-center justify-between gap-3 animate-fade-up">
      <div>
        <h1 class="font-brand font-bold text-2xl text-[#3E2415]">Keuangan — Kas & Bank</h1>
        <p class="text-xs text-[#6E5849]">Kelola saldo Kas Laci Kasir, Brankas Tunai, dan Rekening Bank serta Mutasi Setor Kas & Transaksi Non-Kasir.</p>
      </div>
      <div class="flex items-center gap-2">
        ${
          isOwnerOrSuper
            ? `<button id="cbAddAccountBtn" class="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#3E2415] hover:bg-[#2A170D] text-white text-xs font-semibold">
                 <i data-lucide="plus" class="w-3.5 h-3.5"></i> Tambah Rekening Bank
               </button>`
            : ''
        }
      </div>
    </section>

    <!-- Account Balance Cards -->
    <section class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 animate-fade-up">
      <div class="kpi-card bg-[#3E2415] text-[#FAF6F0] rounded-2xl p-5 shadow-card">
        <p class="text-xs text-[#E5DACB]/80">Total Likuiditas Kas & Bank</p>
        <p class="font-finance font-bold text-2xl text-[#B87A3D] mt-2">${formatRupiah(data.total_liquidity || 0)}</p>
        <p class="text-[11px] text-[#E5DACB]/70 mt-2">Gabungan seluruh rekening aktif</p>
      </div>
      ${accounts
        .map(
          (a) => `
          <div class="kpi-card bg-white rounded-2xl p-5 border border-[#E5DACB] shadow-card">
            <div class="flex items-center justify-between">
              <span class="text-[11px] font-bold uppercase text-[#B87A3D]">${escapeHtml(a.coa?.code || '')} · ${
                a.account_type === 'cash_drawer' ? 'Laci Kasir' : a.account_type === 'central_cash' ? 'Brankas Tunai' : 'Bank'
              }</span>
            </div>
            <p class="text-xs font-bold text-[#3E2415] mt-1">${escapeHtml(a.name)}</p>
            <p class="font-finance font-bold text-xl text-[#3E2415] mt-2">${formatRupiah(a.current_balance)}</p>
            ${a.account_number ? `<p class="font-finance text-[11px] text-[#6E5849] mt-1">No: ${escapeHtml(a.account_number)}</p>` : ''}
          </div>`
        )
        .join('')}
    </section>

    <!-- Action Tabs -->
    <section class="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
      <div class="lg:col-span-5 bg-white rounded-2xl border border-[#E5DACB] shadow-card overflow-hidden">
        <div class="p-2 bg-[#F3ECE1] border-b border-[#E5DACB] flex gap-1.5">
          <button data-cb-tab="transfer" class="cb-tab-btn flex-1 py-2 px-3 rounded-xl text-xs font-semibold ${
            store.cashBankTab === 'transfer' || store.cashBankTab === 'accounts'
              ? 'bg-[#3E2415] text-white'
              : 'text-[#6E5849] hover:text-[#3E2415]'
          }">Mutasi / Setor Kas</button>
          ${
            isOwnerOrSuper
              ? `<button data-cb-tab="non_cashier" class="cb-tab-btn flex-1 py-2 px-3 rounded-xl text-xs font-semibold ${
                   store.cashBankTab === 'non_cashier' ? 'bg-[#B87A3D] text-white' : 'text-[#6E5849] hover:text-[#3E2415]'
                 }">Transaksi Kas Non-Kasir</button>`
              : ''
          }
        </div>

        ${
          store.cashBankTab === 'non_cashier' && isOwnerOrSuper
            ? `<form id="cbNonCashierForm" class="p-5 space-y-3.5 text-xs">
                 <div>
                   <label class="block font-bold text-[#3E2415] mb-1">Jenis Transaksi</label>
                   <div class="grid grid-cols-2 gap-2">
                     <label class="flex items-center gap-2 p-2.5 rounded-xl border border-[#E5DACB] bg-[#FAF6F0] cursor-pointer has-[:checked]:border-[#B87A3D] has-[:checked]:bg-[#F3ECE1]">
                       <input type="radio" name="type" value="cash_out" checked class="accent-[#B87A3D]" />
                       <span class="font-bold text-[#3E2415]">Pengeluaran Kas</span>
                     </label>
                     <label class="flex items-center gap-2 p-2.5 rounded-xl border border-[#E5DACB] bg-[#FAF6F0] cursor-pointer has-[:checked]:border-[#15803D] has-[:checked]:bg-[#DCFCE7]/50">
                       <input type="radio" name="type" value="cash_in" class="accent-[#15803D]" />
                       <span class="font-bold text-[#3E2415]">Pemasukan Kas</span>
                     </label>
                   </div>
                 </div>
                 <div>
                   <label class="block font-bold text-[#3E2415] mb-1">Kategori Akun Keuangan</label>
                   <select id="cbCoaSelect" name="coa_id" required class="w-full px-3 py-2 rounded-xl bg-[#FAF6F0] border border-[#E5DACB] outline-none">
                     ${(data.non_cashier_categories || [])
                       .map((c) => `<option value="${c.id}" data-code="${c.code}">${escapeHtml(c.code)} — ${escapeHtml(c.name)}</option>`)
                       .join('')}
                   </select>
                   <p class="text-[10.5px] text-[#6E5849] mt-1">Penarikan profit pemilik gunakan kategori <strong>3102 — Prive / Penarikan Pemilik</strong> agar tidak mengurangi Laba Bersih usaha.</p>
                 </div>
                 <div>
                   <label class="block font-bold text-[#3E2415] mb-1">Akun Kas / Bank Terdampak</label>
                   <select name="account_id" required class="w-full px-3 py-2 rounded-xl bg-[#FAF6F0] border border-[#E5DACB] outline-none">
                     ${accounts.map((a) => `<option value="${a.id}">${escapeHtml(a.name)} (${formatRupiah(a.current_balance)})</option>`).join('')}
                   </select>
                 </div>
                 <div>
                   <label class="block font-bold text-[#3E2415] mb-1">Nominal (Rp) *</label>
                   <input name="amount" type="number" min="1" required placeholder="Contoh: 650000" class="w-full px-3 py-2 rounded-xl bg-[#FAF6F0] border border-[#E5DACB] font-finance font-bold outline-none focus:border-[#B87A3D]" />
                 </div>
                 <div>
                   <label class="block font-bold text-[#3E2415] mb-1">Keterangan *</label>
                   <input name="description" type="text" required placeholder="Contoh: Tagihan Listrik & Internet / Penarikan Profit" class="w-full px-3 py-2 rounded-xl bg-[#FAF6F0] border border-[#E5DACB] outline-none focus:border-[#B87A3D]" />
                 </div>
                 <button type="submit" class="w-full py-2.5 px-4 rounded-xl bg-[#B87A3D] hover:bg-[#9E652E] text-white font-semibold shadow-sm">
                   Simpan Transaksi Non-Kasir
                 </button>
               </form>`
            : `<form id="cbTransferForm" class="p-5 space-y-3.5 text-xs">
                 ${
                   prefill
                     ? `<div class="p-3 rounded-xl bg-[#FEF3C7] border border-[#B45309]/25 text-[11.5px] text-[#B45309] font-semibold">
                          Nilai pra-isi otomatis dari Kelebihan Kas Tutup Shift: ${formatRupiah(prefill.amount)}
                        </div>`
                     : ''
                 }
                 <div>
                   <label class="block font-bold text-[#3E2415] mb-1">Dari Akun (Sumber)</label>
                   <select name="from_account_id" required class="w-full px-3 py-2 rounded-xl bg-[#FAF6F0] border border-[#E5DACB] outline-none">
                     ${accounts
                       .map(
                         (a) =>
                           `<option value="${a.id}" ${
                             prefill?.from_account_id
                               ? String(prefill.from_account_id) === String(a.id)
                                 ? 'selected'
                                 : ''
                               : a.account_type === 'cash_drawer'
                                 ? 'selected'
                                 : ''
                           }>${escapeHtml(a.name)} (${formatRupiah(a.current_balance)})</option>`
                       )
                       .join('')}
                   </select>
                 </div>
                 <div>
                   <label class="block font-bold text-[#3E2415] mb-1">Ke Akun (Tujuan Setor)</label>
                   <select name="to_account_id" required class="w-full px-3 py-2 rounded-xl bg-[#FAF6F0] border border-[#E5DACB] outline-none">
                     ${accounts
                       .map(
                         (a, idx) =>
                           `<option value="${a.id}" ${a.account_type === 'bank_account' ? 'selected' : idx === 1 ? 'selected' : ''}>${escapeHtml(a.name)} (${formatRupiah(a.current_balance)})</option>`
                       )
                       .join('')}
                   </select>
                 </div>
                 <div>
                   <label class="block font-bold text-[#3E2415] mb-1">Nominal Mutasi / Setor (Rp) *</label>
                   <input name="amount" type="number" min="1" required value="${prefill?.amount || ''}" placeholder="Contoh: 1500000" class="w-full px-3 py-2 rounded-xl bg-[#FAF6F0] border border-[#E5DACB] font-finance font-bold outline-none focus:border-[#B87A3D]" />
                 </div>
                 <div>
                   <label class="block font-bold text-[#3E2415] mb-1">Catatan Referensi</label>
                   <input name="description" type="text" value="${escapeHtml(prefill?.description || '')}" placeholder="Contoh: Setoran kas laci tutup shift ke Bank" class="w-full px-3 py-2 rounded-xl bg-[#FAF6F0] border border-[#E5DACB] outline-none focus:border-[#B87A3D]" />
                 </div>
                 <button type="submit" class="w-full py-2.5 px-4 rounded-xl bg-[#3E2415] hover:bg-[#2A170D] text-white font-semibold shadow-sm">
                   Proses Mutasi / Setor Kas
                 </button>
               </form>`
        }
      </div>

      <!-- Transactions List -->
      <div class="lg:col-span-7 bg-white rounded-2xl border border-[#E5DACB] shadow-card overflow-hidden">
        <div class="px-5 py-4 border-b border-[#E5DACB] flex items-center justify-between">
          <h2 class="font-bold text-base text-[#3E2415]">Riwayat Mutasi & Transaksi Kas Non-Kasir</h2>
        </div>
        <div class="overflow-x-auto">
          <table class="w-full text-left border-collapse min-w-[620px]">
            <thead>
              <tr class="bg-[#F3ECE1] border-b border-[#E5DACB] text-[11px] font-bold text-[#6E5849] uppercase">
                <th class="py-3 pl-5 pr-3">No. Referensi</th>
                <th class="py-3 px-3">Jenis</th>
                <th class="py-3 px-3">Akun / Kategori</th>
                <th class="py-3 px-3">Keterangan</th>
                <th class="py-3 pl-3 pr-5 text-right">Nominal</th>
              </tr>
            </thead>
            <tbody class="divide-y divide-[#E5DACB]/60 text-xs">
              ${
                (data.transactions || []).length === 0
                  ? '<tr><td colspan="5" class="py-10 text-center text-[#6E5849]">Belum ada mutasi kas & bank.</td></tr>'
                  : (data.transactions || [])
                      .map(
                        (t) => `
                      <tr class="hover:bg-[#FAF6F0]/80">
                        <td class="py-3 pl-5 pr-3">
                          <span class="font-finance font-bold text-[#3E2415]">${escapeHtml(t.trx_no)}</span>
                          <span class="block text-[10.5px] text-[#6E5849]">${escapeHtml(formatDateTime(t.trx_date))}</span>
                        </td>
                        <td class="py-3 px-3">
                          <span class="px-2 py-0.5 rounded-lg text-[10.5px] font-bold ${
                            t.type === 'transfer'
                              ? 'bg-[#F3ECE1] text-[#3E2415]'
                              : t.type === 'cash_in'
                                ? 'bg-[#DCFCE7] text-[#15803D]'
                                : 'bg-[#FEE2E2] text-[#B91C1C]'
                          }">${t.type === 'transfer' ? 'Mutasi Kas' : t.type === 'cash_in' ? 'Pemasukan' : 'Pengeluaran'}</span>
                        </td>
                        <td class="py-3 px-3">
                          ${
                            t.type === 'transfer'
                              ? `${escapeHtml(t.from_account?.name)} → ${escapeHtml(t.to_account?.name)}`
                              : `${escapeHtml(t.coa?.code || '')} ${escapeHtml(t.coa?.name || '')}`
                          }
                        </td>
                        <td class="py-3 px-3 text-[#6E5849]">${escapeHtml(t.description || '-')}</td>
                        <td class="py-3 pl-3 pr-5 text-right font-finance font-bold text-[#3E2415]">${formatRupiah(t.amount)}</td>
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

  container.querySelectorAll('.cb-tab-btn').forEach((btn) =>
    btn.addEventListener('click', () => {
      store.cashBankTab = btn.dataset.cbTab;
      renderCashBankView(container);
    })
  );

  document.getElementById('cbTransferForm')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const f = e.target;
    try {
      const resp = await apiFetch('/api/cash-bank/transfer', {
        method: 'POST',
        body: JSON.stringify({
          from_account_id: Number(f.from_account_id.value),
          to_account_id: Number(f.to_account_id.value),
          amount: Number(f.amount.value),
          description: f.description.value.trim() || null,
        }),
      });
      store.prefillTransfer = null;
      showToast(resp.message, 'success');
      renderCashBankView(container);
    } catch (err) {
      showToast(err.message, 'error');
    }
  });

  document.getElementById('cbNonCashierForm')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const f = e.target;
    try {
      const resp = await apiFetch('/api/cash-bank/non-cashier', {
        method: 'POST',
        body: JSON.stringify({
          type: f.type.value,
          coa_id: Number(f.coa_id.value),
          account_id: Number(f.account_id.value),
          amount: Number(f.amount.value),
          description: f.description.value.trim(),
        }),
      });
      showToast(resp.message, 'success');
      renderCashBankView(container);
    } catch (err) {
      showToast(err.message, 'error');
    }
  });

  document.getElementById('cbAddAccountBtn')?.addEventListener('click', () => {
    openModal(`
      <div class="px-6 py-4 bg-[#F3ECE1] border-b border-[#E5DACB] flex items-center justify-between">
        <h3 class="font-bold text-base text-[#3E2415]">Tambah Rekening Kas / Bank</h3>
        <button onclick="window.KlassiekApp.closeModal()" class="p-1.5 rounded-xl text-[#6E5849]"><i data-lucide="x" class="w-4 h-4"></i></button>
      </div>
      <form id="cbNewAccountForm" class="p-6 space-y-3.5 text-xs">
        <div>
          <label class="block font-bold text-[#3E2415] mb-1">Nama Akun / Bank *</label>
          <input name="name" required placeholder="Contoh: Rekening Bank Mandiri" class="w-full px-3 py-2 rounded-xl bg-[#FAF6F0] border border-[#E5DACB] outline-none" />
        </div>
        <div class="grid grid-cols-2 gap-3">
          <div>
            <label class="block font-bold text-[#3E2415] mb-1">Kelompok</label>
            <select name="account_type" class="w-full px-3 py-2 rounded-xl bg-[#FAF6F0] border border-[#E5DACB]">
              <option value="bank_account">Rekening Bank (1103)</option>
              <option value="central_cash">Kas Pusat / Brankas (1102)</option>
            </select>
          </div>
          <div>
            <label class="block font-bold text-[#3E2415] mb-1">No. Rekening</label>
            <input name="account_number" placeholder="Opsional" class="w-full px-3 py-2 rounded-xl bg-[#FAF6F0] border border-[#E5DACB] font-finance" />
          </div>
        </div>
        <div>
          <label class="block font-bold text-[#3E2415] mb-1">Saldo Awal (Rp)</label>
          <input name="current_balance" type="number" min="0" value="0" class="w-full px-3 py-2 rounded-xl bg-[#FAF6F0] border border-[#E5DACB] font-finance" />
        </div>
        <div class="flex justify-end gap-2 pt-2">
          <button type="button" onclick="window.KlassiekApp.closeModal()" class="px-4 py-2 rounded-xl border border-[#E5DACB] font-semibold">Batal</button>
          <button type="submit" class="px-4 py-2 rounded-xl bg-[#3E2415] text-white font-semibold">Simpan Akun</button>
        </div>
      </form>
    `);

    document.getElementById('cbNewAccountForm')?.addEventListener('submit', async (ev) => {
      ev.preventDefault();
      const f = ev.target;
      try {
        const resp = await apiFetch('/api/cash-bank/accounts', {
          method: 'POST',
          body: JSON.stringify({
            name: f.name.value.trim(),
            account_type: f.account_type.value,
            account_number: f.account_number.value.trim() || null,
            current_balance: Number(f.current_balance.value) || 0,
          }),
        });
        closeModal();
        showToast(resp.message, 'success');
        renderCashBankView(container);
      } catch (err) {
        showToast(err.message, 'error');
      }
    });
  });
}
