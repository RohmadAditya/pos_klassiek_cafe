import { escapeHtml } from '../utils/format.js';

export function renderForbiddenView(
  container,
  { label = 'Halaman ini', role = '', fallbackView = null, fallbackLabel = '' } = {}
) {
  if (!container) return;

  const safeLabel = escapeHtml(label);
  const safeRole = escapeHtml(role || 'pengguna');
  const safeFallbackView = escapeHtml(fallbackView || '');
  const safeFallbackLabel = escapeHtml(fallbackLabel || 'Halaman Utama');

  container.innerHTML = `
    <section class="min-h-[60vh] flex items-center justify-center py-6 px-2 animate-fade-up">
      <div class="w-full max-w-md bg-white rounded-3xl border border-[#E5DACB] shadow-card p-6 sm:p-8 text-center">
        <div class="relative mx-auto w-20 h-20 rounded-full bg-[#FEE2E2] border-4 border-[#FEF2F2] flex items-center justify-center mb-4">
          <i data-lucide="lock" class="w-9 h-9 text-[#B91C1C]"></i>
          <span class="absolute -bottom-1.5 px-2.5 py-0.5 rounded-full bg-[#B91C1C] text-white font-finance font-bold text-[10.5px] tracking-wider shadow-sm">
            403
          </span>
        </div>

        <h1 class="font-brand font-bold text-2xl text-[#3E2415] mt-2">
          Tidak Memiliki Hak Akses
        </h1>

        <p class="text-[13px] text-[#6E5849] leading-relaxed mt-2.5">
          Akun Anda dengan peran
          <span class="inline-flex items-center px-2 py-0.5 mx-0.5 rounded-full bg-[#F3ECE1] border border-[#E5DACB] text-[#3E2415] font-bold uppercase text-[10.5px] tracking-wide">${safeRole}</span>
          tidak memiliki izin untuk mengakses modul
          <strong class="text-[#3E2415]">${safeLabel}</strong>.
        </p>

        <div class="mt-4 px-3.5 py-2.5 rounded-2xl bg-[#FAF6F0] border border-[#E5DACB]/80 text-[11.5px] text-[#6E5849] leading-snug">
          Hubungi <strong class="text-[#3E2415]">Owner</strong> atau <strong class="text-[#3E2415]">Superadmin</strong> jika Anda memerlukan akses ke halaman ini.
        </div>

        <div class="mt-6 flex flex-col sm:flex-row items-stretch sm:items-center justify-center gap-2.5">
          ${
            fallbackView
              ? `<button type="button" onclick="window.KlassiekApp.navigateTo('${safeFallbackView}')" class="inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-xl bg-[#3E2415] hover:bg-[#2A170D] active:scale-[0.98] text-white text-xs font-semibold transition-all shadow-sm">
                   <i data-lucide="chevron-left" class="w-4 h-4"></i>
                   <span>Kembali ke ${safeFallbackLabel}</span>
                 </button>`
              : ''
          }
          <button type="button" onclick="window.KlassiekApp.refreshPage(this)" class="inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl border border-[#E5DACB] bg-white hover:bg-[#F3ECE1] active:scale-[0.98] text-[#3E2415] text-xs font-semibold transition-all">
            <i data-lucide="refresh-cw" class="w-3.5 h-3.5 text-[#B87A3D]"></i>
            <span>Muat Ulang</span>
          </button>
        </div>
      </div>
    </section>
  `;
}
