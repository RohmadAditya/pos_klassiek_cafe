# Checklist Operasional Awal (Go-Live) — Klassiek POS

> **Panduan praktis untuk Owner, Supervisor (SPV), dan Staf Kasir/Barista saat memulai penggunaan aplikasi Klassiek POS.**  
> Beri tanda centang (`[x]`) pada setiap item yang sudah selesai diverifikasi.

| Informasi | Keterangan |
| :--- | :--- |
| **Aplikasi** | Klassiek POS (*Kasir, Gudang & Keuangan Kafe*) |
| **Tanggal Go-Live** | `____ / ____ / 20____` |
| **PIC / Penanggung Jawab** | `______________________________` |
| **Referensi Lengkap** | `USER_MANUAL.md` |

---

## Tahap 1 — Keamanan Akun, Peran (RBAC), & Perangkat
**PIC: Owner / Superadmin**

- [ ] Ganti seluruh **kata sandi** dan **PIN Void** bawaan (*default*) sebelum aplikasi digunakan secara operasional.
- [ ] Buat akun pribadi terpisah di menu **Manajemen Pengguna** untuk setiap staf (**Owner**, **SPV**, **Kasir/Barista**) — **dilarang berbagi akun** agar jejak audit akurat.
- [ ] Atur **PIN Void (4–6 digit)** pada masing-masing akun **SPV / Owner / Superadmin** yang berwenang, dan pastikan PIN tidak dibagikan ke kasir.
- [ ] Sesuaikan hak akses khusus per staf bila diperlukan (seperti akses melihat HPP `special.see_hpp`, kelola resep `special.manage_recipes`, dan pengesahan opname `special.approve_opname`).
- [ ] Pastikan perangkat kasir terhubung internet pada saat **login pertama kali** agar katalog menu, gambar, dan pengaturan tersimpan di penyimpanan lokal (PWA).
- [ ] Pasang aplikasi sebagai **PWA** (*Install App / Tambahkan ke Layar Utama*) menggunakan **Google Chrome** atau **Microsoft Edge** jika memakai cetak langsung **Bluetooth ESC/POS 58mm** *(Safari/Firefox tetap bisa menggunakan mode **Browser Print 58mm**)*.
- [ ] Hubungkan **Printer Thermal Bluetooth 58mm** melalui ikon printer di *topbar*, lalu lakukan **Uji Cetak 58mm** hingga hasil teks rapi (lebar 32 karakter).

> **Catatan:** Hindari menekan *Refresh* tab browser terlalu sering saat printer Bluetooth tersambung karena browser dapat memutus sesi Bluetooth aktif.

---

## Tahap 2 — Pengaturan Profil Outlet, Struk & Parameter Keuangan
**PIC: Owner / Superadmin** · *Menu: **Pengaturan Sistem***

- [ ] Isi **Nama Outlet / Kafe**, **Sub-Judul Struk**, **Alamat**, **Nomor Telepon**, dan **Pesan Footer Struk**.
- [ ] Isi **Username WiFi (SSID)** & **Password WiFi** pelanggan (opsional — tampil di struk jika diisi).
- [ ] Tetapkan **Mode Printer Default** (*Direct ESC/POS Bluetooth 58mm* atau *Browser Print CSS 58mm*) dan opsi **Auto-Print**.
- [ ] Pastikan **Tarif Pajak PB1 (%)** dan centang **Aktifkan PB1** sudah sesuai kebijakan kafe *(PB1 dihitung otomatis oleh server)*.
- [ ] Tetapkan **Modal Tetap Laci (*Fixed Float*)** standar (bawaan Rp300.000).
- [ ] Tetapkan **Default Buffer HPP (%)** sebagai acuan persentase pengaman fluktuasi harga bahan.
- [ ] Klik **Simpan Pengaturan** dan cek hasil cetak struk percobaan.

---

## Tahap 3 — Input Data Master (Kerjakan Berurutan)
**PIC: Owner / SPV** · *Menu: **Data Master***

- [ ] **1. Master Kategori:** Buat seluruh kategori menu, atur warna label, dan urutan tampil di layar POS.
- [ ] **2. Master Supplier:** Input daftar pemasok bahan baku utama beserta kontaknya.
- [ ] **3. Master Metode Bayar:** Pastikan seluruh kanal pembayaran aktif (**Tunai**, **QRIS**, **Debit/EDC**, **Transfer Bank**) sudah terhubung ke rekening Kas/Bank tujuan yang benar.
- [ ] **4. Master Bahan Baku:**
  - [ ] Daftarkan seluruh bahan baku beserta **satuan stok** yang konsisten (`gram` atau `kg`, `ml` atau `liter`, `pcs`).
  - [ ] Isi **Harga Standar (`standard_cost`)** dengan benar karena angka ini menjadi dasar perhitungan **HPP resmi di Laporan Laba Rugi** *(catatan: Harga Standar HPP satuan juga dapat langsung diinput atau diubah saat menyusun resep)*.
  - [ ] Isi **Batas Stok Minimum** pada tiap bahan agar notifikasi stok menipis/habis muncul otomatis di lonceng *topbar*.
- [ ] **5. Master Varian & Add-On:** Input pilihan ekstra *topping* / susu alternatif beserta harga jual tambahannya.
- [ ] **6. Master Menu & Produk:** Input nama produk, kategori, harga jual, opsi varian (suhu/gula), dan foto produk *(foto otomatis dikompresi ≤ 100 KB agar ringan saat mode offline)*.
- [ ] **7. Master Promo:** Input kode voucher/promo yang sedang berlaku beserta minimum pembelian dan masa aktifnya (jika ada).

---

## Tahap 4 — Peresepan (*BOM*) & Verifikasi HPP
**PIC: Owner / SPV Berizin Resep** · *Menu: **Master Menu & Produk** & **Master Varian & Add-On***

- [ ] Atur resep (**Atur Resep & HPP**) untuk **seluruh produk** agar stok bahan baku terpotong otomatis saat transaksi POS.
- [ ] Atur resep untuk **seluruh Varian & Add-On** (ekstra *shot*, *oat milk*, sirup tambahan, dll.).
- [ ] Pastikan **satuan resep kompatibel** dengan satuan stok bahan baku (`gram` ↔ `kg`, `ml` ↔ `liter`, satuan lainnya seperti `pcs` harus sama persis).
- [ ] Pisahkan baris resep berdasarkan **suhu (`All` / `Hot` / `Ice`)**:
  - [ ] Bahan yang sama untuk panas & dingin (misal espresso) → pilih `All`.
  - [ ] Bahan khusus dingin (es batu, *cup* plastik, tutup/sedotan) → pilih `Ice`.
  - [ ] Bahan khusus panas (*paper cup*, *sleeve*) → pilih `Hot`.
- [ ] Periksa pratinjau **HPP Dasar (Laba Rugi)**, **Margin**, dan **HPP Pengaman (*Buffer*)** di tiap produk sebelum menyimpan.

> **Catatan Input Harga Standar HPP Satuan:**  
> Input atau perubahan **Harga Standar HPP satuan (`standard_cost`)** bahan baku **bisa dilakukan langsung di modal Atur Resep & HPP** saat menyusun resep. Nilai tersebut otomatis tersimpan terpusat di **Master Bahan Baku** dan langsung menyinkronkan HPP semua produk/*add-on* lain yang menggunakan bahan yang sama.

> **Penting tentang HPP:**  
> - **HPP Dasar** (dari `standard_cost` bahan) adalah angka yang masuk ke **Laporan Laba Rugi**.  
> - **Buffer Pengaman HPP** hanya sebagai acuan penentuan harga jual aman, tidak mengubah catatan Laba Rugi.  
> - Pembelian bahan (**Stock In**) **tidak otomatis mengubah HPP Dasar**. Jika harga beli naik melebihi harga standar, sistem akan menampilkan peringatan harga (*price alert*) agar Owner meninjau ulang harga standar/harga jual.

---

## Tahap 5 — Input Stok Awal & Disiplin Pencatatan Gudang
**PIC: Owner / SPV / Gudang** · *Menu: **Logistik & Inventori***

- [ ] Lakukan hitung fisik seluruh sisa bahan baku di gudang sebelum kafe dibuka dengan sistem baru.
- [ ] Masukkan saldo fisik awal melalui **Stok Gudang → Input Stok Awal** *(hanya dilakukan **sekali** di awal pemakaian untuk bahan yang belum punya riwayat; dicatat akuntansi sebagai Persediaan vs Modal Pemilik)*.
- [ ] Sosialisasikan perbedaan 4 menu inventori kepada seluruh tim agar **tidak tertukar**:
  - [ ] **Input Stok Awal:** Hanya sekali saat awal *go-live* (bukan untuk belanja rutin).
  - [ ] **Stock In Bahan Baku:** Khusus pembelian/restok bahan baku ber-resep. Isi **Harga Beli (Total)** per baris (bukan harga satuan), lalu **cek badge Harga / Satuan otomatis** sebelum simpan untuk mencegah salah nol atau tertukar `kg` vs `gram`.
  - [ ] **Operasional Harian (Non-Stok):** Khusus pengeluaran di luar bahan baku gudang (gas LPG, tisu, sabun, perlengkapan kebersihan). **Jangan** catat belanja bahan ber-resep di sini.
  - [ ] **Stock Out Bahan Baku (Manual):** Khusus pengambilan bahan ke bar/dapur atau pemakaian di luar penjualan POS (*tester*, tumpah, rusak). **Jangan** catat bahan yang sudah otomatis terpotong dari resep transaksi POS agar tidak terpotong dua kali.
- [ ] Tetapkan jadwal rutin **Stok Opname** (misal mingguan/bulanan) pada jam tutup kafe saat tidak ada transaksi POS.
- [ ] Pastikan tim memahami aturan **Stok Opname**:
  - [ ] Cek ulang satuan (`gram` vs `kg`, `ml` vs `liter`) sebelum **Pengesahan (*Approve*)**.
  - [ ] Sesi yang sudah **Disahkan** tidak dapat diubah atau dihapus.
  - [ ] Berlaku pemisahan tugas: SPV pembuat *draft* tidak bisa mengesahkan *draft*-nya sendiri (harus disahkan SPV lain, Owner, atau Superadmin).

---

## Tahap 6 — Uji Coba & Disiplin Operasional Harian Kasir
**PIC: SPV & Kasir/Barista** · *Menu: **Shift**, **Kasir (POS)**, & **Riwayat & Void***

- [ ] **Buka Shift:** Biasakan menghitung uang fisik laci terlebih dahulu sebelum klik **Buka Shift Baru**, lalu cocokkan dengan **Saldo Laci Sistem** *(transaksi POS tidak bisa disimpan jika belum ada shift aktif)*.
- [ ] **Transaksi POS:** Latih kasir membedakan **Dine-In** (isi No. Meja & Jumlah Orang) vs **Takeaway** (pilih *Channel* `Walk-In` / `ShopeeFood` / `GoFood` / `GrabFood` / `Maxim Food`).
- [ ] **Verifikasi Non-Tunai:** Selalu pastikan pembayaran `QRIS` / `Debit` / `Transfer` benar-benar masuk **sebelum** menekan tombol Simpan & Cetak.
- [ ] **Mutasi Kas Tengah Shift:** Gunakan menu **Buka / Tutup Shift → Tambah / Setor Kas** untuk **Cash Drop** (setor sebagian uang besar ke Owner) atau **Top-Up** (tambah uang receh kembalian).
- [ ] **Prosedur Void:**
  - [ ] Pastikan perangkat dalam kondisi **online** dan minta SPV/Owner memasukkan **PIN Void**.
  - [ ] **Centang** *"Kembalikan stok bahan baku ke gudang?"* jika salah input (pesanan belum dibuat); **hapus centang** jika pesanan sudah terlanjur dibuat (*waste*).
- [ ] **Aturan Mode Offline (PWA):**
  - [ ] Jika internet putus saat jam buka, tetap layani transaksi seperti biasa (masuk antrean *outbox*).
  - [ ] **Jangan menghapus cache / data browser** selama badge antrean *offline* belum `0`.
  - [ ] Saat internet kembali normal, pastikan antrean terkirim hingga `0` (bisa klik **Pengaturan Sistem → Sinkronisasi Sekarang**).
- [ ] **Tutup Shift & Z-Report:** Hitung uang fisik akhir shift, cocokkan selisih kas, tutup shift, dan cetak **Z-Report 58mm** sebagai arsip serah terima.

---

## Tahap 7 — Pengawasan Rutin & Backup Data
**PIC: Owner / Superadmin**

- [ ] Periksa ikon lonceng **Notifikasi Operasional** setiap pagi untuk memantau bahan baku yang menipis atau habis.
- [ ] Tinjau **Log Aktivitas** setiap minggu (filter aksi *Void*, perubahan harga jual/HPP, dan pengesahan opname).
- [ ] Pastikan **Snapshot Backup Server** otomatis harian (pukul 02:00, retensi 14 hari) berjalan normal di menu **Pengaturan Sistem**.
- [ ] Jadwalkan unduh **Backup JSON** manual minimal seminggu sekali dan simpan di penyimpanan luar (*cloud drive* pribadi Owner).
- [ ] Pastikan seluruh pengelola memahami bahwa tombol **Reset Data Default** **tidak boleh pernah ditekan** setelah kafe mulai beroperasi nyata.

