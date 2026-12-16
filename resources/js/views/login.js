import { apiFetch, setAuthToken } from '../api.js';
import { applyBootstrapPayload } from '../pwa/sync.js';
import { refreshIcons } from '../state.js';
import { showToast } from '../ui/shell.js';

export function renderLoginView(onSuccess) {
  const root = document.getElementById('loginViewRoot');
  if (!root) return;

  root.innerHTML = `
    <div class="min-h-screen flex items-center justify-center p-4 bg-[#FAF6F0]">
      <div class="w-full max-w-md bg-white rounded-3xl border border-[#E5DACB] shadow-float overflow-hidden animate-fade-up">
        <!-- Header Espresso Banner -->
        <div class="bg-[#3E2415] px-7 py-7 text-center relative overflow-hidden">
          <div class="w-14 h-14 mx-auto rounded-2xl bg-[#2A170D] border border-[#B87A3D]/60 flex items-center justify-center shadow-md mb-3">
            <svg width="34" height="34" viewBox="0 0 128 128" fill="none" xmlns="http://www.w3.org/2000/svg">
              <path d="M52 104L57 52H71L76 104H52Z" fill="#FAF6F0"/>
              <path d="M55 52L64 36L73 52H55Z" fill="#B87A3D"/>
              <rect x="59" y="80" width="10" height="24" rx="5" fill="#3E2415"/>
              <path d="M64 48L36 24L41 19L64 44L87 19L92 24L64 48Z" fill="#B87A3D"/>
              <path d="M64 48L36 72L41 77L64 52L87 77L92 72L64 48Z" fill="#FAF6F0" fill-opacity="0.92"/>
              <circle cx="64" cy="48" r="4" fill="#3E2415"/>
            </svg>
          </div>
          <h1 class="font-brand font-bold text-2xl tracking-wider text-[#FAF6F0]">KLASSIEK</h1>
          <p class="text-xs text-[#E5DACB]/85 mt-1">authentic coffee and traditional drinks · POS PWA</p>
        </div>

        <form id="klassiekLoginForm" class="p-7 space-y-4">
          <div>
            <label class="block text-xs font-semibold text-[#3E2415] mb-1.5">Email Pengguna</label>
            <input id="loginEmail" name="email" type="email" required value="owner@klassiek.id" placeholder="nama@klassiek.id" class="w-full px-3.5 py-2.5 rounded-xl bg-[#FAF6F0] border border-[#E5DACB] focus:bg-white focus:border-[#B87A3D] focus:ring-4 focus:ring-[#B87A3D]/15 text-sm text-[#3E2415] outline-none transition-all" />
          </div>
          <div>
            <label class="block text-xs font-semibold text-[#3E2415] mb-1.5">Kata Sandi</label>
            <input id="loginPassword" name="password" type="password" required value="password" placeholder="••••••••" class="w-full px-3.5 py-2.5 rounded-xl bg-[#FAF6F0] border border-[#E5DACB] focus:bg-white focus:border-[#B87A3D] focus:ring-4 focus:ring-[#B87A3D]/15 text-sm text-[#3E2415] outline-none transition-all" />
          </div>

          <button id="loginSubmitBtn" type="submit" class="w-full py-2.5 px-4 rounded-xl bg-[#3E2415] hover:bg-[#2A170D] text-white font-semibold text-sm shadow-sm transition-all flex items-center justify-center gap-2">
            <span>Masuk ke Klassiek POS</span>
            <i data-lucide="arrow-up-right" class="w-4 h-4 text-[#B87A3D]"></i>
          </button>

          <!-- Quick Role Switcher for Demo & Testing -->
          <div class="pt-3 border-t border-[#E5DACB]">
            <p class="text-[11px] font-semibold text-[#6E5849] mb-2">Akses Cepat Akun Demo (Password: <code class="font-finance">password</code>):</p>
            <div class="grid grid-cols-2 gap-2 text-[11px]">
              <button type="button" data-demo-email="superadmin@klassiek.id" class="demo-fill-btn px-2.5 py-1.5 rounded-lg bg-[#F3ECE1] hover:bg-[#E5DACB]/70 text-[#3E2415] font-semibold text-left">
                Superadmin <span class="block text-[10px] font-normal text-[#6E5849]">PIN Void: 112233</span>
              </button>
              <button type="button" data-demo-email="owner@klassiek.id" class="demo-fill-btn px-2.5 py-1.5 rounded-lg bg-[#F3ECE1] hover:bg-[#E5DACB]/70 text-[#3E2415] font-semibold text-left">
                Owner <span class="block text-[10px] font-normal text-[#6E5849]">PIN Void: 223344</span>
              </button>
              <button type="button" data-demo-email="spv@klassiek.id" class="demo-fill-btn px-2.5 py-1.5 rounded-lg bg-[#F3ECE1] hover:bg-[#E5DACB]/70 text-[#3E2415] font-semibold text-left">
                SPV <span class="block text-[10px] font-normal text-[#6E5849]">PIN Void: 123456</span>
              </button>
              <button type="button" data-demo-email="kasir@klassiek.id" class="demo-fill-btn px-2.5 py-1.5 rounded-lg bg-[#F3ECE1] hover:bg-[#E5DACB]/70 text-[#3E2415] font-semibold text-left">
                Kasir <span class="block text-[10px] font-normal text-[#6E5849]">POS & Stock Out</span>
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>
  `;

  root.classList.remove('hidden');
  refreshIcons();

  root.querySelectorAll('.demo-fill-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      document.getElementById('loginEmail').value = btn.dataset.demoEmail;
      document.getElementById('loginPassword').value = 'password';
    });
  });

  document.getElementById('klassiekLoginForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const btn = document.getElementById('loginSubmitBtn');
    const email = document.getElementById('loginEmail').value.trim();
    const password = document.getElementById('loginPassword').value;

    btn.disabled = true;
    btn.innerHTML = '<span>Memverifikasi...</span>';

    try {
      const resp = await apiFetch('/api/auth/login', {
        method: 'POST',
        body: JSON.stringify({ email, password }),
      });
      await setAuthToken(resp.token);
      await applyBootstrapPayload(resp.bootstrap);
      root.classList.add('hidden');
      showToast(`Selamat datang, ${resp.user.name}!`, 'success');
      onSuccess(resp.user);
    } catch (err) {
      showToast(err.message || 'Gagal masuk ke sistem.', 'error');
      btn.disabled = false;
      btn.innerHTML = '<span>Masuk ke Klassiek POS</span><i data-lucide="arrow-up-right" class="w-4 h-4 text-[#B87A3D]"></i>';
      refreshIcons();
    }
  });
}
