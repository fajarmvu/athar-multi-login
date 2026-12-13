# Athar Multi Login

Aplikasi Windows untuk mengelola banyak akun login (Muse, Facebook, Threads, Instagram, X, dan Custom) dalam satu beranda. Sidebar akun terkunci di kiri, akun yang dibuka tampil sebagai tab di panel kanan.

## Cara pakai

1. Pasang `AtharMultiLogin-Setup-0.5.0.exe`, lalu buka aplikasinya.
2. Aplikasi mulai kosong tanpa akun bawaan. Klik **Tambah akun**, pilih platform (Muse, Facebook, Threads, Instagram, X, atau Custom dengan URL bebas), lalu klik nama akun di sidebar untuk membukanya sebagai tab dan login seperti biasa.
3. Klik akun lain untuk membuka tab berikutnya. Pindah akun cukup klik tab atau nama akun di sidebar.
4. Tombol **Tambah akun** untuk akun baru. Tombol titik tiga di baris akun untuk mengubah nama, URL awal, proxy, user-agent, catatan, atau menghapus akun.
5. Address bar bisa diketik alamat atau kata kunci, lalu Enter.

## Data sesi

Tiap akun punya partisi sesi sendiri (cookie, localStorage, cache terpisah total antar akun) dan persisten di disk, jadi login tetap tersimpan setelah aplikasi ditutup. Data ada di folder userData aplikasi:

`%APPDATA%\Athar Multi Login\` (daftar akun di `accounts.json`, data sesi per akun di subfolder `Partitions`).

Menghapus akun dari aplikasi ikut menghapus data sesinya dari disk.

## Proxy dan user-agent per akun

Proxy opsional per akun, format `socks5://host:port` atau `http://host:port`. User-agent opsional per akun. Keduanya berlaku saat tab akun dibuka, jadi setelah mengubahnya tutup tab lalu buka lagi.

## Batasan MVP

- Dibangun dengan Electron, ukuran installer besar (puluhan MB) dibanding aplikasi WebView2. Dipilih karena isolasi sesi per akun, proxy per sesi, dan user-agent per akun didukung langsung.
- Bukan anti-detect kelas AdsPower atau GoLogin. Sidik jari browser tidak dimanipulasi, tidak ada janji anti-ban dari platform mana pun.
- Belum ada kunci aplikasi, backup sesi terenkripsi, dan shortcut desktop per akun. Menyusul sesuai revisi.
- Installer belum ditandatangani, Windows SmartScreen mungkin menampilkan peringatan saat pertama dipasang.

## Build

Push ke `main` memicu GitHub Actions (windows-latest) yang membangun installer NSIS dan mengunggahnya sebagai artifact `AtharMultiLogin-Installer`. Push tag `vX.Y.Z` (mengikuti versi di `package.json`) membangun lalu menerbitkan GitHub Release berisi installer, `latest.yml`, dan blockmap untuk auto update.

## Auto update (v0.3.0)

Mulai v0.3.0 aplikasi bisa memperbarui dirinya sendiri dari GitHub Releases repo ini:

1. Saat aplikasi dibuka, aplikasi memeriksa update otomatis di latar belakang. Bila offline, pemeriksaan gagal diam-diam tanpa mengganggu.
2. Bila ada versi baru, muncul notifikasi di sidebar berisi nomor versinya, dengan tombol **Unduh sekarang** dan **Nanti**. Pemeriksaan manual juga tersedia lewat **Pengaturan**, bagian **Pembaruan**, tombol **Periksa update**.
3. Unduhan berjalan di dalam aplikasi dengan progres persen. Selesai unduh, tombol **Pasang dan mulai ulang** menutup aplikasi, memasang versi baru, lalu membukanya lagi. Data akun dan sesi login tidak hilang karena tersimpan di folder userData, terpisah dari folder program.
4. Memilih **Nanti** menunda notifikasi untuk versi itu selama aplikasi berjalan. Update tetap bisa diperiksa dan dipasang kapan saja lewat Pengaturan.

Catatan: versi sebelum 0.3.0 belum punya fitur updater, jadi pindah ke 0.3.0 harus pasang installer manual sekali. Update sesudahnya otomatis. Installer belum ditandatangani (code signing), jadi Windows SmartScreen mungkin tetap menampilkan peringatan saat update memasang versi baru, pilih **More info** lalu **Run anyway** bila muncul.

## Pengaturan (v0.2.0)

Tombol **Pengaturan** di sidebar bawah: tema (ikut sistem, terang, gelap), URL awal default untuk akun baru, perilaku saat aplikasi dibuka (mulai kosong atau buka kembali tab terakhir), folder unduhan pilihan sendiri, hapus cache dan hapus data sesi per akun, serta info versi dan folder data. Pengaturan tersimpan di `settings.json` di folder userData. Unduhan dari tab akun masuk ke folder unduhan yang dipilih, dengan notifikasi saat selesai.

## Ekstensi Chrome (v0.2.0)

Tombol **Ekstensi** di sidebar bawah. Tambah ekstensi dari folder unpacked (berisi `manifest.json`) atau file `.zip`/`.crx`, aktifkan atau nonaktifkan, dan hapus. Ekstensi aktif dimuat ke sesi semua akun saat tab dibuka, dan berkasnya disalin ke folder `extensions` di userData agar tetap ada walau sumbernya dipindah.

Batasan jujur: aplikasi berbasis Electron, jadi tidak semua API Chrome didukung dan sebagian ekstensi mungkin tidak berjalan penuh. Pasang langsung dari Chrome Web Store belum didukung. Setelah mengaktifkan atau menonaktifkan ekstensi, muat ulang tab akun agar halaman yang sudah terbuka memakai status terbaru.

## Perbaikan bug v0.2.0

Dialog tambah/ubah akun sebelumnya tertutup view browsing native sehingga tidak bisa diisi dan halaman terasa terkunci. Sekarang view browsing disembunyikan selama dialog akun, Pengaturan, atau Ekstensi terbuka, lalu ditampilkan kembali setelah ditutup (termasuk lewat tombol Batal dan Escape).

Tampilan v0.2.0 memakai tema gelap sebagai default (tema terang tetap tersedia), rel ikon sempit di paling kiri untuk Akun, Ekstensi, Pengaturan, dan ganti tema, serta sidebar daftar akun dengan pencarian, tombol tambah, dan filter platform.

## Poles tampilan v0.4.0

Token desain dirapikan memakai katalog NeedMCP. Style yang dipilih adalah Doze karena tangga permukaan gelapnya paling dekat dengan tampilan sekarang: canvas #151515, latar #1a1c1e, permukaan #2a2c2e, hover #35383b, aktif #3b3d40, radius 8/12/16, dan skala spacing kelipatan 4. Aksen oranye dipertahankan, digelapkan ke #c94f26 agar teks putih di atasnya mencapai kontras 4,5:1. Arah tampilan tidak berubah: gelap, rel ikon sempit, sidebar panel membulat, pencarian pill, tab pill, aksen oranye hemat.

## Foto profil akun (v0.5.0)

Setelah berhasil login di tab akun, aplikasi mencoba mengambil foto profil dari halaman platform yang sedang terbuka memakai sesi akun itu sendiri. Foto disimpan lokal di folder `avatars` di userData dan tampil menggantikan avatar inisial di sidebar dan tab. Gambar tidak dikirim ke mana pun.

Di dialog ubah akun ada tombol **Perbarui foto profil** untuk mengambil ulang secara manual dan **Hapus foto profil** untuk kembali ke inisial. Menghapus akun atau menghapus data sesi ikut menghapus foto profilnya.

Batasan jujur: deteksi foto bergantung pada struktur halaman platform dan bisa gagal bila platform mengubah tampilan, login belum selesai, atau foto tidak ditemukan di halaman yang terbuka. Bila gagal, avatar inisial tetap dipakai seperti sebelumnya.
