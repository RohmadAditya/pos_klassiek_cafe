import Chart from 'chart.js/auto';
import { apiFetch, isAbortError } from '../api.js';
import { canSeeHpp, destroyAllCharts, getViewRenderState, isViewRenderStale, refreshIcons, store } from '../state.js';
import { cleanupContainerUI, initDataTables } from '../ui/plugins.js';
import { escapeHtml, formatCompactRupiah, formatDateOnly, formatDateTime, formatRupiah, sanitizeHexColor, todayYmd } from '../utils/format.js';

const dashFilter = {
  preset: 'month',
  startDate: '',
  endDate: todayYmd(),
};

function computePresetDates(preset) {
  const now = new Date();
  const end = todayYmd();
  if (preset === 'today') {
    return { start: end, end };
  }
  if (preset === '7d') {
    const d = new Date(now);
    d.setDate(d.getDate() - 6);
    return { start: d.toISOString().slice(0, 10), end };
  }
  const startMonth = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-01`;
  return { start: startMonth, end };
}

if (!dashFilter.startDate) {
  const d = computePresetDates('month');
  dashFilter.startDate = d.start;
  dashFilter.endDate = d.end;
}

export async function renderDashboardView(container) {
  const { renderId, signal } = getViewRenderState();
  destroyAllCharts();
  cleanupContainerUI(container);

  const initialDates = `${dashFilter.startDate} — ${dashFilter.endDate}`;
  container.innerHTML = `
    <section class="flex flex-col md:flex-row md:items-center justify-between gap-3 animate-fade-up">
      <div>
        <h1 class="font-brand font-bold text-[22px] sm:text-[25px] text-[#3E2415] leading-tight">
          Selamat datang, ${escapeHtml(store.user?.name || 'Tim Klassiek')}
        </h1>
        <p class="text-xs text-[#6E5849] mt-0.5">Ringkasan performa penjualan, inventori, dan kas Klassiek (${escapeHtml(initialDates)}).</p>
      </div>

      <div class="flex flex-wrap items-center gap-2">
        <div class="inline-flex rounded-xl bg-white border border-[#E5DACB] p-1 shadow-card">
          ${[
            { id: 'today', label: 'Hari Ini' },
            { id: '7d', label: '7 Hari' },
            { id: 'month', label: 'Bulan Ini' },
          ]
            .map(
              (p) => `
              <button data-preset="${p.id}" class="dash-preset-btn px-3 py-1.5 rounded-lg text-xs font-semibold transition-all ${
                dashFilter.preset === p.id ? 'bg-[#3E2415] text-white' : 'text-[#6E5849] hover:text-[#3E2415]'
              }">${p.label}</button>`
            )
            .join('')}
        </div>

        <div class="flex items-center gap-1.5 bg-white border border-[#E5DACB] rounded-xl px-2.5 py-1.5 shadow-card">
          <input id="dashStartInput" type="date" value="${dashFilter.startDate}" class="text-xs text-[#3E2415] outline-none bg-transparent" />
          <span class="text-xs text-[#6E5849]">–</span>
          <input id="dashEndInput" type="date" value="${dashFilter.endDate}" class="text-xs text-[#3E2415] outline-none bg-transparent" />
          <button id="dashApplyDateBtn" class="px-2.5 py-1 rounded-lg bg-[#B87A3D] hover:bg-[#9E652E] text-white text-[11px] font-semibold">Terapkan</button>
        </div>
      </div>
    </section>

    <div id="dashBodyContent" class="space-y-5">
      <div class="bg-white rounded-2xl border border-[#E5DACB] p-10 text-center text-xs text-[#6E5849]">Memuat analitik Klassiek...</div>
    </div>
  `;

  container.querySelectorAll('.dash-preset-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      dashFilter.preset = btn.dataset.preset;
      const range = computePresetDates(dashFilter.preset);
      dashFilter.startDate = range.start;
      dashFilter.endDate = range.end;
      renderDashboardView(container);
    });
  });

  document.getElementById('dashApplyDateBtn')?.addEventListener('click', () => {
    dashFilter.preset = 'custom';
    dashFilter.startDate = document.getElementById('dashStartInput').value;
    dashFilter.endDate = document.getElementById('dashEndInput').value;
    renderDashboardView(container);
  });

  try {
    const data = await apiFetch(
      `/api/dashboard?start_date=${encodeURIComponent(dashFilter.startDate)}&end_date=${encodeURIComponent(dashFilter.endDate)}`,
      { signal }
    );
    if (isViewRenderStale(renderId)) return;
    paintDashboardData(data);
  } catch (err) {
    if (isAbortError(err) || isViewRenderStale(renderId)) return;
    // Offline fallback using local cached sales
    const localSales = (store.recentSales || []).filter((s) => s.status === 'completed');
    const netRev = localSales.reduce((acc, s) => acc + Number(s.grand_total || 0), 0);
    paintDashboardData({
      period: { start: dashFilter.startDate, end: dashFilter.endDate },
      kpis: {
        net_revenue: netRev,
        total_purchases: 0,
        total_transactions: localSales.length,
        avg_order_value: localSales.length ? netRev / localSales.length : 0,
      },
      trend: { labels: ['Cache Lokal'], sales: [netRev], purchases: [0] },
      payment_mix: [],
      top_products: [],
      recent_sales: localSales.slice(0, 8),
      low_stock_alerts: (store.rawMaterials || []).filter((m) => m.current_stock <= m.min_stock),
      drawer_balance: store.drawerBalance || 0,
      offline_fallback: true,
    });
  }
}

function renderDeltaBadge(pct) {
  if (pct === null || pct === undefined) return '';
  const num = Number(pct) || 0;
  if (num > 0) {
    return `<span class="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-md bg-[#DCFCE7] text-[#15803D] text-[10px] font-finance font-bold">↑ +${num}%</span>`;
  }
  if (num < 0) {
    return `<span class="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-md bg-[#FEE2E2] text-[#B91C1C] text-[10px] font-finance font-bold">↓ ${num}%</span>`;
  }
  return `<span class="inline-flex items-center px-1.5 py-0.5 rounded-md bg-[#F3ECE1] text-[#6E5849] text-[10px] font-finance font-bold">0%</span>`;
}

function paintDashboardData(data) {
  const body = document.getElementById('dashBodyContent');
  if (!body) return;

  const k = data.kpis || {};
  const showHpp = canSeeHpp() && typeof k.gross_profit === 'number';
  const peak = data.peak_hours || { labels: [], orders: [], revenues: [], busiest_hour: null, busiest_count: 0 };
  const orderMix = data.order_type_mix || { dine_in: { count: 0, total: 0, pct: 0 }, takeaway: { count: 0, total: 0, pct: 0 } };
  const catMix = data.category_mix || [];
  const voidSum = data.void_summary || { count: 0, total: 0 };

  body.innerHTML = `
    ${
      data.offline_fallback
        ? `<div class="px-4 py-2.5 rounded-xl bg-[#FEF3C7] border border-[#B45309]/25 text-xs text-[#B45309] font-medium">Mode Offline: menampilkan ringkasan dari cache lokal perangkat.</div>`
        : ''
    }

    <!-- 4 KPI Cards (commerce-intelligence spacing & hierarchy) -->
    <section class="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
      <div class="kpi-card animate-fade-up stagger-1 bg-white rounded-2xl p-5 border border-[#E5DACB] shadow-card">
        <div class="flex items-center justify-between mb-3">
          <span class="inline-flex items-center gap-2 text-xs font-semibold text-[#6E5849]">
            <i data-lucide="wallet" class="w-4 h-4 text-[#B87A3D]"></i> Total Omzet Bersih
          </span>
          <span data-tooltip="Total penjualan selesai setelah diskon promo & tidak termasuk nota void" class="text-[#6E5849]/70 cursor-help"><i data-lucide="info" class="w-3.5 h-3.5"></i></span>
        </div>
        <div class="flex items-baseline justify-between gap-2">
          <p class="font-finance font-bold text-[22px] text-[#3E2415]">${formatRupiah(k.net_revenue || 0)}</p>
          ${renderDeltaBadge(k.revenue_change_pct)}
        </div>
        <p class="text-[11px] text-[#6E5849] mt-2">vs periode lalu (${formatCompactRupiah(k.prev_revenue || 0)})</p>
      </div>

      <div class="kpi-card animate-fade-up stagger-2 bg-white rounded-2xl p-5 border border-[#E5DACB] shadow-card">
        <div class="flex items-center justify-between mb-3">
          <span class="inline-flex items-center gap-2 text-xs font-semibold text-[#6E5849]">
            <i data-lucide="truck" class="w-4 h-4 text-[#B87A3D]"></i> ${showHpp ? 'Modal Menu Terjual (HPP)' : 'Belanja Bahan & Operasional'}
          </span>
          <span data-tooltip="${showHpp ? 'Total modal pokok dari menu yang laku terjual (dihitung sesuai harga modal saat transaksi)' : 'Total belanja stok bahan baku & pengeluaran operasional harian'}" class="text-[#6E5849]/70 cursor-help"><i data-lucide="info" class="w-3.5 h-3.5"></i></span>
        </div>
        <p class="font-finance font-bold text-[22px] text-[#3E2415]">${formatRupiah(showHpp ? k.total_hpp || 0 : k.total_purchases || 0)}</p>
        <p class="text-[11px] text-[#6E5849] mt-2">Belanja Bahan &amp; Operasional: <span class="font-finance font-semibold text-[#3E2415]">${formatRupiah(k.total_purchases || 0)}</span></p>
      </div>

      ${
        showHpp
          ? `<div class="kpi-card animate-fade-up stagger-3 bg-white rounded-2xl p-5 border border-[#E5DACB] shadow-card">
               <div class="flex items-center justify-between mb-3">
                 <span class="inline-flex items-center gap-2 text-xs font-semibold text-[#6E5849]">
                   <i data-lucide="trending-up" class="w-4 h-4 text-[#15803D]"></i> Estimasi Laba Kotor
                 </span>
                 <span class="px-2 py-0.5 rounded-full bg-[#DCFCE7] text-[#15803D] text-[10.5px] font-bold font-finance">${k.gross_margin_pct ?? 0}%</span>
               </div>
               <p class="font-finance font-bold text-[22px] text-[#15803D]">${formatRupiah(k.gross_profit || 0)}</p>
               <p class="text-[11px] text-[#6E5849] mt-2">Omzet bersih dikurangi modal menu terjual</p>
             </div>`
          : `<div class="kpi-card animate-fade-up stagger-3 bg-white rounded-2xl p-5 border border-[#E5DACB] shadow-card">
               <div class="flex items-center justify-between mb-3">
                 <span class="inline-flex items-center gap-2 text-xs font-semibold text-[#6E5849]">
                   <i data-lucide="clock" class="w-4 h-4 text-[#B87A3D]"></i> Saldo Laci Kasir (1101)
                 </span>
               </div>
               <p class="font-finance font-bold text-[22px] text-[#3E2415]">${formatRupiah(data.drawer_balance || 0)}</p>
               <p class="text-[11px] text-[#6E5849] mt-2">Status kas fisik laci saat ini</p>
             </div>`
      }

      <div class="kpi-card animate-fade-up stagger-4 bg-white rounded-2xl p-5 border border-[#E5DACB] shadow-card">
        <div class="flex items-center justify-between mb-3">
          <span class="inline-flex items-center gap-2 text-xs font-semibold text-[#6E5849]">
            <i data-lucide="receipt-text" class="w-4 h-4 text-[#B87A3D]"></i> Transaksi & Rata-rata Order
          </span>
          ${renderDeltaBadge(k.transactions_change_pct)}
        </div>
        <p class="font-finance font-bold text-[22px] text-[#3E2415]">${k.total_transactions || 0} <span class="text-xs font-medium text-[#6E5849]">Order</span></p>
        <p class="text-[11px] text-[#6E5849] mt-2">Rata-rata per Transaksi: <span class="font-finance font-bold text-[#B87A3D]">${formatRupiah(k.avg_order_value || 0)}</span></p>
      </div>
    </section>

    <!-- Asymmetric 8 : 4 Chart Grid (commerce-intelligence layout) -->
    <section class="grid grid-cols-1 lg:grid-cols-12 gap-4">
      <div class="lg:col-span-8 bg-white rounded-2xl p-5 border border-[#E5DACB] shadow-card flex flex-col">
        <div class="flex flex-wrap items-center justify-between gap-2 mb-3">
          <div>
            <h2 class="font-bold text-base text-[#3E2415]">Tren Penjualan vs Pembelian Harian</h2>
            <p class="text-[11.5px] text-[#6E5849]">Klik batang tanggal untuk menyorot performa harian</p>
          </div>
          <div class="flex items-center gap-3 text-xs font-medium text-[#6E5849]">
            <span class="inline-flex items-center gap-1.5"><span class="w-2.5 h-2.5 rounded-full bg-[#3E2415]"></span> Penjualan</span>
            <span class="inline-flex items-center gap-1.5"><span class="w-2.5 h-2.5 rounded-full bg-[#B87A3D]"></span> Pembelian</span>
          </div>
        </div>
        <div class="relative flex-1 min-h-[250px] w-full">
          <canvas id="klassiekTrendChart"></canvas>
        </div>
      </div>

      <!-- Right 4 cols: 12-Segment Payment Gauge + Top 5 Best Sellers -->
      <div class="lg:col-span-4 bg-white rounded-2xl p-5 border border-[#E5DACB] shadow-card flex flex-col justify-between gap-4">
        <div>
          <h2 class="font-bold text-base text-[#3E2415]">Komposisi Pembayaran</h2>
          <p class="text-[11.5px] text-[#6E5849]">Proporsi Tunai vs Non-Tunai (QRIS / Bank)</p>
        </div>
        <div class="relative h-[160px] flex items-center justify-center">
          <canvas id="klassiekGaugeChart"></canvas>
          <div id="gaugeCenterText" class="absolute bottom-3 inset-x-0 text-center pointer-events-none"></div>
        </div>
        <div class="space-y-1.5 text-xs border-t border-[#E5DACB] pt-3">
          ${(data.payment_mix || []).length === 0 ? '<p class="text-[#6E5849] text-center">Belum ada transaksi periode ini.</p>' : (data.payment_mix || [])
            .map(
              (pm) => `
              <div class="flex items-center justify-between">
                <span class="text-[#6E5849] font-medium">${escapeHtml(pm.name)} (${pm.count})</span>
                <span class="font-finance font-bold text-[#3E2415]">${formatRupiah(pm.total)}</span>
              </div>`
            )
            .join('')}
        </div>
      </div>
    </section>

    <!-- Operational Insights Row: Peak Hours by Order + Order Type Mix, Void Control & Category Revenue -->
    <section class="grid grid-cols-1 lg:grid-cols-12 gap-4">
      <div class="lg:col-span-7 bg-white rounded-2xl p-5 border border-[#E5DACB] shadow-card flex flex-col">
        <div class="flex flex-wrap items-center justify-between gap-2 mb-3">
          <div>
            <h2 class="font-bold text-base text-[#3E2415]">Jam Ramai Berdasarkan Pesanan</h2>
            <p class="text-[11.5px] text-[#6E5849]">Distribusi jumlah order per jam untuk atur shift &amp; stok bahan</p>
          </div>
          ${
            peak.busiest_count > 0
              ? `<span class="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-xl bg-[#F3ECE1] border border-[#E5DACB] text-[11px] font-bold text-[#3E2415]">
                   <i data-lucide="clock" class="w-3.5 h-3.5 text-[#B87A3D]"></i>
                   Jam Puncak: <span class="font-finance text-[#B87A3D]">${escapeHtml(peak.busiest_hour)}</span> (${peak.busiest_count} Order)
                 </span>`
              : `<span class="text-[11px] text-[#6E5849]">Belum ada pesanan</span>`
          }
        </div>
        <div class="relative flex-1 min-h-[220px] w-full">
          <canvas id="klassiekPeakHoursChart"></canvas>
        </div>
      </div>

      <div class="lg:col-span-5 flex flex-col gap-4">
        <!-- Dine-In vs Takeaway + Void Control -->
        <div class="bg-white rounded-2xl p-5 border border-[#E5DACB] shadow-card space-y-3.5">
          <div class="flex items-center justify-between">
            <h2 class="font-bold text-sm text-[#3E2415]">Dine-In vs Takeaway</h2>
            <span class="text-[11px] font-semibold text-[#6E5849]">${k.total_transactions || 0} Order</span>
          </div>
          <div class="grid grid-cols-2 gap-2.5 text-xs">
            <div class="p-3 rounded-xl bg-[#FAF6F0] border border-[#E5DACB]/80">
              <div class="flex items-center justify-between text-[#6E5849] mb-1">
                <span class="font-semibold">Dine-In</span>
                <span class="font-finance font-bold text-[#3E2415]">${orderMix.dine_in?.pct ?? 0}%</span>
              </div>
              <p class="font-finance font-bold text-sm text-[#3E2415]">${orderMix.dine_in?.count ?? 0} Order</p>
              <p class="font-finance text-[11px] text-[#B87A3D] mt-0.5">${formatRupiah(orderMix.dine_in?.total ?? 0)}</p>
            </div>
            <div class="p-3 rounded-xl bg-[#FAF6F0] border border-[#E5DACB]/80">
              <div class="flex items-center justify-between text-[#6E5849] mb-1">
                <span class="font-semibold">Takeaway</span>
                <span class="font-finance font-bold text-[#3E2415]">${orderMix.takeaway?.pct ?? 0}%</span>
              </div>
              <p class="font-finance font-bold text-sm text-[#3E2415]">${orderMix.takeaway?.count ?? 0} Order</p>
              <p class="font-finance text-[11px] text-[#B87A3D] mt-0.5">${formatRupiah(orderMix.takeaway?.total ?? 0)}</p>
            </div>
          </div>

          <div class="pt-2 border-t border-[#E5DACB] flex items-center justify-between gap-2 text-xs">
            <div class="flex items-center gap-2">
              <span class="w-7 h-7 rounded-lg flex items-center justify-center ${voidSum.count > 0 ? 'bg-[#FEE2E2] text-[#B91C1C]' : 'bg-[#F3ECE1] text-[#6E5849]'}">
                <i data-lucide="ban" class="w-3.5 h-3.5"></i>
              </span>
              <div>
                <p class="font-bold text-[#3E2415]">Kontrol Void / Pembatalan</p>
                <p class="text-[11px] ${voidSum.count > 0 ? 'text-[#B91C1C] font-semibold' : 'text-[#6E5849]'}">
                  ${voidSum.count} nota void · ${formatRupiah(voidSum.total)}
                </p>
              </div>
            </div>
            <button onclick="window.KlassiekApp.navigateTo('history')" class="text-[11px] font-semibold text-[#B87A3D] hover:underline shrink-0">Cek Riwayat →</button>
          </div>
        </div>

        <!-- Category Revenue Mix -->
        <div class="bg-white rounded-2xl p-5 border border-[#E5DACB] shadow-card space-y-3 flex-1">
          <div class="flex items-center justify-between">
            <h2 class="font-bold text-sm text-[#3E2415]">Omzet per Kategori Menu</h2>
            <span class="text-[11px] text-[#6E5849]">Kontribusi</span>
          </div>
          <div class="space-y-2.5 text-xs">
            ${
              catMix.length === 0
                ? '<p class="text-[#6E5849] text-center py-2">Belum ada penjualan kategori periode ini.</p>'
                : catMix
                    .slice(0, 5)
                    .map(
                      (c) => `
                      <div class="space-y-1">
                        <div class="flex items-center justify-between gap-2">
                          <span class="inline-flex items-center gap-1.5 font-semibold text-[#3E2415] truncate">
                            <span class="w-2 h-2 rounded-full shrink-0" style="background-color: ${sanitizeHexColor(c.badge_color)}"></span>
                            ${escapeHtml(c.name)} <span class="text-[10.5px] font-normal text-[#6E5849]">(${c.qty} item)</span>
                          </span>
                          <span class="font-finance font-bold text-[#3E2415] shrink-0">${formatCompactRupiah(c.total)} <span class="text-[10.5px] text-[#6E5849] font-normal">(${c.pct}%)</span></span>
                        </div>
                        <div class="w-full h-1.5 rounded-full bg-[#F3ECE1] overflow-hidden">
                          <div class="h-full rounded-full" style="width: ${Math.min(100, Math.max(2, c.pct))}%; background-color: ${sanitizeHexColor(c.badge_color)}"></div>
                        </div>
                      </div>`
                    )
                    .join('')
            }
          </div>
        </div>
      </div>
    </section>

    <!-- Bottom Row: Top 5 Products + Low Stock Alerts & Recent Sales -->
    <section class="grid grid-cols-1 lg:grid-cols-12 gap-4">
      <div class="lg:col-span-4 bg-white rounded-2xl p-5 border border-[#E5DACB] shadow-card space-y-4">
        <div class="flex items-center justify-between">
          <h2 class="font-bold text-base text-[#3E2415]">5 Produk Terlaris</h2>
          <span class="text-[11px] font-semibold text-[#B87A3D]">Top Menu</span>
        </div>
        <div class="space-y-2.5">
          ${
            (data.top_products || []).length === 0
              ? '<p class="text-xs text-[#6E5849]">Belum ada penjualan menu.</p>'
              : (data.top_products || [])
                  .map(
                    (tp, idx) => `
                  <div class="flex items-center justify-between p-2.5 rounded-xl bg-[#FAF6F0] border border-[#E5DACB]/70">
                    <div class="flex items-center gap-2.5 min-w-0">
                      <span class="w-6 h-6 rounded-lg bg-[#3E2415] text-[#FAF6F0] font-finance font-bold text-xs flex items-center justify-center shrink-0">${idx + 1}</span>
                      <div class="min-w-0">
                        <p class="text-xs font-bold text-[#3E2415] truncate">${escapeHtml(tp.product_name)}</p>
                        <p class="text-[11px] text-[#6E5849]">${tp.total_qty} terjual</p>
                      </div>
                    </div>
                    <span class="font-finance text-xs font-bold text-[#B87A3D] shrink-0">${formatCompactRupiah(tp.total_sales)}</span>
                  </div>`
                  )
                  .join('')
          }
        </div>

        ${
          (data.low_stock_alerts || []).length > 0
            ? `<div class="pt-3 border-t border-[#E5DACB]">
                 <p class="text-xs font-bold text-[#B91C1C] mb-2 flex items-center gap-1.5">
                   <i data-lucide="alert-triangle" class="w-3.5 h-3.5"></i> Peringatan Stok Gudang
                 </p>
                 <div class="space-y-1.5">
                   ${data.low_stock_alerts
                     .slice(0, 4)
                     .map(
                       (m) => `
                       <div class="flex items-center justify-between text-[11.5px] px-2.5 py-1.5 rounded-lg ${m.current_stock <= 0 ? 'bg-[#FEE2E2] text-[#B91C1C]' : 'bg-[#FEF3C7] text-[#B45309]'}">
                         <span class="font-semibold truncate">${escapeHtml(m.name)}</span>
                         <span class="font-finance font-bold shrink-0">${m.current_stock} ${escapeHtml(m.unit)}</span>
                       </div>`
                     )
                     .join('')}
                 </div>
               </div>`
            : ''
        }
      </div>

      <div class="lg:col-span-8 bg-white rounded-2xl border border-[#E5DACB] shadow-card overflow-hidden">
        <div class="px-5 py-4 border-b border-[#E5DACB] flex items-center justify-between">
          <h2 class="font-bold text-base text-[#3E2415]">Transaksi Terbaru</h2>
          <button onclick="window.KlassiekApp.navigateTo('history')" class="text-xs font-semibold text-[#B87A3D] hover:text-[#9E652E]">Lihat Semua →</button>
        </div>
        <div class="overflow-x-auto">
          <table class="w-full text-left border-collapse min-w-[600px]" data-dt-page-length="5">
            <thead>
              <tr class="bg-[#F3ECE1] border-b border-[#E5DACB] text-[11px] font-bold text-[#6E5849] uppercase">
                <th class="py-3 pl-5 pr-3">Invoice</th>
                <th class="py-3 px-3">Waktu</th>
                <th class="py-3 px-3">Tipe / Meja</th>
                <th class="py-3 px-3">Metode</th>
                <th class="py-3 px-3">Status</th>
                <th class="py-3 pl-3 pr-5 text-right">Total</th>
              </tr>
            </thead>
            <tbody class="divide-y divide-[#E5DACB]/60 text-xs">
              ${(data.recent_sales || [])
                .map(
                  (s) => `
                  <tr class="hover:bg-[#FAF6F0]/80">
                    <td class="py-3 pl-5 pr-3 font-finance font-bold text-[#3E2415]">${escapeHtml(s.invoice_no)}</td>
                    <td class="py-3 px-3 text-[#6E5849]" data-order="${Date.parse(s.created_at) || 0}">${escapeHtml(formatDateTime(s.created_at))}</td>
                    <td class="py-3 px-3 font-medium text-[#3E2415]">${s.order_type === 'dine_in' ? `Dine-In${s.table_no ? ' · Meja ' + escapeHtml(s.table_no) : ''}` : 'Takeaway'}${s.customer_name ? ' (' + escapeHtml(s.customer_name) + ')' : ''}</td>
                    <td class="py-3 px-3 text-[#6E5849]">${escapeHtml(s.payment_method || s.payment_method_name || '-')}</td>
                    <td class="py-3 px-3">
                      <span class="px-2 py-0.5 rounded-lg text-[11px] font-bold ${
                        s.status === 'void' ? 'bg-[#FEE2E2] text-[#B91C1C]' : 'bg-[#DCFCE7] text-[#15803D]'
                      }">${s.status === 'void' ? 'VOID' : 'Selesai'}</span>
                    </td>
                    <td class="py-3 pl-3 pr-5 text-right font-finance font-bold text-[#3E2415]" data-order="${Number(s.grand_total) || 0}">${formatRupiah(s.grand_total)}</td>
                  </tr>`
                )
                .join('')}
            </tbody>
          </table>
        </div>
      </div>
    </section>
  `;

  refreshIcons();
  initCharts(data);
  initDataTables(body);
}

function createDiagonalHatchLatte() {
  const c = document.createElement('canvas');
  c.width = 10;
  c.height = 10;
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#F3ECE1';
  ctx.fillRect(0, 0, 10, 10);
  ctx.strokeStyle = '#E5DACB';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(-2, 10);
  ctx.lineTo(10, -2);
  ctx.moveTo(0, 12);
  ctx.lineTo(12, 0);
  ctx.stroke();
  return ctx.createPattern(c, 'repeat');
}

function initCharts(data) {
  const trendCanvas = document.getElementById('klassiekTrendChart');
  if (trendCanvas && data.trend) {
    const ctx = trendCanvas.getContext('2d');
    const hatch = createDiagonalHatchLatte();
    const salesArr = data.trend.sales || [];
    let activeIdx = Math.max(0, salesArr.indexOf(Math.max(...salesArr)));

    const grad = ctx.createLinearGradient(0, 20, 0, 230);
    grad.addColorStop(0, '#3E2415');
    grad.addColorStop(0.6, '#B87A3D');
    grad.addColorStop(1, 'rgba(184, 122, 61, 0.25)');

    const calloutPlugin = {
      id: 'klassiekCalloutPlugin',
      afterDatasetsDraw(chart) {
        const meta = chart.getDatasetMeta(0);
        if (!meta || !meta.data[activeIdx]) return;
        const bar = meta.data[activeIdx];
        const val = salesArr[activeIdx] || 0;
        if (val <= 0) return;
        const { ctx: c } = chart;
        c.save();

        c.beginPath();
        c.arc(bar.x, bar.y, 4.5, 0, Math.PI * 2);
        c.fillStyle = '#B87A3D';
        c.fill();
        c.lineWidth = 2.5;
        c.strokeStyle = '#FFFFFF';
        c.stroke();

        const txt = formatCompactRupiah(val);
        c.font = '700 11px ui-monospace, monospace';
        const w = c.measureText(txt).width + 14;
        const h = 21;
        const px = Math.max(6, Math.min(chart.width - w - 6, bar.x - w / 2));
        const py = Math.max(4, bar.y - h - 10);

        c.fillStyle = '#3E2415';
        c.beginPath();
        c.roundRect(px, py, w, h, 6);
        c.fill();

        c.fillStyle = '#FAF6F0';
        c.textAlign = 'center';
        c.textBaseline = 'middle';
        c.fillText(txt, px + w / 2, py + h / 2 + 0.5);
        c.restore();
      },
    };

    store.charts.trend = new Chart(ctx, {
      type: 'bar',
      data: {
        labels: data.trend.labels,
        datasets: [
          {
            type: 'bar',
            label: 'Penjualan',
            data: salesArr,
            backgroundColor: (c) => (c.dataIndex === activeIdx ? grad : hatch),
            hoverBackgroundColor: (c) => (c.dataIndex === activeIdx ? grad : '#E5DACB'),
            borderRadius: { topLeft: 9, topRight: 9, bottomLeft: 4, bottomRight: 4 },
            borderSkipped: false,
            barPercentage: 0.65,
            order: 2,
          },
          {
            type: 'line',
            label: 'Pembelian',
            data: data.trend.purchases || [],
            borderColor: '#B87A3D',
            backgroundColor: 'rgba(184, 122, 61, 0.12)',
            borderWidth: 2.2,
            tension: 0.35,
            pointRadius: 2.5,
            pointBackgroundColor: '#B87A3D',
            order: 1,
          },
        ],
      },
      plugins: [calloutPlugin],
      options: {
        responsive: true,
        maintainAspectRatio: false,
        layout: { padding: { top: 30, right: 6 } },
        onClick: (_, elements) => {
          if (elements && elements.length) {
            activeIdx = elements[0].index;
            store.charts.trend.update();
          }
        },
        plugins: {
          legend: { display: false },
          tooltip: {
            backgroundColor: '#2A170D',
            titleColor: '#F3ECE1',
            bodyColor: '#FFFFFF',
            padding: 10,
            cornerRadius: 10,
            callbacks: {
              label: (item) => ` ${item.dataset.label}: ${formatRupiah(item.parsed.y)}`,
            },
          },
        },
        scales: {
          x: { grid: { display: false }, border: { display: false }, ticks: { color: '#6E5849', font: { size: 11 } } },
          y: {
            beginAtZero: true,
            border: { display: false },
            grid: { color: '#F3ECE1' },
            ticks: {
              color: '#6E5849',
              font: { size: 10.5 },
              callback: (v) => formatCompactRupiah(v),
            },
          },
        },
      },
    });
  }

  // 12-Segment Semi-Circle Gauge (commerce-intelligence visual signature)
  const gaugeCanvas = document.getElementById('klassiekGaugeChart');
  const centerText = document.getElementById('gaugeCenterText');
  if (gaugeCanvas) {
    const mix = data.payment_mix || [];
    const total = mix.reduce((s, m) => s + m.total, 0);
    const nonCash = mix.filter((m) => m.name !== 'Tunai').reduce((s, m) => s + m.total, 0);
    const nonCashPct = total > 0 ? Math.round((nonCash / total) * 100) : 0;

    if (centerText) {
      centerText.innerHTML = `
        <p class="font-finance font-bold text-2xl text-[#3E2415] leading-none">${nonCashPct}%</p>
        <p class="text-[11px] font-medium text-[#6E5849] mt-1">Porsi Non-Tunai</p>
      `;
    }

    const segs = 12;
    const filled = Math.max(1, Math.round((nonCashPct / 100) * segs));
    const ramp = ['#2A170D', '#3E2415', '#4E2F1D', '#6E5849', '#8B5A2B', '#9E652E', '#B87A3D', '#B87A3D', '#C88D54', '#D7A370', '#E5BC92', '#F0D5B8'];
    const colors = Array.from({ length: segs }, (_, idx) => (total > 0 && idx < filled ? ramp[idx] : '#F3ECE1'));

    store.charts.gauge = new Chart(gaugeCanvas.getContext('2d'), {
      type: 'doughnut',
      data: {
        labels: Array.from({ length: segs }, (_, i) => `Segmen ${i + 1}`),
        datasets: [
          {
            data: Array(segs).fill(1),
            backgroundColor: colors,
            borderColor: '#FFFFFF',
            borderWidth: 4,
            borderRadius: 4,
          },
        ],
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        rotation: -90,
        circumference: 180,
        cutout: '58%',
        plugins: { legend: { display: false }, tooltip: { enabled: false } },
      },
    });
  }

  // Peak Hours by Order Bar Chart
  const peakCanvas = document.getElementById('klassiekPeakHoursChart');
  if (peakCanvas && data.peak_hours) {
    const orders = data.peak_hours.orders || [];
    const revenues = data.peak_hours.revenues || [];
    const maxOrders = Math.max(0, ...orders);

    store.charts.peakHours = new Chart(peakCanvas.getContext('2d'), {
      type: 'bar',
      data: {
        labels: data.peak_hours.labels || [],
        datasets: [
          {
            label: 'Pesanan',
            data: orders,
            backgroundColor: orders.map((v) => (v > 0 && v === maxOrders ? '#3E2415' : '#D7A370')),
            hoverBackgroundColor: '#B87A3D',
            borderRadius: 6,
            borderSkipped: false,
            barPercentage: 0.72,
          },
        ],
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        plugins: {
          legend: { display: false },
          tooltip: {
            backgroundColor: '#2A170D',
            titleColor: '#F3ECE1',
            bodyColor: '#FFFFFF',
            padding: 10,
            cornerRadius: 10,
            callbacks: {
              label: (item) => {
                const idx = item.dataIndex;
                const rev = revenues[idx] || 0;
                return ` ${item.parsed.y} Order (${formatRupiah(rev)})`;
              },
            },
          },
        },
        scales: {
          x: {
            grid: { display: false },
            border: { display: false },
            ticks: { color: '#6E5849', font: { size: 10.5 } },
          },
          y: {
            beginAtZero: true,
            border: { display: false },
            grid: { color: '#F3ECE1' },
            ticks: {
              color: '#6E5849',
              font: { size: 10.5 },
              precision: 0,
            },
          },
        },
      },
    });
  }
}
