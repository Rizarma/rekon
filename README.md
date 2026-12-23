# Rekon

Rekon adalah aplikasi yang berjalan lokal di browser untuk menelusuri **Peta aliran dana** dan memahami **Pengeluaran** serta **Arus kas** bulanan. Mulai dari satu laporan atau gabungkan laporan dari beberapa sumber.

| Sumber              | Laporan yang dikenali                               |
| ------------------- | --------------------------------------------------- |
| BCA                 | Rekening Tahapan dan Rekening Koran                 |
| SeaBank             | Rekening Tabungan dan Rekening Koran                |
| Rekening Jenius     | Format lama, Format baru, dan E-Statement           |
| Kartu Kredit Jenius | Format baru dan Tagihan bulanan (Billing Statement) |
| GoPay               | Dompet Digital dan Tabungan by Jago                 |
| Gojek               | Riwayat pesanan, termasuk format berbahasa Inggris  |

## Jalankan di komputer

Siapkan Node.js 22.13 atau versi yang lebih baru (misalnya seri 22 LTS atau 24 LTS), pnpm 10.33.0, dan browser modern. Dari folder salinan repositori, jalankan:

```sh
pnpm install
pnpm run dev
```

Buka alamat lokal yang muncul di terminal. Untuk membuat dan membuka pratinjau build statis di komputer yang sama, jalankan:

```sh
pnpm run build
pnpm run preview
```

Build tersedia di folder `dist/`. Buka alamat pratinjau yang muncul di terminal.

Rute memakai path bersih tanpa `#` dalam bahasa Inggris: `/`, `/reports`, `/transactions`, `/money-flow`, dan `/reviews`. Path lama berbahasa Indonesia seperti `/laporan` atau `/transaksi` otomatis diarahkan ke slug Inggrisnya. Saat membuka atau me-reload tautan langsung di hosting statis, `public/_redirects` (disalin ke `dist/_redirects`) mengembalikan `index.html` untuk hosting yang membaca aturan fallback tersebut.

## Baca laporan

1. Buka **Laporan & data**, lalu klik **Pilih berkas PDF**. Periksa periode dan peringatan pada setiap laporan.
2. Buka **Ringkasan bulanan** untuk melihat **Pengeluaran** dan **Arus kas**. **Pengeluaran** mengikuti **Tanggal belanja** dan dihitung sekali untuk setiap pembelian. **Arus kas** mengikuti tanggal uang berpindah. Pelunasan pokok kartu mengurangi kas tanpa menambah **Pengeluaran**.
3. Buka **Peta aliran dana**, lalu pilih jalur untuk melihat transaksi serta rujukan berkas dan halaman sumber. Jika dana bercampur, asal uang untuk satu pembelian hanya bisa ditelusuri sejauh bukti yang tersedia. Uang yang berpindah ke tunai atau dompet sendiri tanpa rincian penggunaan lanjutan ditampilkan sebagai **Dana belum terlacak**.
4. Buka **Tinjauan** jika ada **Pencocokan** yang perlu diperiksa. Di **Transaksi**, kamu bisa mengoreksi **Kategori** atau menambahkan **Penanda proyek**.

## Privasi dan penyimpanan

Browser memproses semua PDF di perangkatmu tanpa unggahan atau telemetri. Rekon menyimpan hasil ekstraksi, rujukan sumber seperti nama berkas dan nomor halaman, serta aturan dan koreksi di IndexedDB, yaitu penyimpanan lokal browser. PDF asli hanya dibaca sementara. Untuk membuka halaman sumber, pilih ulang PDF aslinya saat diminta.

Build statis menyertakan `public/_headers` yang disalin ke `dist/_headers` saat `pnpm run build`. Pada hosting statis yang membaca berkas itu, header mengirim Content-Security-Policy yang memblokir koneksi jaringan keluar dan telemetri, ditambah header keamanan lain. Di komputer ini, `tests/release.test.ts` memeriksa agar kode dan hasil build bebas URL pelacak serta berkas PDF, sedangkan `scripts/verify-browser.mjs` memeriksa alur impor, analisis, dan koreksi tanpa permintaan jaringan tambahan maupun pelanggaran CSP.

Penyimpanan terpisah menurut protokol, nama host, dan port. Alamat `http://localhost:5173` dan alamat pratinjau `http://localhost:4173`, misalnya, punya penyimpanan masing-masing. Rekon juga tidak memindahkan data antarprofil browser. Jika data situs dibersihkan, hasil impor dan koreksi bisa hilang.

### Hapus data

- **Satu laporan.** Di **Laporan & data**, pilih **Hapus laporan** pada laporan yang dimaksud, lalu konfirmasi. Transaksi yang masih punya bukti dari laporan lain tetap ada. Rekon menghitung ulang ringkasan dan peta dari bukti yang tersisa.
- **Semua data.** Di **Laporan & data**, pilih **Hapus semua data**, lalu konfirmasi. Tindakan ini menghapus laporan, aturan, dan koreksi Rekon pada alamat situs yang sedang dibuka.

## Pengujian sintetis dan validasi privat

- **Hasil pengujian sintetis** menggambarkan perilaku Rekon pada data buatan. Repositori berisi kode pembuat contoh di memori. Uji browser memakai salinan PDF sintetis sementara di luar repositori.
- **Validasi privat** kamu lakukan sendiri di komputer dengan berkasmu. Cocokkan periode, jumlah transaksi, dan saldo atau total yang tersedia dengan laporan sumber. Jangan unggah PDF asli atau menyertakan PDF, hasil ekstraksi, maupun data transaksi asli di repositori, tiket, atau log.

Untuk menjalankan pemeriksaan sebelum mengajukan perubahan, jalankan berurutan:

```sh
pnpm run build
pnpm run check
pnpm run verify:browser
```

`pnpm run build` membuat build statis terbaru di `dist/`. Setelah itu `pnpm run check` memeriksa kode, format, tipe, dan uji otomatis, termasuk `tests/release.test.ts` yang memeriksa build terbaru. `pnpm run verify:browser` memeriksa build statis di browser dengan data sintetis. Jika `dist/` belum ada, `tests/release.test.ts` tetap lulus dengan memeriksa berkas sumber saja, tetapi urutan di atas memastikan build selalu ikut diperiksa.

Uji browser membuka pratinjau lokal sendiri di port `4173`, menerapkan header keamanan dari `dist/_headers`, dan memeriksa permintaan jaringan selama impor, analisis, serta koreksi. Uji ini juga memastikan PDF asli tidak disimpan di IndexedDB. Hentikan pratinjau yang sedang berjalan jika memakai port itu. Gunakan Chrome, Edge, atau Chromium. Jika browser tidak terdeteksi, setel `CHROME_PATH` ke lokasi program browser.

## Batasan v1

Rekon hanya membaca PDF yang berisi teks. PDF hasil pindai tanpa teks dan PDF terkunci akan dilewati. Versi ini belum mendukung ekspor, pemulihan data, anggaran, prediksi, deteksi langganan otomatis, dan sinkronisasi antarperangkat.

Untuk menambah dukungan **Varian laporan** atau melaporkan masalah, baca [Panduan kontribusi](CONTRIBUTING.md).
