import { apiFetch } from '../api.js';
import { outboxClear } from '../pwa/idb.js';
import { applyBootstrapPayload, processOutboxSync } from '../pwa/sync.js';
import { hasRole, refreshIcons, store } from '../state.js';
import { cleanupContainerUI, enhanceContainerUI, getNumericValue, withSubmitGuard } from '../ui/plugins.js';
import { closeModal, openConfirmDeleteModal, openModal, showToast } from '../ui/shell.js';
import { escapeHtml, formatDateTime } from '../utils/format.js';

export async function renderUsersView(container) {
  const isSuper = hasRole('superadmin');
  let users = [];
  try {
    const uResp = await apiFetch('/api/settings/users');
    users = uResp.users || [];
  } catch (err) {
    showToast(err.message, 'error');
  }
  const reload = () => renderUsersView(container);

  cleanupContainerUI(container);
  container.innerHTML = `
    <section class="flex flex-col sm:flex-row sm:items-center justify-between gap-3 animate-fade-up">
      <div>
        <h1 class="font-brand font-bold text-2xl text-[#3E2415]">Manajemen Pengguna & PIN Void</h1>
        <p class="text-xs text-[#6E5849]">Kelola akun pengguna aplikasi (Kasir, SPV, Owner, Superadmin) dan otorisasi PIN Void.</p>
      </div>
      <button id="setAddUserBtn" class="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#3E2415] hover:bg-[#2A170D] text-white text-xs font-semibold shadow-xs self-start">
        <i data-lucide="plus" class="w-4 h-4 text-[#B87A3D]"></i> Tambah Pengguna
      </button>
    </section>

    <section class="bg-white rounded-2xl border border-[#E5DACB] shadow-card overflow-hidden animate-fade-up">
      <div class="overflow-x-auto">
        <table id="usersIndexTable" class="w-full text-left border-collapse min-w-[740px]">
          <thead>
            <tr class="bg-[#F3ECE1] border-b border-[#E5DACB] text-[11px] font-bold text-[#6E5849] uppercase">
              <th class="py-3 pl-5 pr-3">Nama Pengguna</th>
              <th class="py-3 px-3">Email</th>
              <th class="py-3 px-3">Peran (RBAC)</th>
              <th class="py-3 px-3">PIN Void</th>
              <th class="py-3 px-3">Status</th>
              <th class="py-3 pl-3 pr-5 text-right">Action</th>
            </tr>
          </thead>
          <tbody class="divide-y divide-[#E5DACB]/60 text-xs">
            ${users
              .map(
                (u) => `
                <tr class="hover:bg-[#FAF6F0]/80">
                  <td class="py-3 pl-5 pr-3 font-bold text-[#3E2415]">${escapeHtml(u.name)}</td>
                  <td class="py-3 px-3 text-[#6E5849]">${escapeHtml(u.email)}</td>
                  <td class="py-3 px-3"><span class="px-2 py-0.5 rounded-lg bg-[#F3ECE1] text-[#B87A3D] text-[11px] font-bold uppercase">${escapeHtml(u.role)}</span></td>
                  <td class="py-3 px-3">
                    ${
                      ['superadmin', 'owner', 'spv'].includes(u.role)
                        ? `<span class="px-2 py-0.5 rounded-lg text-[10.5px] font-bold ${
                            u.has_void_pin ? 'bg-[#DCFCE7] text-[#15803D]' : 'bg-[#FEF3C7] text-[#B45309]'
                          }">${u.has_void_pin ? 'Terpasang' : 'Belum Diatur'}</span>`
                        : '<span class="text-[#6E5849]">-</span>'
                    }
                  </td>
                  <td class="py-3 px-3">
                    <span class="px-2 py-0.5 rounded-lg text-[11px] font-bold ${
                      u.is_active ? 'bg-[#DCFCE7] text-[#15803D]' : 'bg-[#FEE2E2] text-[#B91C1C]'
                    }">${u.is_active ? 'Aktif' : 'Nonaktif'}</span>
                  </td>
                  <td class="py-3 pl-3 pr-5 text-right whitespace-nowrap space-x-1">
                    ${
                      ['superadmin', 'owner', 'spv'].includes(u.role)
                        ? `<button data-pin-user="${u.id}" data-pin-name="${escapeHtml(u.name)}" class="set-pin-btn inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-[#FAF6F0] border border-[#E5DACB] hover:bg-[#F3ECE1] text-[#3E2415] font-semibold">
                             <i data-lucide="lock" class="w-3.5 h-3.5 text-[#B87A3D]"></i> PIN Void
                           </button>`
                        : ''
                    }
                    <button data-edit-user="${u.id}" class="set-edit-user inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-[#F3ECE1] hover:bg-[#E5DACB] text-[#3E2415] font-semibold">
                      <i data-lucide="pencil" class="w-3.5 h-3.5"></i> Edit
                    </button>
                    ${
                      String(u.id) !== String(store.user?.id)
                        ? `<button data-del-user="${u.id}" class="set-del-user inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-[#FEE2E2] hover:bg-[#B91C1C] hover:text-white text-[#B91C1C] font-semibold transition-colors">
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
  enhanceContainerUI(container);

  document.getElementById('setAddUserBtn')?.addEventListener('click', () => openUserModal(null, isSuper, reload));

  document.getElementById('usersIndexTable')?.addEventListener('click', (e) => {
    const editBtn = e.target.closest('.set-edit-user');
    if (editBtn) {
      const u = users.find((x) => String(x.id) === String(editBtn.dataset.editUser));
      if (u) openUserModal(u, isSuper, reload);
      return;
    }

    const delBtn = e.target.closest('.set-del-user');
    if (delBtn) {
      const u = users.find((x) => String(x.id) === String(delBtn.dataset.delUser));
      openConfirmDeleteModal({
        title: 'Hapus Pengguna',
        message: `Yakin ingin menghapus akun pengguna "${u?.name || ''}" (${u?.email || ''})?`,
        onConfirm: async () => {
          await apiFetch(`/api/settings/users/${delBtn.dataset.delUser}`, { method: 'DELETE' });
          showToast('Pengguna dihapus.', 'success');
          reload();
        },
      });
      return;
    }

    const pinBtn = e.target.closest('.set-pin-btn');
    if (pinBtn) {
      const uid = pinBtn.dataset.pinUser;
      const uname = pinBtn.dataset.pinName;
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
        const f = ev.target;
        await withSubmitGuard(f, async () => {
          try {
            const resp = await apiFetch(`/api/settings/users/${uid}/void-pin`, {
              method: 'POST',
              body: JSON.stringify({ void_pin: f.void_pin.value.trim() }),
            });
            closeModal();
            showToast(resp.message, 'success');
            reload();
          } catch (err) {
            showToast(err.message, 'error');
          }
        });
      });
    }
  });
}

export async function renderSettingsView(container) {
  const isSuper = hasRole('superadmin');
  let settings = store.settings || {};

  try {
    const sResp = await apiFetch('/api/settings');
    settings = sResp.settings || {};
    store.settings = settings;
  } catch (err) {
    showToast(err.message, 'error');
  }

  cleanupContainerUI(container);
  container.innerHTML = `
    <section class="animate-fade-up">
      <h1 class="font-brand font-bold text-2xl text-[#3E2415]">Pengaturan Sistem & Struk 58mm</h1>
      <p class="text-xs text-[#6E5849]">Konfigurasi profil kafe, printer thermal 58mm, pajak PB1, standar modal tetap laci, serta sinkronisasi PWA.</p>
    </section>

    <div class="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
      <!-- Profil Kafe, Printer, PB1 & Float -->
      <div class="lg:col-span-7 bg-white rounded-2xl border border-[#E5DACB] shadow-card overflow-hidden">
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
              <input name="default_drawer_float" type="text" inputmode="decimal" data-an="currency" value="${escapeHtml(settings.default_drawer_float || '300000')}" class="w-full px-3 py-2 rounded-xl bg-white border border-[#E5DACB] font-finance font-bold" />
            </div>
            <div>
              <label class="block font-bold mb-1">Tarif Pajak PB1 (%)</label>
              <input name="pb1_rate" type="text" inputmode="decimal" data-an="decimal" data-an-max="50" value="${escapeHtml(settings.pb1_rate || '10')}" class="w-full px-3 py-2 rounded-xl bg-white border border-[#E5DACB] font-finance font-bold" />
            </div>
            <div class="flex flex-col justify-center gap-2 pt-3">
              <label class="inline-flex items-center gap-2 font-semibold"><input name="pb1_enabled" type="checkbox" ${settings.pb1_enabled === '1' ? 'checked' : ''} class="accent-[#B87A3D]" /> Aktifkan PB1</label>
              <label class="inline-flex items-center gap-2 font-semibold"><input name="auto_print" type="checkbox" ${settings.auto_print === '1' ? 'checked' : ''} class="accent-[#B87A3D]" /> Auto-Print</label>
            </div>
          </div>

          <button type="submit" class="px-5 py-2.5 rounded-xl bg-[#3E2415] hover:bg-[#2A170D] text-white font-semibold">Simpan Pengaturan</button>
        </form>
      </div>

      <!-- Sinkronisasi PWA & Pemeliharaan Sistem -->
      <div class="lg:col-span-5 bg-white rounded-2xl border border-[#E5DACB] shadow-card p-5 space-y-3 text-xs">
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
  `;

  refreshIcons();
  enhanceContainerUI(container);

  document.getElementById('settingsConfigForm')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const f = e.target;
    await withSubmitGuard(f, async () => {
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
            default_drawer_float: getNumericValue(f.default_drawer_float, 0),
            pb1_rate: getNumericValue(f.pb1_rate, 0),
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
  });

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

  document.getElementById('setResetBtn')?.addEventListener('click', () => {
    openConfirmDeleteModal({
      title: 'Reset Data Default',
      message: 'Seluruh data transaksi (penjualan, pembelian, kas/bank, mutasi gudang) akan di-reset ke kondisi awal seeder. Lanjutkan?',
      confirmLabel: 'Ya, Reset Data',
      onConfirm: async () => {
        const resp = await apiFetch('/api/settings/reset', { method: 'POST' });
        await outboxClear();
        const boot = await apiFetch('/api/bootstrap');
        await applyBootstrapPayload(boot);
        showToast(resp.message, 'success');
        renderSettingsView(container);
      },
    });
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
    await withSubmitGuard(f, async () => {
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

  cleanupContainerUI(container);
  container.innerHTML = `
    <section class="animate-fade-up">
      <h1 class="font-brand font-bold text-2xl text-[#3E2415]">Log Audit Aktivitas Sensitif</h1>
      <p class="text-xs text-[#6E5849]">Jejak perubahan Harga Jual, Harga HPP, pengesahan Stok Opname, Void transaksi, dan pembaruan PIN Void.</p>
    </section>

    <section class="bg-white rounded-2xl border border-[#E5DACB] shadow-card overflow-hidden animate-fade-up">
      <div class="overflow-x-auto">
        <table id="activityLogsTable" class="w-full text-left border-collapse min-w-[780px] text-xs">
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
            ${logs
              .map(
                (l) => `
                <tr class="hover:bg-[#FAF6F0]/70">
                  <td class="py-3 pl-5 pr-3 text-[#6E5849] whitespace-nowrap" data-order="${Date.parse(l.created_at) || 0}">${escapeHtml(formatDateTime(l.created_at))}</td>
                  <td class="py-3 px-3 font-bold text-[#3E2415]">${escapeHtml(l.user_name)} <span class="text-[10px] text-[#B87A3D] uppercase">(${escapeHtml(l.user_role || '-')})</span></td>
                  <td class="py-3 px-3"><span class="px-2 py-0.5 rounded bg-[#F3ECE1] font-finance font-bold">${escapeHtml(l.action)}</span></td>
                  <td class="py-3 px-3 text-[#6E5849]">${escapeHtml(l.subject_type)} #${l.subject_id ?? '-'}</td>
                  <td class="py-3 px-3 font-finance text-[11px] text-[#6E5849] max-w-[220px] truncate">${l.old_values ? escapeHtml(JSON.stringify(l.old_values)) : '-'}</td>
                  <td class="py-3 pl-3 pr-5 font-finance text-[11px] text-[#3E2415] max-w-[260px] truncate">${l.new_values ? escapeHtml(JSON.stringify(l.new_values)) : '-'}</td>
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
}
