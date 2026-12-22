# Panduan kontribusi Rekon

## Jaga kerahasiaan data

Gunakan data sintetis dalam contoh dan pengujian. Jangan sertakan PDF asli, artefak ekstraksi dari dokumen asli, data transaksi asli, identitas pribadi, informasi rahasia, atau kredensial dalam commit, pull request (PR), tiket, atau log. Simpan hasil validasi dengan berkas pribadi di perangkatmu. Jangan salin data asli untuk dijadikan contoh.

Untuk melaporkan masalah, jelaskan perilaku yang diharapkan dan buat contoh sintetis yang memunculkan masalah yang sama. Periksa juga tangkapan layar, nama berkas, dan keluaran terminal sebelum membagikannya. Sebelum setiap commit, periksa daftar berkas dan seluruh isi perubahan yang akan masuk, termasuk contoh data dan berkas biner. Hentikan commit jika ada data sensitif atau isi yang belum bisa diperiksa. Jangan paksa menambahkan berkas yang dikecualikan.

## Tambah adapter untuk Varian laporan baru

Rekon memakai satu adapter untuk setiap **Varian laporan**, sesuai [ADR-0002](docs/adr/0002-adapter-per-varian.md). Adapter membaca satu susunan laporan dan menghasilkan struktur data yang dipahami Rekon.

1. Buat adapter di `src/adapters/` sesuai kontrak [`StatementAdapter`](src/adapters/registry.ts). Beri adapter `id` yang unik dan isi `label` dengan nama penyedia.
2. Gunakan `matches(pages)` untuk mengenali penyedia dan jenis laporan dari isi PDF, misalnya judul dan susunan kolom. Gunakan `detectVariant(pages)` untuk mengembalikan varian yang dikenali atau status `ambiguous` jika penandanya bertentangan. Deteksi harus berbasis isi PDF, bukan nama berkas.
3. Implementasikan `parse(pages)` agar mengembalikan `Statement[]` dan menyertakan rujukan halaman sumber. Daftarkan adapter di daftar `ADAPTERS` pada [`src/import.ts`](src/import.ts) dan tambahkan label tampilan untuk varian baru di fungsi `variantLabel` pada [`src/App.tsx`](src/App.tsx).
4. Uji bahwa satu adapter cocok untuk laporan yang didukung. Jika format tidak dikenali atau cocok dengan beberapa adapter, Rekon menampilkan peringatan, melewati berkas itu, dan tetap membaca berkas lain.

## Uji dengan data sintetis

- **Uji adapter.** Buat objek halaman di memori dengan `makePage` dan `run` dari [`tests/support/pages.ts`](tests/support/pages.ts). Uji penanda varian, angka dengan pemisah seperti `1,234.50` dan `1.234,50`, serta header berulang di laporan beberapa halaman. Pastikan nominal terbaca sesuai format varian dan header tidak ikut dihitung sebagai transaksi.
- **Uji alur impor.** Buat PDF sintetis di memori dengan `buildPdf` dari [`tests/support/pdf-fixture.mjs`](tests/support/pdf-fixture.mjs), lalu bungkus hasilnya sebagai `File` untuk `readBatch`. Ganti nama berkas contoh, misalnya dari `contoh-sintetis.pdf` ke `uji-varian.pdf`, dan pastikan hasil deteksi tetap sama. Sertakan kasus dengan penanda yang bertentangan, lalu pastikan berkas lain yang valid tetap terbaca. Simpan kode pembuat contoh di repositori. Jangan sertakan hasil PDF-nya.
- **Uji dampak perubahan.** Jika terkait **Deduplikasi**, periksa bahwa transaksi yang muncul di beberapa laporan dihitung sekali dan semua bukti sumber tetap tersedia. Jika terkait **Pencocokan** GoPay dan Gojek, periksa nominal dari GoPay dan rincian pesanan dari Gojek. Jika terkait **Transfer internal**, periksa bahwa perpindahan antarrekening sendiri tidak menambah **Pengeluaran** gabungan dan biaya administrasinya tetap tercatat sebagai **Pengeluaran**.
- **Uji privasi dan distribusi.** [`tests/release.test.ts`](tests/release.test.ts) memeriksa agar kode dan hasil build tidak memuat URL telemetri, analitik, atau kurs daring, tidak ada berkas PDF di repositori maupun `dist/`, serta `public/_headers` tetap ketat. Saat mengubah perilaku jaringan atau penyimpanan, perbarui juga [`scripts/verify-browser.mjs`](scripts/verify-browser.mjs); uji browser membaca header dari `dist/_headers`, menerapkannya pada pratinjau lokal, dan memastikan alur impor, analisis, serta koreksi berjalan tanpa permintaan jaringan tambahan, pelanggaran CSP, atau byte PDF di penyimpanan browser.

Pastikan ketiga perintah ini lulus berurutan sebelum mengajukan perubahan:

```sh
pnpm run build
pnpm run check
pnpm run verify:browser
```

`pnpm run build` membuat build statis terbaru di `dist/`. Setelah itu `pnpm run check` memeriksa kode, format, berkas dan dependensi yang tidak dipakai, tipe, serta pengujian otomatis, termasuk `tests/release.test.ts` yang memeriksa build terbaru. `pnpm run verify:browser` memakai build di `dist/` dan membuka pratinjau lokal di port `4173` dengan header keamanan dari `dist/_headers`. Jika `dist/` belum ada, `tests/release.test.ts` tetap lulus dengan memeriksa berkas sumber saja, tetapi urutan di atas memastikan build selalu ikut diperiksa. Jika Chrome, Edge, atau Chromium tidak terdeteksi, setel `CHROME_PATH` ke lokasi program browser. Gunakan hasil uji sintetis saat membahas perubahan.

## Rujukan

- [Glosarium Rekon](GLOSSARY.md) untuk istilah di antarmuka, dokumentasi, dan tiket.
- [Keputusan arsitektur](docs/adr/) untuk penyimpanan lokal dan pemisahan adapter per varian.
- [Label triase](docs/agents/triage-labels.md) untuk status penanganan tiket.
