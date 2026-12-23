# Handoff Desain: Migrasi Sinyal v2 untuk Semua Halaman

Dokumen ini adalah lanjutan dari spesifikasi Home Sinyal v2 (#17) dan mencakup empat rute yang belum dimigrasi, semua overlay, serta state loading, kosong, dan error. Keputusan desain sudah dikunci bersama pengguna.

## Keputusan terkunci

1. **Cakupan lengkap**: `/reports`, `/transactions`, `/money-flow`, `/reviews`, semua dialog/drawer/PDF viewer, dan seluruh state ikut Sinyal v2.
2. **Urutan**: shell Sinyal bersama + **Reports & data** dulu, lalu **Transactions**, **Money flow**, **Reviews**. Home ikut memakai shell bersama tanpa mengubah tampilannya.
3. **Bahasa**: semua UI yang dimigrasi berbahasa Inggris, termasuk dialog, validasi impor, error, toast, dan PDF viewer. `GLOSSARY.md` tetap berbahasa Indonesia dan tiap istilah punya `_Label_` Inggris.
4. **Navigasi**: 4 tujuan utama di rail dan bottom nav: **Home**, **Money flow**, **Transactions**, **Reports & data**. **Reviews** adalah tombol inbox di topbar dengan badge, bukan item kelima bottom nav.
5. **Kedalaman**: reskin penuh dengan IA, alur, dan fitur yang ada. Tidak ada fitur baru, tidak ada mode terang. Perbaikan hanya untuk keterbacaan dan aksesibilitas yang ditemukan.
6. **Overlay**: dialog Sinyal di tengah layar desktop, sheet layar penuh di ponsel, fokus terkunci, target sentuh minimal 44px di ponsel. FlowDrawer dan PDF viewer ikut gelap. Peta aliran tetap diagram tiga kolom dengan label Inggris dan palet solid; pola garis untuk dana bercampur tetap dipakai karena bukan gradasi.

## Prinsip visual

- Permukaan gelap datar, tanpa gradient di latar, tombol, panel, atau diagram.
- Warna solid untuk status: lime `--sy-accent` hanya untuk aksi utama dan fokus; amber untuk sisa/peringatan; coral untuk bahaya; cyan dan violet untuk pembeda data.
- Bahasa Inggris singkat dan natural. Hindari terjemahan literal dan istilah internal kode.
- Layout stabil: tombol yang tidak tersedia tetap tampil dalam keadaan disabled, bukan hilang.
- Angka memakai `font-variant-numeric: tabular-nums` dan rata kanan di tabel.

### Token (sudah ada di `src/views/home-sinyal.css`)

| Token | Nilai | Pemakaian |
| --- | --- | --- |
| `--sy-bg` | `#090b0e` | Latar aplikasi |
| `--sy-panel` | `#11161c` | Panel dan kartu |
| `--sy-panel-2` | `#161c24` | Subpanel, hover, baris terpilih |
| `--sy-text` | `#f2f5ee` | Teks utama |
| `--sy-muted` | `#95a0ac` | Teks sekunder |
| `--sy-faint` | `#8793a0` | Eyebrow, metadata |
| `--sy-line` | `rgba(255,255,255,0.09)` | Garis panel |
| `--sy-line-strong` | `rgba(255,255,255,0.24)` | Border tombol sekunder |
| `--sy-accent` | `#c8f53f` | Aksi utama, fokus, tautan |
| `--sy-accent-ink` | `#0b0f05` | Teks di atas aksen |
| `--sy-amber` | `#ffb454` | Perlu ditinjau, peringatan |
| `--sy-cyan` | `#62d7e6` | Data masuk / transport |
| `--sy-coral` | `#ff7a66` | Bahaya, pengeluaran |
| `--sy-violet` | `#b8a1ff` | Dana bercampur / kategori rumah |

- Font: `--sy-font` (Segoe UI Variable Text, Segoe UI, system-ui), mono `--sy-mono` untuk eyebrow, angka kecil, label teknis.
- Radius: panel `16px`, filter bar `12px`, tombol/input `8px`, chip `5px`, pill `99px`.
- Tinggi kontrol desktop: select dan tombol `36-38px`. Ponsel: minimal `44px` untuk target sentuh, kecuali kontrol sekunder di topbar yang sudah ada (`36px`) dan tombol ikon `44px`.
- Fokus: `outline: 2px solid var(--sy-accent); outline-offset: 2px`.
- Motion: transisi warna `0.16s ease`; hormati `prefers-reduced-motion`.

## Shell bersama

Ekstrak kerangka dari `HomeView` menjadi komponen bersama (misalnya `src/ui/SinyalShell.tsx` + `src/ui/sinyal.css`), lalu pakai di semua rute yang sudah dimigrasi. Token dipindah dari `.home-shell` ke pembungkus `.rk--sinyal` agar tidak bergantung pada Home.

### Desktop (>= 821px)

- Rail kiri lebar `86px`, sticky setinggi viewport, border kanan `--sy-line`, latar `#0b0e12`.
- Isi rail: brand mark `r`, 4 item navigasi ikon 20px + label, dan avatar `RK` di bawah. Item aktif memakai warna lime dan indikator kiri.
- Topbar `.sy-top` di dalam kolom konten: kiri eyebrow mono uppercase + judul halaman `h1`; kanan tombol **Reviews** dengan badge dan alat khusus halaman.
- Konten `.sy-content`: flex kolom, gap `16px`, padding `22px 28px 18px`.
- Footer `.sy-foot`: `REKON / LOCAL DATA ONLY` dan `NO UPLOAD · NO TELEMETRY`.

### Ponsel (<= 820px)

- Rail disembunyikan. Topbar sticky baris 1: brand mark di kiri, tombol **Reviews** di kanan. Baris 2: judul halaman ringkas di halaman selain Home (Home tetap menampilkan pemilih periode seperti sekarang).
- Bottom nav sticky 4 kolom, tinggi item `50px`, ikon `19px`, label `9px/600`, padding aman `env(safe-area-inset-bottom)`. Item aktif memakai latar `rgba(200,245,63,0.075)` dan teks lime.
- Tombol Reviews tetap di topbar dengan badge; jangan pindahkan ke bottom nav.

### Pola header halaman

- Eyebrow: `SECTION / NAME` (mis. `TRANSACTIONS / ALL`), mono `9.5px`, uppercase, `--sy-faint`.
- Judul: `h1` `20-22px` desktop, `18px` ponsel, weight 600, letter-spacing `-0.02em`.
- Alat utama di kanan: select periode, tombol primer, atau kosong. Filter halaman (bulan, mata uang, Penanda proyek) tetap di dalam konten memakai `.sy-filterbar`, bukan di topbar, kecuali pemilih periode Home yang sudah ada.
- Setiap halaman punya `h1` dengan `tabIndex={-1}` sebagai target fokus setelah navigasi atau penutupan overlay.

## Checkpoint 1: Shell bersama + Reports & data

Rute: `/reports`. Termasuk Home refactor ke shell bersama (tampilan tidak berubah), PDF viewer, dialog hapus, dialog kuota, toast.

### Urutan bagian

1. **Header**: eyebrow `REPORTS / DATA`, judul `Reports & data`.
2. **Import grid** (2 kolom desktop, 1 kolom ponsel):
   - Panel kiri: eyebrow `LOCAL STATEMENT READER`, judul `Read statements straight from PDF.`, lead: `Choose bank statements, digital wallet reports, or Gojek order history. Rekon shows dates, descriptions, transaction types, debits or credits, exact amounts, balances, and the source page.` Tiga poin centang: `Read in this browser`, `No upload`, `Saved in this browser`.
   - Panel kanan berupa dropzone besar (border putus-putus `1.5px --sy-line-strong`, radius `16px`, latar `--sy-panel`):
     - Idle: ikon unggah, judul `Choose or drop PDFs here`, sub `BCA, SeaBank, Jenius, and GoPay statements, or Gojek order history. You can add several files at once.`, tombol utama `Choose files`.
     - Drag: judul `Drop PDFs here`.
     - Busy: spinner, judul `Reading files in this browser...`, sub `Hang tight, text and balances are being checked.` Tombol disembunyikan selama busy.
   - Hint di bawah dengan ikon kunci: `PDFs never leave this device. Imported results are saved automatically in this browser and can be deleted at any time.`
   - Dropzone tetap satu elemen `<button>` yang bisa diaktifkan dengan Enter/Space; drag and drop dipertahankan.
3. **Next-step strip** (hanya jika ada data): panel baris berisi `{n} reports saved · {m} need review` dan tombol `View overview` serta `Reviews ({m})`. Jika `m = 0`, tombol `Reviews (0)` tetap tampil disabled dengan `title="Nothing needs review."`.
4. **Notices**:
   - Storage tidak tersedia: `Browser storage is unavailable` / `Rekon can still read PDFs, but imported results last only until this page closes and will not be saved in this browser.`
   - Error global: `Some files could not be read.` + pesan error.
   - Reading card: spinner + `Reading files...` + `Files stay on this device.`
5. **Verified results**:
   - Header: eyebrow `READ RESULTS`, judul `Transactions from your files`, hitungan `{files} files · {pages} pages`.
   - Ringkasan batch 4 bucket: `Verified`, `Mismatch`, `Unverified`, `Rejected`; tiap bucket memakai panel dengan angka, jumlah transaksi, dan rincian mata uang (`In`, `Out`). Rincian selisih memakai `Expected`, `Recorded`, `Difference`.
   - Kartu laporan: file mark, nama berkas, meta, status chip (`Verified`, `Needs review`, `Rejected`), save state chip (`Saving...`, `Saved`, `Not saved`, `Not saved to browser`), tombol `Delete report` (danger-quiet). Blok pernyataan dan tabel baris mempertahankan isi dan perilaku sekarang; hanya gaya dan bahasanya yang berubah. Chip jenis mutasi: `Transfer`, `Payment`, `Interest`, `Tax`, `Top-up`.
   - Aksi buka halaman sumber tetap membuka PDF viewer Sinyal.
6. **Estimates section** (`Gojek order estimates`): tetap terpisah secara visual dan data, dengan badge `≈ Estimate` dan catatan `Not included in verified totals`. File yang semua pesanannya sudah cocok menampilkan `All {n} orders in this file match a GoPay payment. Details are in Transactions.`
7. **Stored rules panel**: judul `Saved rules`; subbagian `Remembered destination accounts ({n})` dan `Merchant rules ({n})`. Kosong: `No remembered destination accounts yet.` dan `No merchant rules yet.` Aksi `Forget` dan `Delete rule`. Ringkasan `{n} transaction corrections · {m} tagged transactions`.
8. **Storage panel**: judul `Stored in this browser`, hitungan laporan/transactions, `Last saved ...`, tombol `Clear all data` (danger-quiet, disabled jika kosong/tidak tersedia/busy dengan alasan di `title`), catatan cakupan penyimpanan, dan `<details>` `Storage details` berisi poin yang sama seperti sekarang dalam bahasa Inggris.
9. **Footer** sama dengan Home.

### State kosong dan error

- Belum ada laporan dan belum ada error: panel info `What Rekon shows` dengan tiga kolom: `Transactions read`, `Source for every row`, `Balance check`, lalu catatan format yang didukung.
- Semua state kosong memakai `.sy-panel .sy-empty-state`: judul `18px/600`, isi `--sy-muted`, CTA utama rata kiri, tinggi minimal `40px` desktop dan `44px` ponsel.

### Overlay di checkpoint ini

- **PDF picker/viewer**: dialog gelap; status `Reading files in this browser only`, `Checking file match...`, `File matches a saved report.`, `File does not match`, `File could not be read`; kanvas PDF di latar gelap, kontrol terang, tombol tutup `44px` di ponsel. Di ponsel menjadi sheet layar penuh.
- **Delete report**: judul `Delete this report?`, subjek nama berkas + meta, `Impact on this report` bila ada, catatan bahwa transaksi yang juga ada di laporan lain dipertahankan, tombol `Cancel` dan `Delete report`.
- **Delete all data**: judul `Delete all Rekon data?`, daftar dampak, checkbox `I understand this data cannot be restored`, tombol `Delete all data` disabled sampai checkbox dicentang.
- **Quota / save failure**: judul `Browser storage is full` atau `Results not saved yet`; tombol `Got it` dan `Try saving again`.
- **Toast**: gelap, teks terang, posisi bawah tengah di atas bottom nav, `role="status"`, durasi dan perilaku sama.

### Kriteria lulus

- Semua teks UI di `/reports` berbahasa Inggris, termasuk dialog, toast, dan error.
- Alur impor dengan PDF sintetis, drag/drop, tombol keyboard, dan busy state berfungsi seperti sebelumnya.
- Hapus satu laporan dan hapus semua data tetap meminta konfirmasi dan fokus awal di `Cancel`.
- Home tetap identik secara visual setelah memakai shell bersama; navigasi aktif di 4 rute benar.
- Desktop dan ponsel 360px: tidak ada overflow horizontal; tombol minimal 44px di ponsel; kontras teks AA; 0 gradient.

## Checkpoint 2: Transactions

Rute: `/transactions`. Termasuk CategoryDialog dan ProjectTagDialog.

### Layout

- Header: eyebrow `TRANSACTIONS / ALL`, judul `Transactions`, lead `Every transaction Rekon counts, with source evidence you can open.`
- Filter bar bersama: `Month` (dengan stepper `Previous month` / `Next month`), `Currency`, `Project tag`. Opsi proyek: `All transactions`, `No project tag`, dan nama tag. Tombol `Clear project filter` muncul hanya saat filter proyek aktif.
- Baris kontrol: kiri `Showing 1-50 of {n} transactions` (live region), kanan label `Show` + select jenis transaksi dengan opsi: `All transaction types`, `Spending`, `Income`, `Internal transfers`, `Card principal repayments`, `Interest & fees`, `Untracked funds`, `Needs review`.
- Tabel desktop 6 kolom: `Date`, `Description`, `Category`, `Project tag`, `Amount`, `Evidence`.
  - Date: tanggal, jam, dan `Posted {date}` bila berbeda.
  - Description: deskripsi asli, chip jenis transaksi, `Matches Gojek order` bila cocok, dan akun.
  - Category: tombol kategori + `Category source: {source}`; `Not applicable` untuk non-Pengeluaran.
  - Project tag: tombol tag atau `+ Project tag`; `Not applicable` untuk non-Pengeluaran.
  - Amount: rata kanan, tabular, coral untuk debit dan cyan untuk kredit.
  - Evidence: tombol `{n} evidence` dengan `aria-expanded`; baris bukti terbuka di bawahnya dengan `Evidence 1`, dst.
- Ponsel: tabel menjadi daftar kartu per transaksi. Urutan kartu: baris atas tanggal + nominal, deskripsi + chip, lalu baris `Category` dan `Project tag` yang bisa ditekan, terakhir tombol bukti. Jangan memaksa scroll horizontal untuk tabel utama. Header kartu memakai label kecil `--sy-faint` untuk field.
- Tombol `Show 50 more transactions ({remaining})`; setelah habis fokus pindah ke `All transactions shown.`

### Empty states

- Belum ada data: `No transactions yet.` / `Import a report first.` / CTA `Add a report` ke `/reports`.
- Filter tidak menghasilkan: `No transactions for this filter.` / `Change the month, currency, or project tag.` + tombol `Clear project filter` bila filter proyek aktif.

### Dialog

- **CategoryDialog**: judul `Change category`; subjek `{date} · {merchant or 'Unnamed merchant'} · {amount}`; `Category source: {source}`; strip prioritas `Transaction correction → Merchant rule → Default`; fieldset `Choose a category` dengan radio; bantuan aturan merchant; tombol `Remove transaction correction` (danger-quiet bila ada koreksi), `Cancel`, `Save merchant rule`, `Save for this transaction` (primary). State busy memakai spinner dan teks `Saving...`; error di slot alert.
- **ProjectTagDialog**: judul `Project tag`; subjek tanggal, keterangan, nominal; penjelasan `Optional. Add a tag to filter costs tied to a specific job. Project tags are separate from Category and apply only to this transaction.`; pilihan `No project tag`, daftar tag yang ada, input `Create a new tag` dengan placeholder `Enter a tag name`; pesan `This project tag already exists.`; error `Enter a project tag name.`; tombol `Cancel`, `Save tag`.

### Kriteria lulus

- Semua label, opsi jenis transaksi, dialog, dan empty state berbahasa Inggris.
- Filter bulan, mata uang, proyek, dan jenis transaksi bekerja sama seperti sekarang.
- Edit kategori dan tag proyek tersimpan, error muncul di dialog, fokus kembali ke pemicu saat ditutup.
- Di 360px tabel berubah jadi kartu tanpa scroll horizontal; target sentuh minimal 44px.

## Checkpoint 3: Money flow

Rute: `/money-flow`. Termasuk `FlowMapSvg`, `FlowList`, `FlowDrawer`.

### Layout

- Header: eyebrow `MONEY FLOW / MAP`, judul `Money flow`, lead `Select a path to see its transactions and source evidence.`
- Filter bar yang sama dengan Transactions.
- Metrics bar: `Spending {amount}`, `Internal transfers {amount} (not included in Spending)` atau `Project tag: {label}`, dan `{n} accounts with mixed funding`.
- Catatan transfer internal saat ada: `Internal transfer paths show money moving between your own accounts or wallets. The amount does not add to combined Spending.`
- Kartu diagram `.sy-panel`:
  - SVG tiga kolom dengan judul kolom Inggris: `EXTERNAL SOURCES`, `ACCOUNTS & WALLETS`, `DESTINATIONS`. Label jalur, nominal, dan glyph `⇄` tetap.
  - Warna jalur solid: masuk `--sy-cyan`, keluar `--sy-coral`, transfer internal `--sy-violet`, dana belum terlacak `--sy-amber`, pelunasan pokok netral `--sy-muted`. Overlay dana bercampur tetap pola garis miring (bukan gradient) dengan warna amber.
  - Focus/hover jalur memakai outline lime; jalur terpilih lebih tebal; klik/Enter/Space memilih jalur.
  - Legenda: `Income`, `Spending`, `Internal transfer`, `Untracked funds`, `Card principal (not Spending)`, `Mixed funding` dengan badge `?`.
  - Catatan legenda `? Mixed funding: ...` dan catatan filter proyek: `Spending destinations are filtered to project tag "{label}". Accounts, internal transfers, and Income stay visible as funding context.`
- FlowList: `<details>` `Paths ({n})`; di ponsel terbuka otomatis, di desktop tertutup. Grup per sumber, tombol baris `{source} → {target}` dengan chip jenis, catatan transfer internal, badge `Mixed funding`, dan nominal. State terpilih memakai latar `--sy-panel-2` + border lime.
- FlowDrawer: panel samping kanan desktop (`min(520px, 100vw)`), sheet layar penuh di ponsel. Header eyebrow `PATH EVIDENCE`, judul `{from} to {to}`, tombol tutup `44px` dengan `aria-label="Close path details"`. Isi: nominal + chip jenis + `⇄ Does not add to Spending`; periode `{n} transactions · {start} – {end}`; role note; kotak `Mixed funding` dengan ikon `?`; `Funding context` (maks 5, `See all in Paths`); `Transactions on this path ({n})` berisi kartu transaksi dengan tanggal, nominal, deskripsi, chip, akun, dan `Source evidence` (`Outgoing from ...`, `Incoming to ...`, atau `Related side ...`). Aksi bawah: `Open transfer in Reviews` untuk `needs-review`, atau `Close`.

### Empty states

- Belum ada laporan: `No money flow to show yet.` / `Import a report first so Rekon can map how funds move.` / `Add a report`.
- Hanya perkiraan: `Gojek orders without payment evidence cannot be drawn on Money flow yet.` + `See estimates in Reports & data`.
- Tidak ada aliran untuk filter: `No money flow for this filter.` / `Change the month, currency, or project tag.` + `Clear project filter`.

### Kriteria lulus

- Diagram dan legenda sepenuhnya berbahasa Inggris, tanpa gradient.
- Keyboard: Tab mencapai setiap jalur, Enter/Space memilih, Esc menutup drawer dan fokus kembali ke jalur atau judul.
- Di 360px FlowList menjadi tampilan utama dan diagram tetap bisa digeser tanpa merusak layout.
- Drawer gelap, target sentuh 44px, kontras AA.

## Checkpoint 4: Reviews

Rute: `/reviews`. Termasuk tiga kartu review dan `RememberAccountDialog`.

### Layout

- Header: eyebrow `REVIEWS / QUEUE`, judul `Reviews`, lead `Check the evidence before merging, matching, or marking transfers.` dan sub `Decisions are saved in this browser.`
- Notice sesi: `Browser storage is unavailable.` / `Decisions and corrections last only until this page closes.`
- Tab (`role="tablist"`): `Needs review ({n})` dan `Decided ({n})`. Keyboard panah kiri/kanan, Home/End tetap seperti sekarang.
- Panel pending:
  - Empty belum ada laporan: eyebrow `NO DATA YET`, `No reports to review yet`, `Import reports first to check possible duplicates, GoPay-Gojek matches, and transfers.`, CTA `Add a report`.
  - Semua beres: ikon centang, `Nothing needs review`, `All duplicate candidates, GoPay-Gojek matches, and outgoing transfers are decided.`, CTA `Open Reports & data`.
  - Tiga seksi dengan hitungan kandidat: `Possible duplicate transactions`, `GoPay and Gojek matches`, `Transfers to review`. Tombol `Show {n} more candidates`.
- Kartu duplikat: eyebrow `Possible duplicate transaction`, judul `Is this the same transaction?`, meta nominal · tanggal, chip `{n} source evidence`, deskripsi `The date and amount match. Check the source evidence to confirm both records come from one transaction.`, perbandingan `Evidence 1` / `Evidence 2` (fakta `Date`, `Amount`, `Description`, `Source ID`), `<details>` `+ {n} more evidence`, tombol `Merge` (primary) dan `Keep separate`.
- Kartu GoPay-Gojek: eyebrow `GoPay and Gojek match`, judul `Is this payment for this order?`, chip `Needs review`, deskripsi `This GoPay payment may relate to this Gojek order. Compare the date, time, amount, and merchant.`, panel `GoPay · amount source` (`Time`, `Description`, `Method`, `Amount`) dan `Gojek · details source` (`Time`, `Service`, `Merchant`, `Order no.`, `Method`), catatan `Payment amount from GoPay. Order details from Gojek.`, alasan: `Same amount`, `Same method`, `Time difference {n} minutes`, `Merchant matched` / `Merchant not matched yet`; tombol `Confirm match` dan `Separate`; footnote `If separated, the Gojek order stays an estimate and does not add to Spending.`
- Kartu transfer: eyebrow `Transfer to review`, judul `Transfer to your own account?`, chip `Needs review`, deskripsi `The destination account statement has not been imported. If this destination is yours, mark it as an internal transfer.`, panel `Outgoing source` dengan rute `{source} → destination: {destination} (not imported)`, deskripsi, evidence chip; kotak `Fee info` bila ada biaya: `The transfer amount does not add to combined Spending. Admin fees still count as Spending ({amount}).`; tombol `Mark once` (primary), `Remember destination`, `Not an internal transfer`, dan `Cancel` saat mode edit; bantuan `Mark only this transfer as an internal transfer.` dan `Mark this transfer as an internal transfer and remember the destination as yours in this browser.`; bila tidak bisa diingat: `The destination account identity cannot be confirmed yet. A similar name alone is not enough to remember this account.`
- Panel decided: seksi edit `Change marking` dengan kartu transfer mode edit, lalu daftar `Decided` (`{n} decisions`) dengan baris yang bisa `Undo` (dan `Edit` untuk transfer). Empty: `No saved decisions yet` / `Decisions you save will appear here and can be undone.`

### Dialog

- **RememberAccountDialog**: judul `Remember this destination account?`, subjek label rekening + `Source ID {id}`, isi `This transfer and other transfers to the same account will be treated as internal transfers. This rule is saved in this browser and can be forgotten in Reports & data.`, catatan `{n} other undecided transfers will move with it.` atau `No other transfers to this account in the current data.`, tombol `Cancel`, `Remember account`.

### Kriteria lulus

- Semua teks, alasan pencocokan, dan dialog berbahasa Inggris.
- Keputusan merge, separate, confirm, mark once, remember, not internal, undo, dan edit tetap bekerja serta tersimpan di browser.
- Tab dan kartu bisa dipakai dengan keyboard; fokus awal dialog di `Cancel`; error tampil di kartu/dialog.
- Kartu bertumpuk rapi di 360px; tombol aksi wrap tanpa terpotong; target sentuh 44px.

## Aturan overlay dan interaksi

- Semua dialog memakai `<dialog>` native dan `useModalDialog` yang sudah ada; jangan ganti mekanisme fokus dan Esc.
- Desktop: dialog di tengah, lebar `min(560px, calc(100vw - 32px))`, radius `16px`, latar `--sy-panel`, border `--sy-line`, padding `22px`. Dialog konfirmasi destruktif memakai ikon coral dan tombol `--sy-danger` (coral solid, tinta gelap) atau danger-quiet untuk pemicu.
- Ponsel (<= 640px): dialog menjadi sheet layar penuh (`inset: 0`, radius `0`, padding `18px`, header sticky dengan tombol tutup `44px`, aksi di bawah dalam grid 2 kolom atau kolom tunggal). Body scroll di dalam sheet, fokus tetap terkunci.
- Tombol ikon (tutup, hapus) minimal `44x44px` di ponsel dengan area klik yang cukup.
- Drawer FlowDrawer dan PDF viewer mengikuti aturan sheet yang sama.
- Toast dan live region tidak boleh menutupi bottom nav atau tombol aksi sheet.
- Semua teks error memakai `role="alert"` atau `role="status"` sesuai konteks; tombol sibuk menampilkan spinner dan teks progres.

## Peta salinan istilah (ID → EN)

| Istilah / teks | Label Inggris |
| --- | --- |
| Pengeluaran | Spending |
| Arus kas | Cash flow |
| Arus kas bersih | Net cash flow |
| Transfer internal | Internal transfer |
| Dana belum terlacak | Untracked funds |
| Penanda proyek | Project tag |
| Kategori | Category |
| Pencocokan | Matching |
| Deduplikasi | Deduplication |
| Varian laporan | Report variant |
| Tanggal belanja | Spending date |
| Peta aliran dana | Money flow |
| Laporan & data | Reports & data |
| Tinjauan | Reviews |
| Perlu ditinjau | Needs review |
| Tambah laporan | Add a report |
| Hapus laporan | Delete report |
| Aturan merchant | Merchant rule |
| Rekening tujuan yang diingat | Remembered destination account |
| Simpan aturan merchant | Save merchant rule |
| Simpan untuk transaksi ini | Save for this transaction |
| Hapus koreksi khusus | Remove transaction correction |
| Gabungkan | Merge |
| Tetap terpisah | Keep separate |
| Konfirmasi pasangan | Confirm match |
| Pisahkan | Separate |
| Tandai sekali | Mark once |
| Ingat rekening tujuan | Remember destination |
| Bukan transfer internal | Not an internal transfer |
| Urungkan | Undo |
| Ubah penandaan | Change marking |

## Peta berkas

- `src/views/home-sinyal.css` → jadikan `src/ui/sinyal.css` (atau tambah file impor) dan lepaskan token dari `.home-shell`; pertahankan kompatibilitas kelas `sy-*`.
- `src/views/HomeView.tsx` → pakai `SinyalShell`; hapus salinan rail/topbar/bottomnav dari Home.
- `src/ui/AppNav.tsx` → tidak dipakai lagi setelah semua rute dimigrasi; hapus atau biarkan sampai checkpoint terakhir.
- `src/App.tsx` → bungkus rute dengan shell bersama; migrasikan seksi Laporan & data, `BatchResults`, `EstimatesSection`, `StoragePanel`, `DeleteReportDialog`, `DeleteAllDialog`, `QuotaDialog`, `Toast`.
- `src/views/TransaksiView.tsx` + `src/dialogs/CategoryDialog.tsx` + `src/dialogs/ProjectTagDialog.tsx`.
- `src/views/PetaView.tsx`, `FlowMapSvg.tsx`, `FlowList.tsx`, `FlowDrawer.tsx`.
- `src/views/TinjauanView.tsx`, `src/review/*`, `src/dialogs/RememberAccountDialog.tsx`, `ForgetAccountDialog.tsx`, `RuleDeleteDialog.tsx`.
- `src/PdfViewerDialog.tsx`.
- `src/ui/FilterBar.tsx`, `src/ui/Evidence.tsx`, `src/dialog.ts` (gaya Sinyal, logika tetap).
- `src/styles.css` → hapus aturan lama yang sudah tidak terpakai setelah checkpoint terakhir, tanpa menghapus gaya yang masih dipakai halaman belum dimigrasi.

## Kriteria lulus keseluruhan

- Empat rute + semua overlay dan state berbahasa Inggris, tema gelap Sinyal v2, tanpa gradient.
- Tidak ada perubahan perhitungan, penyimpanan, atau alur data; tes yang ada tetap lulus.
- `pnpm run check`, `pnpm run build`, dan `pnpm run verify:browser` lulus; verifikasi browser memeriksa desktop dan ponsel 360px untuk setiap checkpoint.
- Aksesibilitas: urutan heading benar, semua kontrol punya nama, fokus terlihat, dialog mengembalikan fokus, kontras AA, target sentuh 44px di ponsel.
- Tidak ada data asli, PDF, atau identitas nyata di commit, tiket, atau artefak tes; semua contoh sintetis.
- Working tree bersih dan satu commit per checkpoint.

## Di luar cakupan

- Fitur baru, perubahan perhitungan, atau perubahan skema penyimpanan.
- Mode terang atau pengaturan tema.
- Grafik Home, perbandingan antarbulan, dan antrean Review di Home (tetap pekerjaan lanjutan #17).
- Penggantian stack atau penambahan dependency UI baru.

## Pembaruan: Provisional totals ringkas di Home

Permintaan lanjutan: di desktop, Provisional totals tidak lagi berupa panel lebar penuh di bawah filter. Peringatan menjadi satu chip amber di baris yang sama dengan dropdown Currency dan Project tag, sehingga kartu Net cash flow naik dan ruang vertikal lebih hemat. Semua alasan, berkas terdampak, dan tautan aksi tetap tersedia saat chip dibuka.

### Anatomi dan perilaku

- Struktur: `<section className="sy-provisional" data-provisional="true">` tetap dipertahankan, di dalamnya `<details className="sy-provisional__details">` dengan `<summary>` sebagai chip dan panel detail di bawahnya. Letakkan section ini sebagai anak terakhir `.sy-home-filters`.
- Summary berisi ikon peringatan 14px, label `Provisional totals`, pill jumlah alasan, teks tersembunyi `reasons` untuk pembaca layar, dan chevron yang berputar 180 derajat saat terbuka. Semua teks alasan dan tautan aksi tetap dirender di DOM agar tes statis yang ada tetap lulus.
- Desktop (>= 821px): `.sy-home-filters { position: relative; }`. `.sy-provisional { position: relative; margin-left: auto; }`. Chip setinggi `34px`, sama dengan select. Panel detail `position: absolute; right: 0; top: calc(100% + 8px); width: min(450px, calc(100vw - 48px)); z-index: 20;`, jadi tidak mendorong layout dan hanya menimpa konten di bawahnya saat dibuka.
- Ponsel (<= 820px): `.sy-provisional { flex: 1 1 100%; margin-left: 0; }`. Summary menjadi baris penuh setinggi `44px` dengan chevron di kanan. Panel detail kembali `position: static`, lebar penuh, `margin-top: 8px`, tanpa bayangan.
- Interaksi: `<details>/<summary>` native untuk Enter/Space dan pembaca layar. Esc menutup panel dan mengembalikan fokus ke summary. Klik di luar panel menutup panel. Saat tidak ada alasan sementara, section tidak dirender sama sekali.

### Visual

- Chip: border `1px solid rgba(255,180,84,.36)`, latar `rgba(255,180,84,.07)`, teks `--sy-amber`, radius `8px`, font `11.5px/600`, padding `0 10px 0 11px`, gap `7px`. Hover: border `--sy-amber`, latar `rgba(255,180,84,.12)`. Fokus memakai outline lime global `2px`.
- Pill jumlah: `min-width: 18px; height: 18px; padding: 0 5px; border-radius: 99px; background: rgba(255,180,84,.16); font-family: var(--sy-mono); font-size: 9px; font-weight: 600;`.
- Panel: latar `--sy-panel`, border `1px solid rgba(255,180,84,.36)`, border kiri `2px solid var(--sy-amber)`, radius `12px`, padding `14px 16px 15px`, bayangan `0 14px 36px rgba(0,0,0,.5)` di desktop.
- Judul panel `Some figures may still change` `13.5px/600`; daftar alasan `11px`, warna `--sy-muted`, marker amber; berkas terdampak memakai mono `8.5px`, warna `--sy-faint`; tombol aksi memakai `.sy-btn--small` setinggi `30px` di desktop dan `40px` di ponsel.

### Kriteria lulus

- Dengan alasan sementara di desktop, Home menampilkan satu chip `34px` di baris yang sama dengan Currency dan Project tag, di kanan. Tidak ada panel provisional lebar penuh di keadaan tertutup; Net cash flow langsung terlihat di bawah baris filter.
- Klik, Enter, atau Space membuka panel berisi semua alasan, `Affected files:`, dan tautan aksi yang sesuai konteks (`Add a report`, `View source reports`, `Open Review`). Esc dan klik di luar menutup panel, fokus kembali ke summary.
- Dengan filter proyek aktif, `Clear project filter` tetap tampil di dekat dropdown dan chip tetap di baris yang sama; jika ruang tidak cukup, chip boleh turun baris tetapi tetap rata kanan.
- Di ponsel 360px, chip menjadi baris penuh `44px` di bawah filter dan panel terbuka di bawahnya tanpa overflow horizontal.
- Tanpa alasan sementara, chip tidak muncul. `data-provisional="true"`, semua teks alasan, dan tes `tests/home-sinyal.test.tsx` tetap lulus.
- Tidak ada gradient, kontras AA, dan fokus terlihat.

Mockup acuan: `C:\Users\rizar\OpenBot\Shared\rekon-home-provisional-compact-preview.html`.
