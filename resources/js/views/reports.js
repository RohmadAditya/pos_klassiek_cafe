import { apiFetch, getAuthToken, isAbortError } from '../api.js';
import { canSeeHpp, getViewRenderState, isViewRenderStale, refreshIcons, store } from '../state.js';
import { cleanupContainerUI, enhanceContainerUI } from '../ui/plugins.js';
import { showToast } from '../ui/shell.js';
import { escapeHtml, formatDateTime, formatRupiah, todayYmd } from '../utils/format.js';

const repState = {
  startDate: `${new Date().getFullYear()}-${String(new Date().getMonth() + 1).padStart(2, '0')}-01`,
  endDate: todayYmd(),
  coaId: '',
  categoryId: '',
  search: '',
};

const REPORT_CARDS = [
  {
    id: 'profit-loss',
    title: 'Laporan Laba Rugi Usaha',
    desc: 'Ringkasan omzet bersih, modal menu terjual (HPP), belanja operasional harian, hingga laba bersih kafe.',
    icon: 'trending-up',
    restricted: true,
  },
  {
    id: 'sales-void',
    title: 'Laporan Penjualan & Audit Void',
    desc: 'Daftar transaksi penjualan lengkap serta rincian audit pembatalan invoice beserta pengotorisasi PIN.',
    icon: 'receipt-text',
    restricted: false,
  },
  {
    id: 'warehouse',
    title: 'Laporan Mutasi & Opname Gudang',
    desc: 'Rekap stok awal, pembelian masuk (beli), pemakaian keluar (pakai), penyesuaian opname, dan stok akhir.',
    icon: 'warehouse',
    restricted: false,
  },
  {
    id: 'cogs',
    title: 'Laporan Modal Menu & Margin Keuntungan',
    desc: 'Analisis modal pokok per menu, rasio modal bahan (Food Cost %), laba kotor, dan persentase untung.',
    icon: 'file-spreadsheet',
    restricted: true,
  },
];

export async function renderReportsView(container) {
  const { renderId, signal } = getViewRenderState();
  const showHpp = canSeeHpp();
  const visibleCards = REPORT_CARDS.filter((c) => !c.restricted || showHpp);

  if (store.reportType && store.reportType !== 'grid') {
    const allowed = visibleCards.some((c) => c.id === store.reportType);
    if (!allowed) store.reportType = 'grid';
  }

  cleanupContainerUI(container);

  if (!store.reportType || store.reportType === 'grid') {
    container.innerHTML = `
      <section class="animate-fade-up">
        <h1 class="font-brand font-bold text-2xl text-[#3E2415]">Pusat Laporan Operasional &amp; Penjualan</h1>
        <p class="text-xs text-[#6E5849] mt-0.5">Pilih kartu laporan di bawah ini untuk membuka rincian interaktif, ekspor CSV, atau cetak PDF.</p>
      </section>

      <section class="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4 animate-fade-up">
        ${visibleCards
          .map(
            (card) => `
            <button data-rep-card="${card.id}" class="rep-card-btn kpi-card text-left bg-white rounded-2xl p-5 border border-[#E5DACB] shadow-card flex flex-col justify-between gap-4">
              <div class="space-y-3">
                <div class="w-10 h-10 rounded-xl bg-[#F3ECE1] border border-[#E5DACB] flex items-center justify-center text-[#B87A3D]">
                  <i data-lucide="${card.icon}" class="w-5 h-5"></i>
                </div>
                <div>
                  <h2 class="font-bold text-base text-[#3E2415]">${escapeHtml(card.title)}</h2>
                  <p class="text-xs text-[#6E5849] mt-1 leading-relaxed">${escapeHtml(card.desc)}</p>
                </div>
              </div>
              <div class="flex items-center justify-between pt-3 border-t border-[#E5DACB]/60 text-xs font-semibold text-[#B87A3D]">
                <span>Buka Laporan</span>
                <i data-lucide="arrow-up-right" class="w-4 h-4"></i>
              </div>
            </button>`
          )
          .join('')}
      </section>
    `;
    refreshIcons();
    container.querySelectorAll('.rep-card-btn').forEach((btn) =>
      btn.addEventListener('click', () => {
        store.reportType = btn.dataset.repCard;
        renderReportsView(container);
      })
    );
    return;
  }

  const activeCard = visibleCards.find((c) => c.id === store.reportType);

  container.innerHTML = `
    <section class="no-print flex flex-col md:flex-row md:items-center justify-between gap-3 animate-fade-up">
      <div class="flex items-center gap-3">
        <button id="repBackBtn" class="p-2 rounded-xl bg-white border border-[#E5DACB] hover:bg-[#F3ECE1] text-[#3E2415]">
          <i data-lucide="chevron-left" class="w-4 h-4"></i>
        </button>
        <div>
          <h1 class="font-brand font-bold text-xl text-[#3E2415]">${escapeHtml(activeCard?.title || 'Laporan')}</h1>
          <p class="text-[11.5px] text-[#6E5849]">Periode ${escapeHtml(repState.startDate)} s/d ${escapeHtml(repState.endDate)}</p>
        </div>
      </div>

      <div class="flex flex-wrap items-center gap-2">
        <input id="repStartInput" type="date" value="${repState.startDate}" class="px-2.5 py-1.5 rounded-xl bg-white border border-[#E5DACB] text-xs" />
        <span class="text-xs text-[#6E5849]">–</span>
        <input id="repEndInput" type="date" value="${repState.endDate}" class="px-2.5 py-1.5 rounded-xl bg-white border border-[#E5DACB] text-xs" />
        <button id="repApplyBtn" class="px-3 py-1.5 rounded-xl bg-[#3E2415] text-white text-xs font-semibold">Filter</button>
        <button id="repCsvBtn" class="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-white border border-[#E5DACB] hover:bg-[#F3ECE1] text-xs font-semibold text-[#3E2415]">
          <i data-lucide="download" class="w-3.5 h-3.5"></i> CSV
        </button>
        <button id="repExcelBtn" class="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-[#DCFCE7] border border-[#15803D]/25 hover:bg-[#15803D] hover:text-white text-xs font-semibold text-[#15803D] transition-colors">
          <i data-lucide="file-spreadsheet" class="w-3.5 h-3.5"></i> Excel (.xlsx)
        </button>
        <button id="repPdfBtn" class="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-[#B87A3D] hover:bg-[#9E652E] text-white text-xs font-semibold">
          <i data-lucide="download" class="w-3.5 h-3.5"></i> Unduh PDF
        </button>
        <button id="repPrintBtn" class="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-white border border-[#E5DACB] hover:bg-[#F3ECE1] text-xs font-semibold text-[#3E2415]">
          <i data-lucide="printer" class="w-3.5 h-3.5"></i> Cetak
        </button>
      </div>
    </section>

    <div id="repDetailBody" class="space-y-4">
      <div class="bg-white rounded-2xl border border-[#E5DACB] p-10 text-center text-xs text-[#6E5849]">Memuat rincian laporan...</div>
    </div>
  `;

  refreshIcons();

  document.getElementById('repBackBtn')?.addEventListener('click', () => {
    store.reportType = 'grid';
    renderReportsView(container);
  });

  document.getElementById('repApplyBtn')?.addEventListener('click', () => {
    repState.startDate = document.getElementById('repStartInput').value;
    repState.endDate = document.getElementById('repEndInput').value;
    renderReportsView(container);
  });

  document.getElementById('repPrintBtn')?.addEventListener('click', () => {
    document.body.classList.add('printing-report');
    window.print();
    setTimeout(() => document.body.classList.remove('printing-report'), 400);
  });

  const downloadReport = async (format) => {
    const label = format === 'xlsx' ? 'Excel' : format === 'pdf' ? 'PDF' : 'CSV';
    try {
      const token = await getAuthToken();
      const qs = new URLSearchParams({
        start_date: repState.startDate,
        end_date: repState.endDate,
        coa_id: repState.coaId || '',
        category_id: repState.categoryId || '',
        search: repState.search || '',
        format,
      }).toString();
      const res = await fetch(`/api/reports/export/${store.reportType}?${qs}`, {
        headers: token ? { Authorization: `Bearer ${token}` } : {},
        credentials: 'same-origin',
      });
      if (!res.ok) throw new Error(`Gagal mengekspor ${label}.`);
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `klassiek-${store.reportType}-${repState.endDate}.${format}`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
      showToast(`${label} berhasil diunduh.`, 'success');
    } catch (err) {
      showToast(err.message, 'error');
    }
  };

  document.getElementById('repCsvBtn')?.addEventListener('click', () => downloadReport('csv'));
  document.getElementById('repExcelBtn')?.addEventListener('click', () => downloadReport('xlsx'));
  document.getElementById('repPdfBtn')?.addEventListener('click', () => downloadReport('pdf'));

  const detail = document.getElementById('repDetailBody');
  const qs = `start_date=${encodeURIComponent(repState.startDate)}&end_date=${encodeURIComponent(repState.endDate)}`;

  try {
    if (store.reportType === 'profit-loss') {
      const d = await apiFetch(`/api/reports/profit-loss?${qs}`);
      detail.innerHTML = `
        <div class="bg-white rounded-2xl border border-[#E5DACB] shadow-card overflow-hidden">
          <div class="px-6 py-4 bg-[#3E2415] text-[#FAF6F0] flex justify-between items-center">
            <h2 class="font-bold text-sm">Laporan Laba Rugi Usaha</h2>
            <span class="font-finance text-sm font-bold text-[#B87A3D]">${formatRupiah(d.net_operating_profit)}</span>
          </div>
          <div class="p-6 space-y-2.5 text-xs">
            <div class="flex justify-between py-1.5 border-b border-[#E5DACB]/60"><span>Total Penjualan Kotor</span><span class="font-finance font-bold">${formatRupiah(d.gross_sales)}</span></div>
            <div class="flex justify-between py-1.5 border-b border-[#E5DACB]/60 text-[#B91C1C]"><span>(-) Potongan Promo / Diskon</span><span class="font-finance">-${formatRupiah(d.promo_discounts)}</span></div>
            <div class="flex justify-between py-1.5 border-b border-[#E5DACB]/60 text-[#B91C1C]"><span>(-) Pembatalan / Void Penjualan</span><span class="font-finance">-${formatRupiah(d.void_amount)}</span></div>
            <div class="flex justify-between py-2 bg-[#F3ECE1] px-3 rounded-xl font-bold text-[#3E2415]"><span>Omzet Penjualan Bersih</span><span class="font-finance">${formatRupiah(d.net_sales)}</span></div>
            <div class="flex justify-between py-1.5 border-b border-[#E5DACB]/60 text-[#B91C1C]"><span>(-) Modal Pokok Menu &amp; Add-On Terjual (HPP)</span><span class="font-finance">-${formatRupiah(d.total_cogs)}</span></div>
            <div class="flex justify-between py-2 bg-[#DCFCE7] px-3 rounded-xl font-bold text-[#15803D]"><span>Laba Kotor</span><span class="font-finance">${formatRupiah(d.gross_profit)}</span></div>
            <div class="flex justify-between py-1.5 border-b border-[#E5DACB]/60 text-[#B91C1C]"><span>(-) Belanja Operasional Harian (Gas, Es, dll.)</span><span class="font-finance">-${formatRupiah(d.petty_cash_expenses)}</span></div>
            <div class="flex justify-between py-1.5 border-b border-[#E5DACB]/60"><span>(-/+) Selisih Uang Laci &amp; Selisih Stok Gudang</span><span class="font-finance">${formatRupiah(-d.inventory_and_shift_variance)}</span></div>
            <div class="flex justify-between py-3 bg-[#3E2415] text-[#FAF6F0] px-4 rounded-xl text-sm font-bold">
              <span>Laba Bersih Operasional</span>
              <span class="font-finance text-[#B87A3D]">${formatRupiah(d.net_operating_profit)}</span>
            </div>
            <p class="text-[11px] text-[#6E5849] pt-1">Catatan: Belanja stok bahan baku yang masih di gudang tidak mengurangi Laba Bersih Operasional (modal bahan dihitung otomatis melalui HPP saat menu terjual).</p>
          </div>
        </div>`;
    } else if (store.reportType === 'cash-flow') {
      const d = await apiFetch(`/api/reports/cash-flow?${qs}`);
      detail.innerHTML = `
        <div class="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div class="bg-white rounded-2xl border border-[#E5DACB] p-5 shadow-card space-y-2 text-xs">
            <h3 class="font-bold text-sm text-[#3E2415] border-b border-[#E5DACB] pb-2">Uang Tunai di Laci Kasir</h3>
            <div class="flex justify-between"><span>Penjualan Tunai Masuk</span><span class="font-finance font-bold text-[#15803D]">+${formatRupiah(d.drawer_channel?.sales_in || 0)}</span></div>
            <div class="flex justify-between"><span>Pemasukan Lain ke Laci</span><span class="font-finance">+${formatRupiah(d.drawer_channel?.non_cashier_in || 0)}</span></div>
            <div class="flex justify-between text-[#B91C1C]"><span>Belanja Bahan &amp; Operasional dari Laci</span><span class="font-finance">-${formatRupiah(d.drawer_channel?.purchases_out || 0)}</span></div>
            <div class="flex justify-between text-[#B91C1C]"><span>Pengeluaran Non-Kasir dari Laci</span><span class="font-finance">-${formatRupiah(d.drawer_channel?.non_cashier_out || 0)}</span></div>
          </div>
          ${
            d.scope === 'all_accounts'
              ? `<div class="bg-white rounded-2xl border border-[#E5DACB] p-5 shadow-card space-y-2 text-xs">
                   <h3 class="font-bold text-sm text-[#3E2415] border-b border-[#E5DACB] pb-2">Rekening Bank &amp; Brankas</h3>
                   <div class="flex justify-between"><span>Penjualan Non-Tunai (QRIS / Debit)</span><span class="font-finance font-bold text-[#15803D]">+${formatRupiah(d.non_cash_channel?.sales_in || 0)}</span></div>
                   <div class="flex justify-between"><span>Pemasukan Lain ke Bank / Brankas</span><span class="font-finance">+${formatRupiah(d.non_cash_channel?.non_cashier_in || 0)}</span></div>
                   <div class="flex justify-between text-[#B91C1C]"><span>Pembelian via Transfer / Kas Pusat</span><span class="font-finance">-${formatRupiah(d.non_cash_channel?.purchases_out || 0)}</span></div>
                   <div class="flex justify-between text-[#B91C1C]"><span>Pengeluaran Non-Kasir (Gaji, Utilitas, Prive)</span><span class="font-finance">-${formatRupiah(d.non_cash_channel?.non_cashier_out || 0)}</span></div>
                   <div class="flex justify-between pt-2 border-t border-[#E5DACB] font-bold text-[#3E2415]">
                     <span>Selisih Uang Masuk vs Keluar Total</span>
                     <span class="font-finance">${formatRupiah(d.net_cash_flow || 0)}</span>
                   </div>
                 </div>`
              : `<div class="bg-white rounded-2xl border border-[#E5DACB] p-5 shadow-card space-y-2 text-xs">
                   <h3 class="font-bold text-sm text-[#3E2415] border-b border-[#E5DACB] pb-2">Penjualan Non-Tunai Shift (Info SPV)</h3>
                   <div class="flex justify-between"><span>Penjualan QRIS / Debit / Transfer</span><span class="font-finance font-bold">${formatRupiah(d.non_cash_sales_in || 0)}</span></div>
                 </div>`
          }
        </div>
        <div class="bg-white rounded-2xl border border-[#E5DACB] shadow-card overflow-hidden">
          <div class="px-5 py-3 bg-[#F3ECE1] border-b border-[#E5DACB] text-xs text-[#3E2415]">
            <span class="font-bold">Pindah Dana / Setor Kas ke Bank</span>
            <span class="text-[#6E5849] ml-1">— Hanya memindahkan uang antar rekening internal, tidak mengubah total saldo usaha.</span>
          </div>
          <div class="overflow-x-auto">
            <table id="repCashFlowTransfersTable" class="w-full text-left text-xs">
              <thead><tr class="border-b border-[#E5DACB] text-[11px] text-[#6E5849] uppercase"><th class="py-2.5 px-4">No</th><th class="py-2.5 px-3">Dari</th><th class="py-2.5 px-3">Tujuan</th><th class="py-2.5 px-3">Keterangan</th><th class="py-2.5 px-4 text-right">Nominal</th></tr></thead>
              <tbody class="divide-y divide-[#E5DACB]/60">
                ${(d.transfers || []).map((t) => `<tr><td class="py-2.5 px-4 font-finance font-bold">${escapeHtml(t.trx_no)}</td><td class="py-2.5 px-3">${escapeHtml(t.from)}</td><td class="py-2.5 px-3">${escapeHtml(t.to)}</td><td class="py-2.5 px-3 text-[#6E5849]">${escapeHtml(t.description || '-')}</td><td class="py-2.5 px-4 text-right font-finance font-bold" data-order="${Number(t.amount) || 0}">${formatRupiah(t.amount)}</td></tr>`).join('')}
              </tbody>
            </table>
          </div>
        </div>`;
    } else if (store.reportType === 'general-ledger') {
      const coaParam = repState.coaId ? `&coa_id=${repState.coaId}` : '';
      const d = await apiFetch(`/api/reports/general-ledger?${qs}${coaParam}`);
      detail.innerHTML = `
        <div class="bg-[#FAF6F0] rounded-2xl border border-[#E5DACB] px-4 py-2.5 text-[11.5px] text-[#6E5849]">
          <strong class="text-[#3E2415]">Info Buku Besar:</strong> Catatan jurnal akuntansi otomatis (Debit/Kredit standar akuntansi). Untuk melihat uang masuk &amp; keluar secara praktis, gunakan <strong>Laporan Arus Kas</strong>.
        </div>
        <div class="bg-white rounded-2xl border border-[#E5DACB] p-4 flex flex-wrap items-center justify-between gap-3 text-xs">
          <div class="flex flex-wrap items-center gap-2">
            <label class="font-bold text-[#3E2415]">Filter Jenis Akun:</label>
            <div class="w-64">
              <select id="glCoaFilter" class="w-full px-3 py-1.5 rounded-xl bg-[#FAF6F0] border border-[#E5DACB]">
                <option value="">Semua Jenis Akun</option>
                ${(d.coas || []).map((c) => `<option value="${c.id}" ${String(repState.coaId) === String(c.id) ? 'selected' : ''}>${escapeHtml(c.code)} — ${escapeHtml(c.name)}</option>`).join('')}
              </select>
            </div>
          </div>
          <div class="flex gap-4 font-finance font-bold">
            <span>Total Debit: <span class="text-[#15803D]">${formatRupiah(d.total_debit)}</span></span>
            <span>Total Kredit: <span class="text-[#B91C1C]">${formatRupiah(d.total_credit)}</span></span>
          </div>
        </div>
        <div class="bg-white rounded-2xl border border-[#E5DACB] shadow-card overflow-hidden">
          <div class="overflow-x-auto">
            <table id="repGeneralLedgerTable" class="w-full text-left border-collapse min-w-[780px] text-xs">
              <thead><tr class="bg-[#F3ECE1] border-b border-[#E5DACB] text-[11px] font-bold text-[#6E5849] uppercase">
                <th class="py-3 pl-5 pr-3">Tanggal</th><th class="py-3 px-3">No. Ref</th><th class="py-3 px-3">Akun</th><th class="py-3 px-3">Keterangan</th><th class="py-3 px-3 text-right">Debit</th><th class="py-3 px-3 text-right">Kredit</th><th class="py-3 pl-3 pr-5 text-right">Saldo Berjalan</th>
              </tr></thead>
              <tbody class="divide-y divide-[#E5DACB]/60">
                ${(d.entries || []).map((e) => `<tr><td class="py-2.5 pl-5 pr-3 text-[#6E5849] whitespace-nowrap" data-order="${Date.parse(e.entry_date) || 0}">${escapeHtml(formatDateTime(e.entry_date))}</td><td class="py-2.5 px-3 font-finance font-bold">${escapeHtml(e.reference_no)}</td><td class="py-2.5 px-3 font-semibold">${escapeHtml(e.account_name)}</td><td class="py-2.5 px-3 text-[#6E5849]">${escapeHtml(e.description || '-')}</td><td class="py-2.5 px-3 text-right font-finance text-[#15803D]" data-order="${Number(e.debit) || 0}">${e.debit > 0 ? formatRupiah(e.debit) : '-'}</td><td class="py-2.5 px-3 text-right font-finance text-[#B91C1C]" data-order="${Number(e.credit) || 0}">${e.credit > 0 ? formatRupiah(e.credit) : '-'}</td><td class="py-2.5 pl-3 pr-5 text-right font-finance font-bold" data-order="${Number(e.running_balance) || 0}">${formatRupiah(e.running_balance)}</td></tr>`).join('')}
              </tbody>
            </table>
          </div>
        </div>`;
      document.getElementById('glCoaFilter')?.addEventListener('change', (e) => {
        repState.coaId = e.target.value;
        renderReportsView(container);
      });
    } else if (store.reportType === 'sales-void') {
      const d = await apiFetch(`/api/reports/sales-void?${qs}`);
      detail.innerHTML = `
        <div class="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
          <div class="bg-white p-4 rounded-2xl border border-[#E5DACB]"><span class="text-[#6E5849]">Transaksi Selesai</span><p class="font-finance font-bold text-lg text-[#3E2415] mt-1">${d.summary.completed_count}</p></div>
          <div class="bg-white p-4 rounded-2xl border border-[#E5DACB]"><span class="text-[#6E5849]">Omzet Selesai</span><p class="font-finance font-bold text-lg text-[#15803D] mt-1">${formatRupiah(d.summary.completed_total)}</p></div>
          <div class="bg-white p-4 rounded-2xl border border-[#E5DACB]"><span class="text-[#6E5849]">Total Void</span><p class="font-finance font-bold text-lg text-[#B91C1C] mt-1">${d.summary.void_count}</p></div>
          <div class="bg-white p-4 rounded-2xl border border-[#E5DACB]"><span class="text-[#6E5849]">Nominal Void</span><p class="font-finance font-bold text-lg text-[#B91C1C] mt-1">${formatRupiah(d.summary.void_total)}</p></div>
        </div>
        <div class="bg-white rounded-2xl border border-[#E5DACB] shadow-card overflow-hidden">
          <div class="px-5 py-3 bg-[#F3ECE1] border-b border-[#E5DACB] font-bold text-xs text-[#3E2415]">Rincian Penjualan</div>
          <div class="overflow-x-auto">
            <table id="repSalesTable" class="w-full text-left text-xs min-w-[700px]">
              <thead><tr class="border-b border-[#E5DACB] text-[11px] text-[#6E5849] uppercase"><th class="py-2.5 pl-5 pr-3">Invoice</th><th class="py-2.5 px-3">Waktu</th><th class="py-2.5 px-3">Pelanggan</th><th class="py-2.5 px-3">Metode</th><th class="py-2.5 px-3 text-right">Total</th>${showHpp ? '<th class="py-2.5 px-3 text-right">HPP</th><th class="py-2.5 pl-3 pr-5 text-right">Laba Kotor</th>' : ''}</tr></thead>
              <tbody class="divide-y divide-[#E5DACB]/60">
                ${(d.sales || []).map((s) => `<tr><td class="py-2.5 pl-5 pr-3 font-finance font-bold">${escapeHtml(s.invoice_no)}</td><td class="py-2.5 px-3 text-[#6E5849]" data-order="${Date.parse(s.created_at) || 0}">${escapeHtml(formatDateTime(s.created_at))}</td><td class="py-2.5 px-3">${escapeHtml(s.customer_name || s.order_type)}</td><td class="py-2.5 px-3">${escapeHtml(s.payment_method || '-')}</td><td class="py-2.5 px-3 text-right font-finance font-bold" data-order="${Number(s.grand_total) || 0}">${formatRupiah(s.grand_total)}</td>${showHpp ? `<td class="py-2.5 px-3 text-right font-finance" data-order="${Number(s.total_hpp) || 0}">${formatRupiah(s.total_hpp)}</td><td class="py-2.5 pl-3 pr-5 text-right font-finance font-bold text-[#15803D]" data-order="${Number(s.gross_profit) || 0}">${formatRupiah(s.gross_profit)}</td>` : ''}</tr>`).join('')}
              </tbody>
            </table>
          </div>
        </div>
        <div class="bg-white rounded-2xl border border-[#E5DACB] shadow-card overflow-hidden">
          <div class="px-5 py-3 bg-[#FEE2E2] border-b border-[#B91C1C]/20 font-bold text-xs text-[#B91C1C]">Audit Pembatalan (Invoice Void)</div>
          <div class="overflow-x-auto">
            <table id="repVoidsTable" class="w-full text-left text-xs min-w-[660px]">
              <thead><tr class="border-b border-[#E5DACB] text-[11px] text-[#6E5849] uppercase"><th class="py-2.5 pl-5 pr-3">Invoice</th><th class="py-2.5 px-3">Waktu Void</th><th class="py-2.5 px-3">Pengotorisasi PIN</th><th class="py-2.5 px-3">Alasan Void</th><th class="py-2.5 pl-3 pr-5 text-right">Nilai</th></tr></thead>
              <tbody class="divide-y divide-[#E5DACB]/60">
                ${(d.voids || []).map((v) => `<tr><td class="py-2.5 pl-5 pr-3 font-finance font-bold">${escapeHtml(v.invoice_no)}</td><td class="py-2.5 px-3" data-order="${Date.parse(v.voided_at) || 0}">${escapeHtml(formatDateTime(v.voided_at))}</td><td class="py-2.5 px-3 font-bold">${escapeHtml(v.void_authorized_by || '-')}</td><td class="py-2.5 px-3 text-[#B91C1C]">${escapeHtml(v.void_reason || '-')}</td><td class="py-2.5 pl-3 pr-5 text-right font-finance font-bold" data-order="${Number(v.grand_total) || 0}">${formatRupiah(v.grand_total)}</td></tr>`).join('')}
              </tbody>
            </table>
          </div>
        </div>`;
    } else if (store.reportType === 'warehouse') {
      const d = await apiFetch(`/api/reports/warehouse?${qs}`);
      detail.innerHTML = `
        <div class="bg-white rounded-2xl border border-[#E5DACB] shadow-card overflow-hidden">
          <div class="px-5 py-3 bg-[#F3ECE1] border-b border-[#E5DACB] flex justify-between text-xs font-bold text-[#3E2415]">
            <span>Rekap Mutasi & Stok Gudang</span>
            <span class="font-finance">Total Nilai Aset: ${formatRupiah(d.total_asset_value)}</span>
          </div>
          <div class="overflow-x-auto">
            <table id="repWarehouseTable" class="w-full text-left text-xs min-w-[760px]">
              <thead><tr class="border-b border-[#E5DACB] text-[11px] text-[#6E5849] uppercase"><th class="py-2.5 pl-5 pr-3">Bahan Baku</th><th class="py-2.5 px-3 text-right">Stok Awal</th><th class="py-2.5 px-3 text-right">Masuk (Beli)</th><th class="py-2.5 px-3 text-right">Keluar (Pakai)</th><th class="py-2.5 px-3 text-right">Penyesuaian Opname</th><th class="py-2.5 px-3 text-right">Stok Akhir</th><th class="py-2.5 pl-3 pr-5 text-right">Nilai Aset</th></tr></thead>
              <tbody class="divide-y divide-[#E5DACB]/60">
                ${(d.items || []).map((it) => `<tr><td class="py-2.5 pl-5 pr-3 font-bold text-[#3E2415]">${escapeHtml(it.name)} <span class="text-[#6E5849] font-normal">(${escapeHtml(it.unit)})</span></td><td class="py-2.5 px-3 text-right font-finance" data-order="${Number(it.start_stock) || 0}">${it.start_stock}</td><td class="py-2.5 px-3 text-right font-finance text-[#15803D]" data-order="${Number(it.stock_in) || 0}">+${it.stock_in}</td><td class="py-2.5 px-3 text-right font-finance text-[#B45309]" data-order="${Number(it.stock_out) || 0}">-${it.stock_out}</td><td class="py-2.5 px-3 text-right font-finance" data-order="${Number(it.opname_adjustment) || 0}">${it.opname_adjustment}</td><td class="py-2.5 px-3 text-right font-finance font-bold" data-order="${Number(it.current_stock) || 0}">${it.current_stock}</td><td class="py-2.5 pl-3 pr-5 text-right font-finance font-bold" data-order="${Number(it.asset_value) || 0}">${formatRupiah(it.asset_value)}</td></tr>`).join('')}
              </tbody>
            </table>
          </div>
        </div>`;
    } else if (store.reportType === 'cogs') {
      const catQ = repState.categoryId ? `&category_id=${repState.categoryId}` : '';
      const srQ = repState.search ? `&search=${encodeURIComponent(repState.search)}` : '';
      const d = await apiFetch(`/api/reports/cogs?${qs}${catQ}${srQ}`);
      detail.innerHTML = `
        <div class="bg-white rounded-2xl border border-[#E5DACB] p-4 flex flex-wrap gap-3 items-center justify-between text-xs">
          <div class="flex flex-wrap gap-2 items-center">
            <div class="w-52">
              <select id="cogsCatFilter" class="w-full px-3 py-1.5 rounded-xl bg-[#FAF6F0] border border-[#E5DACB]">
                <option value="">Semua Kategori</option>
                ${(store.categories || []).map((c) => `<option value="${c.id}" ${String(repState.categoryId) === String(c.id) ? 'selected' : ''}>${escapeHtml(c.name)}</option>`).join('')}
              </select>
            </div>
            <input id="cogsSearchInput" type="text" value="${escapeHtml(repState.search)}" placeholder="Cari nama produk..." class="px-3 py-1.5 rounded-xl bg-[#FAF6F0] border border-[#E5DACB]" />
          </div>
        </div>
        <div class="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
          <div class="bg-white p-4 rounded-2xl border border-[#E5DACB]"><span class="text-[#6E5849]">Total Modal Menu (HPP)</span><p class="font-finance font-bold text-lg text-[#B91C1C] mt-1">${formatRupiah(d.summary.total_hpp)}</p></div>
          <div class="bg-white p-4 rounded-2xl border border-[#E5DACB]"><span class="text-[#6E5849]">Total Omzet Bersih</span><p class="font-finance font-bold text-lg text-[#3E2415] mt-1">${formatRupiah(d.summary.net_revenue)}</p></div>
          <div class="bg-white p-4 rounded-2xl border border-[#E5DACB]"><span class="text-[#6E5849]">Total Laba Kotor</span><p class="font-finance font-bold text-lg text-[#15803D] mt-1">${formatRupiah(d.summary.gross_profit)}</p></div>
          <div class="bg-white p-4 rounded-2xl border border-[#E5DACB]">
            <span class="text-[#6E5849]">Rasio Modal (Food Cost)</span>
            <p class="font-finance font-bold text-lg text-[#B87A3D] mt-1">${d.summary.food_cost_ratio_pct}%</p>
            <span class="text-[10.5px] text-[#6E5849]">Porsi modal dari omzet (lebih kecil lebih efisien)</span>
          </div>
        </div>
        <div class="bg-white rounded-2xl border border-[#E5DACB] shadow-card overflow-hidden">
          <div class="overflow-x-auto">
            <table id="repCogsTable" class="w-full text-left text-xs min-w-[760px]">
              <thead><tr class="bg-[#F3ECE1] border-b border-[#E5DACB] text-[11px] font-bold text-[#6E5849] uppercase">
                <th class="py-3 pl-5 pr-3">Nama Menu</th><th class="py-3 px-3">Kategori</th><th class="py-3 px-3 text-right">Qty Terjual</th><th class="py-3 px-3 text-right">Modal per Porsi</th><th class="py-3 px-3 text-right">Total Modal</th><th class="py-3 px-3 text-right">Total Penjualan</th><th class="py-3 px-3 text-right">Laba Kotor</th><th class="py-3 pl-3 pr-5 text-right">Margin Untung</th>
              </tr></thead>
              <tbody class="divide-y divide-[#E5DACB]/60">
                ${(d.items || []).map((r) => `<tr><td class="py-2.5 pl-5 pr-3 font-bold text-[#3E2415]">${escapeHtml(r.product_name)}</td><td class="py-2.5 px-3">${escapeHtml(r.category_name)}</td><td class="py-2.5 px-3 text-right font-finance" data-order="${Number(r.qty_sold) || 0}">${r.qty_sold}</td><td class="py-2.5 px-3 text-right font-finance" data-order="${Number(r.unit_hpp_snapshot) || 0}">${formatRupiah(r.unit_hpp_snapshot)}</td><td class="py-2.5 px-3 text-right font-finance text-[#B91C1C]" data-order="${Number(r.total_hpp) || 0}">${formatRupiah(r.total_hpp)}</td><td class="py-2.5 px-3 text-right font-finance font-bold" data-order="${Number(r.total_sales) || 0}">${formatRupiah(r.total_sales)}</td><td class="py-2.5 px-3 text-right font-finance font-bold text-[#15803D]" data-order="${Number(r.gross_profit) || 0}">${formatRupiah(r.gross_profit)}</td><td class="py-2.5 pl-3 pr-5 text-right font-finance font-bold text-[#B87A3D]" data-order="${Number(r.gross_margin_pct) || 0}">${r.gross_margin_pct}%</td></tr>`).join('')}
              </tbody>
            </table>
          </div>
        </div>`;
      document.getElementById('cogsCatFilter')?.addEventListener('change', (e) => {
        repState.categoryId = e.target.value;
        renderReportsView(container);
      });
      document.getElementById('cogsSearchInput')?.addEventListener('change', (e) => {
        repState.search = e.target.value;
        renderReportsView(container);
      });
    }

    if (isViewRenderStale(renderId)) return;
    refreshIcons(detail);
    enhanceContainerUI(detail);
  } catch (err) {
    if (isAbortError(err) || isViewRenderStale(renderId)) return;
    detail.innerHTML = `<div class="bg-white rounded-2xl border border-[#E5DACB] p-8 text-center text-xs text-[#B91C1C]">${escapeHtml(err.message)}</div>`;
  }
}
