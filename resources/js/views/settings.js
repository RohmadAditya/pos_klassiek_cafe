import { apiFetch, isAbortError } from '../api.js';
import { idbSet, outboxClear } from '../pwa/idb.js';
import { applyBootstrapPayload, processOutboxSync } from '../pwa/sync.js';
import { can, getViewRenderState, hasRole, isViewRenderStale, refreshIcons, store } from '../state.js';
import { cleanupContainerUI, enhanceContainerUI, getNumericValue, withSubmitGuard } from '../ui/plugins.js';
import { closeModal, openConfirmDeleteModal, openModal, renderSidebar, showToast } from '../ui/shell.js';
import { escapeHtml, formatDateTime } from '../utils/format.js';

let cachedPermMeta = null;

async function fetchPermissionsMeta() {
  if (cachedPermMeta && cachedPermMeta.actorRole === store.user?.role) {
    return cachedPermMeta.data;
  }
  const data = await apiFetch('/api/settings/permissions/meta');
  cachedPermMeta = { actorRole: store.user?.role, data };
  return data;
}

export async function renderUsersView(container) {
  const { renderId, signal } = getViewRenderState();
  const isSuper = hasRole('superadmin');
  const canCreate = can('users.create');
  const canUpdate = can('users.update');
  const canDelete = can('users.delete');

  let users = [];
  try {
    const uResp = await apiFetch('/api/settings/users', { signal });
    if (isViewRenderStale(renderId)) return;
    users = uResp.users || [];
  } catch (err) {
    if (isAbortError(err) || isViewRenderStale(renderId)) return;
    showToast(err.message, 'error');
  }
  if (isViewRenderStale(renderId)) return;
  const reload = () => renderUsersView(container);

  cleanupContainerUI(container);
  container.innerHTML = `
    <section class="flex flex-col sm:flex-row sm:items-center justify-between gap-3 animate-fade-up">
      <div>
        <h1 class="font-brand font-bold text-2xl text-[#3E2415]">Manajemen Pengguna, Akses & PIN Void</h1>
        <p class="text-xs text-[#6E5849]">Kelola akun pengguna aplikasi, atur hak akses CRUD per modul secara fleksibel, dan otorisasi PIN Void.</p>
      </div>
      ${
        canCreate
          ? `<button id="setAddUserBtn" class="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#3E2415] hover:bg-[#2A170D] text-white text-xs font-semibold shadow-xs self-start">
               <i data-lucide="plus" class="w-4 h-4 text-[#B87A3D]"></i> Tambah Pengguna
             </button>`
          : ''
      }
    </section>

    <section class="bg-white rounded-2xl border border-[#E5DACB] shadow-card overflow-hidden animate-fade-up">
      <div class="overflow-x-auto">
        <table id="usersIndexTable" class="w-full text-left border-collapse min-w-[820px]">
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
              .map((u) => {
                const isTargetSuper = u.role === 'superadmin';
                const isTargetOwner = u.role === 'owner';
                const canManageTarget = isSuper || (!isTargetSuper && !isTargetOwner);
                const canManagePin = canUpdate && u.can_authorize_void && (isSuper || !isTargetSuper);
                const canEditTarget = canUpdate && (canManageTarget || String(u.id) === String(store.user?.id));
                const canDeleteTarget = canDelete && canManageTarget && String(u.id) !== String(store.user?.id);

                return `
                <tr class="hover:bg-[#FAF6F0]/80">
                  <td class="py-3 pl-5 pr-3 font-bold text-[#3E2415]">${escapeHtml(u.name)}</td>
                  <td class="py-3 px-3 text-[#6E5849]">${escapeHtml(u.email)}</td>
                  <td class="py-3 px-3">
                    <div class="inline-flex items-center gap-1.5 flex-wrap">
                      <span class="px-2 py-0.5 rounded-lg bg-[#F3ECE1] text-[#B87A3D] text-[11px] font-bold uppercase">${escapeHtml(u.role)}</span>
                      ${
                        u.has_custom_permissions
                          ? `<span class="px-1.5 py-0.5 rounded-md bg-[#EEF2FF] text-[#4338CA] border border-[#C7D2FE] text-[10px] font-bold">Custom</span>`
                          : ''
                      }
                    </div>
                  </td>
                  <td class="py-3 px-3">
                    ${
                      u.can_authorize_void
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
                      isTargetSuper
                        ? `<span title="Akun Superadmin selalu Full Access" class="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-[#FAF6F0] border border-[#E5DACB] text-[#6E5849] font-semibold cursor-default">
                             <i data-lucide="shield-check" class="w-3.5 h-3.5 text-[#15803D]"></i> Full Access
                           </span>`
                        : canUpdate && canManageTarget
                          ? `<button data-access-user="${u.id}" class="set-access-btn inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-[#FEF3C7]/70 border border-[#B87A3D]/30 hover:bg-[#B87A3D] hover:text-white text-[#3E2415] font-semibold transition-colors">
                               <i data-lucide="key-round" class="w-3.5 h-3.5"></i> Akses
                             </button>`
                          : ''
                    }
                    ${
                      canManagePin
                        ? `<button data-pin-user="${u.id}" data-pin-name="${escapeHtml(u.name)}" class="set-pin-btn inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-[#FAF6F0] border border-[#E5DACB] hover:bg-[#F3ECE1] text-[#3E2415] font-semibold">
                             <i data-lucide="lock" class="w-3.5 h-3.5 text-[#B87A3D]"></i> PIN Void
                           </button>`
                        : ''
                    }
                    ${
                      canEditTarget
                        ? `<button data-edit-user="${u.id}" class="set-edit-user inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-[#F3ECE1] hover:bg-[#E5DACB] text-[#3E2415] font-semibold">
                             <i data-lucide="pencil" class="w-3.5 h-3.5"></i> Edit
                           </button>`
                        : ''
                    }
                    ${
                      canDeleteTarget
                        ? `<button data-del-user="${u.id}" class="set-del-user inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-[#FEE2E2] hover:bg-[#B91C1C] hover:text-white text-[#B91C1C] font-semibold transition-colors">
                             <i data-lucide="trash-2" class="w-3.5 h-3.5"></i> Delete
                           </button>`
                        : ''
                    }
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

  document.getElementById('setAddUserBtn')?.addEventListener('click', () => openUserModal(null, isSuper, reload));

  document.getElementById('usersIndexTable')?.addEventListener('click', async (e) => {
    const accessBtn = e.target.closest('.set-access-btn');
    if (accessBtn) {
      const u = users.find((x) => String(x.id) === String(accessBtn.dataset.accessUser));
      if (!u) return;
      try {
        const meta = await fetchPermissionsMeta();
        openUserPermissionsModal(u, meta, isSuper, reload);
      } catch (err) {
        showToast(err.message || 'Gagal memuat daftar modul akses.', 'error');
      }
      return;
    }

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
  const { renderId, signal } = getViewRenderState();
  const canUpdateSettings = can('settings.update');
  const canMaintain = can('special.system_maintenance');
  let settings = store.settings || {};
  let savedBackups = [];
  let backupScheduleText = '';

  try {
    const [sResp, bResp] = await Promise.all([
      apiFetch('/api/settings', { signal }),
      canMaintain ? apiFetch('/api/settings/backups', { signal }).catch(() => null) : Promise.resolve(null),
    ]);
    if (isViewRenderStale(renderId)) return;
    settings = sResp.settings || {};
    store.settings = settings;
    if (bResp) {
      savedBackups = bResp.backups || [];
      backupScheduleText = bResp.schedule || '';
    }
  } catch (err) {
    if (isAbortError(err) || isViewRenderStale(renderId)) return;
    showToast(err.message, 'error');
  }

  if (isViewRenderStale(renderId)) return;

  const formatKb = (bytes) => `${(Number(bytes || 0) / 1024).toFixed(1)} KB`;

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
            <div><label class="block font-bold mb-1">Nama Outlet / Kafe</label><input name="cafe_name" value="${escapeHtml(settings.cafe_name || 'KLASSIEK')}" ${canUpdateSettings ? '' : 'disabled'} class="w-full px-3 py-2 rounded-xl bg-[#FAF6F0] border border-[#E5DACB] disabled:opacity-60" /></div>
            <div><label class="block font-bold mb-1">Sub-Judul Struk</label><input name="cafe_subtitle" value="${escapeHtml(settings.cafe_subtitle || '')}" ${canUpdateSettings ? '' : 'disabled'} class="w-full px-3 py-2 rounded-xl bg-[#FAF6F0] border border-[#E5DACB] disabled:opacity-60" /></div>
          </div>
          <div class="grid grid-cols-2 gap-3">
            <div><label class="block font-bold mb-1">Nomor Telepon</label><input name="cafe_phone" value="${escapeHtml(settings.cafe_phone || '')}" ${canUpdateSettings ? '' : 'disabled'} class="w-full px-3 py-2 rounded-xl bg-[#FAF6F0] border border-[#E5DACB] disabled:opacity-60" /></div>
            <div><label class="block font-bold mb-1">Mode Printer Default</label>
              <select name="printer_mode" ${canUpdateSettings ? '' : 'disabled'} class="w-full px-3 py-2 rounded-xl bg-[#FAF6F0] border border-[#E5DACB] disabled:opacity-60">
                <option value="bluetooth_escpos" ${settings.printer_mode === 'bluetooth_escpos' ? 'selected' : ''}>Direct ESC/POS (Bluetooth 58mm)</option>
                <option value="browser_print" ${settings.printer_mode === 'browser_print' ? 'selected' : ''}>Browser Print CSS (58mm)</option>
              </select>
            </div>
          </div>
          <div><label class="block font-bold mb-1">Alamat Kafe</label><input name="cafe_address" value="${escapeHtml(settings.cafe_address || '')}" ${canUpdateSettings ? '' : 'disabled'} class="w-full px-3 py-2 rounded-xl bg-[#FAF6F0] border border-[#E5DACB] disabled:opacity-60" /></div>
          <div><label class="block font-bold mb-1">Pesan Footer Struk</label><input name="receipt_footer" value="${escapeHtml(settings.receipt_footer || '')}" ${canUpdateSettings ? '' : 'disabled'} class="w-full px-3 py-2 rounded-xl bg-[#FAF6F0] border border-[#E5DACB] disabled:opacity-60" /></div>
          <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div><label class="block font-bold mb-1">Username WiFi (SSID)</label><input name="wifi_username" maxlength="100" value="${escapeHtml(settings.wifi_username || '')}" placeholder="Contoh: Klassiek_FreeWiFi" ${canUpdateSettings ? '' : 'disabled'} class="w-full px-3 py-2 rounded-xl bg-[#FAF6F0] border border-[#E5DACB] disabled:opacity-60" /></div>
            <div><label class="block font-bold mb-1">Password WiFi</label><input name="wifi_password" maxlength="100" value="${escapeHtml(settings.wifi_password || '')}" placeholder="Kosongkan jika tanpa password" ${canUpdateSettings ? '' : 'disabled'} class="w-full px-3 py-2 rounded-xl bg-[#FAF6F0] border border-[#E5DACB] disabled:opacity-60" /></div>
          </div>

          <div class="p-3.5 rounded-xl bg-[#F3ECE1] border border-[#E5DACB] grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            <div>
              <label class="block font-bold mb-1">Modal Tetap Laci (Rp)</label>
              <input name="default_drawer_float" type="text" inputmode="decimal" data-an="currency" value="${escapeHtml(settings.default_drawer_float || '300000')}" ${canUpdateSettings ? '' : 'disabled'} class="w-full px-3 py-2 rounded-xl bg-white border border-[#E5DACB] font-finance font-bold disabled:opacity-60" />
            </div>
            <div>
              <label class="block font-bold mb-1">Tarif Pajak PB1 (%)</label>
              <input name="pb1_rate" type="text" inputmode="decimal" data-an="decimal" data-an-max="50" value="${escapeHtml(settings.pb1_rate || '10')}" ${canUpdateSettings ? '' : 'disabled'} class="w-full px-3 py-2 rounded-xl bg-white border border-[#E5DACB] font-finance font-bold disabled:opacity-60" />
            </div>
            <div>
              <label class="block font-bold mb-1">Default Buffer HPP (%)</label>
              <input name="default_hpp_buffer_pct" type="text" inputmode="decimal" data-an="decimal" data-an-max="100" value="${escapeHtml(settings.default_hpp_buffer_pct ?? '0')}" ${canUpdateSettings ? '' : 'disabled'} class="w-full px-3 py-2 rounded-xl bg-white border border-[#E5DACB] font-finance font-bold disabled:opacity-60" />
              <p class="text-[10px] text-[#6E5849] mt-0.5">Pengaman fluktuasi harga (acuan jual).</p>
            </div>
            <div class="flex flex-col justify-center gap-2 pt-2">
              <label class="inline-flex items-center gap-2 font-semibold"><input name="pb1_enabled" type="checkbox" ${settings.pb1_enabled === '1' ? 'checked' : ''} ${canUpdateSettings ? '' : 'disabled'} class="accent-[#B87A3D]" /> Aktifkan PB1</label>
              <label class="inline-flex items-center gap-2 font-semibold"><input name="auto_print" type="checkbox" ${settings.auto_print === '1' ? 'checked' : ''} ${canUpdateSettings ? '' : 'disabled'} class="accent-[#B87A3D]" /> Auto-Print</label>
            </div>
          </div>

          ${
            canUpdateSettings
              ? `<button type="submit" class="px-5 py-2.5 rounded-xl bg-[#3E2415] hover:bg-[#2A170D] text-white font-semibold">Simpan Pengaturan</button>`
              : `<p class="text-[11px] text-[#6E5849] italic">Mode lihat saja (tidak memiliki akses ubah pengaturan).</p>`
          }
        </form>
      </div>

      <!-- Sinkronisasi PWA & Pemeliharaan Sistem -->
      <div class="lg:col-span-5 bg-white rounded-2xl border border-[#E5DACB] shadow-card p-5 space-y-4 text-xs">
        <div class="space-y-2">
          <h2 class="font-bold text-sm text-[#3E2415]">Sinkronisasi PWA & Pemeliharaan Sistem</h2>
          <p class="text-[#6E5849]">Antrean Offline: <strong class="font-finance text-[#3E2415]">${store.outboxCount} item</strong> · Sinkron terakhir: ${store.lastSyncedAt ? formatDateTime(store.lastSyncedAt) : '-'}</p>
          <div class="flex flex-wrap gap-2 pt-1">
            <button id="setForceSyncBtn" class="px-3.5 py-2 rounded-xl bg-[#3E2415] hover:bg-[#2A170D] text-white font-semibold">Sinkronisasi Sekarang</button>
            ${
              canMaintain
                ? `<button id="setBackupBtn" class="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-[#E5DACB] hover:bg-[#F3ECE1] font-semibold">
                     <i data-lucide="download" class="w-3.5 h-3.5"></i> Backup JSON
                   </button>
                   <label class="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-[#B87A3D]/40 bg-[#FEF3C7]/60 hover:bg-[#FEF3C7] text-[#3E2415] font-semibold cursor-pointer">
                     <i data-lucide="upload" class="w-3.5 h-3.5 text-[#B87A3D]"></i> Restore JSON
                     <input id="setRestoreFileInput" type="file" accept=".json,application/json" class="hidden" />
                   </label>
                   <button id="setResetBtn" class="px-3.5 py-2 rounded-xl bg-[#FEE2E2] hover:bg-[#B91C1C] hover:text-white text-[#B91C1C] font-semibold transition-colors">Reset Data Default</button>`
                : ''
            }
          </div>
        </div>

        ${
          canMaintain
            ? `<div class="pt-3 border-t border-[#E5DACB] space-y-2.5">
                 <div class="flex items-center justify-between gap-2">
                   <div>
                     <h3 class="font-bold text-[#3E2415]">Snapshot Backup Server</h3>
                     <p class="text-[10.5px] text-[#6E5849]">${escapeHtml(backupScheduleText || 'Otomatis setiap hari pukul 02:00 (retensi 14 hari)')}</p>
                   </div>
                   <button id="setRunSnapshotBtn" class="px-3 py-1.5 rounded-lg bg-[#F3ECE1] hover:bg-[#E5DACB] text-[#3E2415] font-semibold shrink-0">Simpan Snapshot</button>
                 </div>
                 ${
                   savedBackups.length
                     ? `<ul class="divide-y divide-[#E5DACB]/60 rounded-xl border border-[#E5DACB] overflow-hidden max-h-48 overflow-y-auto">
                          ${savedBackups
                            .map(
                              (b) => `
                              <li class="px-3 py-2 flex items-center justify-between gap-2 bg-[#FAF6F0]/50 hover:bg-[#FAF6F0]">
                                <div class="min-w-0">
                                  <p class="font-finance font-semibold text-[11px] text-[#3E2415] truncate">${escapeHtml(b.filename)}</p>
                                  <p class="text-[10px] text-[#6E5849]">${escapeHtml(formatDateTime(b.created_at))} · ${formatKb(b.size_bytes)}</p>
                                </div>
                                <button type="button" data-dl-backup="${escapeHtml(b.filename)}" class="set-dl-backup-btn px-2 py-1 rounded-md border border-[#E5DACB] bg-white hover:bg-[#F3ECE1] text-[10.5px] font-semibold shrink-0">Unduh</button>
                              </li>`
                            )
                            .join('')}
                        </ul>`
                     : `<p class="text-[11px] text-[#6E5849] italic py-2 px-3 rounded-xl bg-[#FAF6F0] border border-[#E5DACB]">Belum ada snapshot backup tersimpan di server.</p>`
                 }
               </div>`
            : ''
        }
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
            wifi_username: f.wifi_username.value.trim(),
            wifi_password: f.wifi_password.value.trim(),
            printer_mode: f.printer_mode.value,
            default_drawer_float: getNumericValue(f.default_drawer_float, 0),
            pb1_rate: getNumericValue(f.pb1_rate, 0),
            default_hpp_buffer_pct: getNumericValue(f.default_hpp_buffer_pct, 0),
            pb1_enabled: f.pb1_enabled.checked,
            auto_print: f.auto_print.checked,
          }),
        });
        store.settings = resp.settings;
        await idbSet('settings', resp.settings).catch(() => {});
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
      showToast('Backup JSON lengkap berhasil diunduh.', 'success');
    } catch (err) {
      showToast(err.message, 'error');
    }
  });

  document.getElementById('setRunSnapshotBtn')?.addEventListener('click', async () => {
    try {
      const resp = await apiFetch('/api/settings/backups/run', { method: 'POST' });
      showToast(resp.message, 'success');
      renderSettingsView(container);
    } catch (err) {
      showToast(err.message, 'error');
    }
  });

  container.querySelectorAll('.set-dl-backup-btn').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const filename = btn.dataset.dlBackup;
      try {
        const data = await apiFetch(`/api/settings/backups/${encodeURIComponent(filename)}`);
        const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = filename;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        URL.revokeObjectURL(url);
        showToast(`Backup ${filename} diunduh.`, 'success');
      } catch (err) {
        showToast(err.message, 'error');
      }
    });
  });

  document.getElementById('setRestoreFileInput')?.addEventListener('change', (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    openConfirmDeleteModal({
      title: 'Restore Backup JSON',
      message: `Seluruh data saat ini akan DIGANTI dengan isi file "${file.name}". Pastikan Anda sudah mengunduh backup terbaru sebelum melanjutkan.`,
      confirmLabel: 'Ya, Restore Sekarang',
      onConfirm: async () => {
        const fd = new FormData();
        fd.append('file', file);
        const resp = await apiFetch('/api/settings/restore', { method: 'POST', body: fd });
        await outboxClear();
        const boot = await apiFetch('/api/bootstrap');
        await applyBootstrapPayload(boot);
        renderSidebar();
        showToast(`${resp.message} (${resp.total_rows} baris dipulihkan).`, 'success');
        renderSettingsView(container);
      },
    });
  });

  document.getElementById('setResetBtn')?.addEventListener('click', () => {
    openModal(`
      <div class="px-6 py-4 bg-[#FEE2E2] border-b border-[#B91C1C]/20 flex justify-between items-center">
        <h3 class="font-bold text-base text-[#B91C1C]">Konfirmasi Reset Data Default</h3>
        <button onclick="window.KlassiekApp.closeModal()" class="p-1.5 rounded-xl text-[#B91C1C]"><i data-lucide="x" class="w-4 h-4"></i></button>
      </div>
      <form id="setResetConfirmForm" class="p-6 space-y-4 text-xs">
        <p class="text-[#3E2415] leading-relaxed">
          Seluruh data transaksi (penjualan, pembelian, kas/bank, mutasi gudang) akan di-reset ke kondisi awal seeder. Akun pengguna &amp; kata sandi tetap dipertahankan.
        </p>
        <div>
          <label class="block font-bold text-[#3E2415] mb-1">Masukkan Kata Sandi Superadmin Anda *</label>
          <input name="current_password" type="password" required autocomplete="current-password" class="w-full px-3.5 py-2 rounded-xl bg-[#FAF6F0] border border-[#E5DACB] outline-none" />
        </div>
        <div class="flex justify-end gap-2">
          <button type="button" onclick="window.KlassiekApp.closeModal()" class="px-4 py-2 rounded-xl border border-[#E5DACB] font-semibold">Batal</button>
          <button type="submit" class="px-4 py-2 rounded-xl bg-[#B91C1C] text-white font-semibold">Ya, Reset Data</button>
        </div>
      </form>
    `);
    document.getElementById('setResetConfirmForm')?.addEventListener('submit', async (ev) => {
      ev.preventDefault();
      const f = ev.target;
      await withSubmitGuard(f, async () => {
        try {
          const resp = await apiFetch('/api/settings/reset', {
            method: 'POST',
            body: JSON.stringify({ current_password: f.current_password.value }),
          });
          await outboxClear();
          const boot = await apiFetch('/api/bootstrap');
          await applyBootstrapPayload(boot);
          closeModal();
          showToast(resp.message, 'success');
          renderSettingsView(container);
        } catch (err) {
          showToast(err.message || 'Gagal mereset sistem.', 'error');
        }
      }, { loadingText: 'Mereset...' });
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

const logFilter = {
  page: 1,
  perPage: 25,
  search: '',
  userId: 'all',
  action: 'all',
  startDate: '',
  endDate: '',
};

export async function renderActivityLogView(container) {
  const { renderId, signal } = getViewRenderState();
  let logs = [];
  let pagination = { current_page: 1, last_page: 1, per_page: logFilter.perPage, total: 0, from: 0, to: 0 };
  let filterUsers = [];
  let filterActions = [];

  try {
    const qs = new URLSearchParams({
      page: String(logFilter.page),
      per_page: String(logFilter.perPage),
      user_id: logFilter.userId,
      action: logFilter.action,
      start_date: logFilter.startDate,
      end_date: logFilter.endDate,
      search: logFilter.search,
    }).toString();
    const resp = await apiFetch(`/api/activity-logs?${qs}`, { signal });
    if (isViewRenderStale(renderId)) return;
    logs = resp.logs || [];
    pagination = resp.pagination || pagination;
    filterUsers = resp.filters?.users || [];
    filterActions = resp.filters?.actions || [];
  } catch (err) {
    if (isAbortError(err) || isViewRenderStale(renderId)) return;
    showToast(err.message, 'error');
  }

  if (isViewRenderStale(renderId)) return;

  cleanupContainerUI(container);
  container.innerHTML = `
    <section class="animate-fade-up">
      <h1 class="font-brand font-bold text-2xl text-[#3E2415]">Log Audit Aktivitas Sensitif</h1>
      <p class="text-xs text-[#6E5849]">Jejak perubahan Harga Jual, Harga HPP, hak akses pengguna, pengesahan Stok Opname, Void, dan Backup/Restore.</p>
    </section>

    <section class="bg-white rounded-2xl border border-[#E5DACB] shadow-card p-4 animate-fade-up">
      <form id="activityLogFilterForm" class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-2.5 text-xs">
        <input name="search" type="text" placeholder="Cari pelaku, aksi, data..." value="${escapeHtml(logFilter.search)}" class="lg:col-span-2 px-3 py-2 rounded-xl bg-[#FAF6F0] border border-[#E5DACB] outline-none focus:border-[#B87A3D]" />
        <select name="user_id" data-s2-skip class="px-3 py-2 rounded-xl bg-[#FAF6F0] border border-[#E5DACB] outline-none focus:border-[#B87A3D]">
          <option value="all">Semua Pelaku</option>
          ${filterUsers.map((u) => `<option value="${u.id}" ${String(logFilter.userId) === String(u.id) ? 'selected' : ''}>${escapeHtml(u.name)} (${escapeHtml(u.role)})</option>`).join('')}
        </select>
        <select name="action" data-s2-skip class="px-3 py-2 rounded-xl bg-[#FAF6F0] border border-[#E5DACB] outline-none focus:border-[#B87A3D]">
          <option value="all">Semua Aksi</option>
          ${filterActions.map((a) => `<option value="${escapeHtml(a)}" ${logFilter.action === a ? 'selected' : ''}>${escapeHtml(a)}</option>`).join('')}
        </select>
        <input name="start_date" type="date" value="${escapeHtml(logFilter.startDate)}" title="Tanggal mulai" class="px-2.5 py-2 rounded-xl bg-[#FAF6F0] border border-[#E5DACB] outline-none focus:border-[#B87A3D]" />
        <div class="flex gap-1.5">
          <input name="end_date" type="date" value="${escapeHtml(logFilter.endDate)}" title="Tanggal selesai" class="min-w-0 flex-1 px-2.5 py-2 rounded-xl bg-[#FAF6F0] border border-[#E5DACB] outline-none focus:border-[#B87A3D]" />
          <button type="submit" class="px-3 py-2 rounded-xl bg-[#3E2415] hover:bg-[#2A170D] text-white font-semibold shrink-0">Filter</button>
          <button id="logResetFilterBtn" type="button" title="Reset Filter" class="px-2.5 py-2 rounded-xl border border-[#E5DACB] hover:bg-[#F3ECE1] text-[#6E5849] shrink-0">
            <i data-lucide="rotate-ccw" class="w-3.5 h-3.5"></i>
          </button>
        </div>
      </form>
    </section>

    <section class="bg-white rounded-2xl border border-[#E5DACB] shadow-card overflow-hidden animate-fade-up">
      <div class="overflow-x-auto">
        <table data-dt-skip class="w-full text-left border-collapse min-w-[780px] text-xs">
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
                ? `<tr><td colspan="6" class="py-10 text-center text-[#6E5849]">Tidak ada log aktivitas yang cocok dengan filter.</td></tr>`
                : logs
                    .map(
                      (l) => `
                      <tr class="hover:bg-[#FAF6F0]/70">
                        <td class="py-3 pl-5 pr-3 text-[#6E5849] whitespace-nowrap">${escapeHtml(formatDateTime(l.created_at))}</td>
                        <td class="py-3 px-3 font-bold text-[#3E2415]">${escapeHtml(l.user_name)} <span class="text-[10px] text-[#B87A3D] uppercase">(${escapeHtml(l.user_role || '-')})</span></td>
                        <td class="py-3 px-3"><span class="px-2 py-0.5 rounded bg-[#F3ECE1] font-finance font-bold">${escapeHtml(l.action)}</span></td>
                        <td class="py-3 px-3 text-[#6E5849]">${escapeHtml(l.subject_type)} #${l.subject_id ?? '-'}</td>
                        <td class="py-3 px-3 font-finance text-[11px] text-[#6E5849] max-w-[220px] truncate" title="${l.old_values ? escapeHtml(JSON.stringify(l.old_values)) : ''}">${l.old_values ? escapeHtml(JSON.stringify(l.old_values)) : '-'}</td>
                        <td class="py-3 pl-3 pr-5 font-finance text-[11px] text-[#3E2415] max-w-[260px] truncate" title="${l.new_values ? escapeHtml(JSON.stringify(l.new_values)) : ''}">${l.new_values ? escapeHtml(JSON.stringify(l.new_values)) : '-'}</td>
                      </tr>`
                    )
                    .join('')
            }
          </tbody>
        </table>
      </div>
      <div class="px-5 py-3 bg-[#FAF6F0] border-t border-[#E5DACB] flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs text-[#6E5849]">
        <span>Menampilkan <strong class="text-[#3E2415] font-finance">${pagination.from}–${pagination.to}</strong> dari <strong class="text-[#3E2415] font-finance">${pagination.total}</strong> log</span>
        <div class="flex items-center gap-2">
          <button id="logPrevPageBtn" type="button" ${pagination.current_page <= 1 ? 'disabled' : ''} class="px-3 py-1.5 rounded-lg border border-[#E5DACB] bg-white hover:bg-[#F3ECE1] disabled:opacity-40 font-semibold text-[#3E2415]">Sebelumnya</button>
          <span class="font-finance font-bold text-[#3E2415]">Hal ${pagination.current_page} / ${pagination.last_page}</span>
          <button id="logNextPageBtn" type="button" ${pagination.current_page >= pagination.last_page ? 'disabled' : ''} class="px-3 py-1.5 rounded-lg border border-[#E5DACB] bg-white hover:bg-[#F3ECE1] disabled:opacity-40 font-semibold text-[#3E2415]">Berikutnya</button>
        </div>
      </div>
    </section>
  `;

  refreshIcons();

  document.getElementById('activityLogFilterForm')?.addEventListener('submit', (e) => {
    e.preventDefault();
    const f = e.target;
    logFilter.search = f.search.value.trim();
    logFilter.userId = f.user_id.value;
    logFilter.action = f.action.value;
    logFilter.startDate = f.start_date.value;
    logFilter.endDate = f.end_date.value;
    logFilter.page = 1;
    renderActivityLogView(container);
  });

  document.getElementById('logResetFilterBtn')?.addEventListener('click', () => {
    logFilter.search = '';
    logFilter.userId = 'all';
    logFilter.action = 'all';
    logFilter.startDate = '';
    logFilter.endDate = '';
    logFilter.page = 1;
    renderActivityLogView(container);
  });

  document.getElementById('logPrevPageBtn')?.addEventListener('click', () => {
    if (logFilter.page > 1) {
      logFilter.page--;
      renderActivityLogView(container);
    }
  });

  document.getElementById('logNextPageBtn')?.addEventListener('click', () => {
    if (logFilter.page < pagination.last_page) {
      logFilter.page++;
      renderActivityLogView(container);
    }
  });
}

function openUserPermissionsModal(user, meta, isSuper, onDone) {
  const groups = meta?.groups || [];
  const specials = meta?.special || [];
  const presets = meta?.presets || {};
  const availableRoles = (meta?.roles || []).filter((r) => isSuper || r !== 'superadmin');
  const actorPermSet = new Set(isSuper ? [] : (store.user?.permissions || []));

  const selectedSet = new Set(Array.isArray(user.permissions) ? user.permissions : []);

  const canToggle = (key) => isSuper || actorPermSet.has(key);

  const detectMatchingRole = () => {
    for (const role of availableRoles) {
      const preset = (presets[role] || []).filter((k) => canToggle(k));
      const currentFiltered = Array.from(selectedSet).filter((k) => canToggle(k));
      if (preset.length === currentFiltered.length && preset.every((k) => selectedSet.has(k))) {
        return role;
      }
    }
    return null;
  };

  const CRUD_COLS = [
    { key: 'create', label: 'Create' },
    { key: 'read', label: 'Read' },
    { key: 'update', label: 'Update' },
    { key: 'delete', label: 'Delete' },
  ];

  const roleLabels = {
    superadmin: 'Superadmin',
    owner: 'Owner',
    spv: 'SPV',
    kasir: 'Kasir',
  };

  const matchedInit = detectMatchingRole();

  openModal(
    `
    <div class="px-6 py-4 bg-[#3E2415] text-[#FAF6F0] flex items-center justify-between gap-3 shrink-0">
      <div class="min-w-0">
        <div class="flex items-center gap-2 flex-wrap">
          <i data-lucide="key-round" class="w-4 h-4 text-[#B87A3D] shrink-0"></i>
          <h3 class="font-bold text-base truncate">Atur Akses Modul — ${escapeHtml(user.name)}</h3>
          <span class="px-2 py-0.5 rounded-md bg-white/15 text-[#FAF6F0] text-[10px] font-bold uppercase">${escapeHtml(user.role)}</span>
        </div>
        <p class="text-[11px] text-[#E5DACB]/80 mt-0.5">Gunakan pintasan checklist role di bawah untuk mengisi cepat, lalu sesuaikan akses CRUD per modul secara manual.</p>
      </div>
      <button type="button" onclick="window.KlassiekApp.closeModal()" class="p-1.5 rounded-xl text-[#E5DACB] hover:bg-white/10 shrink-0"><i data-lucide="x" class="w-4 h-4"></i></button>
    </div>

    <form id="userPermissionsForm" class="flex flex-col flex-1 min-h-0">
      <div class="p-5 overflow-y-auto space-y-5 text-xs flex-1">
        <!-- Pintasan Checklist Role (Single Select) -->
        <div class="p-3.5 rounded-xl bg-[#FAF6F0] border border-[#E5DACB] space-y-2.5">
          <div class="flex items-center justify-between gap-2 flex-wrap">
            <div>
              <p class="font-bold text-[#3E2415]">Pintasan Cepat Role</p>
              <p class="text-[11px] text-[#6E5849]">Centang salah satu role untuk mengisi matriks otomatis sesuai standar role tersebut.</p>
            </div>
            <div class="flex items-center gap-2">
              <span id="permModeBadge" class="px-2 py-0.5 rounded-lg text-[10.5px] font-bold ${
                matchedInit ? 'bg-[#DCFCE7] text-[#15803D]' : 'bg-[#EEF2FF] text-[#4338CA] border border-[#C7D2FE]'
              }">${matchedInit ? `Preset: ${matchedInit.toUpperCase()}` : 'Custom'}</span>
              <span id="permCountBadge" class="px-2 py-0.5 rounded-lg bg-[#F3ECE1] text-[#3E2415] font-finance font-bold text-[10.5px]">${selectedSet.size} akses</span>
            </div>
          </div>
          <div class="flex flex-wrap gap-2">
            ${availableRoles
              .map(
                (r) => `
                <label class="perm-role-chip inline-flex items-center gap-2 px-3 py-2 rounded-xl border cursor-pointer transition-colors ${
                  matchedInit === r
                    ? 'bg-[#3E2415] border-[#3E2415] text-white'
                    : 'bg-white border-[#E5DACB] text-[#3E2415] hover:bg-[#F3ECE1]'
                }">
                  <input type="checkbox" data-role-shortcut="${r}" ${matchedInit === r ? 'checked' : ''} class="perm-role-checkbox accent-[#B87A3D] w-3.5 h-3.5 rounded" />
                  <span class="font-bold text-[11.5px] uppercase tracking-wide">${escapeHtml(roleLabels[r] || r)}</span>
                </label>`
              )
              .join('')}
          </div>
        </div>

        <!-- Matriks Akses Modul CRUD -->
        <div class="space-y-3">
          <div class="flex items-center justify-between">
            <h4 class="font-bold text-sm text-[#3E2415]">Matriks Akses Modul (CRUD)</h4>
            <div class="flex items-center gap-2">
              <button type="button" id="permCheckAllBtn" class="px-2.5 py-1 rounded-lg bg-[#F3ECE1] hover:bg-[#E5DACB] text-[#3E2415] text-[11px] font-semibold">Pilih Semua</button>
              <button type="button" id="permClearAllBtn" class="px-2.5 py-1 rounded-lg border border-[#E5DACB] hover:bg-[#FAF6F0] text-[#6E5849] text-[11px] font-semibold">Kosongkan</button>
            </div>
          </div>

          <div class="space-y-3">
            ${groups
              .map(
                (group) => `
                <div class="rounded-xl border border-[#E5DACB] overflow-hidden" data-perm-group="${escapeHtml(group.key)}">
                  <div class="px-3.5 py-2 bg-[#F3ECE1] border-b border-[#E5DACB] flex items-center justify-between">
                    <span class="font-bold text-[11px] uppercase tracking-wider text-[#6E5849]">${escapeHtml(group.title)}</span>
                    <div class="flex items-center gap-2">
                      <button type="button" data-group-toggle="all" data-group-key="${escapeHtml(group.key)}" class="text-[10.5px] font-semibold text-[#B87A3D] hover:text-[#3E2415]">Semua</button>
                      <span class="text-[#E5DACB]">|</span>
                      <button type="button" data-group-toggle="none" data-group-key="${escapeHtml(group.key)}" class="text-[10.5px] font-semibold text-[#6E5849] hover:text-[#3E2415]">Hapus</button>
                    </div>
                  </div>
                  <div class="overflow-x-auto">
                    <table data-dt-skip class="w-full text-left border-collapse">
                      <thead>
                        <tr class="border-b border-[#E5DACB]/60 text-[10.5px] font-bold text-[#6E5849] bg-[#FAF6F0]/60">
                          <th class="py-2 pl-3.5 pr-2">Sub-Modul</th>
                          ${CRUD_COLS.map((c) => `<th class="py-2 px-2 text-center w-[78px]">${c.label}</th>`).join('')}
                        </tr>
                      </thead>
                      <tbody class="divide-y divide-[#E5DACB]/50">
                        ${(group.modules || [])
                          .map(
                            (mod) => `
                            <tr class="hover:bg-[#FAF6F0]/70" data-perm-module="${escapeHtml(mod.key)}">
                              <td class="py-2 pl-3.5 pr-2 font-semibold text-[#3E2415]">${escapeHtml(mod.label)}</td>
                              ${CRUD_COLS.map((col) => {
                                const supported = (mod.actions || []).includes(col.key);
                                if (!supported) {
                                  return `<td class="py-2 px-2 text-center text-[#C4B5A5]">—</td>`;
                                }
                                const permKey = `${mod.key}.${col.key}`;
                                const allowed = canToggle(permKey);
                                const checked = selectedSet.has(permKey);
                                const customLabel = mod.action_labels?.[col.key] || '';
                                return `
                                  <td class="py-2 px-2 text-center">
                                    <label class="inline-flex items-center justify-center gap-1 ${allowed ? 'cursor-pointer' : 'cursor-not-allowed opacity-40'}" title="${escapeHtml(allowed ? permKey : 'Anda tidak memiliki akses ini')}">
                                      <input
                                        type="checkbox"
                                        data-perm-key="${escapeHtml(permKey)}"
                                        data-module-key="${escapeHtml(mod.key)}"
                                        data-action-key="${col.key}"
                                        data-group-key="${escapeHtml(group.key)}"
                                        ${checked ? 'checked' : ''}
                                        ${allowed ? '' : 'disabled'}
                                        class="perm-item-checkbox accent-[#B87A3D] w-4 h-4 rounded"
                                      />
                                      ${customLabel ? `<span class="text-[10px] font-semibold text-[#6E5849]">${escapeHtml(customLabel)}</span>` : ''}
                                    </label>
                                  </td>`;
                              }).join('')}
                            </tr>`
                          )
                          .join('')}
                      </tbody>
                    </table>
                  </div>
                </div>`
              )
              .join('')}
          </div>
        </div>

        <!-- Akses Khusus -->
        <div class="space-y-2.5">
          <h4 class="font-bold text-sm text-[#3E2415]">Akses Khusus</h4>
          <div class="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            ${specials
              .map((sp) => {
                const allowed = canToggle(sp.key);
                const checked = selectedSet.has(sp.key);
                return `
                  <label class="flex items-start gap-2.5 p-3 rounded-xl border transition-colors ${
                    allowed
                      ? 'bg-[#FAF6F0]/70 border-[#E5DACB] hover:bg-[#F3ECE1]/60 cursor-pointer'
                      : 'bg-[#F3ECE1]/40 border-[#E5DACB]/60 opacity-50 cursor-not-allowed'
                  }" title="${escapeHtml(allowed ? sp.key : 'Anda tidak memiliki akses ini')}">
                    <input
                      type="checkbox"
                      data-perm-key="${escapeHtml(sp.key)}"
                      data-is-special="1"
                      ${checked ? 'checked' : ''}
                      ${allowed ? '' : 'disabled'}
                      class="perm-item-checkbox accent-[#B87A3D] w-4 h-4 mt-0.5 shrink-0 rounded"
                    />
                    <div class="min-w-0">
                      <p class="font-bold text-[#3E2415] leading-snug">${escapeHtml(sp.label)}</p>
                      <p class="text-[10.5px] text-[#6E5849] leading-snug mt-0.5">${escapeHtml(sp.description || '')}</p>
                    </div>
                  </label>`;
              })
              .join('')}
          </div>
        </div>
      </div>

      <div class="px-6 py-3.5 bg-white border-t border-[#E5DACB] flex items-center justify-between gap-3 shrink-0">
        <p class="text-[11px] text-[#6E5849]">Perubahan C/U/D otomatis menyertakan akses <strong>Read</strong>.</p>
        <div class="flex items-center gap-2">
          <button type="button" onclick="window.KlassiekApp.closeModal()" class="px-4 py-2 rounded-xl border border-[#E5DACB] text-xs font-semibold text-[#6E5849] hover:bg-[#FAF6F0]">Batal</button>
          <button type="submit" class="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#3E2415] hover:bg-[#2A170D] text-white text-xs font-semibold">
            <i data-lucide="check" class="w-3.5 h-3.5 text-[#B87A3D]"></i> Simpan Akses
          </button>
        </div>
      </div>
    </form>
  `,
    'max-w-4xl'
  );

  const form = document.getElementById('userPermissionsForm');
  if (!form) return;

  const itemCheckboxes = () => Array.from(form.querySelectorAll('.perm-item-checkbox'));
  const roleCheckboxes = () => Array.from(form.querySelectorAll('.perm-role-checkbox'));

  const syncRoleIndicators = () => {
    const matched = detectMatchingRole();
    roleCheckboxes().forEach((cb) => {
      const active = cb.dataset.roleShortcut === matched;
      cb.checked = active;
      const chip = cb.closest('.perm-role-chip');
      if (chip) {
        chip.className = `perm-role-chip inline-flex items-center gap-2 px-3 py-2 rounded-xl border cursor-pointer transition-colors ${
          active
            ? 'bg-[#3E2415] border-[#3E2415] text-white'
            : 'bg-white border-[#E5DACB] text-[#3E2415] hover:bg-[#F3ECE1]'
        }`;
      }
    });

    const modeBadge = document.getElementById('permModeBadge');
    if (modeBadge) {
      modeBadge.textContent = matched ? `Preset: ${matched.toUpperCase()}` : 'Custom';
      modeBadge.className = `px-2 py-0.5 rounded-lg text-[10.5px] font-bold ${
        matched ? 'bg-[#DCFCE7] text-[#15803D]' : 'bg-[#EEF2FF] text-[#4338CA] border border-[#C7D2FE]'
      }`;
    }

    const countBadge = document.getElementById('permCountBadge');
    if (countBadge) {
      countBadge.textContent = `${selectedSet.size} akses`;
    }
  };

  const applySetToDom = () => {
    itemCheckboxes().forEach((cb) => {
      if (!cb.disabled) {
        cb.checked = selectedSet.has(cb.dataset.permKey);
      }
    });
    syncRoleIndicators();
  };

  // Single-select role shortcut checklist
  roleCheckboxes().forEach((cb) => {
    cb.addEventListener('change', () => {
      if (!cb.checked) {
        // Keep current matrix as-is when unchecking shortcut
        syncRoleIndicators();
        return;
      }
      const role = cb.dataset.roleShortcut;
      const preset = presets[role] || [];
      selectedSet.clear();
      preset.forEach((key) => {
        if (canToggle(key)) selectedSet.add(key);
      });
      applySetToDom();
    });
  });

  // Individual module/special checkbox with Read auto-sync
  form.addEventListener('change', (e) => {
    const cb = e.target.closest('.perm-item-checkbox');
    if (!cb || cb.disabled) return;

    const key = cb.dataset.permKey;
    const modKey = cb.dataset.moduleKey;
    const actKey = cb.dataset.actionKey;

    if (cb.checked) {
      selectedSet.add(key);
      if (modKey && actKey && actKey !== 'read') {
        const readKey = `${modKey}.read`;
        const readCb = form.querySelector(`.perm-item-checkbox[data-perm-key="${readKey}"]`);
        if (readCb && !readCb.disabled) {
          selectedSet.add(readKey);
          readCb.checked = true;
        }
      }
    } else {
      selectedSet.delete(key);
      if (modKey && actKey === 'read') {
        form.querySelectorAll(`.perm-item-checkbox[data-module-key="${modKey}"]`).forEach((sib) => {
          if (!sib.disabled) {
            selectedSet.delete(sib.dataset.permKey);
            sib.checked = false;
          }
        });
      }
    }

    syncRoleIndicators();
  });

  // Check/clear all buttons
  document.getElementById('permCheckAllBtn')?.addEventListener('click', () => {
    itemCheckboxes().forEach((cb) => {
      if (!cb.disabled) selectedSet.add(cb.dataset.permKey);
    });
    applySetToDom();
  });

  document.getElementById('permClearAllBtn')?.addEventListener('click', () => {
    itemCheckboxes().forEach((cb) => {
      if (!cb.disabled) selectedSet.delete(cb.dataset.permKey);
    });
    applySetToDom();
  });

  // Per-group toggle buttons
  form.querySelectorAll('[data-group-toggle]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const groupKey = btn.dataset.groupKey;
      const mode = btn.dataset.groupToggle;
      form.querySelectorAll(`.perm-item-checkbox[data-group-key="${groupKey}"]`).forEach((cb) => {
        if (cb.disabled) return;
        if (mode === 'all') selectedSet.add(cb.dataset.permKey);
        else selectedSet.delete(cb.dataset.permKey);
      });
      applySetToDom();
    });
  });

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    await withSubmitGuard(form, async () => {
      try {
        const resp = await apiFetch(`/api/settings/users/${user.id}/permissions`, {
          method: 'PUT',
          body: JSON.stringify({ permissions: Array.from(selectedSet) }),
        });

        if (String(user.id) === String(store.user?.id)) {
          const boot = await apiFetch('/api/bootstrap');
          await applyBootstrapPayload(boot);
          renderSidebar();
        }

        closeModal();
        showToast(resp.message, 'success');
        onDone();
      } catch (err) {
        showToast(err.message, 'error');
      }
    });
  });
}

