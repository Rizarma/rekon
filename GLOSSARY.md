# Rekon

Rekon membantu seseorang menelusuri aliran dana dan memahami pengeluaran bulanan dari beberapa laporan keuangan.

## Language

**Pengeluaran**:
Nilai belanja yang dihitung sekali meskipun pembelian yang sama muncul di beberapa laporan.
_Label_: Spending
_Avoid_: Semua debit

**Penanda proyek**:
Label opsional yang diberikan pengguna untuk membedakan biaya proyek dari biaya pribadi.
_Label_: Tag
_Avoid_: Rekening proyek

**Peta aliran dana**:
Gambaran perpindahan uang antar rekening dan tujuan pembayaran yang dapat ditelusuri ke transaksi sumber. Ketika dana bercampur, hubungan antar rekening tidak membuktikan asal uang untuk satu pembelian tertentu.
_Label halaman_: Cashflow
_Avoid_: Pelacakan setiap rupiah

**Arus kas**:
Uang yang masuk atau keluar pada tanggal perpindahan kas. Pelunasan pokok kartu mengurangi kas dan utang tanpa menambah **Pengeluaran**.
_Label_: Cash flow
_Avoid_: Total belanja

**Arus kas bersih**:
Selisih kas masuk dan kas keluar dalam satu periode. Dalam ringkasan gabungan, **Transfer internal** dikecualikan dari kedua sisi.
_Label_: Net cash flow
_Avoid_: Saldo rekening, Pemasukan dikurangi Pengeluaran

**Tanggal belanja**:
Tanggal transaksi yang menentukan periode **Pengeluaran**, termasuk nilai penuh langganan tahunan.
_Label_: Spending date
_Avoid_: Tanggal cetak tagihan

**Pencocokan**:
Pengaitan catatan yang mewakili kejadian yang sama. Untuk pesanan berbayar GoPay, nominal berasal dari GoPay dan rincian pesanan berasal dari Gojek, dengan konfirmasi pengguna jika bukti meragukan.
_Label_: Matching
_Avoid_: Menghapus duplikat

**Transfer internal**:
Perpindahan dana antar rekening atau dompet milik sendiri yang tidak menambah pemasukan atau **Pengeluaran** gabungan. Biaya administrasi tetap merupakan **Pengeluaran**.
_Label_: Internal transfer
_Avoid_: Belanja top-up

**Penarikan tunai**:
Uang tunai yang ditarik dari rekening dan disimpan sebagai kas, belum tentu sudah dibelanjakan. Tidak menambah **Pengeluaran** gabungan, tetapi tetap menambah arus kas keluar.
_Label_: Cash withdrawal
_Avoid_: Belanja tunai

**Dana belum terlacak**:
Dana keluar ke uang tunai atau dompet sendiri yang belum ditandai sebagai **Transfer internal**, **Penarikan tunai**, atau **Pengeluaran**.
_Label_: Untracked funds
_Avoid_: Belanja tunai

**Varian laporan**:
Susunan informasi yang berbeda untuk jenis laporan yang sama dari satu penyedia, misalnya laporan rekening Jenius sebelum dan sesudah perubahan tampilan.
_Label_: Report variant
_Avoid_: Bank baru

**Kategori**:
Kelompok tujuan **Pengeluaran** yang dapat dikoreksi per transaksi atau berdasarkan merchant, terpisah dari **Penanda proyek**.
_Label_: Category
_Avoid_: Proyek

**Keputusan transaksi**:
Tindakan pengguna untuk memastikan catatan yang ambigu: menggabungkan atau memisahkan duplikat, memastikan atau memisahkan pasangan GoPay-Gojek, menandai transfer sebagai **Transfer internal** maupun **Pengeluaran**, atau menandai **Dana belum terlacak** sebagai **Transfer internal**, **Penarikan tunai**, maupun **Pengeluaran**. Keputusan tersimpan di browser dan dapat diurungkan.
_Label_: Needs decision (mode di Transactions)
_Avoid_: Tinjauan sebagai halaman terpisah, Menghapus transaksi duplikat secara otomatis

**Virtual account**:
Nomor rekening pembayaran sementara atau tetap yang diterbitkan penyedia layanan untuk menerima tagihan, belanja, atau isi saldo dompet sendiri. Karena bisa milik pihak lain maupun milik sendiri, pembayaran virtual account perlu dipastikan di **Keputusan transaksi** sebelum diingat sebagai **Transfer internal**.
_Label_: Virtual account
_Avoid_: Rekening sendiri otomatis

**Deduplikasi**:
Pengenalan satu transaksi yang tercantum di beberapa laporan tumpang tindih agar dihitung sekali tanpa kehilangan rujukan sumber. Kesamaan tanggal dan nominal saja belum cukup untuk memastikan duplikasi.
_Label_: Deduplication
_Avoid_: Hapus transaksi serupa

**Laporan sumber**:
Berkas PDF laporan rekening bank, kartu kredit, dompet digital, atau riwayat pesanan yang diimpor pengguna ke browser sebagai bukti asal transaksi.
_Label_: Source report (mode Sources di Transactions)
_Avoid_: Halaman Reports, Laporan analitik
