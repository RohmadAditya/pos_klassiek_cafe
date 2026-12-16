import { apiFetch } from '../api.js';
import { outboxClear } from '../pwa/idb.js';
import { applyBootstrapPayload, processOutboxSync } from '../pwa/sync.js';
import { hasRole, refreshIcons, store } from '../state.js';
import { closeModal, openModal, showToast } from '../ui/shell.js';
import { escapeHtml, formatDateTime, formatRupiah } from '../utils/format.js';

export async function renderSettingsView(container) {
  const isSuper = hasRole('superadmin');
  let settings = store.settings || {};
  let users = [];

  try {
    const [sResp, uResp] = await Promise.all([apiFetch('/api/settings'), apiFetch('/api/settings/users')]);
    settings = sResp.settings || {};
    store.settings = settings;
    users = uResp.users || [];
  } catch (err) {
    showToast(err.message, 'error');
  }

  container.innerHTML = `
    <section class="animate-fade-up">
      <h1 class="font-brand font-bold text-2xl text-[#3E2415]">Pengaturan Sistem, Struk 58mm & Pengguna</h1>
      <p class="text-xs text-[#6E5849]">Konfigurasi profil kafe, printer thermal 58mm, pajak PB1, standar modal tetap laci, manajemen user & PIN Void.</p>
    </section>

    <div class="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
      <!-- Profil Kafe, Printer, PB1 & Float -->
      <div class="lg:col-span-6 bg-white rounded-2xl border border-[#E5DACB] shadow-card overflow-hidden">
        <div class="px-5 py-4 bg-[#3E2415] text-[#FAF6F0]">
          <h2 class="font-bold text-sm">Profil Kafe, Printer 58mm, PB1 & Modal Laci</h2>
        </div>
        <form id="settingsConfigForm" class="p-5 space-y-3.5 text-xs">
          <div class="grid grid-cols-2 gap-3">
            <div><label class="block font-bold mb-1">Nama Outlet / Kafe</label><input name="cafe_name" value="${escapeHtml(settings.cafe_name || 'KLASSIEK')}" class="w-full px-3 py-2 rounded-xl bg-[#FAF6F0] border border-[#E5DACB]" /></div>
            <div><label class="block font-bold mb-1">Sub-Judul Struk</label><input name="cafe_subtitle" value="${escapeHtml(settings.cafe_subtitle || '')}" class="w-full px-3 py-2 rounded-xl bg-[#FAF6F0] border border-[#E5DACB]" /></div>
          </div>
          <div class="grid grid-cols-2 gap-3">
            <div><label class="block font-bold mb-1">Nomor Telepon</label><input name="cafe_phone" value="${escapeHtml(settings.cafe_phone || '')}" class="w-full px-3 py-2 rounded-xl bg-[#FAF6F0] border border-[#E5DACB]" /></div>
            <div><label class="block font-bold mb-1">Mode Printer Default</label>
              <select name="printer_mode" class="w-full px-3 py-2 rounded-xl bg-[#FAF6F0] border border-[#E5DACB]">
                <option value="bluetooth_escpos" ${settings.printer_mode === 'bluetooth_escpos' ? 'selected' : ''}>Direct ESC/POS (Bluetooth 58mm)</option>
                <option value="browser_print" ${settings.printer_mode === 'browser_print' ? 'selected' : ''}>Browser Print CSS (58mm)</option>
              </select>
            </div>
          </div>
          <div><label class="block font-bold mb-1">Alamat Kafe</label><input name="cafe_address" value="${escapeHtml(settings.cafe_address || '')}" class="w-full px-3 py-2 rounded-xl bg-[#FAF6F0] border border-[#E5DACB]" /></div>
          <div><label class="block font-bold mb-1">Pesan Footer Struk</label><input name="receipt_footer" value="${escapeHtml(settings.receipt_footer || '')}" class="w-full px-3 py-2 rounded-xl bg-[#FAF6F0] border border-[#E5DACB]" /></div>

          <div class="p-3.5 rounded-xl bg-[#F3ECE1] border border-[#E5DACB] grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label class="block font-bold mb-1">Modal Tetap Laci (Rp)</label>
              <input name="default_drawer_float" type="number" min="0" value="${escapeHtml(settings.default_drawer_float || '300000')}" class="w-full px-3 py-2 rounded-xl bg-white border border-[#E5DACB] font-finance font-bold" />
            </div>
            <div>
              <label class="block font-bold mb-1">Tarif Pajak PB1 (%)</label>
              <input name="pb1_rate" type="number" min="0" max="50" step="0.5" value="${escapeHtml(settings.pb1_rate || '10')}" class="w-full px-3 py-2 rounded-xl bg-white border border-[#E5DACB] font-finance font-bold" />
            </div>
            <div class="flex flex-col justify-center gap-2 pt-3">
              <label class="inline-flex items-center gap-2 font-semibold"><input name="pb1_enabled" type="checkbox" ${settings.pb1_enabled === '1' ? 'checked' : ''} class="accent-[#B87A3D]" /> Aktifkan PB1</label>
              <label class="inline-flex items-center gap-2 font-semibold"><input name="auto_print" type="checkbox" ${settings.auto_print === '1' ? 'checked' : ''} class="accent-[#B87A3D]" /> Auto-Print</label>
            </div>
          </div>

          <button type="submit" class="px-5 py-2.5 rounded-xl bg-[#3E2415] hover:bg-[#2A170D] text-white font-semibold">Simpan Pengaturan</button>
        </form>
      </div>

      <!-- Users, PIN Void & Superadmin Controls -->
      <div class="lg:col-span-6 space-y-4">
        <div class="bg-white rounded-2xl border border-[#E5DACB] shadow-card overflow-hidden">
          <div class="px-5 py-4 border-b border-[#E5DACB] flex items-center justify-between">
            <h2 class="font-bold text-sm text-[#3E2415]">Manajemen Pengguna & PIN Void</h2>
            <button id="setAddUserBtn" class="px-3 py-1.5 rounded-xl bg-[#B87A3D] hover:bg-[#9E652E] text-white text-xs font-semibold">+ Tambah User</button>
          </div>
          <div class="divide-y divide-[#E5DACB]/60 text-xs">
            ${users
              .map(
                (u) => `
                <div class="px-5 py-3 flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <p class="font-bold text-[#3E2415]">${escapeHtml(u.name)} <span class="ml-1 px-2 py-0.5 rounded bg-[#F3ECE1] text-[#B87A3D] text-[10px] uppercase">${escapeHtml(u.role)}</span></p>
                    <p class="text-[11px] text-[#6E5849]">${escapeHtml(u.email)} · ${u.is_active ? 'Aktif' : 'Nonaktif'}</p>
                  </div>
                  <div class="flex items-center gap-1.5">
                    ${
                      ['superadmin', 'owner', 'spv'].includes(u.role)
                        ? `<button data-pin-user="${u.id}" data-pin-name="${escapeHtml(u.name)}" class="set-pin-btn px-2.5 py-1 rounded-lg bg-[#F3ECE1] hover:bg-[#E5DACB] text-[#3E2415] font-semibold">Atur PIN Void</button>`
                        : ''
                    }
                    <button data-edit-user="${u.id}" class="set-edit-user p-1.5 rounded-lg hover:bg-[#F3ECE1]"><i data-lucide="pencil" class="w-3.5 h-3.5"></i></button>
                  </div>
                </div>`
              )
              .join('')}
          </div>
        </div>

        <div class="bg-white rounded-2xl border border-[#E5DACB] shadow-card p-5 space-y-3 text-xs">
          <h2 class="font-bold text-sm text-[#3E2415]">Sinkronisasi PWA & Pemeliharaan Sistem</h2>
          <p class="text-[#6E5849]">Antrean Offline: <strong class="font-finance text-[#3E2415]">${store.outboxCount} item</strong> · Sinkron terakhir: ${store.lastSyncedAt ? formatDateTime(store.lastSyncedAt) : '-'}</p>
          <div class="flex flex-wrap gap-2">
            <button id="setForceSyncBtn" class="px-3.5 py-2 rounded-xl bg-[#3E2415] text-white font-semibold">Sinkronisasi Sekarang</button>
            ${
              isSuper
                ? `<button id="setBackupBtn" class="px-3.5 py-2 rounded-xl border border-[#E5DACB] hover:bg-[#F3ECE1] font-semibold">Backup JSON</button>
                   <button id="setResetBtn" class="px-3.5 py-2 rounded-xl bg-[#FEE2E2] hover:bg-[#B91C1C] hover:text-white text-[#B91C1C] font-semibold">Reset Data Default</button>`
                : ''
            }
          </div>
        </div>
      </div>
    </div>
  `;

  refreshIcons();

  document.getElementById('settingsConfigForm')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const f = e.target;
    try {
      const resp = await apiFetch('/api/settings', {
        method: 'PUT',
        body: JSON.stringify({
          cafe_name: f.cafe_name.value.trim(),
          cafe_subtitle: f.cafe_subtitle.value.trim(),
          cafe_address: f.cafe_address.value.trim(),
          cafe_phone: f.cafe_phone.value.trim(),
          receipt_footer: f.receipt_footer.value.trim(),
          printer_mode: f.printer_mode.value,
          default_drawer_float: Number(f.default_drawer_float.value) || 0,
          pb1_rate: Number(f.pb1_rate.value) || 0,
          pb1_enabled: f.pb1_enabled.checked,
          auto_print: f.auto_print.checked,
        }),
      });
      store.settings = resp.settings;
      showToast(resp.message, 'success');
    } catch (err) {
      showToast(err.message, 'error');
    }
  });

  document.getElementById('setAddUserBtn')?.addEventListener('click', () => openUserModal(null, isSuper, () => renderSettingsView(container)));
  container.querySelectorAll('.set-edit-user').forEach((btn) =>
    btn.addEventListener('click', () => {
      const u = users.find((x) => String(x.id) === String(btn.dataset.editUser));
      if (u) openUserModal(u, isSuper, () => renderSettingsView(container));
    })
  );

  container.querySelectorAll('.set-pin-btn').forEach((btn) =>
    btn.addEventListener('click', () => {
      const uid = btn.dataset.pinUser;
      const uname = btn.dataset.pinName;
      openModal(`
        <div class="px-6 py-4 bg-[#F3ECE1] border-b border-[#E5DACB] flex justify-between items-center">
          <h3 class="font-bold text-base text-[#3E2415]">Atur PIN Void — ${escapeHtml(uname)}</h3>
          <button onclick="window.KlassiekApp.closeModal()"><i data-lucide="x" class="w-4 h-4"></i></button>
        </div>
        <form id="setVoidPinForm" class="p-6 space-y-3 text-xs">
          <div><label class="block font-bold mb-1">PIN Baru (4–6 digit angka) *</label><input name="void_pin" type="password" inputmode="numeric" pattern="\\d{4,6}" maxlength="6" required class="w-full px-3 py-2 rounded-xl bg-[#FAF6F0] border border-[#E5DACB] font-finance" /></div>
          <div class="flex justify-end gap-2"><button type="button" onclick="window.KlassiekApp.closeModal()" class="px-4 py-2 rounded-xl border border-[#E5DACB]">Batal</button><button type="submit" class="px-4 py-2 rounded-xl bg-[#3E2415] text-white font-semibold">Simpan PIN</button></div>
        </form>`);
      document.getElementById('setVoidPinForm')?.addEventListener('submit', async (ev) => {
        ev.preventDefault();
        try {
          const resp = await apiFetch(`/api/settings/users/${uid}/void-pin`, {
            method: 'POST',
            body: JSON.stringify({ void_pin: ev.target.void_pin.value.trim() }),
          });
          closeModal();
          showToast(resp.message, 'success');
        } catch (err) {
          showToast(err.message, 'error');
        }
      });
    })
  );

  document.getElementById('setForceSyncBtn')?.addEventListener('click', async () => {
    await processOutboxSync({ showNotice: showToast });
    renderSettingsView(container);
  });

  document.getElementById('setBackupBtn')?.addEventListener('click', async () => {
    try {
      const data = await apiFetch('/api/settings/backup');
      const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `klassiek-backup-${new Date().toISOString().slice(0, 10)}.json`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
      showToast('Backup JSON berhasil diunduh.', 'success');
    } catch (err) {
      showToast(err.message, 'error');
    }
  });

  document.getElementById('setResetBtn')?.addEventListener('click', async () => {
    if (!confirm('Reset seluruh data transaksi ke kondisi awal seeder?')) return;
    try {
      const resp = await apiFetch('/api/settings/reset', { method: 'POST' });
      await outboxClear();
      const boot = await apiFetch('/api/bootstrap');
      await applyBootstrapPayload(boot);
      showToast(resp.message, 'success');
      renderSettingsView(container);
    } catch (err) {
      showToast(err.message, 'error');
    }
  });
}

function openUserModal(user, isSuper, onDone) {
  const roles = isSuper ? ['superadmin', 'owner', 'spv', 'kasir'] : ['spv', 'kasir'];
  openModal(`
    <div class="px-6 py-4 bg-[#F3ECE1] border-b border-[#E5DACB] flex justify-between items-center">
      <h3 class="font-bold text-base text-[#3E2415]">${user ? 'Edit Pengguna' : 'Tambah Pengguna Baru'}</h3>
      <button onclick="window.KlassiekApp.closeModal()"><i data-lucide="x" class="w-4 h-4"></i></button>
    </div>
    <form id="setUserForm" class="p-6 space-y-3 text-xs">
      <div><label class="block font-bold mb-1">Nama Lengkap *</label><input name="name" required value="${escapeHtml(user?.name || '')}" class="w-full px-3 py-2 rounded-xl bg-[#FAF6F0] border border-[#E5DACB]" /></div>
      <div><label class="block font-bold mb-1">Email *</label><input name="email" type="email" required value="${escapeHtml(user?.email || '')}" class="w-full px-3 py-2 rounded-xl bg-[#FAF6F0] border border-[#E5DACB]" /></div>
      <div class="grid grid-cols-2 gap-3">
        <div><label class="block font-bold mb-1">Peran (RBAC)</label><select name="role" class="w-full px-3 py-2 rounded-xl bg-[#FAF6F0] border border-[#E5DACB]">${roles.map((r) => `<option value="${r}" ${user?.role === r ? 'selected' : ''}>${r.toUpperCase()}</option>`).join('')}</select></div>
        <div><label class="block font-bold mb-1">${user ? 'Password Baru (Opsional)' : 'Password *'}</label><input name="password" type="password" ${user ? '' : 'required'} minlength="6" class="w-full px-3 py-2 rounded-xl bg-[#FAF6F0] border border-[#E5DACB]" /></div>
      </div>
      <label class="inline-flex items-center gap-2 font-semibold"><input name="is_active" type="checkbox" ${user ? (user.is_active ? 'checked' : '') : 'checked'} class="accent-[#15803D]" /> Akun Aktif</label>
      <div class="flex justify-end gap-2 pt-2"><button type="button" onclick="window.KlassiekApp.closeModal()" class="px-4 py-2 rounded-xl border border-[#E5DACB]">Batal</button><button type="submit" class="px-4 py-2 rounded-xl bg-[#3E2415] text-white font-semibold">Simpan</button></div>
    </form>`);
  document.getElementById('setUserForm')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const f = e.target;
    const payload = {
      name: f.name.value.trim(),
      email: f.email.value.trim(),
      role: f.role.value,
      is_active: f.is_active.checked,
    };
    if (f.password.value) payload.password = f.password.value;
    try {
      await apiFetch(user ? `/api/settings/users/${user.id}` : '/api/settings/users', {
        method: user ? 'PUT' : 'POST',
        body: JSON.stringify(payload),
      });
      closeModal();
      showToast('Pengguna disimpan.', 'success');
      onDone();
    } catch (err) {
      showToast(err.message, 'error');
    }
  });
}

export async function renderActivityLogView(container) {
  let logs = [];
  try {
    const resp = await apiFetch('/api/activity-logs');
    logs = resp.logs || [];
  } catch (err) {
    showToast(err.message, 'error');
  }

  container.innerHTML = `
    <section class="animate-fade-up">
      <h1 class="font-brand font-bold text-2xl text-[#3E2415]">Log Audit Aktivitas Sensitif</h1>
      <p class="text-xs text-[#6E5849]">Jejak perubahan Harga Jual, Harga HPP, pengesahan Stok Opname, Void transaksi, dan pembaruan PIN Void.</p>
    </section>

    <section class="bg-white rounded-2xl border border-[#E5DACB] shadow-card overflow-hidden animate-fade-up">
      <div class="overflow-x-auto">
        <table class="w-full text-left border-collapse min-w-[780px] text-xs">
          <thead>
            <tr class="bg-[#F3ECE1] border-b border-[#E5DACB] text-[11px] font-bold text-[#6E5849] uppercase">
              <th class="py-3 pl-5 pr-3">Waktu</th>
              <th class="py-3 px-3">Pelaku</th>
              <th class="py-3 px-3">Aksi</th>
              <th class="py-3 px-3">Objek</th>
              <th class="py-3 px-3">Data Sebelum</th>
              <th class="py-3 pl-3 pr-5">Data Sesudah</th>
            </tr>
          </thead>
          <tbody class="divide-y divide-[#E5DACB]/60">
            ${
              logs.length === 0
                ? '<tr><td colspan="6" class="py-10 text-center text-[#6E5849]">Belum ada catatan aktivitas audit.</td></tr>'
                : logs
                    .map(
                      (l) => `
                    <tr class="hover:bg-[#FAF6F0]/70">
                      <td class="py-3 pl-5 pr-3 text-[#6E5849] whitespace-nowrap">${escapeHtml(formatDateTime(l.created_at))}</td>
                      <td class="py-3 px-3 font-bold text-[#3E2415]">${escapeHtml(l.user_name)} <span class="text-[10px] text-[#B87A3D] uppercase">(${escapeHtml(l.user_role || '-')})</span></td>
                      <td class="py-3 px-3"><span class="px-2 py-0.5 rounded bg-[#F3ECE1] font-finance font-bold">${escapeHtml(l.action)}</span></td>
                      <td class="py-3 px-3 text-[#6E5849]">${escapeHtml(l.subject_type)} #${l.subject_id ?? '-'}</td>
                      <td class="py-3 px-3 font-finance text-[11px] text-[#6E5849] max-w-[220px] truncate">${l.old_values ? escapeHtml(JSON.stringify(l.old_values)) : '-'}</td>
                      <td class="py-3 pl-3 pr-5 font-finance text-[11px] text-[#3E2415] max-w-[260px] truncate">${l.new_values ? escapeHtml(JSON.stringify(l.new_values)) : '-'}</td>
                    </tr>`
                    )
                    .join('')
            }
          </tbody>
        </table>
      </div>
    </section>
  `;
}
