# Rekon v1

Disetujui untuk perencanaan, 21 Desember 2026

## Tujuan dan batas

Satu pengguna ingin mengetahui pengeluaran tiap bulan, ke mana dana berpindah, dan bukti di balik setiap angka. Pembelian yang muncul di beberapa laporan hanya dihitung sekali. Versi lokal di PC dan pratinjau statis Cloudflare Pages memakai aplikasi browser yang sama. Proyek akan dibuka agar orang lain bisa menjalankan salinan sendiri.

## Pendekatan

- Dipilih bersama pengguna, adapter per varian dengan hasil seragam. Ini memisahkan perubahan format dan memudahkan penambahan adapter oleh kontributor. Konsekuensinya setiap varian perlu contoh dan pengujian sendiri.
- Alternatif satu pembaca per penyedia mengurangi jumlah modul awal tetapi mencampur aturan format lama dan baru. Jenius sudah menunjukkan risiko ini.
- Pemrosesan di server dikesampingkan sejak awal karena dokumen harus tetap di perangkat.

## Alur pengguna

1. Pilih satu atau banyak PDF dari perangkat. Tampilkan hasil per file, penyedia, jenis, varian, periode, jumlah transaksi, pemeriksaan saldo, dan masalah. Satu sumber saja harus berguna.
2. Lihat ringkasan bulanan per mata uang, dengan pemasukan, belanja per kategori, arus kas per rekening dan gabungan, dana belum terlacak, serta cakupan sumber. Tandai hasil sementara jika data kurang atau tidak cocok.
3. Klik jalur pada peta dana untuk membuka transaksi terkait, nama file dan halaman. Peta menunjukkan perpindahan yang didukung bukti. Saldo bercampur tidak membuktikan top-up mana yang membiayai pembelian tertentu.
4. Tinjau pasangan meragukan, koreksi kategori sekali atau buat aturan merchant lokal. Penanda proyek opsional dapat dipakai untuk menyaring biaya pribadi.
5. Hapus satu laporan atau semua data lewat antarmuka. Perbarui ringkasan dan tautan yang terdampak.

## Impor dan mutu

Dukung BCA, SeaBank, Jenius rekening lama dan baru, Jenius CC, GoPay serta Gojek. Deteksi dari isi, bukan nama file atau bulan. Laporkan varian tak dikenal tanpa memasukkan angka tebakan. Lanjutkan file lain. Impor ulang file sama tidak mengubah total atau koreksi. Periksa periode kosong dan saldo awal ditambah uang masuk dikurangi uang keluar terhadap saldo akhir jika tersedia. Tanpa saldo, gunakan ringkasan yang tersedia dan nyatakan keterbatasan pemeriksaan.

## Aturan laporan

- Belanja mengikuti tanggal transaksi, termasuk seluruh nilai langganan tahunan. Pembayaran pokok kartu mengurangi kas dan utang saat dibayar. Bunga dan biaya terpisah. Pisahkan tanggal transaksi, pembukuan dan cetak. Jangan menganggap tagihan tanggal 26 mencakup akhir bulan. Tanpa rincian kartu, tampilkan pelunasan dengan peringatan.
- Transfer sendiri dan top-up sendiri tetap terlihat per rekening tetapi tidak menambah pendapatan atau belanja gabungan. Biaya admin tetap belanja. Pisahkan tarik tunai dan dana ke dompet tanpa laporan sebagai dana belum terlacak.
- Gunakan nominal GoPay untuk pembayaran GoPay dan detail Gojek untuk pesanan. Cocokkan lewat bukti yang tersedia termasuk tanggal, jam, nominal dan merchant. Jika ragu, minta tinjauan tanpa menghitung belanja kedua. Pesanan tanpa bukti pembayaran terpisah sebagai perkiraan.
- IDR utama. Pisahkan setiap mata uang. Untuk kartu gunakan nilai yang dibukukan bank dengan nominal asli dan kurs bila ada. Jangan mengambil kurs dari internet.

## Kepemilikan dan deduplikasi

Jika tujuan belum diimpor, tampilkan uang keluar yang perlu ditinjau. Pengguna dapat menandai satu transfer sebagai internal atau mengingat rekening tujuan sebagai milik sendiri jika identitasnya pasti. Nama mirip atau bank yang sama tidak cukup.

Untuk laporan tumpang tindih, tautkan transaksi ber-ID unik yang sama pada rekening yang sama jika rinciannya konsisten. Pertahankan semua rujukan sumber. Tanggal dan nominal sama saja perlu tinjauan. Bedakan dua sisi transfer dari salinan satu transaksi. Jika satu file dihapus, pertahankan transaksi yang masih didukung file lain.

## Privasi dan keterbatasan

Simpan hasil ekstraksi, referensi sumber, aturan dan koreksi di browser secara persisten. PDF asli hanya dibaca sementara dan dipilih ulang jika diperlukan. Tanpa unggahan atau sinkronisasi. Data situs dapat hilang ketika dibersihkan dan tidak otomatis berpindah antara alamat lokal dan pratinjau. Pengujian publik hanya dengan data sintetis. Tunda ekspor dan pemulihan, anggaran, prediksi dan deteksi langganan otomatis.

## Usulan teknis untuk pelaksana

Gunakan aset lokal tanpa analitik, nilai uang presisi tetap, dan penyimpanan browser terpisah per asal situs. Pilihan pustaka, bentuk visual, ambang pencocokan konservatif dan detail penyimpanan diserahkan kepada pelaksana. Sarankan impor PDF teks dahulu, dengan peringatan untuk scan atau file terkunci. Jika validasi gagal, tahan angka bermasalah dari total terverifikasi dan tampilkan alasannya.

## Kriteria penerimaan

Gunakan struktur 56 PDF dari enam sumber Januari sampai November 2026 sebagai acuan lokal. Jangan masukkan dokumen pribadi, identitas, atau kutipan transaksi asli ke repositori. Uji semua varian dengan contoh sintetis, termasuk penggantian nama file, impor berulang, perbedaan jam, dua pembelian senilai, siklus kartu lintas bulan, transfer dengan biaya, mata uang campuran, dan penghapusan salah satu sumber pasangan. Pastikan angka dapat ditelusuri, koreksi bertahan setelah muat ulang, dan impor serta analisis tidak mengirim data ke jaringan. Lakukan validasi lokal sebelum menyatakan akurasi pada dokumen pribadi.



