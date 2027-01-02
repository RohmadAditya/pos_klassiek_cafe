import { apiFetch, getAuthToken, isAbortError } from '../api.js';
import { canSeeHpp, getViewRenderState, isViewRenderStale, refreshIcons, store } from '../state.js';
import { cleanupContainerUI, enhanceContainerUI, withSubmitGuard } from '../ui/plugins.js';
import { showToast } from '../ui/shell.js';
import { escapeHtml, formatDateOnly, formatDateTime, formatRupiah, todayYmd } from '../utils/format.js';

function getMonthStartYmd(date = new Date()) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-01`;
}

function formatLocalYmd(d) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function computeReportPreset(preset) {
  const now = new Date();
  const end = todayYmd();
  if (preset === 'today') return { start: end, end };
  if (preset === '7d') {
    const d = new Date(now);
    d.setDate(d.getDate() - 6);
    return { start: formatLocalYmd(d), end };
  }
  if (preset === 'last_month') {
    const firstLast = new Date(now.getFullYear(), now.getMonth() - 1, 1);
    const lastLast = new Date(now.getFullYear(), now.getMonth(), 0);
    return { start: formatLocalYmd(firstLast), end: formatLocalYmd(lastLast) };
  }
  return { start: getMonthStartYmd(now), end };
}

const repState = {
  preset: 'month',
  startDate: getMonthStartYmd(),
  endDate: todayYmd(),
  coaId: '',
  categoryId: '',
  search: '',
  paymentMethodId: '',
  cashierId: '',
  orderType: '',
};

const REPORT_CARDS = [
  {
    id: 'profit-loss',
    title: 'Laporan Laba Rugi Usaha',
    desc: 'Ringkasan omzet bersih, modal menu terjual (HPP), pendapatan lain, beban operasional, hingga laba bersih kafe.',
    icon: 'trending-up',
    restricted: true,
  },
  {
    id: 'cash-flow',
    title: 'Laporan Arus Kas (Cash Flow)',
    desc: 'Pantau uang riil masuk & keluar di laci kasir tunai, rekening bank/brankas, serta riwayat setor kas internal.',
    icon: 'wallet',
    restricted: false,
  },
  {
    id: 'general-ledger',
    title: 'Laporan Buku Besar',
    desc: 'Rincian jurnal akuntansi otomatis per akun COA lengkap dengan saldo awal, debit/kredit, dan saldo berjalan.',
    icon: 'clipboard-list',
    restricted: true,
  },
  {
    id: 'sales-void',
    title: 'Laporan Penjualan & Audit Void',
    desc: 'Daftar transaksi penjualan lengkap, rekap metode bayar, serta audit pembatalan invoice beserta pengotorisasi PIN.',
    icon: 'receipt-text',
    restricted: false,
  },
  {
    id: 'warehouse',
    title: 'Laporan Mutasi & Opname Gudang',
    desc: 'Rekap stok awal, masuk, keluar POS vs manual, penyesuaian opname, stok akhir periode, dan riwayat sesi opname.',
    icon: 'warehouse',
    restricted: false,
  },
  {
    id: 'cogs',
    title: 'Laporan Modal Menu & Margin Keuntungan',
    desc: 'Analisis modal pokok per menu, rasio modal bahan (Food Cost %), kontribusi omzet, laba kotor, dan margin untung.',
    icon: 'file-spreadsheet',
    restricted: true,
  },
];

function renderDeltaPill(pct, label = 'vs periode lalu') {
  const num = Number(pct || 0);
  if (num > 0) {
    return `<span class="inline-flex items-center gap-0.5 px-2 py-0.5 rounded-full bg-[#DCFCE7] text-[#15803D] text-[10.5px] font-finance font-bold">↑ +${num}% ${escapeHtml(label)}</span>`;
  }
  if (num < 0) {
    return `<span class="inline-flex items-center gap-0.5 px-2 py-0.5 rounded-full bg-[#FEE2E2] text-[#B91C1C] text-[10.5px] font-finance font-bold">↓ ${num}% ${escapeHtml(label)}</span>`;
  }
  return `<span class="inline-flex items-center gap-0.5 px-2 py-0.5 rounded-full bg-[#F3ECE1] text-[#6E5849] text-[10.5px] font-finance font-bold">0% ${escapeHtml(label)}</span>`;
}

function renderStockBadge(status) {
  if (status === 'out' || status === 'habis') {
    return '<span class="inline-flex px-2 py-0.5 rounded-full bg-[#FEE2E2] text-[#B91C1C] text-[10px] font-bold uppercase">Habis</span>';
  }
  if (status === 'low' || status === 'menipis') {
    return '<span class="inline-flex px-2 py-0.5 rounded-full bg-[#FEF3C7] text-[#B45309] text-[10px] font-bold uppercase">Menipis</span>';
  }
  return '<span class="inline-flex px-2 py-0.5 rounded-full bg-[#DCFCE7] text-[#15803D] text-[10px] font-bold uppercase">Aman</span>';
}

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
        <h1 class="font-brand font-bold text-2xl text-[#3E2415]">Pusat Laporan Keuangan, Operasional &amp; Gudang</h1>
        <p class="text-xs text-[#6E5849] mt-0.5">Pilih kartu laporan di bawah ini untuk membuka rincian interaktif, ekspor CSV/Excel, atau unduh PDF siap cetak.</p>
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
    refreshIcons(container);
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
    <section class="no-print flex flex-col gap-3 animate-fade-up">
      <div class="flex flex-col md:flex-row md:items-center justify-between gap-3">
        <div class="flex items-center gap-3">
          <button id="repBackBtn" class="p-2 rounded-xl bg-white border border-[#E5DACB] hover:bg-[#F3ECE1] text-[#3E2415]" title="Kembali ke daftar laporan">
            <i data-lucide="chevron-left" class="w-4 h-4"></i>
          </button>
          <div>
            <h1 class="font-brand font-bold text-xl text-[#3E2415]">${escapeHtml(activeCard?.title || 'Laporan')}</h1>
            <p class="text-[11.5px] text-[#6E5849]">Periode ${escapeHtml(repState.startDate)} s/d ${escapeHtml(repState.endDate)}</p>
          </div>
        </div>

        <div class="flex flex-wrap items-center gap-2">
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
      </div>

      <div class="flex flex-wrap items-center gap-2">
        <div class="inline-flex rounded-xl bg-white border border-[#E5DACB] p-1 shadow-card">
          ${[
            { id: 'today', label: 'Hari Ini' },
            { id: '7d', label: '7 Hari' },
            { id: 'month', label: 'Bulan Ini' },
            { id: 'last_month', label: 'Bulan Lalu' },
          ]
            .map(
              (p) => `
              <button data-rep-preset="${p.id}" class="rep-preset-btn px-2.5 py-1 rounded-lg text-[11.5px] font-semibold transition-all ${
                repState.preset === p.id ? 'bg-[#3E2415] text-white' : 'text-[#6E5849] hover:text-[#3E2415]'
              }">${p.label}</button>`
            )
            .join('')}
        </div>

        <div class="flex flex-wrap items-center gap-1.5 bg-white border border-[#E5DACB] rounded-xl px-2.5 py-1 shadow-card">
          <input id="repStartInput" type="date" value="${repState.startDate}" class="text-xs text-[#3E2415] outline-none bg-transparent" />
          <span class="text-xs text-[#6E5849]">–</span>
          <input id="repEndInput" type="date" value="${repState.endDate}" class="text-xs text-[#3E2415] outline-none bg-transparent" />
          <button id="repApplyBtn" class="px-3 py-1 rounded-lg bg-[#3E2415] hover:bg-[#2A170D] text-white text-xs font-semibold">Terapkan</button>
        </div>
      </div>
    </section>

    <div id="repDetailBody" class="space-y-4">
      <div class="bg-white rounded-2xl border border-[#E5DACB] p-10 text-center text-xs text-[#6E5849]">Memuat rincian laporan...</div>
    </div>
  `;

  refreshIcons(container);

  document.getElementById('repBackBtn')?.addEventListener('click', () => {
    store.reportType = 'grid';
    renderReportsView(container);
  });

  container.querySelectorAll('.rep-preset-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      repState.preset = btn.dataset.repPreset;
      const range = computeReportPreset(repState.preset);
      repState.startDate = range.start;
      repState.endDate = range.end;
      renderReportsView(container);
    });
  });

  document.getElementById('repApplyBtn')?.addEventListener('click', () => {
    const startVal = document.getElementById('repStartInput').value;
    const endVal = document.getElementById('repEndInput').value;
    if (startVal && endVal && startVal > endVal) {
      repState.startDate = endVal;
      repState.endDate = startVal;
      showToast('Tanggal awal lebih besar dari akhir — rentang otomatis ditukar.', 'warning');
    } else {
      repState.startDate = startVal || repState.startDate;
      repState.endDate = endVal || repState.endDate;
    }
    repState.preset = 'custom';
    renderReportsView(container);
  });

  document.getElementById('repPrintBtn')?.addEventListener('click', () => {
    document.body.classList.add('printing-report');
    window.print();
    setTimeout(() => document.body.classList.remove('printing-report'), 400);
  });

  const downloadReport = async (btn, format) => {
    const label = format === 'xlsx' ? 'Excel' : format === 'pdf' ? 'PDF' : 'CSV';
    await withSubmitGuard(
      btn,
      async () => {
        const token = await getAuthToken();
        const qs = new URLSearchParams({
          start_date: repState.startDate,
          end_date: repState.endDate,
          coa_id: repState.coaId || '',
          category_id: repState.categoryId || '',
          search: repState.search || '',
          payment_method_id: repState.paymentMethodId || '',
          user_id: repState.cashierId || '',
          order_type: repState.orderType || '',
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
      },
      { loadingText: `Menyiapkan ${label}...` }
    ).catch((err) => showToast(err.message, 'error'));
  };

  document.getElementById('repCsvBtn')?.addEventListener('click', (e) => downloadReport(e.currentTarget, 'csv'));
  document.getElementById('repExcelBtn')?.addEventListener('click', (e) => downloadReport(e.currentTarget, 'xlsx'));
  document.getElementById('repPdfBtn')?.addEventListener('click', (e) => downloadReport(e.currentTarget, 'pdf'));

  const detail = document.getElementById('repDetailBody');
  const qs = `start_date=${encodeURIComponent(repState.startDate)}&end_date=${encodeURIComponent(repState.endDate)}`;

  try {
    if (store.reportType === 'profit-loss') {
      const d = await apiFetch(`/api/reports/profit-loss?${qs}`, { signal });
      if (isViewRenderStale(renderId)) return;
      const prev = d.previous_period || {};
      detail.innerHTML = `
        <div class="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
          <div class="bg-white p-4 rounded-2xl border border-[#E5DACB] shadow-card space-y-1">
            <span class="text-[#6E5849]">Omzet Penjualan Bersih</span>
            <p class="font-finance font-bold text-lg text-[#3E2415]">${formatRupiah(d.net_sales)}</p>
            <div>${renderDeltaPill(prev.revenue_change_pct)}</div>
          </div>
          <div class="bg-white p-4 rounded-2xl border border-[#E5DACB] shadow-card space-y-1">
            <span class="text-[#6E5849]">Laba Kotor (Gross Margin)</span>
            <p class="font-finance font-bold text-lg text-[#15803D]">${formatRupiah(d.gross_profit)} <span class="text-xs font-semibold">(${d.gross_margin_pct ?? 0}%)</span></p>
            <span class="text-[10.5px] text-[#6E5849]">Rasio Beban Ops: ${d.expense_ratio_pct ?? 0}%</span>
          </div>
          <div class="bg-white p-4 rounded-2xl border border-[#E5DACB] shadow-card space-y-1">
            <span class="text-[#6E5849]">Laba Bersih Operasional (Net Margin)</span>
            <p class="font-finance font-bold text-lg text-[#B87A3D]">${formatRupiah(d.net_operating_profit)} <span class="text-xs font-semibold">(${d.net_margin_pct ?? 0}%)</span></p>
            <div>${renderDeltaPill(prev.profit_change_pct)}</div>
          </div>
        </div>

        <div class="bg-white rounded-2xl border border-[#E5DACB] shadow-card overflow-hidden">
          <div class="px-6 py-4 bg-[#3E2415] text-[#FAF6F0] flex justify-between items-center">
            <h2 class="font-bold text-sm">Rincian Laba Rugi Usaha</h2>
            <span class="font-finance text-sm font-bold text-[#B87A3D]">${formatRupiah(d.net_operating_profit)}</span>
          </div>
          <div class="p-6 space-y-2.5 text-xs">
            <div class="flex justify-between py-1.5 border-b border-[#E5DACB]/60"><span>Total Penjualan Kotor</span><span class="font-finance font-bold">${formatRupiah(d.gross_sales)}</span></div>
            <div class="flex justify-between py-1.5 border-b border-[#E5DACB]/60 text-[#B91C1C]"><span>(-) Potongan Promo / Diskon</span><span class="font-finance">-${formatRupiah(d.promo_discounts)}</span></div>
            <div class="flex justify-between py-1.5 border-b border-[#E5DACB]/60 text-[#B91C1C]"><span>(-) Pembatalan / Void Penjualan</span><span class="font-finance">-${formatRupiah(d.void_amount)}</span></div>
            <div class="flex justify-between py-2 bg-[#F3ECE1] px-3 rounded-xl font-bold text-[#3E2415]">
              <span>Omzet Penjualan Bersih</span>
              <span class="font-finance">${formatRupiah(d.net_sales)} <span class="text-[10.5px] font-normal text-[#6E5849]">(100%)</span></span>
            </div>
            ${
              Number(d.tax_collected || 0) > 0
                ? `<div class="flex justify-between py-1 px-3 text-[11px] text-[#6E5849]"><span>↳ Info: Termasuk Pajak PB1 terkumpul (${formatRupiah(d.tax_collected)}), omzet di luar PB1:</span><span class="font-finance font-semibold">${formatRupiah(d.net_sales_ex_tax)}</span></div>`
                : ''
            }
            <div class="flex justify-between py-1.5 border-b border-[#E5DACB]/60 text-[#B91C1C]"><span>(-) Modal Pokok Menu &amp; Add-On Terjual (HPP)</span><span class="font-finance">-${formatRupiah(d.total_cogs)}</span></div>
            <div class="flex justify-between py-2 bg-[#DCFCE7] px-3 rounded-xl font-bold text-[#15803D]">
              <span>Laba Kotor (Gross Profit)</span>
              <span class="font-finance">${formatRupiah(d.gross_profit)} <span class="text-[10.5px]">(${d.gross_margin_pct ?? 0}%)</span></span>
            </div>
            <div class="flex justify-between py-1.5 border-b border-[#E5DACB]/60 text-[#15803D]"><span>(+) Pendapatan Lain-Lain</span><span class="font-finance">+${formatRupiah(d.other_income || 0)}</span></div>
            <div class="flex justify-between py-1.5 border-b border-[#E5DACB]/60 text-[#B91C1C]"><span>(-) Belanja Operasional Harian &amp; Petty Cash</span><span class="font-finance">-${formatRupiah(d.petty_cash_expenses || 0)}</span></div>
            <div class="flex justify-between py-1.5 border-b border-[#E5DACB]/60 text-[#B91C1C]"><span>(-) Beban Utilitas, Gaji &amp; Sewa</span><span class="font-finance">-${formatRupiah(d.utility_salary_rent || 0)}</span></div>
            <div class="flex justify-between py-1.5 border-b border-[#E5DACB]/60"><span>(-/+) Selisih Uang Laci &amp; Selisih Stok Opname</span><span class="font-finance ${Number(d.inventory_and_shift_variance || 0) > 0 ? 'text-[#B91C1C]' : 'text-[#15803D]'}">${formatRupiah(-Number(d.inventory_and_shift_variance || 0))}</span></div>
            <div class="flex justify-between py-1.5 px-3 bg-[#FAF6F0] rounded-xl font-semibold text-[#3E2415]">
              <span>Total Beban Operasional</span>
              <span class="font-finance text-[#B91C1C]">-${formatRupiah(d.total_operating_expenses || 0)} <span class="text-[10.5px] text-[#6E5849]">(${d.expense_ratio_pct ?? 0}%)</span></span>
            </div>
            <div class="flex justify-between py-3 bg-[#3E2415] text-[#FAF6F0] px-4 rounded-xl text-sm font-bold">
              <span>Laba Bersih Operasional</span>
              <span class="font-finance text-[#B87A3D]">${formatRupiah(d.net_operating_profit)} <span class="text-xs font-normal text-[#E5DACB]">(${d.net_margin_pct ?? 0}%)</span></span>
            </div>
            <p class="text-[11px] text-[#6E5849] pt-1">Catatan: Pembelian stok bahan baku (Stock In) dicatat sebagai persediaan gudang dan tidak mengurangi Laba Bersih sampai menu terjual (melalui HPP). Periode pembanding: ${escapeHtml(prev.start || '-')} s/d ${escapeHtml(prev.end || '-')}.</p>
          </div>
        </div>`;
    } else if (store.reportType === 'cash-flow') {
      const d = await apiFetch(`/api/reports/cash-flow?${qs}`, { signal });
      if (isViewRenderStale(renderId)) return;
      const drawerNet =
        d.drawer_channel?.net !== undefined
          ? d.drawer_channel.net
          : Number(d.drawer_channel?.sales_in || 0) +
            Number(d.drawer_channel?.non_cashier_in || 0) -
            Number(d.drawer_channel?.purchases_out || 0) -
            Number(d.drawer_channel?.non_cashier_out || 0);
      detail.innerHTML = `
        ${
          d.scope === 'all_accounts'
            ? `<div class="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
                 <div class="bg-white p-4 rounded-2xl border border-[#E5DACB] shadow-card">
                   <span class="text-[#6E5849]">Total Uang Masuk</span>
                   <p class="font-finance font-bold text-lg text-[#15803D] mt-1">+${formatRupiah(d.total_inflow || 0)}</p>
                 </div>
                 <div class="bg-white p-4 rounded-2xl border border-[#E5DACB] shadow-card">
                   <span class="text-[#6E5849]">Total Uang Keluar</span>
                   <p class="font-finance font-bold text-lg text-[#B91C1C] mt-1">-${formatRupiah(d.total_outflow || 0)}</p>
                 </div>
                 <div class="bg-white p-4 rounded-2xl border border-[#E5DACB] shadow-card">
                   <span class="text-[#6E5849]">Arus Kas Bersih</span>
                   <p class="font-finance font-bold text-lg ${Number(d.net_cash_flow || 0) >= 0 ? 'text-[#3E2415]' : 'text-[#B91C1C]'} mt-1">${formatRupiah(d.net_cash_flow || 0)}</p>
                 </div>
               </div>`
            : ''
        }

        <div class="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div class="bg-white rounded-2xl border border-[#E5DACB] p-5 shadow-card space-y-2 text-xs">
            <h3 class="font-bold text-sm text-[#3E2415] border-b border-[#E5DACB] pb-2">Uang Tunai di Laci Kasir</h3>
            <div class="flex justify-between"><span>Penjualan Tunai Masuk</span><span class="font-finance font-bold text-[#15803D]">+${formatRupiah(d.drawer_channel?.sales_in || 0)}</span></div>
            <div class="flex justify-between"><span>Pemasukan Lain ke Laci</span><span class="font-finance">+${formatRupiah(d.drawer_channel?.non_cashier_in || 0)}</span></div>
            <div class="flex justify-between text-[#B91C1C]"><span>Belanja Bahan &amp; Operasional dari Laci</span><span class="font-finance">-${formatRupiah(d.drawer_channel?.purchases_out || 0)}</span></div>
            <div class="flex justify-between text-[#B91C1C]"><span>Pengeluaran Non-Kasir dari Laci</span><span class="font-finance">-${formatRupiah(d.drawer_channel?.non_cashier_out || 0)}</span></div>
            <div class="flex justify-between pt-2 border-t border-[#E5DACB] font-bold text-[#3E2415]">
              <span>Arus Kas Bersih Laci</span>
              <span class="font-finance">${formatRupiah(drawerNet)}</span>
            </div>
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
                     <span>Arus Kas Bersih Bank / Brankas</span>
                     <span class="font-finance">${formatRupiah(d.non_cash_channel?.net || 0)}</span>
                   </div>
                 </div>`
              : `<div class="bg-white rounded-2xl border border-[#E5DACB] p-5 shadow-card space-y-2 text-xs">
                   <h3 class="font-bold text-sm text-[#3E2415] border-b border-[#E5DACB] pb-2">Penjualan Non-Tunai Shift (Info SPV)</h3>
                   <div class="flex justify-between"><span>Penjualan QRIS / Debit / Transfer</span><span class="font-finance font-bold">${formatRupiah(d.non_cash_sales_in || 0)}</span></div>
                   <p class="text-[11px] text-[#6E5849] pt-2">Saldo rekening bank &amp; brankas Owner hanya ditampilkan untuk peran dengan akses HPP/Keuangan.</p>
                 </div>`
          }
        </div>

        ${
          d.scope === 'all_accounts' && Array.isArray(d.account_balances) && d.account_balances.length > 0
            ? `<div class="bg-white rounded-2xl border border-[#E5DACB] shadow-card overflow-hidden">
                 <div class="px-5 py-3 bg-[#FAF6F0] border-b border-[#E5DACB] font-bold text-xs text-[#3E2415]">Saldo Rekening &amp; Kas Aktif Saat Ini</div>
                 <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 p-4 text-xs">
                   ${d.account_balances
                     .map(
                       (acc) => `
                       <div class="p-3 rounded-xl border border-[#E5DACB] bg-[#FAF6F0]/60 flex items-center justify-between">
                         <div>
                           <p class="font-bold text-[#3E2415]">${escapeHtml(acc.name)}</p>
                           <p class="text-[10.5px] text-[#6E5849]">${escapeHtml(acc.account_type || '')}</p>
                         </div>
                         <span class="font-finance font-bold text-[#3E2415]">${formatRupiah(acc.current_balance || 0)}</span>
                       </div>`
                     )
                     .join('')}
                 </div>
               </div>`
            : ''
        }

        <div class="bg-white rounded-2xl border border-[#E5DACB] shadow-card overflow-hidden">
          <div class="px-5 py-3 bg-[#F3ECE1] border-b border-[#E5DACB] text-xs text-[#3E2415]">
            <span class="font-bold">Pindah Dana / Setor Kas ke Bank</span>
            <span class="text-[#6E5849] ml-1">— Hanya memindahkan uang antar rekening internal, tidak mengubah total saldo usaha.</span>
          </div>
          <div class="overflow-x-auto">
            <table id="repCashFlowTransfersTable" class="w-full text-left text-xs">
              <thead><tr class="border-b border-[#E5DACB] text-[11px] text-[#6E5849] uppercase"><th class="py-2.5 px-4">No</th><th class="py-2.5 px-3">Waktu</th><th class="py-2.5 px-3">Dari</th><th class="py-2.5 px-3">Tujuan</th><th class="py-2.5 px-3">Keterangan</th><th class="py-2.5 px-4 text-right">Nominal</th></tr></thead>
              <tbody class="divide-y divide-[#E5DACB]/60">
                ${(d.transfers || [])
                  .map(
                    (t) =>
                      `<tr><td class="py-2.5 px-4 font-finance font-bold">${escapeHtml(t.trx_no)}</td><td class="py-2.5 px-3 text-[#6E5849] whitespace-nowrap">${escapeHtml(formatDateTime(t.trx_date))}</td><td class="py-2.5 px-3">${escapeHtml(t.from || '-')}</td><td class="py-2.5 px-3">${escapeHtml(t.to || '-')}</td><td class="py-2.5 px-3 text-[#6E5849]">${escapeHtml(t.description || '-')}</td><td class="py-2.5 px-4 text-right font-finance font-bold" data-order="${Number(t.amount) || 0}">${formatRupiah(t.amount)}</td></tr>`
                  )
                  .join('')}
              </tbody>
            </table>
          </div>
        </div>`;
    } else if (store.reportType === 'general-ledger') {
      const coaParam = repState.coaId ? `&coa_id=${repState.coaId}` : '';
      const d = await apiFetch(`/api/reports/general-ledger?${qs}${coaParam}`, { signal });
      if (isViewRenderStale(renderId)) return;
      const isFilteredCoa = Boolean(repState.coaId);
      detail.innerHTML = `
        <div class="bg-[#FAF6F0] rounded-2xl border border-[#E5DACB] px-4 py-2.5 text-[11.5px] text-[#6E5849]">
          <strong class="text-[#3E2415]">Info Buku Besar:</strong> Catatan jurnal akuntansi otomatis (Debit/Kredit standar akuntansi) untuk melacak asal setiap angka di Laba Rugi. Saldo normal (${escapeHtml(d.normal_balance === 'credit' ? 'Kredit' : 'Debit')}) dihitung otomatis saat filter akun dipilih.
        </div>
        <div class="bg-white rounded-2xl border border-[#E5DACB] p-4 flex flex-wrap items-center justify-between gap-3 text-xs">
          <div class="flex flex-wrap items-center gap-2">
            <label class="font-bold text-[#3E2415]">Filter Jenis Akun:</label>
            <div class="w-72">
              <select id="glCoaFilter" class="w-full px-3 py-1.5 rounded-xl bg-[#FAF6F0] border border-[#E5DACB]">
                <option value="">Semua Jenis Akun</option>
                ${(d.coas || []).map((c) => `<option value="${c.id}" ${String(repState.coaId) === String(c.id) ? 'selected' : ''}>${escapeHtml(c.code)} — ${escapeHtml(c.name)}</option>`).join('')}
              </select>
            </div>
          </div>
          <div class="text-[11px] text-[#6E5849]">${(d.entries || []).length} baris jurnal</div>
        </div>

        <div class="grid grid-cols-2 ${isFilteredCoa ? 'sm:grid-cols-4' : 'sm:grid-cols-2'} gap-3 text-xs">
          ${
            isFilteredCoa
              ? `<div class="bg-white p-4 rounded-2xl border border-[#E5DACB] shadow-card">
                   <span class="text-[#6E5849]">Saldo Awal (Sebelum Periode)</span>
                   <p class="font-finance font-bold text-lg text-[#3E2415] mt-1">${formatRupiah(d.opening_balance || 0)}</p>
                 </div>`
              : ''
          }
          <div class="bg-white p-4 rounded-2xl border border-[#E5DACB] shadow-card">
            <span class="text-[#6E5849]">Total Debit Periode</span>
            <p class="font-finance font-bold text-lg text-[#15803D] mt-1">${formatRupiah(d.total_debit || 0)}</p>
          </div>
          <div class="bg-white p-4 rounded-2xl border border-[#E5DACB] shadow-card">
            <span class="text-[#6E5849]">Total Kredit Periode</span>
            <p class="font-finance font-bold text-lg text-[#B91C1C] mt-1">${formatRupiah(d.total_credit || 0)}</p>
          </div>
          ${
            isFilteredCoa
              ? `<div class="bg-white p-4 rounded-2xl border border-[#E5DACB] shadow-card">
                   <span class="text-[#6E5849]">Saldo Akhir Periode</span>
                   <p class="font-finance font-bold text-lg text-[#B87A3D] mt-1">${formatRupiah(d.closing_balance || 0)}</p>
                 </div>`
              : ''
          }
        </div>

        <div class="bg-white rounded-2xl border border-[#E5DACB] shadow-card overflow-hidden">
          <div class="overflow-x-auto">
            <table id="repGeneralLedgerTable" class="w-full text-left border-collapse min-w-[780px] text-xs">
              <thead><tr class="bg-[#F3ECE1] border-b border-[#E5DACB] text-[11px] font-bold text-[#6E5849] uppercase">
                <th class="py-3 pl-5 pr-3">Tanggal</th><th class="py-3 px-3">No. Ref</th><th class="py-3 px-3">Akun</th><th class="py-3 px-3">Keterangan</th><th class="py-3 px-3 text-right">Debit</th><th class="py-3 px-3 text-right">Kredit</th><th class="py-3 pl-3 pr-5 text-right">Saldo Berjalan</th>
              </tr></thead>
              <tbody class="divide-y divide-[#E5DACB]/60">
                ${(d.entries || [])
                  .map(
                    (e) =>
                      `<tr><td class="py-2.5 pl-5 pr-3 text-[#6E5849] whitespace-nowrap" data-order="${Date.parse(e.entry_date) || 0}">${escapeHtml(formatDateTime(e.entry_date))}</td><td class="py-2.5 px-3 font-finance font-bold">${escapeHtml(e.reference_no)}</td><td class="py-2.5 px-3 font-semibold">${escapeHtml(e.account_name)}</td><td class="py-2.5 px-3 text-[#6E5849]">${escapeHtml(e.description || '-')}</td><td class="py-2.5 px-3 text-right font-finance text-[#15803D]" data-order="${Number(e.debit) || 0}">${e.debit > 0 ? formatRupiah(e.debit) : '-'}</td><td class="py-2.5 px-3 text-right font-finance text-[#B91C1C]" data-order="${Number(e.credit) || 0}">${e.credit > 0 ? formatRupiah(e.credit) : '-'}</td><td class="py-2.5 pl-3 pr-5 text-right font-finance font-bold" data-order="${Number(e.running_balance) || 0}">${formatRupiah(e.running_balance)}</td></tr>`
                  )
                  .join('')}
              </tbody>
            </table>
          </div>
        </div>`;
      document.getElementById('glCoaFilter')?.addEventListener('change', (e) => {
        repState.coaId = e.target.value;
        renderReportsView(container);
      });
    } else if (store.reportType === 'sales-void') {
      const svParams = new URLSearchParams({
        start_date: repState.startDate,
        end_date: repState.endDate,
      });
      if (repState.paymentMethodId) svParams.set('payment_method_id', repState.paymentMethodId);
      if (repState.cashierId) svParams.set('user_id', repState.cashierId);
      if (repState.orderType) svParams.set('order_type', repState.orderType);

      const d = await apiFetch(`/api/reports/sales-void?${svParams.toString()}`, { signal });
      if (isViewRenderStale(renderId)) return;
      const pmOptions = d.filters?.payment_methods || [];
      const cashierOptions = d.filters?.cashiers || [];
      const breakdown = d.summary?.payment_breakdown || [];

      detail.innerHTML = `
        <div class="bg-white rounded-2xl border border-[#E5DACB] p-4 flex flex-wrap gap-3 items-center text-xs shadow-card">
          <div class="w-48">
            <select id="svPmFilter" class="w-full px-3 py-1.5 rounded-xl bg-[#FAF6F0] border border-[#E5DACB]">
              <option value="">Semua Metode Bayar</option>
              ${pmOptions.map((m) => `<option value="${m.id}" ${String(repState.paymentMethodId) === String(m.id) ? 'selected' : ''}>${escapeHtml(m.name)}</option>`).join('')}
            </select>
          </div>
          <div class="w-48">
            <select id="svCashierFilter" class="w-full px-3 py-1.5 rounded-xl bg-[#FAF6F0] border border-[#E5DACB]">
              <option value="">Semua Kasir</option>
              ${cashierOptions.map((u) => `<option value="${u.id}" ${String(repState.cashierId) === String(u.id) ? 'selected' : ''}>${escapeHtml(u.name)}</option>`).join('')}
            </select>
          </div>
          <div class="w-40">
            <select id="svOrderTypeFilter" class="w-full px-3 py-1.5 rounded-xl bg-[#FAF6F0] border border-[#E5DACB]">
              <option value="">Semua Tipe Order</option>
              <option value="dine_in" ${repState.orderType === 'dine_in' ? 'selected' : ''}>Dine-In</option>
              <option value="takeaway" ${repState.orderType === 'takeaway' ? 'selected' : ''}>Takeaway</option>
            </select>
          </div>
        </div>

        <div class="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3 text-xs">
          <div class="bg-white p-4 rounded-2xl border border-[#E5DACB] shadow-card"><span class="text-[#6E5849]">Transaksi Selesai</span><p class="font-finance font-bold text-lg text-[#3E2415] mt-1">${d.summary.completed_count}</p></div>
          <div class="bg-white p-4 rounded-2xl border border-[#E5DACB] shadow-card"><span class="text-[#6E5849]">Omzet Selesai</span><p class="font-finance font-bold text-lg text-[#15803D] mt-1">${formatRupiah(d.summary.completed_total)}</p></div>
          <div class="bg-white p-4 rounded-2xl border border-[#E5DACB] shadow-card"><span class="text-[#6E5849]">Diskon / PB1</span><p class="font-finance font-bold text-sm text-[#3E2415] mt-1">-${formatRupiah(d.summary.total_discount || 0)}<span class="block text-[10.5px] text-[#6E5849] font-normal">PB1: ${formatRupiah(d.summary.total_tax || 0)}</span></p></div>
          <div class="bg-white p-4 rounded-2xl border border-[#E5DACB] shadow-card"><span class="text-[#6E5849]">Total Void (Rate)</span><p class="font-finance font-bold text-lg text-[#B91C1C] mt-1">${d.summary.void_count} <span class="text-xs">(${d.summary.void_rate_pct ?? 0}%)</span></p></div>
          <div class="bg-white p-4 rounded-2xl border border-[#E5DACB] shadow-card"><span class="text-[#6E5849]">Nominal Void</span><p class="font-finance font-bold text-lg text-[#B91C1C] mt-1">${formatRupiah(d.summary.void_total)}</p></div>
        </div>

        ${
          breakdown.length > 0
            ? `<div class="bg-white rounded-2xl border border-[#E5DACB] p-4 shadow-card">
                 <p class="text-[11px] font-bold text-[#6E5849] uppercase mb-2">Rekap per Metode Pembayaran</p>
                 <div class="flex flex-wrap gap-2 text-xs">
                   ${breakdown
                     .map(
                       (b) => `<div class="px-3 py-1.5 rounded-xl bg-[#FAF6F0] border border-[#E5DACB] flex items-center gap-2"><span class="font-semibold text-[#3E2415]">${escapeHtml(b.name)}</span><span class="text-[#6E5849]">(${b.count}x)</span><span class="font-finance font-bold text-[#15803D]">${formatRupiah(b.total)}</span></div>`
                     )
                     .join('')}
                 </div>
               </div>`
            : ''
        }

        <div class="bg-white rounded-2xl border border-[#E5DACB] shadow-card overflow-hidden">
          <div class="px-5 py-3 bg-[#F3ECE1] border-b border-[#E5DACB] font-bold text-xs text-[#3E2415]">Rincian Penjualan</div>
          <div class="overflow-x-auto">
            <table id="repSalesTable" class="w-full text-left text-xs min-w-[820px]">
              <thead><tr class="border-b border-[#E5DACB] text-[11px] text-[#6E5849] uppercase"><th class="py-2.5 pl-5 pr-3">Invoice</th><th class="py-2.5 px-3">Waktu</th><th class="py-2.5 px-3">Tipe / Meja</th><th class="py-2.5 px-3">Pelanggan</th><th class="py-2.5 px-3">Kasir</th><th class="py-2.5 px-3">Metode</th><th class="py-2.5 px-3 text-right">Total</th>${showHpp ? '<th class="py-2.5 px-3 text-right">HPP</th><th class="py-2.5 pl-3 pr-5 text-right">Laba Kotor</th>' : ''}</tr></thead>
              <tbody class="divide-y divide-[#E5DACB]/60">
                ${(d.sales || [])
                  .map(
                    (s) =>
                      `<tr><td class="py-2.5 pl-5 pr-3 font-finance font-bold">${escapeHtml(s.invoice_no)}</td><td class="py-2.5 px-3 text-[#6E5849] whitespace-nowrap" data-order="${Date.parse(s.created_at) || 0}">${escapeHtml(formatDateTime(s.created_at))}</td><td class="py-2.5 px-3 whitespace-nowrap">${s.order_type === 'takeaway' ? 'Takeaway' : `Dine-In${s.table_no ? ` · ${escapeHtml(s.table_no)}` : ''}`}</td><td class="py-2.5 px-3">${escapeHtml(s.customer_name || '-')}</td><td class="py-2.5 px-3 text-[#6E5849]">${escapeHtml(s.cashier || '-')}</td><td class="py-2.5 px-3">${escapeHtml(s.payment_method || '-')}</td><td class="py-2.5 px-3 text-right font-finance font-bold" data-order="${Number(s.grand_total) || 0}">${formatRupiah(s.grand_total)}</td>${showHpp ? `<td class="py-2.5 px-3 text-right font-finance" data-order="${Number(s.total_hpp) || 0}">${formatRupiah(s.total_hpp)}</td><td class="py-2.5 pl-3 pr-5 text-right font-finance font-bold text-[#15803D]" data-order="${Number(s.gross_profit) || 0}">${formatRupiah(s.gross_profit)}</td>` : ''}</tr>`
                  )
                  .join('')}
              </tbody>
            </table>
          </div>
        </div>

        <div class="bg-white rounded-2xl border border-[#E5DACB] shadow-card overflow-hidden">
          <div class="px-5 py-3 bg-[#FEE2E2] border-b border-[#B91C1C]/20 font-bold text-xs text-[#B91C1C]">Audit Pembatalan (Invoice Void — berdasarkan waktu pembatalan)</div>
          <div class="overflow-x-auto">
            <table id="repVoidsTable" class="w-full text-left text-xs min-w-[700px]">
              <thead><tr class="border-b border-[#E5DACB] text-[11px] text-[#6E5849] uppercase"><th class="py-2.5 pl-5 pr-3">Invoice</th><th class="py-2.5 px-3">Waktu Void</th><th class="py-2.5 px-3">Kasir</th><th class="py-2.5 px-3">Pengotorisasi PIN</th><th class="py-2.5 px-3">Alasan Void</th><th class="py-2.5 pl-3 pr-5 text-right">Nilai</th></tr></thead>
              <tbody class="divide-y divide-[#E5DACB]/60">
                ${(d.voids || [])
                  .map(
                    (v) =>
                      `<tr><td class="py-2.5 pl-5 pr-3 font-finance font-bold">${escapeHtml(v.invoice_no)}</td><td class="py-2.5 px-3 whitespace-nowrap" data-order="${Date.parse(v.voided_at || v.created_at) || 0}">${escapeHtml(formatDateTime(v.voided_at || v.created_at))}</td><td class="py-2.5 px-3 text-[#6E5849]">${escapeHtml(v.cashier || '-')}</td><td class="py-2.5 px-3 font-bold">${escapeHtml(v.void_authorized_by || '-')}</td><td class="py-2.5 px-3 text-[#B91C1C]">${escapeHtml(v.void_reason || '-')}</td><td class="py-2.5 pl-3 pr-5 text-right font-finance font-bold" data-order="${Number(v.grand_total) || 0}">${formatRupiah(v.grand_total)}</td></tr>`
                  )
                  .join('')}
              </tbody>
            </table>
          </div>
        </div>`;

      document.getElementById('svPmFilter')?.addEventListener('change', (e) => {
        repState.paymentMethodId = e.target.value;
        renderReportsView(container);
      });
      document.getElementById('svCashierFilter')?.addEventListener('change', (e) => {
        repState.cashierId = e.target.value;
        renderReportsView(container);
      });
      document.getElementById('svOrderTypeFilter')?.addEventListener('change', (e) => {
        repState.orderType = e.target.value;
        renderReportsView(container);
      });
    } else if (store.reportType === 'warehouse') {
      const d = await apiFetch(`/api/reports/warehouse?${qs}`, { signal });
      if (isViewRenderStale(renderId)) return;
      const opnames = d.opnames || [];
      detail.innerHTML = `
        <div class="bg-white rounded-2xl border border-[#E5DACB] shadow-card overflow-hidden">
          <div class="px-5 py-3 bg-[#F3ECE1] border-b border-[#E5DACB] flex flex-wrap justify-between gap-2 text-xs font-bold text-[#3E2415]">
            <span>Rekap Mutasi &amp; Stok Akhir Periode</span>
            <span class="font-finance">Total Nilai Aset Akhir Periode: ${formatRupiah(d.total_asset_value)}</span>
          </div>
          <div class="overflow-x-auto">
            <table id="repWarehouseTable" class="w-full text-left text-xs min-w-[960px]">
              <thead><tr class="border-b border-[#E5DACB] text-[11px] text-[#6E5849] uppercase"><th class="py-2.5 pl-5 pr-3">Bahan Baku</th><th class="py-2.5 px-3 text-center">Status</th><th class="py-2.5 px-3 text-right">Stok Awal</th><th class="py-2.5 px-3 text-right">Input Awal</th><th class="py-2.5 px-3 text-right">Masuk</th><th class="py-2.5 px-3 text-right">Keluar (POS)</th><th class="py-2.5 px-3 text-right">Keluar (Manual)</th><th class="py-2.5 px-3 text-right">Opname</th><th class="py-2.5 px-3 text-right">Stok Akhir</th><th class="py-2.5 pl-3 pr-5 text-right">Nilai Aset</th></tr></thead>
              <tbody class="divide-y divide-[#E5DACB]/60">
                ${(d.items || [])
                  .map(
                    (it) =>
                      `<tr><td class="py-2.5 pl-5 pr-3 font-bold text-[#3E2415]">${escapeHtml(it.name)} <span class="text-[#6E5849] font-normal">(${escapeHtml(it.unit)})</span></td><td class="py-2.5 px-3 text-center">${renderStockBadge(it.status)}</td><td class="py-2.5 px-3 text-right font-finance" data-order="${Number(it.start_stock) || 0}">${it.start_stock}</td><td class="py-2.5 px-3 text-right font-finance text-[#0F766E]" data-order="${Number(it.opening_stock) || 0}">+${it.opening_stock ?? 0}</td><td class="py-2.5 px-3 text-right font-finance text-[#15803D]" data-order="${Number(it.stock_in) || 0}">+${it.stock_in}</td><td class="py-2.5 px-3 text-right font-finance text-[#B45309]" data-order="${Number(it.stock_out_pos) || 0}">-${it.stock_out_pos ?? 0}</td><td class="py-2.5 px-3 text-right font-finance text-[#B91C1C]" data-order="${Number(it.stock_out_manual) || 0}">-${it.stock_out_manual ?? 0}</td><td class="py-2.5 px-3 text-right font-finance" data-order="${Number(it.opname_adjustment) || 0}">${it.opname_adjustment}</td><td class="py-2.5 px-3 text-right font-finance font-bold" data-order="${Number(it.end_stock ?? it.current_stock) || 0}">${it.end_stock ?? it.current_stock}</td><td class="py-2.5 pl-3 pr-5 text-right font-finance font-bold" data-order="${Number(it.asset_value) || 0}">${formatRupiah(it.asset_value)}</td></tr>`
                  )
                  .join('')}
              </tbody>
            </table>
          </div>
        </div>

        <div class="bg-white rounded-2xl border border-[#E5DACB] shadow-card overflow-hidden">
          <div class="px-5 py-3 bg-[#FAF6F0] border-b border-[#E5DACB] flex justify-between text-xs font-bold text-[#3E2415]">
            <span>Riwayat Sesi Stok Opname</span>
            <span class="text-[#6E5849] font-normal">${opnames.length} sesi pada periode ini</span>
          </div>
          <div class="overflow-x-auto">
            <table id="repWarehouseOpnamesTable" class="w-full text-left text-xs min-w-[700px]">
              <thead><tr class="border-b border-[#E5DACB] text-[11px] text-[#6E5849] uppercase"><th class="py-2.5 pl-5 pr-3">No. Opname</th><th class="py-2.5 px-3">Tanggal</th><th class="py-2.5 px-3">Status</th><th class="py-2.5 px-3">Petugas</th><th class="py-2.5 px-3">Disetujui Oleh</th><th class="py-2.5 px-3 text-right">Nilai Selisih</th><th class="py-2.5 pl-3 pr-5">Catatan</th></tr></thead>
              <tbody class="divide-y divide-[#E5DACB]/60">
                ${opnames
                  .map(
                    (op) =>
                      `<tr><td class="py-2.5 pl-5 pr-3 font-finance font-bold">${escapeHtml(op.opname_no)}</td><td class="py-2.5 px-3 whitespace-nowrap">${escapeHtml(formatDateOnly(op.opname_date))}</td><td class="py-2.5 px-3 uppercase font-bold ${op.status === 'approved' ? 'text-[#15803D]' : 'text-[#B45309]'}">${escapeHtml(op.status)}</td><td class="py-2.5 px-3">${escapeHtml(op.user_name || '-')}</td><td class="py-2.5 px-3">${escapeHtml(op.approved_by_name || '-')}</td><td class="py-2.5 px-3 text-right font-finance font-bold ${Number(op.total_variance_value || 0) < 0 ? 'text-[#B91C1C]' : 'text-[#3E2415]'}" data-order="${Number(op.total_variance_value) || 0}">${formatRupiah(op.total_variance_value || 0)}</td><td class="py-2.5 pl-3 pr-5 text-[#6E5849]">${escapeHtml(op.notes || '-')}</td></tr>`
                  )
                  .join('')}
              </tbody>
            </table>
          </div>
        </div>`;
    } else if (store.reportType === 'cogs') {
      const catQ = repState.categoryId ? `&category_id=${repState.categoryId}` : '';
      const srQ = repState.search ? `&search=${encodeURIComponent(repState.search)}` : '';
      const d = await apiFetch(`/api/reports/cogs?${qs}${catQ}${srQ}`, { signal });
      if (isViewRenderStale(renderId)) return;
      const items = d.items || [];
      const sumQty = items.reduce((a, r) => a + Number(r.qty_sold || 0), 0);
      const sumHpp = items.reduce((a, r) => a + Number(r.total_hpp || 0), 0);
      const sumSales = items.reduce((a, r) => a + Number(r.total_sales || 0), 0);
      const sumProfit = items.reduce((a, r) => a + Number(r.gross_profit || 0), 0);
      const avgMargin = sumSales > 0 ? ((sumProfit / sumSales) * 100).toFixed(1) : '0.0';
      const zeroCount = Number(d.summary?.zero_hpp_count || 0);
      const diff = Number(d.summary?.discount_tax_diff || 0);

      detail.innerHTML = `
        <div class="bg-white rounded-2xl border border-[#E5DACB] p-4 flex flex-wrap gap-3 items-center justify-between text-xs shadow-card">
          <form id="cogsFilterForm" class="flex flex-wrap gap-2 items-center">
            <div class="w-52">
              <select id="cogsCatFilter" class="w-full px-3 py-1.5 rounded-xl bg-[#FAF6F0] border border-[#E5DACB]">
                <option value="">Semua Kategori</option>
                ${(store.categories || []).map((c) => `<option value="${c.id}" ${String(repState.categoryId) === String(c.id) ? 'selected' : ''}>${escapeHtml(c.name)}</option>`).join('')}
              </select>
            </div>
            <input id="cogsSearchInput" type="text" value="${escapeHtml(repState.search)}" placeholder="Cari nama produk..." class="px-3 py-1.5 rounded-xl bg-[#FAF6F0] border border-[#E5DACB] outline-none focus:border-[#B87A3D]" />
            <button type="submit" class="px-3 py-1.5 rounded-xl bg-[#3E2415] hover:bg-[#2A170D] text-white font-semibold">Cari</button>
          </form>
        </div>

        ${
          zeroCount > 0
            ? `<div class="rounded-2xl bg-[#FEF3C7] border border-[#B45309]/30 px-4 py-3 text-xs text-[#92400E] flex items-center gap-2">
                 <i data-lucide="alert-triangle" class="w-4 h-4 shrink-0"></i>
                 <span><strong>${zeroCount} menu</strong> terjual dengan HPP <strong>Rp 0</strong> (resep/modal bahan belum diatur). Persentase margin mungkin terlihat terlalu tinggi.</span>
               </div>`
            : ''
        }

        <div class="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
          <div class="bg-white p-4 rounded-2xl border border-[#E5DACB] shadow-card"><span class="text-[#6E5849]">Total Modal Menu (HPP)</span><p class="font-finance font-bold text-lg text-[#B91C1C] mt-1">${formatRupiah(d.summary.total_hpp)}</p></div>
          <div class="bg-white p-4 rounded-2xl border border-[#E5DACB] shadow-card">
            <span class="text-[#6E5849]">Total Omzet Bersih</span>
            <p class="font-finance font-bold text-lg text-[#3E2415] mt-1">${formatRupiah(d.summary.net_revenue)}</p>
            ${Math.abs(diff) > 0.01 ? `<span class="text-[10px] text-[#6E5849]">Item: ${formatRupiah(d.summary.total_item_sales)} (Selisih diskon/PB1: ${formatRupiah(diff)})</span>` : ''}
          </div>
          <div class="bg-white p-4 rounded-2xl border border-[#E5DACB] shadow-card"><span class="text-[#6E5849]">Total Laba Kotor</span><p class="font-finance font-bold text-lg text-[#15803D] mt-1">${formatRupiah(d.summary.gross_profit)}</p></div>
          <div class="bg-white p-4 rounded-2xl border border-[#E5DACB] shadow-card">
            <span class="text-[#6E5849]">Rasio Modal (Food Cost)</span>
            <p class="font-finance font-bold text-lg ${Number(d.summary.food_cost_ratio_pct) > 35 ? 'text-[#B91C1C]' : 'text-[#B87A3D]'} mt-1">${d.summary.food_cost_ratio_pct}%</p>
            <span class="text-[10.5px] text-[#6E5849]">Ideal kafe umumnya ≤ 35%</span>
          </div>
        </div>

        <div class="bg-white rounded-2xl border border-[#E5DACB] shadow-card overflow-hidden">
          <div class="overflow-x-auto">
            <table id="repCogsTable" class="w-full text-left text-xs min-w-[840px]">
              <thead><tr class="bg-[#F3ECE1] border-b border-[#E5DACB] text-[11px] font-bold text-[#6E5849] uppercase">
                <th class="py-3 pl-5 pr-3">Nama Menu</th><th class="py-3 px-3">Kategori</th><th class="py-3 px-3 text-right">Qty</th><th class="py-3 px-3 text-right">Modal / Porsi</th><th class="py-3 px-3 text-right">Total Modal</th><th class="py-3 px-3 text-right">Total Penjualan</th><th class="py-3 px-3 text-right">Laba Kotor</th><th class="py-3 px-3 text-right">Margin</th><th class="py-3 pl-3 pr-5 text-right">Kontribusi</th>
              </tr></thead>
              <tbody class="divide-y divide-[#E5DACB]/60">
                ${items
                  .map((r) => {
                    const lowMargin = Number(r.gross_margin_pct) < 50;
                    return `<tr class="${r.missing_hpp ? 'bg-[#FEF3C7]/35' : ''}">
                      <td class="py-2.5 pl-5 pr-3 font-bold text-[#3E2415]">${escapeHtml(r.product_name)}${r.missing_hpp ? ' <span class="ml-1 px-1.5 py-0.5 rounded bg-[#FEF3C7] text-[#B45309] text-[9.5px] font-bold">HPP 0</span>' : ''}</td>
                      <td class="py-2.5 px-3">${escapeHtml(r.category_name)}</td>
                      <td class="py-2.5 px-3 text-right font-finance" data-order="${Number(r.qty_sold) || 0}">${r.qty_sold}</td>
                      <td class="py-2.5 px-3 text-right font-finance" data-order="${Number(r.unit_hpp_snapshot) || 0}">${formatRupiah(r.unit_hpp_snapshot)}</td>
                      <td class="py-2.5 px-3 text-right font-finance text-[#B91C1C]" data-order="${Number(r.total_hpp) || 0}">${formatRupiah(r.total_hpp)}</td>
                      <td class="py-2.5 px-3 text-right font-finance font-bold" data-order="${Number(r.total_sales) || 0}">${formatRupiah(r.total_sales)}</td>
                      <td class="py-2.5 px-3 text-right font-finance font-bold text-[#15803D]" data-order="${Number(r.gross_profit) || 0}">${formatRupiah(r.gross_profit)}</td>
                      <td class="py-2.5 px-3 text-right font-finance font-bold ${lowMargin ? 'text-[#B91C1C]' : 'text-[#B87A3D]'}" data-order="${Number(r.gross_margin_pct) || 0}">${r.gross_margin_pct}%</td>
                      <td class="py-2.5 pl-3 pr-5 text-right font-finance text-[#6E5849]" data-order="${Number(r.revenue_share_pct) || 0}">${r.revenue_share_pct ?? 0}%</td>
                    </tr>`;
                  })
                  .join('')}
              </tbody>
              <tfoot>
                <tr class="bg-[#3E2415] text-[#FAF6F0] font-bold font-finance text-xs">
                  <td colspan="2" class="py-3 pl-5 pr-3 font-sans">TOTAL PENJUALAN ITEM</td>
                  <td class="py-3 px-3 text-right">${sumQty}</td>
                  <td class="py-3 px-3 text-right">-</td>
                  <td class="py-3 px-3 text-right">${formatRupiah(sumHpp)}</td>
                  <td class="py-3 px-3 text-right">${formatRupiah(sumSales)}</td>
                  <td class="py-3 px-3 text-right">${formatRupiah(sumProfit)}</td>
                  <td class="py-3 px-3 text-right text-[#B87A3D]">${avgMargin}%</td>
                  <td class="py-3 pl-3 pr-5 text-right">100%</td>
                </tr>
              </tfoot>
            </table>
          </div>
        </div>`;
      document.getElementById('cogsCatFilter')?.addEventListener('change', (e) => {
        repState.categoryId = e.target.value;
        renderReportsView(container);
      });
      document.getElementById('cogsFilterForm')?.addEventListener('submit', (e) => {
        e.preventDefault();
        repState.search = document.getElementById('cogsSearchInput')?.value || '';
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
