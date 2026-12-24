# Gabungkan halaman Reports ke dalam Transactions

Sebelumnya navigasi utama memisahkan **Transactions** dan **Reports**, yang membuat pengguna mengira **Reports** adalah halaman analitik sekaligus memecah alur kerja impor PDF, **Keputusan transaksi**, kategorisasi, dan pengelolaan aturan ke dua tempat. Kita menggabungkan seluruh fungsi impor, audit **Laporan sumber**, aturan tersimpan, dan penyimpanan browser ke dalam halaman **Transactions** sebagai mode ketiga (`Sources`), sehingga navigasi utama menjadi tiga tujuan: **Home**, **Cashflow**, dan **Transactions**.

Untuk menjaga halaman tetap ringkas dan *self-explanatory*, tombol `Import PDF` selalu tersedia di baris tab utama **Transactions**, tabel transaksi mentah per berkas disembunyikan secara default (*collapsible*) sambil tetap menampilkan saldo dan peringatan selisih, serta daftar **Laporan sumber** dikelompokkan berdasarkan penyedia dan jenis produk (bukan per **Varian laporan** teknis) dengan perkiraan pesanan Gojek tetap dipisahkan dari total terverifikasi.

## Considered Options

- **Tetap 4 menu dengan mengganti nama `Reports` menjadi `Sources` / `Data`**: Mempertahankan pemisahan fisik untuk manajemen berkas, tetapi tetap memaksa pengguna berpindah halaman antara membuat aturan di **Transactions** dan menghapusnya di halaman lain.
- **2 tab di `Transactions` + drawer/modal untuk berkas dan penyimpanan**: Menjaga tab tetap dua, tetapi ruang drawer terlalu sempit di layar ponsel `360px` untuk menampilkan validasi impor, perkiraan Gojek, aturan tersimpan, dan penghapusan data.
- **Pengelompokan daftar berkas per adapter teknis**: Memecah **Laporan sumber** dari rekening yang sama hanya karena penyedia mengganti format PDF (misalnya tata letak lama dan baru Jenius), yang bertentangan dengan konsep **Varian laporan**.

## Consequences

- Rute lama `/reports`, `/laporan`, `#/reports`, dan `#/laporan` diarahkan lewat `replaceState` ke `transactions?mode=sources` agar tautan dan bookmark lama tidak putus.
- Saat belum ada **Laporan sumber**, membuka `/transactions` langsung menampilkan onboarding impor di mode `Sources` agar pengguna baru dapat langsung mengunggah PDF tanpa klik perantara.
