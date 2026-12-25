# Handoff Desain: Migrasi Sinyal v2 untuk Semua Halaman

Dokumen ini adalah lanjutan dari spesifikasi Home Sinyal v2 (#17) dan mencakup empat rute yang belum dimigrasi, semua overlay, serta state loading, kosong, dan error. Keputusan desain sudah dikunci bersama pengguna.

## Keputusan terkunci

1. **Cakupan lengkap**: `/` (Home), `/cashflow`, `/transactions` (gabungan daftar transaksi, keputusan `Needs decision`, dan impor/sumber `Sources` sesuai [ADR-0003](../adr/0003-gabungkan-laporan-ke-transaksi.md)), semua dialog/drawer/PDF viewer, serta seluruh state ikut Sinyal v2.
2. **Urutan**: shell Sinyal bersama + Home, lalu **Transactions** (termasuk keputusan dan sumber/impor), dan **Cashflow**.
3. **Bahasa**: semua UI yang dimigrasi berbahasa Inggris, termasuk dialog, validasi impor, error, toast, dan PDF viewer. `GLOSSARY.md` tetap berbahasa Indonesia dan tiap istilah punya `_Label_` Inggris.
4. **Navigasi**: 3 tujuan utama di rail dan bottom nav: **Home**, **Cashflow**, **Transactions**. Baik **Reviews** maupun **Reports** digabung ke **Transactions** sebagai mode `Needs decision` dan `Sources`; tombol Reviews di topbar dihapus dan badge kandidat tertunda berada di item nav `Transactions`.
5. **Kedalaman**: reskin penuh plus penyederhanaan IA (3 menu utama, 3 mode di Transactions, daftar berkas terkelompok per penyedia & jenis produk, dan tabel mentah *collapsible*). Tidak ada mode terang. Perbaikan keterbacaan dan aksesibilitas tetap dijaga.
6. **Overlay**: dialog Sinyal di tengah layar desktop, sheet layar penuh di ponsel, fokus terkunci, target sentuh minimal 44px di ponsel. FlowDrawer dan PDF viewer ikut gelap. Peta aliran tetap diagram tiga kolom dengan label Inggris dan palet solid; pola garis untuk dana bercampur tetap dipakai karena bukan gradasi.

## Prinsip visual

- Permukaan gelap datar, tanpa gradient di latar, tombol, panel, atau diagram.
- Warna solid untuk status: lime `--sy-accent` hanya untuk aksi utama dan fokus; amber untuk sisa/peringatan; coral untuk bahaya; cyan dan violet untuk pembeda data.
- Bahasa Inggris singkat dan natural. Hindari terjemahan literal dan istilah internal kode.
- Layout stabil: tombol yang tidak tersedia tetap tampil dalam keadaan disabled, bukan hilang.
- Angka memakai `font-variant-numeric: tabular-nums` dan rata kanan di tabel.

### Token (sudah ada di `src/ui/sinyal.css`)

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

- Rail kiri sticky setinggi viewport, border kanan `--sy-line`, latar `#0b0e12`. Detail sidebar ada di bagian berikut.
- Topbar `.sy-top` di dalam kolom konten: judul halaman `h1` (tanpa eyebrow); kanan alat khusus halaman (misal pemilih periode di Home). Tidak ada tombol Reviews di topbar.
- Konten `.sy-content`: flex kolom, gap `16px`, padding `22px 28px 18px`.
- Footer `.sy-foot`: satu baris `Local data only · no upload · no telemetry`.

### Sidebar desktop Sinyal v2 (dikunci)

Cakupan: desktop saja. Mobile (`<= 820px`) tidak berubah: rail disembunyikan, bottom nav dan topbar tetap.

**Lebar dan breakpoint**

| Viewport | Layout | Sidebar | Aturan |
| --- | --- | --- | --- |
| `>= 1200px` | Expanded | `220px` | `.sy-app { grid-template-columns: 220px minmax(0, 1fr); }` |
| `821-1199px` | Slim rail | `86px` | `.sy-app { grid-template-columns: 86px minmax(0, 1fr); }` |
| `<= 820px` | Mobile | disembunyikan | Rail `display: none`; bottom nav dan topbar tidak berubah |

**Isi dan struktur**

- Brand header: expanded memakai lockup horizontal mark `r` `38px` + wordmark `rekon.`; slim memakai mark + label mono `REKON` bertumpuk. Tanpa tagline.
- Navigasi: 3 item berurutan **Home** (`./`), **Cashflow** (`cashflow`), **Transactions** (`transactions`). Item aktif memakai `aria-current="page"` dan kelas `.is-active`.
- Ikon: Lucide (`lucide-react`, grid 24px, stroke 2px, round caps, ISC): `House`, `Waypoints`, `ReceiptText` untuk 3 item. Ikon `ChartColumn` tidak lagi dipakai di shell setelah `Reports` digabung ke `Transactions`. Brand mark `r` tetap custom; ekspor `SvgIcon` dan `CircleAlertIcon` dipertahankan untuk konten.
- Bawah sidebar kosong. Hapus `.sy-rail__foot` dan `.sy-avatar` (`RK`) dari `SinyalShell.tsx` beserta CSS-nya. Rekon belum punya konsep avatar pengguna, jadi tidak ada pengganti, inisial cadangan, atau placeholder. Tidak ada label section, tag, atau copy tambahan di sidebar.
- **Reviews** dan **Reports** bukan halaman atau item nav tersendiri; keputusan tertundanya tampil di mode `Needs decision`, sedangkan impor dan pengelolaan **Laporan sumber** tampil di mode `Sources` pada halaman Transactions. Badge jumlah kandidat tertunda berada di item nav `Transactions` (lihat Checkpoint 2).

**Metrik expanded (`>= 1200px`)**

- `.sy-rail__inner`: padding `20px 14px 16px`, gap `12px`, `align-items: stretch`.
- Brand horizontal: `padding: 0 6px`, gap `10px`; mark `38px`, radius `11px`; wordmark `21px/600`, letter-spacing `-0.045em`.
- Nav: `margin-top: 10px`, gap `6px` (jarak efektif dari brand `22px`).
- Item: flex row, align center, gap `12px`, `min-height: 44px`, padding `10px 12px`, radius `12px`, border `1px solid transparent`, font `13.5px/600`, line-height `1.25`, letter-spacing `-0.01em`, `white-space: nowrap`, teks rata kiri. Label span tanpa `max-width`.
- Ikon `20px`.

**Metrik slim (`821-1199px`)**

- `.sy-rail__inner`: padding `18px 8px 15px`, gap `18px`, `align-items: center`.
- Brand bertumpuk: gap `7px`; mark `38px`; label mono `REKON` `8px/600`, letter-spacing `0.2em`, `--sy-faint`.
- Nav: `margin-top: 10px`, gap `7px`.
- Item: flex column, align center, justify center, gap `6px`, `min-height: 59px`, padding `9px 3px 8px`, radius `12px`, font `10px/600`, line-height `1.22`, text-align center, `white-space: normal`. Label `max-width: 60px` (boleh dua baris).
- Ikon `20px`.

**State set (WCAG 2.2 AA)**

| State | Surface | Teks + ikon | Aturan dan kontras |
| --- | --- | --- | --- |
| Rest | transparan | `--sy-muted` `#95a0ac` | Default; `7.28:1` di atas rail `#0b0e12`. Menggantikan rest text lama `#7c8794` (`5.30:1`). |
| Hover | `--sy-panel-2` `#161c24`, border `1px --sy-line` | `--sy-text` `#f2f5ee` | Hanya `@media (hover: hover)`; `15.56:1` di atas panel. Jangan aktif di perangkat sentuh. |
| Pressed (`:active`) | `rgba(200, 245, 63, 0.14)` di atas rail (`#252e18`) | `--sy-accent` `#c8f53f` | Feedback pointer-down sesaat; `11.19:1`. Tanpa perubahan layout atau transform. |
| Current (`.is-active`, `aria-current="page"`) | `--sy-accent` `#c8f53f` solid | `--sy-accent-ink` `#0b0f05` | Hanya satu item; `15.29:1`. Tanpa left bar dan tanpa gradient. Hover pada item current mempertahankan blok lime; pressed memakai fill `#b4df34` dengan ink (`12.49:1`). |
| Focus-visible | mempertahankan surface saat ini | mempertahankan teks saat ini | `outline: 2px solid var(--sy-accent); outline-offset: 2px;` di semua item; `15.28:1` terhadap rail; tidak terpotong padding rail (padding minimum `8px`, outline total `4px`). |
| Disabled | tidak berlaku | - | Tautan sidebar tidak pernah disabled; jangan tambahkan state disabled semu. |

- Urutan prioritas state: focus ring > current > pressed > hover > rest.
- Motion: transisi hanya `background-color`, `color`, `border-color` `140ms ease`; tanpa animasi transform atau lebar; matikan seluruh transition di `prefers-reduced-motion: reduce`.
- Forced colors: `.sy-rail__item.is-active { border-color: Highlight; }` dan `outline-color: Highlight` untuk `:focus-visible`.
- Target: item expanded minimal `44px`, slim minimal `59px`, lebar penuh; memenuhi target size WCAG 2.2 AA dan panduan `44px`.
- Hapus rule `.sy-rail__item::before` (indikator kiri lama) karena state current sekarang memakai blok lime solid.
- Tidak ada gradient. Tint pressed adalah fill alpha datar, bukan gradient.

**Verifikasi implementasi (untuk Pipin)**

- Unit test: pertahankan kelas `.sy-rail__item`, `.sy-bottomnav__item`, label `<span>`, dan href (`./`, `cashflow`, `transactions`) karena tes dan `scripts/verify-browser.mjs` membacanya. Tidak ada tes yang menyebut avatar atau `RK`.
- Browser verify tambahan: lebar rail `220px` di `1440px` dan `86px` di `1024px`; label expanded satu baris; `.sy-rail__foot` dan `.sy-avatar` tidak ada; tidak ada teks `RK` di rail; item current memakai background `rgb(200, 245, 63)` dan teks `rgb(11, 15, 5)`; hover memakai `rgb(22, 28, 36)`; `:focus-visible` memakai outline `2px` lime dengan offset `2px`; pressed memakai tint lime; state dan layout mobile `<= 820px` memakai 3 kolom; tidak ada gradient; `prefers-reduced-motion` mematikan transisi.
- Screenshot minimal: `1440`, `1200`, `1199`, `1024`, `820`, dan `360px`.
- State sheet referensi: `rekon-sidebar-states-preview.html` di folder Shared OpenBot.

### Ponsel (<= 820px)

- Rail disembunyikan. Topbar sticky baris 1: brand mark di kiri dan alat khusus halaman bila ada (mis. pemilih periode di Home, tombol `Import PDF` di Transactions). Baris 2: judul halaman ringkas di halaman selain Home (Home tetap menampilkan pemilih periode seperti sekarang). Tidak ada tombol Reviews di kanan.
- Bottom nav sticky 3 kolom (`Home`, `Cashflow`, `Transactions`), tinggi item `50px`, ikon `19px`, label `9px/600`, padding aman `env(safe-area-inset-bottom)`. Item aktif memakai latar `rgba(200,245,63,0.075)` dan teks lime. Badge kandidat tertunda tampil di item `Transactions`.
- Topbar tidak memiliki tombol Reviews; keputusan tertunda diakses lewat item nav `Transactions` → mode `Needs decision`, sedangkan impor dan daftar berkas melalui tombol `Import PDF` di baris tab `Transactions` atau mode `Sources`.

### Pola header halaman

- Judul: `h1` `20-22px` desktop, `18px` ponsel, weight 600, letter-spacing `-0.02em`.
- Alat utama di kanan: select periode, tombol primer, atau kosong. Filter halaman (bulan, mata uang, Penanda proyek) tetap di dalam konten memakai `.sy-filterbar`, bukan di topbar, kecuali pemilih periode Home yang sudah ada.
- Setiap halaman punya `h1` dengan `tabIndex={-1}` sebagai target fokus setelah navigasi atau penutupan overlay.

## Checkpoint 1: Shell bersama + Overlay & Komponen Sumber

> **Pembaruan ([ADR-0003](../adr/0003-gabungkan-laporan-ke-transaksi.md)):** Halaman `/reports` tidak lagi berdiri sendiri dan digabung ke halaman **Transactions** sebagai mode **`Sources (m)`** (spesifikasi lengkap ada di **Checkpoint 2**). Bagian di bawah ini tetap menjadi rujukan untuk overlay impor/hapus/PDF viewer dan *empty state* onboarding saat 0 berkas.

### Overlay di checkpoint ini

- **PDF picker/viewer**: dialog gelap; status `Reading files in this browser only`, `Checking file match...`, `File matches a saved report.`, `File does not match`, `File could not be read`; kanvas PDF di latar gelap, kontrol terang, tombol tutup `44px` di ponsel. Di ponsel menjadi sheet layar penuh.
- **Delete report**: judul `Delete this report?`, subjek nama berkas + meta, `Impact on this report` bila ada, catatan bahwa transaksi yang juga ada di laporan lain dipertahankan, tombol `Cancel` dan `Delete report`.
- **Delete all data**: judul `Delete all Rekon data?`, daftar dampak, checkbox `I understand this data cannot be restored`, tombol `Delete all data` disabled sampai checkbox dicentang.
- **Quota / save failure**: judul `Browser storage is full` atau `Results not saved yet`; tombol `Got it` dan `Try saving again`.
- **Toast**: gelap, teks terang, posisi bawah tengah di atas bottom nav, `role="status"`, durasi dan perilaku sama.

### State kosong onboarding (0 laporan)

- Saat 0 laporan, membuka `/transactions` tanpa parameter otomatis menampilkan mode `Sources` dengan satu hero terpusat (`.src-onboarding`): eyebrow `SOURCES`, judul `Add your first report`, satu kalimat lead, dropzone besar (`Choose or drop PDFs here` / `Drop PDFs here` / `Reading files in this browser...`) dengan tombol `Choose files`, dan satu baris hint privasi `Read locally. Saved in this browser only.`. Tidak ada panel intro terpisah, `What Rekon shows`, atau `StoragePanel` saat kosong.
- Semua state kosong memakai `.sy-panel .sy-empty-state`: judul `18px/600`, isi `--sy-muted`, CTA utama rata kiri, tinggi minimal `40px` desktop dan `44px` ponsel.

## Checkpoint 2: Transactions (gabungan Transactions + keputusan + Sources)

Rute utama: `/transactions`. Halaman `/reviews` dan `/reports` digabung ke sini ([ADR-0003](../adr/0003-gabungkan-laporan-ke-transaksi.md)). Tabel transaksi menyimpan koreksi Category / Project tag; mode keputusan menyimpan kartu perbandingan bukti dan riwayat keputusan dengan Undo/Edit; mode `Sources` menyimpan impor berkas, audit **Laporan sumber**, *Gojek order estimates*, *Saved rules*, dan penyimpanan lokal browser.

### Arsitektur informasi, topbar, dan mode halaman

- Judul halaman tetap `Transactions` (`h1` `#transaksi-heading`, `tabIndex={-1}`). Tidak ada judul `Reviews` atau `Reports` terpisah.
- **Alat impor**: tombol primer **`Import PDF`** tampil di baris tab utama (`sy-tx-tab-row`), rata kanan di samping tab mode, dari tab mana pun. Di desktop tombol menampilkan label; di ponsel menjadi tombol ikon `44px` dengan `aria-label="Import PDF"` agar tiga tab dan tombol tetap satu baris pada `360px`. Klik tombol langsung membuka native file picker browser (`<input type="file" multiple accept=".pdf,application/pdf">`, 1 klik tanpa dialog perantara); disabled selama `locked`.
- Tidak ada lead halaman di atas tab mode; tab berada langsung di bawah judul halaman.
- Pengalih mode utama memakai `.sy-tabs` / `.sy-tab` dengan `role="tablist"` dan `aria-label="Transaction views"`:
  1. **All transactions** — id `transactions-mode-table`, `aria-controls="transactions-panel-table"`.
  2. **Needs decision ({pendingCount})** — id `transactions-mode-decision`, `aria-controls="transactions-panel-decision"`. Angka di label adalah total kandidat tertunda (`duplicates + GoPay-Gojek matches + transfers`). Selalu tampil dengan angka `0` saat tidak ada kandidat agar posisi tidak berubah.
  3. **Sources ({sourceCount})** — id `transactions-mode-sources`, `aria-controls="transactions-panel-sources"`. Angka `sourceCount` menghitung seluruh berkas di daftar saat ini (`entries.length`, termasuk *estimates* dan berkas `Rejected` sesi ini). Bila ada berkas berstatus `Mismatch`, `Unverified`, `Rejected`, atau `unsaved`, tampilkan **titik indikator peringatan** (amber/coral) di dalam tab `Sources ({sourceCount})`.
- Keyboard tab utama: `ArrowLeft` / `ArrowRight` berpindah di antara 3 tab dengan wrap-around, `Home` ke `All transactions`, `End` ke `Sources`. Hanya tab aktif ber-`tabIndex={0}`; panel ber-`role="tabpanel"` dan `aria-labelledby` tab pemiliknya.
- Mode default `/transactions` tanpa parameter:
  - Jika sudah ada laporan (`entries.length > 0`): **`All transactions`**.
  - Jika belum ada laporan (`entries.length === 0`): otomatis tampilkan mode **`Sources`** (onboarding dropzone penuh siap pakai tanpa klik perantara). Jika pengguna mengklik tab `All transactions` atau `Needs decision (0)` saat masih 0 laporan, tombol utama di *empty state* tab tersebut langsung memicu file picker `Import PDF`.

### URL dan kompatibilitas tautan lama

- `/reviews`, `/tinjauan`, `#/reviews`, `#/tinjauan`: diarahkan dengan `history.replaceState` ke `transactions?mode=decisions` dan membuka tab **Needs decision**.
- `/reports`, `/laporan`, `#/reports`, `#/laporan`: diarahkan dengan `history.replaceState` ke `transactions?mode=sources` dan membuka tab **Sources**.
- Parameter query opsional:
  - `mode=decisions` → mode **Needs decision**
  - `mode=sources` → mode **Sources**
  - `mode=table` atau tanpa `mode` → mode **All transactions** (atau onboarding **Sources** bila `entries.length === 0`)
  - `focus=transfers` → setelah mode **Needs decision** terbuka dan render selesai, scroll + fokus ke `#transfer-section-title` (`tabIndex={-1}`), lalu bersihkan parameter `focus` lewat `replaceState`.
  - `focus=estimates` → setelah mode **Sources** terbuka dan render selesai, scroll + fokus ke `#estimates-heading` (`tabIndex={-1}`), lalu bersihkan `focus` lewat `replaceState`.
  - `focus=rules` → setelah mode **Sources** terbuka dan render selesai, scroll + fokus ke `#stored-rules-title` (`tabIndex={-1}`), lalu bersihkan `focus` lewat `replaceState`.
- Perpindahan tab oleh pengguna memperbarui URL lewat `replaceState` (`transactions`, `transactions?mode=decisions`, atau `transactions?mode=sources`) dan mempertahankan filter halaman yang sudah ada. Back/Forward antar halaman tetap dibaca lewat `popstate`.
- Klik item nav `Transactions` dari halaman lain membuka mode default (`All transactions` bila ada data, atau `Sources` bila 0 data) dengan `kindFilter` `'semua'`.

### Alur setelah impor PDF (*post-import smart routing*)

- Jika hasil batch memuat minimal satu berkas bermasalah (`Rejected`, `Mismatch`, `Unverified`, `unsaved`/kuota penuh, atau berkas duplikat impor) → otomatis berpindah ke tab **`Sources`** agar peringatan validasi atau alasan penolakan langsung terlihat.
- Jika seluruh berkas pada batch berstatus **`Verified`**:
  - Saat mengimpor dari tab `All transactions` atau `Needs decision` → **tetap di tab aktif** dan tampilkan toast ringkas (mis. `3 reports imported · 2 need decision` dengan tombol aksi cepat ke `Needs decision` atau `Sources`).
  - Saat mulai dari **0 laporan** dan semua berkas `Verified` → mendarat di tab **`All transactions`** + toast dengan aksi cepat ke `Needs decision` bila ada kandidat baru.
  - Saat mengimpor dari tab `Sources` → tetap di tab `Sources` + toast ringkas.

### Navigasi shell dan badge tertunda

- Hapus tombol `.sy-inbox-btn` **Reviews** dari `.sy-top__tools` di `SinyalShell.tsx`. CSS `.sy-inbox-btn` dan ikon `Inbox` di shell ikut dihapus bila tidak lagi dipakai.
- **Badge jumlah kandidat tertunda pindah ke item nav `Transactions`** (memakai prop `pendingReview` yang sudah ada di `SinyalShellProps`, `pendingReviewCount` di `App.tsx`):
  - **Expanded (`>=1200px`)**: label `Transactions` di kiri, pill hitungan di kanan item (ditekan ke ujung kanan dengan `margin-left: auto`).
    - `pendingReview > 0`: latar solid `--sy-accent` (`#c8f53f`), teks `--sy-accent-ink` (`#0b0f05`), `min-width: 20px`, `height: 18px`, padding `0 5px`, radius `99px`, font `var(--sy-mono)` `10px/600`, line-height `18px`, isi `99+` bila `> 99`, `aria-hidden="true"`. Kontras `15.29:1`.
    - Saat item `Transactions` sedang **aktif** (latar blok lime `--sy-accent`): badge memakai latar `--sy-accent-ink` (`#0b0f05`) dan teks `--sy-accent` (`#c8f53f`) supaya kontras tetap kuat (`15.29:1`).
    - Saat `pendingReview === 0`: badge tidak dirender sama sekali (bukan disembunyikan dengan opacity, cukup tidak ada elemennya).
  - **Slim rail (`821–1199px`)**: pill `18px` diletakkan di alur flex item **di bawah label** (`order` normal: ikon → label → pill), dengan `margin-top: 4px`. Alasan: menumpuk di sudut tombol berisiko bertumpuk dengan label `Transactions` yang panjang, sedangkan di alur bawah label lebar maksimal hanya `20px` dan menambah tinggi item maksimal `18px` (dari `59px` ke `77px` hanya pada item yang punya kandidat). Lebar pill kecil sehingga tidak melebihi lebar rail `70px` dalam.
  - **Bottom nav ponsel (`<=820px`)**: pill kecil `16px` tinggi ditempatkan `position: absolute; top: 5px; right: calc(50% - 26px)` di dalam area item `50px` tanpa mengubah tinggi bottom nav atau posisi label.
  - **Nama aksesibel**: saat `pendingReview > 0`, tambahkan `aria-label="Transactions, {pendingReview} pending decisions"` pada `<a>` item Transactions; saat `0`, biarkan teks `Transactions` menjadi nama aksesibelnya. Pada item aktif tetap tambahkan `aria-current="page"`.
  - Item aktif dihitung dari rute `transaksi` (`view === 'transaksi'`), jadi tetap aktif saat membuka `?mode=decisions`.

### Isi mode All transactions

Memakai seluruh isi `TransaksiView` yang ada, dengan tiga penyesuaian:
1. **`FilterBar` (Month, Currency, Project tag)** tetap di posisi yang sama dan selalu aktif kecuali `locked`.
2. **Opsi `Needs review` (`perlu-ditinjau`) dihapus dari dropdown `Show` (Transaction type)**. Daftar opsi menjadi: `All transaction types`, `Spending`, `Income`, `Internal transfers`, `Card principal repayments`, `Interest & fees`, `Untracked funds`.
   - Alasan: kandidat duplikat dan pasangan GoPay-Gojek belum menjadi baris transaksi kanonis tunggal. Memasukkannya sebagai filter tabel hanya menampilkan sebagian kandidat (transfer `needs-review`) tanpa tombol aksi keputusan, sehingga pengguna buntu.
   - Bila state `kindFilter` diinisialisasi dari kode lama dengan nilai `'perlu-ditinjau'`, arahkan ke mode **Needs decision** daripada merender tabel kosong/buntu.
3. **Aksi ringkas ke mode keputusan**: di sisi kanan baris kontrol (sebelum atau sesudah select `Show` — pilih setelah select dalam grup flex kanan, gap `12px`, align center), tampil tombol `.sy-btn .sy-btn--small` `Needs decision ({pendingCount})` bila `pendingCount > 0` (tanpa border panel tambahan). Saat `pendingCount === 0` tombol tidak dirender; lebar grup kanan menyesuaikan karena `Showing 1-50 of {n}` tetap rata kiri (`margin-left: auto` pada grup kanan). Klik tombol ini berpindah ke mode **Needs decision** dan memfokuskan tabnya.
   - Pada ponsel `<= 820px`, baris kontrol melebar penuh: teks `Showing …` di baris atas, lalu grup kanan (`flex-wrap: wrap`, lebar penuh) menempatkan dropdown `Show` di baris penuh berikutnya dan tombol `Needs decision ({n})` setinggi minimal `44px` selebar penuh di bawahnya supaya tidak mendorong overflow horizontal.
4. Tabel 6 kolom, kartu ponsel, `CategoryDialog`, `ProjectTagDialog`, tombol `Show 50 more transactions`, dan empty state tabel tidak berubah desainnya.

Mockup interaktif referensi (data sintetis, dibuat dengan alur `design-taste-frontend` yang lulus `gate.mjs` tanpa waiver, lalu diaudit WCAG 2.2 AA):
- `rekon-transactions-merged-tasteskill-standalone.html` di folder Shared OpenBot — mockup UI murni Sinyal satu file (dapat dibuka langsung tanpa server). Mode, sub-tab, keputusan Merge/Separate/Confirm/Mark once, Undo, dan dropdown jenis transaksi semuanya bisa dicoba.
- `rekon-transactions-tasteskill-page.html` (halaman proses skill lengkap dengan header/FAQ/footer kit) tersedia di folder Shared OpenBot sebagai bukti proses gate skill.
Mockup lama `rekon-transactions-merged-preview.html` digantikan oleh dua file di atas.

### Isi mode Needs decision

- Sub-pengalih tab (`role="tablist"`, `aria-label="Decision views"`, kelas `.sy-tabs` / `.sy-tab`) berada di dalam panel mode, tanpa card wrapper:
  1. **Pending ({pendingCount})**
  2. **Decided ({resolvedCount})**
  - Keyboard: `ArrowLeft`/`ArrowRight` wrap-around, `Home`, `End`, dan roving `tabIndex` sama seperti tab utama.
  - Sub-mode default saat membuka mode **Needs decision**: **Pending**.
- **`FilterBar` disembunyikan** di mode **Needs decision** (konsisten dengan mode **Sources**, karena seluruh kandidat keputusan dihitung global dari semua laporan, bukan per bulan/mata uang/project tag). Sub-tab `Pending` / `Decided` langsung tampil tanpa teks catatan filter tambahan.
- **Notice sesi penyimpanan** (`Browser storage is unavailable. Decisions and corrections last only until this page closes.`) bila `storageStatus === 'unavailable'` ditempatkan tepat di bawah catatan filter, muncul di kedua sub-mode.
- Panel **Pending** memakai komponen dan struktur kartu lama:
  - Belum ada laporan (`!hasReports`): `No reports to review yet` / `Import reports first to check possible duplicates, GoPay-Gojek matches, and transfers.` / CTA `Add a report` (`href="reports"`).
  - Semua beres (`pendingCount === 0` dan `hasReports`): ikon centang, judul `Nothing needs decision`, kalimat `All duplicate candidates, GoPay-Gojek matches, and outgoing transfers are decided.`, tombol primer `Open Reports` (`href="reports"`) dan tombol sekunder `View all transactions` yang mengaktifkan mode tabel.
  - **Tetap tiga seksi terpisah** (urutan dan label tidak digabung):
    1. `Possible duplicate transactions` (`{n} candidates` atau `1 candidate`) → `DuplicateReviewCard`
    2. `GoPay and Gojek matches` → `GoPayGojekReviewCard`
    3. `Transfers to review` (`#transfer-section-title`, `tabIndex={-1}`) → `TransferReviewCard`
  - Seksi yang jumlah kandidatnya `0` tidak dirender. Masing-masing seksi memakai batas 10 kartu awal dan tombol `Show {remaining} more candidates` yang menambah 10.
  - Seluruh teks tombol, alasan, chip `Needs review` pada kartu, dan footnote kartu **tetap sama** seperti sekarang (`Merge`, `Keep separate`, `Confirm match`, `Separate`, `Mark once`, `Remember destination`, `Not an internal transfer`). Hanya nama halaman/mode di luar kartu yang berubah menjadi `Needs decision`.
  - Panel **Decided** memakai struktur riwayat lama:
    - Bila ada `editingTransferKey`: tampil seksi `Change marking` berisi `TransferReviewCard` mode edit dengan tombol `Cancel` untuk membatalkan tanpa menyimpan.
    - Kosong (`resolvedCount === 0` dan tidak sedang edit): `No saved decisions yet` / `Decisions you save will appear here and can be undone.`
    - Daftar `Decided` (`{n} decisions` / `1 decision`) dengan baris `Undo` dan `Edit` (Edit hanya untuk transfer), serta pesan bila bukti pembanding tidak tersedia. Untuk transfer yang mengikuti *remembered account rule*, tampilkan tombol/tautan langsung yang berpindah ke tab **`Sources`** dan memfokuskan `#stored-rules-title` (`Saved rules`).

### Isi mode Sources

- **`FilterBar` disembunyikan** di mode `Sources` (seluruh isi tab ini berlaku global untuk semua **Laporan sumber**, aturan, dan penyimpanan lokal di browser ini).
- **Saat 0 laporan**: tampilkan hero onboarding terpusat (`Add your first report`, dropzone penuh, satu baris hint privasi) tanpa panel `What Rekon shows` dan tanpa `StoragePanel`.
- **Saat sudah ada data**:
  1. **Dropzone ringkas 1 baris** di bagian atas untuk drag-and-drop cepat (hero onboarding disembunyikan).
  2. **Notices** (`Browser storage is unavailable`, error global, status reading inline saat batch sedang dibaca).
  3. **Strip status validasi ringkas**: satu baris padat berisi hitungan `Verified`, `Mismatch`, `Unverified`, `Rejected`; detail selisih (`Expected`, `Recorded`, `Difference`) hanya ditampilkan jika ada berkas berstatus `Mismatch`. `next-step-strip` dan `analysis-note` yang redundan dihapus.
  4. **Layout Tri-Pane Audit**:
     - **Rail kiri**: grup penyedia & jenis produk (`Could not be read` paling atas *hanya jika ada* berkas `Rejected`; `BCA`, `SeaBank`, `Jenius · Accounts`, `Jenius · Credit card`, `GoPay`, `GoPay · Tabungan by Jago`, `Gojek · Order history`) dengan jumlah berkas dan titik status, lalu tombol `Rules & storage`.
     - **Kolom tengah**: tabel berkas provider terpilih (Statement, Closing, Rows, Status) diurutkan dari **periode terbaru ke terlama**, tombol `Add PDF`, dan baris terpilih untuk diaudit.
     - **Sidecar kanan**: inspector audit berisi status, fakta periode/saldo/baris/saved state, detail `Expected`/`Recorded`/`Difference`, review notes, tombol `Delete report`, dan tabel transaksi mentah per blok (`LedgerTable` / `CardLedgerTable`) yang **tertutup secara default** (*collapsible* via tombol `Inspect raw rows`) dengan tombol `Page N`.
  5. **Grup terpisah `Gojek · Order history` (`#estimates-heading`)**: tetap terpisah visual dan data dengan badge `≈ Estimate` dan catatan `Not included in verified totals`. Berkas yang semua pesanannya sudah cocok menampilkan `All {n} orders in this file match a GoPay payment. Details are in Transactions.`
  6. **Tampilan `Rules & storage`**: dua panel berisi `Saved rules` (`#stored-rules-title`: `Remembered destination accounts ({n})` dengan `Forget` dan `Merchant rules ({n})` dengan `Delete rule`) serta `Stored in this browser` (`#storage-title`: hitungan laporan/transaksi tersimpan, `Last saved ...`, tombol `Clear all data`, catatan cakupan penyimpanan lokal, dan `<details>` `Storage details`). `StoragePanel` hanya tersedia saat sudah ada data.

### Dialog

- **CategoryDialog** dan **ProjectTagDialog**: muncul dari mode All transactions, desain dan copy tidak berubah.
- **RememberAccountDialog**: muncul dari kartu transfer pada mode Needs decision (baik `Pending` maupun `Decided` → `Edit`), desain dan copy tidak berubah.
- **DeleteReportDialog**, **DeleteAllDialog**, **ForgetAccountDialog**, **RuleDeleteDialog**, **QuotaDialog**: muncul dari mode Sources.
- **PDF viewer / sumber bukti** dari `EvidenceChip` di kartu keputusan/tabel maupun dari tombol `Page N` di tabel mentah `Sources`: tetap berfungsi dari semua mode.

### Semua titik masuk dari halaman lain

| Lokasi lama / sumber | Tujuan baru |
| --- | --- |
| URL `/reviews`, `/tinjauan`, `#/reviews`, `#/tinjauan` | Redirect (`replaceState`) ke `transactions?mode=decisions`, tab **Needs decision** aktif |
| URL `/reports`, `/laporan`, `#/reports`, `#/laporan` | Redirect (`replaceState`) ke `transactions?mode=sources`, tab **Sources** aktif |
| Topbar tombol `Reviews` | Dihapus; badge kandidat tertunda di item nav `Transactions` |
| Home → empty state `Add a report`, Provisional totals (`Add a report`, `View source reports`), footer `Based on N reports` | `href="transactions?mode=sources"` |
| Home → Provisional totals tombol `Open decisions` | `href="transactions?mode=decisions"` |
| Home → alasan `pending-transfers` | Teks kalimat diperbarui menjadi `are still unmarked; open Needs decision to classify them.` |
| Cashflow → empty state `Add a report` | `href="transactions?mode=sources"` |
| Cashflow → onlyEstimates `See estimates in Sources` | `href="transactions?mode=sources&focus=estimates"` (fokus ke `#estimates-heading`) |
| Cashflow → FlowDrawer tombol `Open transfer in Transactions` pada jalur `needs-review` | Tutup drawer, `pushState` ke `transactions?mode=decisions&focus=transfers`, aktifkan mode **Needs decision** dan fokus ke `#transfer-section-title` |
| Transactions → `Needs decision` → `Decided` (transfer mengikuti *remembered account*) | Tombol/tautan `Open Saved rules` berpindah ke `transactions?mode=sources&focus=rules` (fokus ke `#stored-rules-title`) |
| Setelah `Delete all data` berhasil | Mendarat di `transactions?mode=sources` (fokus ke `#sources-onboarding-title`, hero onboarding siap pakai) |

### State, fokus setelah keputusan, dan penyimpanan

- Semua handler keputusan (`decideDedupe`, `decideMatch`, `decideTransfer`, `undoDedupe`, `undoMatch`, `undoTransfer`, `rememberTransfer`), `busyDecision`, `decisionErrors`, toast dengan aksi `Undo`, dan penyimpanan `Rules` di IndexedDB tidak berubah.
- Setelah aksi keputusan berhasil:
  - Badge tab `Needs decision ({n})` dan badge nav `Transactions` langsung berkurang.
  - Fokus dipindahkan ke tombol utama pertama yang tidak disabled (`.review-primary:not([disabled])`) di dalam panel keputusan yang sedang aktif, atau ke tombol primer empty state bila kandidat habis.
  - Pengembalian fokus setelah proses async **hanya dijalankan bila mode halaman masih `decisions`**. Jika pengguna sempat pindah ke tab tabel atau halaman lain selama proses berjalan, jangan merebut fokus atau scroll layar.
- Tidak ada perubahan format data IndexedDB, `accountKey`, atau ID keputusan — pengguna tidak perlu mengimpor ulang laporan.

### Aksesibilitas, visual, dan WCAG

- Warna dan gaya tab mengikuti `.sy-tabs` / `.sy-tab` yang sudah ada (pill aktif latar tint lime + teks `--sy-accent`), tidak ada gradient. Untuk memastikan pembeda tab tidak bergantung warna saja, `.sy-tab` non-aktif transparan dengan teks `--sy-muted` (kontras > `6.4:1`), sedangkan `.sy-tab.is-active` punya latar kontras jelas (`rgba(200, 245, 63, 0.1)`) dan `font-weight: 600`.
- Ukuran dan target sentuh:
  - Desktop: tab minimal `36px` tinggi, teks `11.5px/600`.
  - Ponsel `<= 820px`: `.sy-tabs` membentang penuh (`display: flex; align-self: stretch`), 3 tab (`All transactions`, `Needs decision (n)`, `Sources (m)`) masing-masing minimal tinggi `44px`, teks `11.5px/600` tanpa overflow horizontal pada `360px`.
- Fokus keyboard terlihat: `outline: 2px solid var(--sy-accent); outline-offset: 2px` pada semua tab dan tombol aksi; tidak terpotong oleh padding kontainer.
- Di `360px` seluruh tombol aksi kartu, filter, dan dialog minimal `44px` tinggi dan dapat wrap tanpa terpotong. Panel perbandingan bukti menumpuk vertikal sesuai aturan responsif yang sudah ada.
- Tidak ada gradient, tidak ada layout shift saat kandidat habis (tab dan label `Needs decision (0)` serta `Sources (0)` tetap tampil).

### Kriteria lulus

- **Navigasi**: hanya 3 item navigasi utama di sidebar dan bottom nav (`Home`, `Cashflow`, `Transactions`). Tidak ada tombol `.sy-inbox-btn` di topbar dan tidak ada item nav `Reports`. URL `/reviews`, `/tinjauan` mengarah ke `transactions?mode=decisions`, sedangkan `/reports`, `/laporan` mengarah ke `transactions?mode=sources` dengan item nav **Transactions** ber-`aria-current="page"`.
- **Badge & indikator**: badge kandidat tertunda muncul di item `Transactions` pada expanded, slim, dan bottom nav saat `pendingCount > 0`, hilang saat `0`. Titik indikator peringatan muncul di tab `Sources (m)` saat ada berkas `Mismatch` / `Unverified` / `Rejected` / `unsaved`.
- **Mode tabel**: filter Month/Currency/Project aktif; dropdown jenis tidak memuat opsi `Needs review`; edit Category dan Project tag berfungsi.
- **Mode keputusan**: `FilterBar` disembunyikan (tanpa teks catatan filter tambahan); sub-tab `Pending (n)` dan `Decided (m)` bekerja dengan keyboard; tiga seksi kandidat tetap terpisah; seluruh aksi keputusan, `Undo`, `Edit`, `RememberAccountDialog`, tautan ke `Saved rules`, dan bukti PDF bekerja serta tersimpan.
- **Mode Sources & impor**: tombol `Import PDF` di baris tab utama membuka file picker dari tab mana pun; saat 0 laporan membuka `/transactions` langsung tampil hero onboarding `Sources` (tanpa `What Rekon shows`/`StoragePanel`); *post-import smart routing* berjalan sesuai hasil batch; daftar berkas memakai layout Tri-Pane Audit dengan grup penyedia & jenis produk (periode terbaru dulu), `Could not be read` di atas bila ada, dan `Gojek · Order history` terpisah sebagai `≈ Estimate`; tabel mentah per berkas tertutup default (*collapsible*) sementara saldo & peringatan tampil langsung di inspector; `Saved rules`, `Delete report`, dan `Clear all data` berfungsi saat data tersedia.
- **Entry point lintas halaman**: seluruh tautan dari Home, Cashflow, dan URL lama mendarat di mode `Transactions` yang tepat (termasuk fokus ke `#transfer-section-title`, `#estimates-heading`, dan `#stored-rules-title`).
- **Fokus**: setelah keputusan terakhir diselesaikan atau berkas dihapus, fokus jatuh ke elemen yang valid (bukan `body`), dan tidak merebut fokus bila pengguna sudah berpindah mode atau halaman selama proses async.
- **Ponsel `360px`, tablet `1024px`, dan desktop `1440px`**: tidak ada overflow horizontal, 0 gradient, kontras teks AA, target sentuh minimal `44px` di ponsel, dan Back/Forward tidak menampilkan halaman Reviews atau Reports yang sudah digabung.

## Checkpoint 3: Cashflow

Rute: `/cashflow`. Tautan lama `/money-flow` tetap diarahkan ke halaman ini. Termasuk `FlowMapSvg`, `FlowList`, `FlowDrawer`.

### Layout

- Header: judul `Cashflow`, lead `Select a path to see its transactions and source evidence.`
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
- FlowDrawer: panel samping kanan desktop (`min(520px, 100vw)`), sheet layar penuh di ponsel. Header eyebrow `PATH EVIDENCE`, judul `{from} to {to}`, tombol tutup `44px` dengan `aria-label="Close path details"`. Isi: nominal + chip jenis + `⇄ Does not add to Spending`; periode `{n} transactions · {start} – {end}`; role note; kotak `Mixed funding` dengan ikon `?`; `Funding context` (maks 5, `See all in Paths`); `Transactions on this path ({n})` berisi kartu transaksi dengan tanggal, nominal, deskripsi, chip, akun, dan `Source evidence` (`Outgoing from ...`, `Incoming to ...`, atau `Related side ...`). Aksi bawah: `Open transfer in Transactions` untuk `needs-review` (menuju `transactions?mode=decisions&focus=transfers`), atau `Close`.

### Empty states

- Belum ada laporan: `No cash flow to show yet.` / `Import a report first so Rekon can map how funds move.` / `Add a report` (`href="transactions?mode=sources"`).
- Hanya perkiraan: `Gojek orders need payment evidence to appear on the Cashflow map.` + `See estimates in Sources` (`href="transactions?mode=sources&focus=estimates"`).
- Tidak ada aliran untuk filter: `No cash flow for this filter.` / `Change the month, currency, or project tag.` + `Clear project filter`.

### Kriteria lulus

- Diagram dan legenda sepenuhnya berbahasa Inggris, tanpa gradient.
- Keyboard: Tab mencapai setiap jalur, Enter/Space memilih, Esc menutup drawer dan fokus kembali ke jalur atau judul.
- Di 360px FlowList menjadi tampilan utama dan diagram tetap bisa digeser tanpa merusak layout.
- Drawer gelap, target sentuh 44px, kontras AA.

## Checkpoint 4: Keputusan (digabung ke Transactions)

Halaman `/reviews` tidak lagi berdiri sendiri. Seluruh kartu keputusan, riwayat `Decided`, dialog `RememberAccountDialog`, aturan fokus, dan kriteria lulusnya dipindahkan ke **Checkpoint 2: Transactions (gabungan Transactions + keputusan)** di bagian “Isi mode Needs decision”. Tidak ada rute atau item nav kelima untuk Reviews.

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
| Penarikan tunai | Cash withdrawal |
| Dana belum terlacak | Untracked funds |
| Virtual account | Virtual account |
| Penanda proyek | Project tag |
| Kategori | Category |
| Pencocokan | Matching |
| Deduplikasi | Deduplication |
| Varian laporan | Report variant |
| Tanggal belanja | Spending date |
| Peta aliran dana | Cashflow |
| Laporan sumber | Source report (mode `Sources` di Transactions) |
| Impor PDF | Import PDF |
| Periksa baris mentah | Inspect raw rows |
| Keputusan transaksi (mode gabungan) | Needs decision |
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

- Empat rute lama disederhanakan menjadi tiga rute utama (`Home`, `Cashflow`, `Transactions`) + semua overlay dan state berbahasa Inggris, tema gelap Sinyal v2, tanpa gradient.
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
- Klik, Enter, atau Space membuka panel berisi semua alasan, `Affected files:`, dan tautan aksi yang sesuai konteks (`Add a report`, `View source reports` ke `transactions?mode=sources`, serta `Open decisions` ke `transactions?mode=decisions`). Esc dan klik di luar menutup panel, fokus kembali ke summary.
- Dengan filter proyek aktif, `Clear project filter` tetap tampil di dekat dropdown dan chip tetap di baris yang sama; jika ruang tidak cukup, chip boleh turun baris tetapi tetap rata kanan.
- Di ponsel 360px, chip menjadi baris penuh `44px` di bawah filter dan panel terbuka di bawahnya tanpa overflow horizontal.
- Tanpa alasan sementara, chip tidak muncul. `data-provisional="true"`, semua teks alasan, dan tes `tests/home-sinyal.test.tsx` tetap lulus.
- Tidak ada gradient, kontras AA, dan fokus terlihat.

Mockup acuan: `C:\Users\rizar\OpenBot\Shared\rekon-home-provisional-compact-preview.html`.

## Pembaruan: Penarikan tunai, resolusi Dana belum terlacak, dan Virtual account

Pembaruan ini memperluas aturan terkunci di Checkpoint 2 dan Checkpoint 3 untuk mendukung **Penarikan tunai**, resolusi eksplisit **Dana belum terlacak**, dan pembedaan **Virtual account** tanpa menambah rute baru ([ADR-0003](../adr/0003-gabungkan-laporan-ke-transaksi.md)) atau mengubah skema kunci IndexedDB ([ADR-0001](../adr/0001-data-lokal.md)).

### Perubahan pada mode Needs decision (`Transactions`)

- **Hitungan tertunda (`pendingCount`)** mencakup empat sumber kandidat: `duplicates + GoPay-Gojek matches + transfers + untracked funds`.
- **Empat seksi terpisah di tab `Pending`**:
  1. `Possible duplicate transactions`
  2. `GoPay and Gojek matches`
  3. `Untracked funds` — menampilkan kartu untuk penarikan tunai (`Cash withdrawal` vs `Spending`, catatan `Cash on hand · not Spending`) dan isi saldo dompet (`My own wallet` vs `Spending`).
  4. `Transfers to review` (`#transfer-section-title`) — rel antrean memisahkan grup `Repeat destinations`, `Virtual accounts`, dan `One-off transfers`.
- **Tab `Decided`** kini juga mendukung aksi `Change marking` (mode edit) dan `Undo` untuk keputusan **Dana belum terlacak** di samping keputusan transfer.
- **Empty state** baik saat belum ada laporan (`no-reports`) maupun saat semua selesai (`nothing-to-review`) menyebut keempat jenis kandidat termasuk `untracked funds`.
- **Salinan kartu transfer**:
  - Tag ketiadaan pasangan kredit di laporan impor menjadi `No matching credit` (menggantikan `Not imported`).
  - Untuk kandidat **Virtual account**, aksi primer memprioritaskan `Payment or bill` agar tagihan tidak salah ditandai sebagai rekening sendiri, sementara aksi sekunder memakai `My own account` (`Only this payment`) dan `Remember as my own account` (`Also future payments to this VA`). Untuk transfer biasa, label `Mark once`, `Remember destination`, dan `Not an internal transfer` tetap berlaku.

### Perubahan pada mode All transactions, Home, dan Cashflow

- **Dropdown `Show` (`All transactions`)** menambah opsi ke-8: `Cash withdrawals`, untuk menyaring transaksi **Penarikan tunai** secara terpisah dari `Untracked funds` dan `Spending`.
- **Home (`Outside spending` rail)** menampilkan baris `Cash withdrawals` untuk total **Penarikan tunai** bulan terpilih (terpisah dari `Untracked funds`, tidak menambah **Pengeluaran**, tetapi tetap dihitung pada arus kas keluar).
- **Legenda Cashflow (`PetaView`)** menambah entri `Cash withdrawal (not Spending)` dan memakai copy konsisten `Cash on hand` di daftar jalur serta detail bukti.
