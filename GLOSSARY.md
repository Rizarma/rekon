# Rekon

Rekon membantu seseorang menelusuri aliran dana dan memahami pengeluaran bulanan dari beberapa laporan keuangan.

## Language

**Pengeluaran**:
Nilai belanja yang dihitung sekali meskipun pembelian yang sama muncul di beberapa laporan.
_Avoid_: Semua debit

**Penanda proyek**:
Label opsional yang diberikan pengguna untuk membedakan biaya proyek dari biaya pribadi.
_Avoid_: Rekening proyek

**Peta aliran dana**:
Gambaran perpindahan uang antar rekening dan tujuan pembayaran yang dapat ditelusuri ke transaksi sumber. Ketika dana bercampur, hubungan antar rekening tidak membuktikan asal uang untuk satu pembelian tertentu.
_Avoid_: Pelacakan setiap rupiah

**Arus kas**:
Uang yang masuk atau keluar pada tanggal perpindahan kas. Pelunasan pokok kartu mengurangi kas dan utang tanpa menambah **Pengeluaran**.
_Avoid_: Total belanja

**Arus kas bersih**:
Selisih kas masuk dan kas keluar dalam satu periode. Dalam ringkasan gabungan, **Transfer internal** dikecualikan dari kedua sisi.
_Avoid_: Saldo rekening, Pemasukan dikurangi Pengeluaran

**Tanggal belanja**:
Tanggal transaksi yang menentukan periode **Pengeluaran**, termasuk nilai penuh langganan tahunan.
_Avoid_: Tanggal cetak tagihan

**Pencocokan**:
Pengaitan catatan yang mewakili kejadian yang sama. Untuk pesanan berbayar GoPay, nominal berasal dari GoPay dan rincian pesanan berasal dari Gojek, dengan konfirmasi pengguna jika bukti meragukan.
_Avoid_: Menghapus duplikat

**Transfer internal**:
Perpindahan dana antar rekening atau dompet milik sendiri yang tidak menambah pemasukan atau **Pengeluaran** gabungan. Biaya administrasi tetap merupakan **Pengeluaran**.
_Avoid_: Belanja top-up

**Dana belum terlacak**:
Dana yang berpindah ke uang tunai atau dompet sendiri tanpa rincian penggunaan lanjutan.
_Avoid_: Belanja tunai

**Varian laporan**:
Susunan informasi yang berbeda untuk jenis laporan yang sama dari satu penyedia, misalnya laporan rekening Jenius sebelum dan sesudah perubahan tampilan.
_Avoid_: Bank baru

**Kategori**:
Kelompok tujuan **Pengeluaran** yang dapat dikoreksi per transaksi atau berdasarkan merchant, terpisah dari **Penanda proyek**.
_Avoid_: Proyek

**Deduplikasi**:
Pengenalan satu transaksi yang tercantum di beberapa laporan tumpang tindih agar dihitung sekali tanpa kehilangan rujukan sumber. Kesamaan tanggal dan nominal saja belum cukup untuk memastikan duplikasi.
_Avoid_: Hapus transaksi serupa
