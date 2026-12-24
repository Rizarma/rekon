# Audit & Riset Format Baris Mutasi Rekening BCA (e-Statement Rekening Tahapan)

> **Ringkasan eksekutif:** Parsing mutasi BCA di Rekon **belum sepenuhnya benar** untuk laporan multi-halaman. Nominal, arah debit/kredit, tanggal, dan kolom `SALDO` kosong sudah terbaca akurat, **tetapi `findRepeatedLineTexts()` di [`src/adapters/bca.ts:902-922`](../../src/adapters/bca.ts) diam-diam menghapus baris lanjutan `KETERANGAN` (seperti `70001/GO-PAY TOPUP` dan nomor ponsel tujuan VA) jika teks baris yang sama muncul di ≥ 2 halaman**. Dampak berantainya meluas ke klasifikasi **Dana belum terlacak** vs `Needs review`, **Keputusan transaksi**, **Deduplikasi**, dan aturan **Kategori**. Masalah serupa sebenarnya sudah diperbaiki di [`src/adapters/seabank.ts`](../../src/adapters/seabank.ts) (commit `81cde81`), tetapi belum diterapkan kembali ke adapter BCA.
>
> *Catatan kerahasiaan:* Seluruh contoh rekening, nomor ponsel, nominal, dan saldo di dokumen ini adalah **data sintetis** (`BCA 0000`, `081200000000`, `100,000.00`, `1,000,000.00`) sesuai kebijakan kerahasiaan repositori.

---

## 1. Arti Informasi Baris pada Mutasi Rekening BCA

### 1.1 Kolom Utama e-Statement BCA (Rekening Tahapan)

Pada e-Statement PDF BCA varian **Rekening Tahapan** yang diunduh dari KlikBCA Individu maupun myBCA ([BCA e-Statement myBCA](https://www.bca.co.id/en/individu/layanan/e-banking/mybca/e-statement); [BCA Edukatips e-Statement](https://www.bca.co.id/en/informasi/edukatips/2020/12/29/07/44/Cek-e-statement-mulai-Januari-2016-bisa-DiRumahAja)), tabel transaksi terdiri atas lima kolom utama:

| Kolom | Arti | Catatan Format di PDF e-Statement |
| :--- | :--- | :--- |
| `TANGGAL` | Tanggal pembukuan transaksi (`DD/MM`). | Tahun tidak dicetak per baris, melainkan di header `PERIODE` (mis. `JANUARI 2026`). |
| `KETERANGAN` | Rincian jenis transaksi, referensi kanal, tujuan/biller, berita, dan identitas pelanggan. | Secara visual terbagi menjadi **dua sub-kolom horizontal**: sub-kolom kiri berisi label kategori transaksi (mis. `TRSF E-BANKING DB`), sub-kolom kanan berisi kode referensi dan baris-baris lanjutan (sering 2–5 baris). |
| `CBG` | Kode **Cabang** BCA pemroses/pembukuan transaksi (4 digit, mis. `0000`, `0001`). | Sering kosong pada transaksi kanal elektronik (e-banking/VA) atau terisi pada transaksi cabang/administrasi tertentu. |
| `MUTASI` | Nilai uang masuk atau keluar dalam mata uang rekening (`MATA UANG`, umumnya `IDR`). | Kredit (uang masuk) dicetak tanpa tanda atau kadang `CR`; debit (uang keluar) ditandai akhiran `DB` (mis. `100,000.00 DB`). |
| `SALDO` | Saldo berjalan (*running balance*) rekening. | **Tidak selalu tercetak di setiap baris** (lihat §1.2). |

#### Mengapa kolom `SALDO` terkadang kosong pada sebagian baris (termasuk di tanggal yang sama)?

* **Tingkat verifikasi sumber:** BCA tidak mempublikasikan spesifikasi teknis resmi di `bca.co.id` yang merinci kapan baris tertentu mencetak atau mengosongkan kolom `SALDO` pada PDF e-Statement.
* **Fakta tata letak empiris:** Pada PDF e-Statement Rekening Tahapan, kolom `SALDO` bersifat jarang (*sparse*). Ketika terjadi beberapa transaksi dalam tanggal yang sama (atau urutan pembukuan berdekatan), BCA sering tidak mengulang pencetakan saldo pada setiap baris—saldo dicetak pada titik pembaruan tertentu atau di baris penutup transaksi pada tanggal tersebut. Baris tanpa angka `SALDO` **bukan** indikasi gagal transaksi atau saldo kosong; kesahihan saldo tetap diverifikasi melalui rumus penutup di footer:

  $$\text{Saldo Awal} + \text{Total Mutasi CR} - \text{Total Mutasi DB} = \text{Saldo Akhir}$$

---

### 1.2 Anatomi 5 Baris `KETERANGAN` pada Transfer BCA Virtual Account

Contoh struktur sintetis dua baris transaksi pada tanggal `01/01`:

```text
Baris 1:
01/01 | TRSF E-BANKING DB   0101/FTFVA/WS95271      |     | 100,000.00 DB | 1,000,000.00
      |                     70001/GO-PAY TOPUP      |     |               |
      |                     -                       |     |               |
      |                     -                       |     |               |
      |                     081200000000            |     |               |

Baris 2:
01/01 | TRSF E-BANKING DB   0101/FTFVA/WS95271      |     | 100,000.00 DB | (kosong)
      |                     39358/OVO NABUNG        |     |               |
      |                     -                       |     |               |
      |                     -                       |     |               |
      |                     081200000000            |     |               |
```

Berikut arti tiap bagian disertai status verifikasinya:

| Bagian | Contoh | Arti | Status Verifikasi & Sumber |
| :--- | :--- | :--- | :--- |
| **Baris 1 (sub-kolom kiri)** | `TRSF E-BANKING DB` | Transfer melalui layanan *electronic banking* BCA (myBCA, BCA mobile/m-BCA, KlikBCA). `DB` = Debit (dana keluar), `CR` = Credit (dana masuk). | **Konvensi standar mutasi BCA** (juga digunakan pada panduan/layanan e-banking BCA; lihat daftar prefiks di §1.3). |
| **Baris 1 (sub-kolom kanan, segmen 1)** | `0101` | Tanggal dan bulan transaksi (`DDMM`, yakni 01 Januari). | **Konvensi format mutasi BCA** (tidak didokumentasikan secara formal sebagai skema publik di `bca.co.id`, konsisten dengan kolom `TANGGAL`). |
| **Baris 1 (sub-kolom kanan, segmen 2)** | `FTFVA` | *Funds Transfer to Virtual Account* — transfer ke nomor BCA Virtual Account (dipakai untuk top-up e-wallet, belanja e-commerce, maupun bayar tagihan). Bandingkan dengan kode sejenis: `FTSCY` (*Funds Transfer Same Currency* / antar rekening BCA) dan `FTCBS` (*Funds Transfer Corporate Banking System* / KlikBCA Bisnis). | **Konvensi operasional / ekosistem BCA** (akronim internal; BCA tidak menerbitkan kamus kode `FT*` publik di `bca.co.id`). |
| **Baris 1 (sub-kolom kanan, segmen 3)** | `WS95271` | Kode *workstation* / *gateway* / *host* internal sistem e-banking BCA (keluarga kode seperti `WS95011`, `WS95031`, `WS95051`, `WS95271`). | **Internal BCA — tidak didokumentasikan publik.** BCA tidak merilis pemetaan resmi kode `WSxxxxx` ke aplikasi spesifik (m-BCA vs myBCA vs KlikBCA). Tidak aman dipakai untuk menebak kanal atau tujuan transaksi. |
| **Baris 2 (GoPay)** | `70001/GO-PAY TOPUP` | `70001` adalah **Company Code** resmi BCA Virtual Account untuk top-up **GoPay**; `GO-PAY TOPUP` adalah nama produk/biller terdaftar pada VA tersebut. | **Terverifikasi sumber primer:** [BCA Edukatips Top-Up E-Wallet VA](https://www.bca.co.id/en/informasi/edukatips/2020/12/29/02/49/Top-Up-E-Wallet-Melalui-Transfer-VA-di-Menu-Transfer), [BCA Cara Top-Up E-Wallet VA (2024)](https://www.bca.co.id/en/informasi/edukatips/2024/02/23/02/40/Cara-Top-Up-Saldo-E-Wallet-Melalui-BCA-Virtual-Account), [GoPay Cara Top Up](https://gopay.co.id/cara-top-up). |
| **Baris 2 (OVO Nabung)** | `39358/OVO NABUNG` | `39358` adalah **Company Code** resmi BCA Virtual Account untuk **OVO**. Label `OVO NABUNG` merujuk ke produk **OVO Nabung by Superbank** (*rek-wallet*: rekening tabungan Superbank yang terintegrasi di aplikasi OVO); pengisian saldonya tetap memakai kode VA BCA `39358`. | **Terverifikasi sumber primer:** [BCA Cara Top-Up E-Wallet VA (2024)](https://www.bca.co.id/en/informasi/edukatips/2024/02/23/02/40/Cara-Top-Up-Saldo-E-Wallet-Melalui-BCA-Virtual-Account), [OVO How to Top Up](https://www.ovo.id/howtotopup), [Pusat Bantuan OVO — Cara Top Up Saldo OVO Nabung](https://ovo.zendesk.com/hc/en-us/articles/30698770663565-Cara-Top-Up-Saldo-OVO-Nabung), [Rilis Resmi Superbank x OVO Nabung](https://www.superbank.id/berita/ovo-dan-superbank-luncurkan-ovo-nabung-by-superbank-inovasi-rek-wallet-terintegrasi-untuk-dorong-inklusi-keuangan-digital-di-indonesia). |
| **Baris 3 & 4** | `-` dan `-` | Dua baris berita / catatan transfer (*remark* 1 & 2) yang tidak diisi (kosong). | **Konvensi tata letak mutasi BCA** (umumnya selalu `-` pada transfer VA). |
| **Baris 5** | `081200000000` | **Nomor Pelanggan (*Customer Number*)** pada struktur resmi BCA Virtual Account (`Company Code` + `Nomor Pelanggan`). Untuk GoPay dan OVO, nomor pelanggan ini adalah nomor ponsel yang terdaftar pada akun dompet tujuan. | **Terverifikasi sumber primer** untuk struktur `Company Code + Nomor Pelanggan` BCA VA: [BCA Virtual Account Bisnis](https://www.bca.co.id/id/bisnis/layanan/e-banking-bisnis/virtual-account), [GoPay Cara Top Up](https://gopay.co.id/cara-top-up), [OVO How to Top Up](https://www.ovo.id/howtotopup). |

### 1.3 Referensi Singkat Prefiks Mutasi BCA Umum

Sebagai konteks bagi pengembangan parser (catatan: BCA tidak menerbitkan satu daftar kamus prefiks tunggal yang lengkap; ini adalah prefiks lazim yang dijumpai pada e-Statement BCA):

| Prefiks `KETERANGAN` | Makna Umum | Catatan Relevansi di Rekon |
| :--- | :--- | :--- |
| `TRSF E-BANKING DB` / `CR` | Transfer lewat e-banking (termasuk `FTFVA`, `FTSCY`, `FTCBS`). | Bisa berupa **Transfer internal**, **Dana belum terlacak** (top-up e-wallet), maupun **Pengeluaran** (bayar VA merchant/tagihan atau transfer ke pihak lain). |
| `BI-FAST DB` / `CR` | Transfer antarbank via BI-FAST. | Kandidat transfer keluar/masuk; biaya admin (jika terpisah) adalah **Pengeluaran**. |
| `SWITCHING DB` / `CR` | Transaksi jaringan switching (mis. ATM bersama / QRIS / transfer lintas jaringan). | Perlu membaca baris lanjutannya untuk membedakan belanja vs transfer. |
| `TARIKAN ATM` | Penarikan tunai di ATM. | **Dana belum terlacak** (`untracked`). |
| `BIAYA ADM` | Biaya administrasi bulanan / transaksi. | **Pengeluaran** (kategori `Biaya administrasi`). |
| `BUNGA` | Bunga tabungan (kredit). | Pemasukan bunga (`interest-received`). |
| `PAJAK BUNGA` | Pajak atas bunga tabungan (debit). | Pajak (`tax`, bagian dari **Pengeluaran**). |

---

## 2. Perbandingan Kasus: PDF Asli vs Hasil Rekon Saat Ini vs Seharusnya

Tabel berikut membandingkan dua baris contoh (dengan seluruh data sensitif disintetiskan):

| Aspek | Baris 1 (GoPay) | Baris 2 (OVO Nabung) |
| :--- | :--- | :--- |
| **Isi PDF Asli (`TANGGAL`)** | `01/01` | `01/01` |
| **Isi PDF Asli (`KETERANGAN`, 5 baris)** | `TRSF E-BANKING DB` + `0101/FTFVA/WS95271` / `70001/GO-PAY TOPUP` / `-` / `-` / `081200000000` | `TRSF E-BANKING DB` + `0101/FTFVA/WS95271` / `39358/OVO NABUNG` / `-` / `-` / `081200000000` |
| **Isi PDF Asli (`CBG` / `MUTASI` / `SALDO`)** | kosong / `100,000.00 DB` / `1,000,000.00` | kosong / `100,000.00 DB` / *(kosong)* |
| **Output Rekon Saat Ini — Date & Amount** | `01/01/2026` · `-Rp100.000,00` (**Benar**) | `01/01/2026` · `-Rp100.000,00` (**Benar**) |
| **Output Rekon Saat Ini — Description** | `TRSF E-BANKING DB 0101/FTFVA/WS95271` (**Salah: baris 2 & 5 hilang**) | `TRSF E-BANKING DB 0101/FTFVA/WS95271 39358/OVO NABUNG` (**Sebagian salah: baris 5 hilang**) |
| **Output Rekon Saat Ini — Status / Category / Tag** | `NEEDS REVIEW` · `Not applicable` · `Not applicable` (**Salah dampak turunan**) | `NEEDS REVIEW` · `Not applicable` · `Not applicable` (**Wajar sementara jika tanpa laporan OVO, tetapi tidak bisa diingat**) |
| **Output Parser yang Seharusnya (`Row.description`)** | `TRSF E-BANKING DB 0101/FTFVA/WS95271 70001/GO-PAY TOPUP 081200000000` *(dua baris `-` wajar dibuang)* | `TRSF E-BANKING DB 0101/FTFVA/WS95271 39358/OVO NABUNG 081200000000` *(dua baris `-` wajar dibuang)* |
| **Status Analisis yang Seharusnya** | **Dana belum terlacak** (`untracked`) bila laporan GoPay belum diimpor, atau **Transfer internal** bila dipasangkan dengan kredit GoPay. | Tetap **Needs review** (atau **Dana belum terlacak** jika kode `39358` diakui sebagai top-up dompet/rek-wallet sendiri), **dengan opsi "Ingat rekening tujuan" aktif** untuk identitas VA `39358` + `081200000000`. |

---

## 3. Audit Kode Parsing Rekon

### 3.1 Penelusuran Langkah demi Langkah `parseBca()`

Alur pembacaan di [`src/adapters/bca.ts`](../../src/adapters/bca.ts) (setelah ekstraksi teks & koordinat oleh [`src/pdf.ts:90-143`](../../src/pdf.ts)):

1. **Pra-pemindaian baris berulang** (`src/adapters/bca.ts:953`): `findRepeatedLineTexts(pages)` memindai **seluruh baris di seluruh halaman** sebelum loop utama berjalan.
2. **Baris 1 (diawali tanggal `01/01`)**:
   - Cocok dengan `DATE_SHORT_PREFIX` (`src/adapters/bca.ts:23, 1222`). Tahun dipecahkan dari `PERIODE` lewat `resolveShortDate()` (`src/adapters/bca.ts:487-549`) → `2026-01-01`.
   - `readLineContent()` (`src/adapters/bca.ts:644-846`) memotong awalan `01/01`, menempatkan `TRSF E-BANKING DB` dan `0101/FTFVA/WS95271` ke `texts` (karena `band === 'description'`), membaca `100,000.00 DB` di `band === 'mutation'` menjadi `debit` (`-10_000_000` minor), dan pada Baris 1 membaca `1,000,000.00` di `band === 'balance'`. Pada Baris 2, kolom `SALDO` kosong sehingga `draft.balance` tetap `undefined`.
3. **Baris 2 (`70001/GO-PAY TOPUP` pada Baris 1; `39358/OVO NABUNG` pada Baris 2)**:
   - Bukan header kolom, `pastPageHeader` sudah `true`, tidak cocok `IGNORED_LINE_PATTERNS`, tidak diawali tanggal, bukan baris ringkasan footer.
   - Sampai ke [`src/adapters/bca.ts:1304`](../../src/adapters/bca.ts):
     ```ts
     if (repeatedLineTexts.has(trimmed)) continue;
     ```
   - **Di sinilah Baris 1 dan Baris 2 berbeda nasib:** `70001/GO-PAY TOPUP` terhapus, sedangkan `39358/OVO NABUNG` lolos dan digabung ke `current.descriptionParts` (`src/adapters/bca.ts:1319`).
4. **Baris 3 & 4 (`-` dan `-`)**:
   - Terhenti lebih awal di [`src/adapters/bca.ts:1219`](../../src/adapters/bca.ts) karena cocok dengan `IGNORED_LINE_PATTERNS` pola `/^[-=_*\s]+$/` (`src/adapters/bca.ts:72`).
5. **Baris 5 (`081200000000`)**:
   - Terhenti di [`src/adapters/bca.ts:1304`](../../src/adapters/bca.ts) karena nomor ponsel yang sama muncul di ≥ 2 halaman dalam PDF e-Statement tersebut, sehingga masuk `repeatedLineTexts` dan dibuang pada **kedua** transaksi.

---

### 3.2 Daftar Temuan Bug & Perilaku Parser

#### Temuan 1 (Kritis): `findRepeatedLineTexts()` menghapus baris lanjutan transaksi yang sah lintas halaman

* **Lokasi:** [`src/adapters/bca.ts:902-922`](../../src/adapters/bca.ts) dan [`src/adapters/bca.ts:1304`](../../src/adapters/bca.ts).
* **Kode bermasalah:**
  ```ts
  function findRepeatedLineTexts(pages: Page[]): Set<string> {
    const pagesByText = new Map<string, Set<number>>();
    pages.forEach((page, pageIndex) => {
      for (const line of page.lines) {
        const normalized = line.text.replace(/\s+/g, ' ').trim();
        if (!normalized) continue;
        if (DATE_FULL_PREFIX.test(normalized) || DATE_SHORT_PREFIX.test(normalized)) continue;
        ...
      }
    });
    const repeated = new Set<string>();
    for (const [text, pageSet] of pagesByText) {
      if (pageSet.size >= 2) repeated.add(text);
    }
    return repeated;
  }
  ```
* **Mengapa anomali Baris 1 vs Baris 2 terjadi:**
  - `findRepeatedLineTexts` tidak membedakan **header/footer halaman** (*page furniture*) dari **baris lanjutan transaksi di tubuh tabel**.
  - Selama satu bulan, jika teks `70001/GO-PAY TOPUP` muncul di ≥ 2 halaman berbeda, `pageSet.size >= 2` → teks itu masuk `repeatedLineTexts` dan **dibuang di seluruh halaman** (termasuk halaman 1!).
  - Sebaliknya, `39358/OVO NABUNG` hanya muncul pada **1 halaman** dalam PDF tersebut (`pageSet.size === 1`), sehingga tidak masuk `repeatedLineTexts` dan tetap dipertahankan.
  - Nomor HP `081200000000` dipakai di beberapa top-up e-wallet lintas halaman → `pageSet.size >= 2` → **dibuang di kedua baris sekaligus**.
* **Dampak sistemik yang jauh lebih luas dari contoh ini:** Pada laporan BCA multi-halaman mana pun, **setiap baris lanjutan** yang kebetulan muncul di minimal 2 halaman akan diam-diam hilang, termasuk:
  - Nama biller VA berulang (`70001/GO-PAY TOPUP`, `39358/OVO`, `3901/DANA`, `122/SHOPEEPAY`, `80777/TOKOPEDIA`, `PLN`, `BPJS`).
  - Nomor pelanggan / nomor HP VA yang sama.
  - Nama penerima/pengirim transfer yang sama (mis. transfer rutin ke rekening sendiri, keluarga, atau vendor).
  - Nama merchant atau keterangan pembayaran rutin (mis. `SPOTIFY`, `INDOMARET`, `GRAB`, `GOJEK`).
* **Konteks historis git & bukti lintas adapter:**
  - Fungsi ini berasal dari commit awal BCA (`32edd16`, *import BCA statements locally*) untuk membuang teks header/footer berulang (seperti `Dicetak tanggal ...` atau kalimat `Catatan: ...`).
  - Pada commit `81cde81` (*fix(rekon): resolve Wave 1 two-axis code review findings*), bug yang persis sama **sudah ditemukan dan diperbaiki pada adapter SeaBank** di [`src/adapters/seabank.ts:539-571`](../../src/adapters/seabank.ts) dengan membatasi pemindaian ke `isPageFurnitureLine(page, line, tableTopY)` (komentarnya sendiri menulis: *"Hanya teks header/footer halaman yang boleh dianggap berulang; baris di dalam tubuh tabel (mis. lanjutan keterangan 'A/N ...') tidak boleh ikut dibuang"*).
  - Perbaikan tersebut **tidak pernah di-port kembali ke `src/adapters/bca.ts`**. Terlebih lagi, di `bca.ts:1213-1217`, semua baris preamble di atas header kolom sebenarnya sudah dilewati oleh `if (!pastPageHeader)`, sehingga pemfilteran berulang di tubuh tabel BCA hanya perlu menyasar area footer di bawah tabel—bukan seluruh halaman!

#### Temuan 2 (Sedang): `IGNORED_LINE_PATTERNS` berjalan di tubuh tabel, tidak hanya preamble

* **Lokasi:** [`src/adapters/bca.ts:62-74`](../../src/adapters/bca.ts) dan [`src/adapters/bca.ts:1219`](../../src/adapters/bca.ts).
* **Yang sudah baik:** Pola `/^[-=_*\s]+$/` (`:72`) membuang baris `-` pada Baris 3 & 4. Untuk mutasi BCA VA, baris `-` hanyalah *placeholder* berita kosong sehingga pembuangannya memang **diinginkan** agar deskripsi bersih.
* **Yang bermasalah:** Karena `IGNORED_LINE_PATTERNS` dievaluasi **setelah** `if (!pastPageHeader)` (`:1213`), pola khusus header dokumen ikut menyaring baris lanjutan transaksi:
  - `/^BCA\b/i` (`:64`) akan diam-diam menghapus baris lanjutan transaksi yang diawali kata `BCA` — misalnya `BCA FINANCE`, `BCA LIFE`, `BCA DIGITAL`, `BCA INSURANCE`, atau `BCA MULTIFINANCE`.
  - `/^(NAMA|PERIODE|MATA UANG|CABANG|ALAMAT|DICETAK|TANGGAL CETAK|LEMBAR)\b/i` (`:69`) juga dapat membuang catatan transaksi yang kebetulan diawali kata `CABANG`, `NAMA`, atau `ALAMAT`.

#### Temuan 3 (Risiko Laten): Perilaku `looksLikeAmount()`, `parseMoney()`, dan `bandFor()` terhadap angka murni seperti nomor ponsel 12 digit

Bagaimana nasib baris `081200000000` **andaikan** tidak terhapus oleh `findRepeatedLineTexts()`?

* **Lokasi:** [`src/adapters/bca.ts:579-642, 749-805`](../../src/adapters/bca.ts) dan [`src/model.ts:127-138`](../../src/model.ts).
* **Fakta perilaku saat ini:**
  1. `looksLikeAmount('081200000000')` (`bca.ts:624-626`) mengembalikan **`true`** karena regex `/^[+(-]?\d[\d.,\s]*\)?-?$/` menerima deretan digit apa pun tanpa pemisah ribuan/desimal.
  2. `parseMoney('081200000000', 'IDR')` (`model.ts:127-138`) juga **berhasil** mem-parse-nya sebagai nominal uang (`minor = 8_120_000_000_000` atau `Rp81.200.000.000,00`, masih di bawah `Number.MAX_SAFE_INTEGER`).
  3. **Pada tata letak standar Rekening Tahapan dengan kolom `CBG`** (mis. `KETERANGAN` sub-kolom kanan di `x ≈ 194`, `CBG` di `x ≈ 308` seperti pada [`tests/tahapan-regression.test.ts:154-160, 211`](../../tests/tahapan-regression.test.ts)): lebar 12 digit ≈ `54 pt`, sehingga `centerX ≈ 221 < 308 - 4 (304)` → `bandFor()` mengembalikan `'description'`. Di `readLineContent()` (`bca.ts:787-788`), `band === 'description'` tetap memasukkannya ke `texts.push(text)` — **sehingga pada posisi normal nomor HP akan selamat jika `findRepeatedLineTexts()` diperbaiki**.
* **Dua risiko laten di `bandFor()` / `readLineContent()`:**
  1. **Jalur fallback tanpa `CBG`** (`bca.ts:616-618`): Jika header `CBG` gagal terdeteksi, `bandFor` memakai `midpoint = (descX + mutasiX) / 2`. Karena judul kolom `KETERANGAN` berada di tengah kolom (`x ≈ 164`, bukan tepi kiri `89`) dan `MUTASI` di `380`, `midpoint` jatuh di `272`. Run teks/angka yang agak ke kanan di sub-kolom kedua `KETERANGAN` dapat masuk ke band `'ignored'`, lalu **dibuang diam-diam** baik oleh cabang `looksLikeAmount` (`bca.ts:790-798`) maupun cabang `isShortToken` (`<= 12` karakter tanpa spasi, `bca.ts:640-642, 801` — pas mengenai nomor HP 12 digit!).
  2. **Pemakaian `centerX` alih-alih tepi kiri/kanan** (`bca.ts:738`): Jika suatu run teks keterangan cukup panjang dari sub-kolom kanan (`x ≈ 194`) hingga `centerX >= cbgX - 4`, `bandFor` mengklasifikasikannya sebagai `'cbg'`. Untuk angka/token pendek tanpa spasi, itu akan dibuang diam-diam. (Sebagai perbandingan, `seabank.ts` pada commit `81cde81` sudah mengganti `centerX` menjadi `rightEdge` untuk kolom angka rata kanan.)

#### Temuan 4 (Sudah Benar): Penanganan kolom `SALDO` kosong (*sparse balance*)

* **Lokasi:** [`src/adapters/bca.ts:1007-1015, 1372-1375`](../../src/adapters/bca.ts) dan [`src/validate.ts:62-104`](../../src/validate.ts).
* **Hasil audit:**
  - `parseBca()` menjadikan `row.balance` opsional; baris tanpa `SALDO` (seperti Baris 2) tetap tersimpan tanpa warning.
  - `validate()` melalui `checkBalanceChain()` (`validate.ts:86, 100`) tetap memajukan saldo berjalan (`running = expected`) saat `row.balance === undefined`, lalu membandingkan hasilnya begitu bertemu baris berikutnya yang mencetak `SALDO`.
  - Rekonsiliasi `Saldo Awal + Total Mutasi = Saldo Akhir` dan validasi footer `MUTASI CR` / `MUTASI DB` / jumlah transaksi (`validate.ts:144-255`) juga sudah diuji terhadap saldo jarang pada [`tests/tahapan-regression.test.ts:76, 307-360`](../../tests/tahapan-regression.test.ts).
  - *Edge case* minor yang aman: jika suatu laporan tidak memiliki footer `SALDO AKHIR` **dan** baris transaksi terakhir kosong kolom `SALDO`-nya, `bca.ts:1372-1375` tidak mengisi `closing`, sehingga `validate()` mengeluarkan `balance-unverified` (konservatif, tidak menebak).

---

## 4. Dampak Hilir di Lapisan Analisis & UI

Kegagalan mempertahankan baris lanjutan di `bca.ts` menimbulkan efek berantai ke seluruh analisis Rekon (menggunakan istilah [`GLOSSARY.md`](../../GLOSSARY.md)):

### 4.1 Klasifikasi Kepemilikan (`src/analysis/ownership.ts`) & Tampilan UI (`src/views/TransaksiView.tsx`)

1. **Adapter BCA tidak menyetel `entryType`:** Berbeda dari adapter `gopay.ts`, `jenius-estatement.ts`, `seabank.ts`, dan `seabank-koran.ts`, `parseBca()` tidak mengisi `row.entryType`. Akibatnya, `ownership.ts` mengandalkan pencocokan kata pada `event.description`.
2. **Mengapa Baris 1 dan Baris 2 sama-sama masuk jalur transfer keluar:** Kata `TRSF` pada `TRSF E-BANKING DB` cocok dengan `TRANSFER_WORD` (`src/analysis/ownership.ts:58, 95`).
3. **Mengapa Baris 1 (`70001/GO-PAY TOPUP`) salah tampil sebagai `NEEDS REVIEW`:**
   - Di [`src/analysis/ownership.ts:60, 79-85, 329-333`](../../src/analysis/ownership.ts), transfer keluar yang tidak berpasangan dengan laporan tujuan hanya diklasifikasikan sebagai **Dana belum terlacak** (`untracked`) bila `isTopupOutgoing()` bernilai `true`, yakni `event.entryType === 'topup'` atau `TOPUP_WORD` (`/\b(?:TOP\s*UP|TOPUP|ISI\s+SALDO)\b/i`) cocok.
   - Karena `findRepeatedLineTexts()` menghapus `70001/GO-PAY TOPUP`, kata `TOPUP` hilang! `isTopupOutgoing()` menjadi `false` dan Baris 1 jatuh ke `needs-review` (`ownership.ts:365`).
   - Jika baris 2 tidak terhapus, Baris 1 akan otomatis terklasifikasi sebagai **Dana belum terlacak** (atau **Transfer internal** bila laporan GoPay diimpor dan nominalnya cocok).
   - *Catatan tambahan soal pasangan BCA ↔ GoPay:* Top-up GoPay lewat BCA VA `70001` umumnya memiliki biaya admin Rp1.000 ([GoPay Cara Top Up](https://gopay.co.id/cara-top-up)). Bila biaya dipotong di sisi GoPay (BCA debit Rp100.000, GoPay kredit Rp99.000), syarat kesamaan nominal persis di `ownership.ts:233` tidak akan memasangkan keduanya secara otomatis.
4. **Mengapa Baris 2 (`39358/OVO NABUNG`) tetap tampil `NEEDS REVIEW`:**
   - Walau `39358/OVO NABUNG` tidak terhapus, deskripsi tidak memuat kata literal `TOP UP`, `TOPUP`, atau `ISI SALDO`. Rekon juga belum memiliki adapter laporan OVO/OVO Nabung dan belum mengenali *company code* VA e-wallet (`39358`).
   - **Penting untuk desain:** Jangan menyamaratakan semua `FTFVA` sebagai **Dana belum terlacak** atau **Transfer internal**, karena `FTFVA` juga digunakan untuk pembayaran *e-commerce* (Shopee, Tokopedia) dan tagihan yang merupakan **Pengeluaran**. Bahkan untuk `39358/OVO NABUNG`, nomor ponsel tujuan bisa milik sendiri maupun milik orang lain—jadi menempatkannya di **Keputusan transaksi** (`Needs review`) sebelum nomor tujuan diingat sebenarnya lebih aman secara prinsip, asalkan fitur "Ingat rekening tujuan" bisa dipakai.
5. **Mengapa `Category` dan `Project tag` berstatus `Not applicable`:**
   - Di [`src/views/TransaksiView.tsx:522-580`](../../src/views/TransaksiView.tsx), **Kategori** dan **Penanda proyek** hanya berlaku ketika `classification === 'expense'` (selaras dengan [`GLOSSARY.md`](../../GLOSSARY.md)). Selama statusnya `needs-review`, `untracked`, atau `internal-transfer`, kedua kolom tersebut memang menampilkan `Not applicable`.
6. **Tombol "Ingat rekening tujuan" (`canRemember`) tidak pernah aktif untuk BCA VA:**
   - [`src/analysis/ownership.ts:63-65, 117-125`](../../src/analysis/ownership.ts) hanya mengenali identitas rekening tujuan yang berawalan `REK`, `ACCT`, `AKUN`, atau `ACCOUNT` (`DESTINATION_NUMERIC_TOKEN` / `DESTINATION_ALNUM_TOKEN`).
   - Format BCA VA tidak pernah menuliskan kata `REK`/`AKUN`; identitas tujuannya adalah pasangan `companyCode` + `customerNumber` (mis. `39358` + `081200000000`). Akibatnya, **sekalipun bug parser diperbaiki**, `canRemember` tetap `false` untuk semua transfer VA BCA.

### 4.2 Deduplikasi (`src/analysis/events.ts`)

* Adapter BCA tidak mengisi `row.externalId`, sehingga tiap baris memakai ID berbasis posisi (`row:${reportKey}:${statementIndex}:${rowIndex}`, [`src/analysis/events.ts:227`](../../src/analysis/events.ts)).
* Dalam satu berkas PDF, dua transaksi berbeda dengan deskripsi terpotong identik tidak akan digabung otomatis karena `candidateList()` (`events.ts:307`) hanya membandingkan bukti lintas berkas berbeda (`otherReportEvidence`).
* **Risiko lintas laporan tumpang tindih:** Bila pengguna mengimpor dua **Laporan sumber** BCA dengan periode tumpang tindih, `candidateList()` (`events.ts:293-325`) mencocokkan berdasarkan `accountKey + date + amount`. Jika dua transaksi VA berbeda pada hari dan nominal yang sama kehilangan baris 2–5, keduanya tampil identik (`TRSF E-BANKING DB 0101/FTFVA/WS95271`), sehingga pengguna **tidak dapat membedakan mana duplikat dan mana transaksi terpisah** di layar **Keputusan transaksi** tanpa membuka ulang PDF asli.

### 4.3 Kategori & Aturan Merchant (`src/analysis/categories.ts`)

* Jika suatu transaksi BCA VA adalah pembayaran merchant/tagihan yang ditandai bukan transfer internal (**Pengeluaran**):
  1. Hilangnya baris 2 (nama biller/merchant) menghapus kata kunci (`TOKOPEDIA`, `SHOPEE`, `PLN`, `BPJS`, `SPOTIFY`, dll.), sehingga `defaultCategoryFor()` (`src/analysis/categories.ts:52-97`) jatuh ke `Lainnya`.
  2. `merchantKeyFor()` (`src/analysis/categories.ts:105-108`) menggunakan seluruh `event.description` tanpa menormalisasi prefiks mutasi BCA:
     - **Tabrakan aturan:** Dua merchant berbeda pada tanggal sama yang baris 2-nya terhapus memiliki `merchantKey` persis sama (`TRSF E-BANKING DB 0101/FTFVA/WS95271`), sehingga aturan merchant dari satu transaksi dapat salah mengenai merchant lain.
     - **Aturan tidak pernah berulang lintas tanggal:** Karena `0101/FTFVA/WS95271` memuat kode tanggal `DDMM` (`0101`), transaksi ke merchant yang sama pada tanggal lain (`0501/FTFVA/WS95271`) menghasilkan `merchantKey` berbeda.

### 4.4 Pencocokan GoPay–Gojek (`src/analysis/matching.ts`)

* [`src/analysis/matching.ts:242`](../../src/analysis/matching.ts) hanya memasangkan pembayaran `provider === 'gopay'` dengan pesanan `provider === 'gojek'`, sehingga tidak terganggu secara langsung oleh bug parser BCA. Dampak BCA terhadap ekosistem GoPay terjadi pada **Peta aliran dana** (`Cashflow`) dan pasangan transfer BCA → GoPay di `ownership.ts`.

---

## 5. Rekomendasi Perbaikan Terprioritas

| Prioritas | Komponen | Perubahan yang Direkomendasikan | Keterkaitan ADR |
| :--- | :--- | :--- | :--- |
| **P0** | [`src/adapters/bca.ts:902-922, 1304`](../../src/adapters/bca.ts) | **Batasi `findRepeatedLineTexts()` ke area *page furniture* saja** (header di atas header kolom & footer di bawah halaman, seperti `isPageFurnitureLine()` di [`src/adapters/seabank.ts:539-571`](../../src/adapters/seabank.ts)) **dan** cek `isPageFurnitureLine()` juga di titik pembuangan baris (`:1304`) agar baris isi tabel tidak pernah ikut terhapus. | Selaras dengan **ADR-0002** (perbaikan terisolasi di adapter BCA). |
| **P0** | [`src/adapters/bca.ts:62-74, 1219`](../../src/adapters/bca.ts) | **Pisahkan `IGNORED_LINE_PATTERNS` untuk preamble vs tubuh tabel.** Di dalam tubuh tabel (`pastPageHeader === true`), hanya buang garis/placeholder (`/^[-=_*\s]+$/`) dan penanda halaman (`HALAMAN X DARI Y`), jangan jalankan `/^BCA\b/i` atau `/^(NAMA\|CABANG\|ALAMAT).../i` agar baris seperti `BCA DIGITAL` / `BCA FINANCE` tidak terhapus. | Selaras dengan **ADR-0002**. |
| **P0** | [`tests/bca.test.ts`](../../tests/bca.test.ts) / [`tests/tahapan-regression.test.ts`](../../tests/tahapan-regression.test.ts) | **Tambahkan uji regresi sintetis multi-halaman:** (1) `70001/GO-PAY TOPUP` + `081200000000` yang muncul berulang di ≥ 2 halaman harus tetap utuh di semua baris; (2) `39358/OVO NABUNG` dengan `SALDO` kosong tetap terbaca lengkap; (3) baris lanjutan diawali `BCA` (mis. `BCA DIGITAL`) tidak terbuang. | Mematuhi aturan data sintetis di `AGENTS.md`. |
| **P1** | [`src/adapters/bca.ts:579-642, 738-805`](../../src/adapters/bca.ts) | **Perkeras deteksi band kolom & angka:** gunakan batas geometris yang lebih tahan terhadap run teks panjang di sub-kolom kanan `KETERANGAN` (dan tepi kanan untuk kolom angka rata kanan seperti `seabank.ts` di `81cde81`), serta hindari menganggap nomor telepon/ID panjang tanpa pemisah ribuan/desimal sebagai nominal uang saat di luar kolom `MUTASI`/`SALDO`. | Selaras dengan **ADR-0002**. |
| **P1** | [`src/adapters/bca.ts`](../../src/adapters/bca.ts) | **Isi `row.entryType` secara konservatif** (seperti adapter `seabank.ts`, `jenius-estatement.ts`, `gopay.ts`): mis. `fee` (`BIAYA ADM`), `interest` (`BUNGA`), `tax` (`PAJAK BUNGA`), `topup` (pola eksplisit `TOPUP` / `GO-PAY TOPUP`), dan biarkan `FTFVA` non-eksplisit tetap dinilai hati-hati agar pembayaran VA e-commerce tidak keliru dianggap top-up. | Selaras dengan **ADR-0002** (`entryType` sudah ada pada kontrak `Row` di `src/model.ts:199-215`). |
| **P2** | [`src/analysis/ownership.ts:117-125`](../../src/analysis/ownership.ts) | **Kenali identitas tujuan BCA VA** (`FTFVA` + `<companyCode>` + `<customerNumber>`, mis. `VA:39358:081200000000`) pada `destinationToken()` agar pengguna bisa memakai **"Ingat rekening tujuan"** untuk `39358/OVO NABUNG` atau VA milik sendiri lainnya. | Selaras dengan **ADR-0001** (tersimpan lokal di browser) dan **ADR-0003** (alur di **Keputusan transaksi**). |
| **P2** | [`src/analysis/categories.ts:99-108`](../../src/analysis/categories.ts) | **Normalisasi `merchantKeyFor()` untuk mutasi BCA** dengan melepas prefiks tanggal & gateway dinamis (`TRSF E-BANKING DB DDMM/FTFVA/WSxxxxx`) agar aturan merchant dapat cocok lintas tanggal tanpa salah menabrak merchant lain. | Tidak bertentangan dengan ADR mana pun. |

---

## 6. Sumber Primer & Rujukan Kode

### Sumber Primer Eksternal
1. **PT Bank Central Asia Tbk (BCA)** — *myBCA e-Statement*: https://www.bca.co.id/en/individu/layanan/e-banking/mybca/e-statement
2. **PT Bank Central Asia Tbk (BCA)** — *Cek e-Statement mulai Januari 2016 bisa #DiRumahAja*: https://www.bca.co.id/en/informasi/edukatips/2020/12/29/07/44/Cek-e-statement-mulai-Januari-2016-bisa-DiRumahAja
3. **PT Bank Central Asia Tbk (BCA)** — *BCA Virtual Account (Layanan Bisnis — struktur Company Code & Nomor Pelanggan)*: https://www.bca.co.id/id/bisnis/layanan/e-banking-bisnis/virtual-account
4. **PT Bank Central Asia Tbk (BCA)** — *Top-Up E-Wallet Melalui Transfer VA di Menu Transfer* (`70001` GoPay, `39358` OVO): https://www.bca.co.id/en/informasi/edukatips/2020/12/29/02/49/Top-Up-E-Wallet-Melalui-Transfer-VA-di-Menu-Transfer
5. **PT Bank Central Asia Tbk (BCA)** — *Cara Top-Up Saldo E-Wallet Melalui BCA Virtual Account* (2024): https://www.bca.co.id/en/informasi/edukatips/2024/02/23/02/40/Cara-Top-Up-Saldo-E-Wallet-Melalui-BCA-Virtual-Account
6. **PT Bank Central Asia Tbk (BCA)** — *KlikBCA Bisnis User Guide*: https://pustaka.bca.co.id/files/bca-co-id/bisnis/layanan/e-banking-bisnis/klikbca-bisnis/Panduan-Pengguna-KBB-EN.pdf
7. **GoPay** — *Cara Top Up GoPay* (`70001` + nomor HP, biaya admin & minimum): https://gopay.co.id/cara-top-up
8. **OVO** — *How to Top Up OVO* (`39358` + nomor HP): https://www.ovo.id/howtotopup
9. **Pusat Bantuan OVO** — *Cara Top Up Saldo OVO Nabung*: https://ovo.zendesk.com/hc/en-us/articles/30698770663565-Cara-Top-Up-Saldo-OVO-Nabung
10. **Superbank** — *OVO dan Superbank Luncurkan OVO Nabung by Superbank*: https://www.superbank.id/berita/ovo-dan-superbank-luncurkan-ovo-nabung-by-superbank-inovasi-rek-wallet-terintegrasi-untuk-dorong-inklusi-keuangan-digital-di-indonesia

### Rujukan Kode Repositori
* [`src/adapters/bca.ts`](../../src/adapters/bca.ts) — `IGNORED_LINE_PATTERNS` (`:62-74`), `bandFor` (`:579-622`), `looksLikeAmount`/`isShortToken` (`:624-642`), `readLineContent` (`:644-846`), `findRepeatedLineTexts` (`:902-922`), `parseBca` (`:932-1412`).
* [`src/adapters/seabank.ts`](../../src/adapters/seabank.ts) — perbaikan acuan `isPageFurnitureLine` + `findRepeatedLineTexts` (`:539-571`, commit `81cde81`).
* [`src/pdf.ts`](../../src/pdf.ts) — ekstraksi teks & koordinat baris `buildPage` (`:90-143`).
* [`src/model.ts`](../../src/model.ts) — `parseMoney` (`:47-140`), `Row` & `MutationEntryType` (`:199-245`).
* [`src/validate.ts`](../../src/validate.ts) — `checkBalanceChain` (`:62-104`) & `validate` (`:121-297`).
* [`src/analysis/ownership.ts`](../../src/analysis/ownership.ts) — `TRANSFER_WORD`/`TOPUP_WORD`/`DESTINATION_*` (`:58-65`), `isTopupOutgoing` (`:79-85`), `destinationToken` (`:117-125`), `analyzeOwnership` (`:207-434`).
* [`src/analysis/categories.ts`](../../src/analysis/categories.ts) — `defaultCategoryFor` (`:52-97`), `merchantKeyFor` (`:105-108`).
* [`src/analysis/events.ts`](../../src/analysis/events.ts) — `collectEvents` (`:177-244`), `candidateList` (`:293-325`).
* [`src/analysis/matching.ts`](../../src/analysis/matching.ts) — `analyzeMatching` (`:242-377`).
* [`src/views/TransaksiView.tsx`](../../src/views/TransaksiView.tsx) — `displayKind` (`:88-104`), rendering kolom `Category` & `Project tag` (`:522-580`).
* [`tests/tahapan-regression.test.ts`](../../tests/tahapan-regression.test.ts) — fixture 9 halaman Rekening Tahapan (`:40-260`).
* [`GLOSSARY.md`](../../GLOSSARY.md), [`docs/adr/0001-data-lokal.md`](../adr/0001-data-lokal.md), [`docs/adr/0002-adapter-per-varian.md`](../adr/0002-adapter-per-varian.md), [`docs/adr/0003-gabungkan-laporan-ke-transaksi.md`](../adr/0003-gabungkan-laporan-ke-transaksi.md).
