# Harness: TAD Workspace & Confluence Publisher

Modul ini mendokumentasikan fitur **Technical Architecture Document (TAD) Workspace**: parsing PRD, pembuatan TAD berbasis AI, validator skema arsitektur, manajemen revisi & rollback, konversi Confluence Storage Format (*tadgen style*), sinkronisasi 3-way merge, dan pembuatan tiket Jira otomatis.

---

## 🎯 Ringkasan & Alur Kerja Fitur

Workflow TAD dirancang untuk membawa Tech Lead dari dokumen PRD mentah menjadi dokumen arsitektur teknis siap publish dengan jaminan validitas tinggi:

```mermaid
sequenceDiagram
    autonumber
    actor TL as Tech Lead
    participant UI as Svelte UI (TadWorkspace)
    participant Conn as Connector (/api/connector)
    participant WS as Workspace (~/.tech-lead-cockpit/workspaces/<id>)
    participant AI as AI Engine (Claude / Agy / InferHub)
    participant Conf as Confluence Cloud/DC
    participant Jira as Jira Software

    TL->>UI: 1. Import PRD (Markdown / Confluence)
    UI->>Conn: Kirim PRD & ekstrak metadata (Figma links, docs)
    Conn->>WS: Simpan PRD.md & inisialisasi kerangka TAD.md
    
    TL->>UI: 2. Jalankan Generator AI (Prompt / Brainstorm)
    UI->>Conn: POST /chat/start (draftId, prompt, provider)
    Conn->>AI: Eksekusi AI dengan akses baca ke Services/ & draft
    AI-->>Conn: Stream NDJSON progres (file read/edit)
    Conn-->>UI: Server-Sent Events (SSE) log update
    Conn->>WS: Update TAD.md & catat revisi
    
    TL->>UI: 3. Tinjau Diff & Validasi TAD
    UI->>UI: Evaluasi validator.ts (Scope vs Detail Task, coverage)
    
    opt Rollback Revisi
        TL->>UI: Buka Riwayat Revisi & pilih versi sebelumnya
        UI->>Conn: Rollback TAD.md ke revision hash
    end

    TL->>UI: 4. Buat Tiket Jira Otomatis
    UI->>Conn: POST /tad/tickets/create
    Conn->>Jira: Batch create Issue / Subtask berdasarkan Detail Task

    TL->>UI: 5. Publish ke Confluence
    UI->>Conn: POST /confluence/publish (tadgen XHTML format)
    Conn->>Conf: Check version (409 conflict detection) & publish
    Conf-->>UI: Sukses publish (halaman dibuat / diperbarui)
```

---

## 📂 Peta File Source Code (TAD Module)

### Frontend (`src/tad/` & `src/lib/tad/`)
| File Path | Komponen | Deskripsi & Tanggung Jawab |
|---|---|---|
| [`src/tad/TadWorkspace.svelte`](file:///Users/ridwan/mine/tech-lead-cockpit/src/tad/TadWorkspace.svelte) | Workspace Shell | Tampilan utama TAD: mengelola draft aktif, tab editor (Markdown, Preview, Word View, Task Board, Proposal Review), status validasi, dan bar kontrol. |
| [`src/tad/ChatGeneratorPane.svelte`](file:///Users/ridwan/mine/tech-lead-cockpit/src/tad/ChatGeneratorPane.svelte) | Panel AI Generator | Antarmuka interaksi prompt dengan AI: pemilihan model, streaming aktivitas file yang dibaca/diedit, tombol cancel job, dan input instruksi. |
| [`src/tad/job-delivery.ts`](../../../src/tad/job-delivery.ts) | Penyerahan Hasil Job | `finishGeneratorJob`: menyerahkan job generator yang selesai ke draft-nya (usulan untuk direview, revisi dengan rollback, update scope, atau pesan chat). Dipakai panel chat dan halaman lain yang memulai job di background (tab E2E). Tiap job diserahkan sekali saja. Draft dengan `pendingReview` selalu mendapat usulan, apa pun saklar review di chat. Test di [`job-delivery.test.ts`](../../../src/tad/job-delivery.test.ts). |
| [`src/tad/DraftSidebar.svelte`](file:///Users/ridwan/mine/tech-lead-cockpit/src/tad/DraftSidebar.svelte) | Sidebar Drafts | Daftar seluruh dokumen draft TAD lokal, pencarian draft, pembuatan draft baru, dan penghapusan draft. |
| [`src/tad/PreviewPane.svelte`](file:///Users/ridwan/mine/tech-lead-cockpit/src/tad/PreviewPane.svelte) | Preview Renderer | Merender preview TAD dengan Markdown parser, highlight code, styling tabel tadgen, dan diagram Mermaid live rendering. |
| [`src/tad/PublishDialog.svelte`](file:///Users/ridwan/mine/tech-lead-cockpit/src/tad/PublishDialog.svelte) | Dialog Publish | Modal publish ke Confluence: pemilihan Space, Parent Page, judul halaman, opsi Mermaid attachment, perbandingan versi, AI generator Catatan Versi (changelog), dan opsi sinkronisasi Change History dokumen. |
| [`src/tad/HunkTitle.svelte`](../../../src/tad/HunkTitle.svelte) | Label Blok Perubahan | Judul setiap blok perubahan di Review usulan AI, Perbandingan publish, dan Update PRD: heading di atasnya (`DiffHunk.trail`, mis. `Detail Task › [BACKEND]… - Develop Model X`) di baris kecil, heading blok itu sendiri (`section`, mis. `Model`) tebal di bawahnya. Tanpa jalur ini, sub-heading yang berulang di setiap task (Model, Acceptance Criteria) tidak menunjukkan task mana yang berubah. Jalur lengkap (`hunkPath`) juga dipakai di prompt Refine bagian ini, Catatan Versi, dan ringkasan update PRD. Logikanya di `buildHunks` ([`src/lib/diff.ts`](../../../src/lib/diff.ts)): heading di dalam blok kode tidak dihitung, heading yang dihapus tidak mengubah jalur, heading yang diganti nama memakai nama barunya. |
| [`src/tad/ChangeReportModal.svelte`](../../../src/tad/ChangeReportModal.svelte) | Laporan Perubahan untuk Developer | Perubahan draft dibanding versi di Confluence, dikelompokkan per task, untuk dikirim ke developer yang mengerjakan task. Dibuka dari **Export → Laporan perubahan (developer)** (draft yang terhubung ke halaman Confluence; halaman dibaca lewat `connector.page`) atau dari tombol **Laporan untuk developer** di tab Perbandingan dialog Publish (setelah Cek target, memakai halaman yang sudah dibaca). Tombol **Jelaskan perubahan alur dengan AI** (penjelasan tampil di tiap task, AI bisa diganti lewat AiPicker, pilihan disimpan sebagai AI generator), **Unduh PDF** (menjalankan penjelasan AI dulu bila belum ada), Salin per task, dan Salin teks. Logika murni di [`src/lib/tad/change-report.ts`](../../../src/lib/tad/change-report.ts) (`buildChangeReport`, `explainRequest`, `changeReportText`, `taskChangeText`), layout PDF di [`src/lib/tad/change-report-pdf.ts`](../../../src/lib/tad/change-report-pdf.ts) (`changeReportDoc`, `changeReportPdf`), test di `change-report.test.ts` dan `change-report-pdf.test.ts`. |
| [`src/tad/RevisionHistoryModal.svelte`](file:///Users/ridwan/mine/tech-lead-cockpit/src/tad/RevisionHistoryModal.svelte) | Riwayat Revisi | Modal untuk melihat riwayat snapshot revisi, komparasi visual line-by-line diff, dan tombol rollback instan. |
| [`src/tad/JiraTicketsDialog.svelte`](file:///Users/ridwan/mine/tech-lead-cockpit/src/tad/JiraTicketsDialog.svelte) | Generator Tiket Jira | Dialog untuk mengonfirmasi detail task hasil TAD yang akan di-push menjadi tiket Jira, estimasi story point, dan komponen. |
| [`src/tad/ConfluenceMergeModal.svelte`](file:///Users/ridwan/mine/tech-lead-cockpit/src/tad/ConfluenceMergeModal.svelte) | 3-Way Merge Dialog | Modal resolusi konflik jika versi halaman di Confluence berubah sejak draft dibuat (HTTP 409 conflict). |
| [`src/tad/WordEditor.svelte`](file:///Users/ridwan/mine/tech-lead-cockpit/src/tad/WordEditor.svelte) | Dual-Mode Editor | Editor dokumen TAD: Mode Dokumen Visual (Word WYSIWYG) dan Mode Kode Markdown, dilengkapi Ribbon Toolbar, Outline navigation, Find/Search, dan real-time `@mention` trigger. |
| [`src/tad/MentionPicker.svelte`](file:///Users/ridwan/mine/tech-lead-cockpit/src/tad/MentionPicker.svelte) | Autocomplete Mention | Popover saran pengguna Atlassian (@mention) dengan query Jira/Confluence API, filter kandidat lokal dokumen, keyboard navigation, dan floating caret positioning. |
| [`src/tad/FigmaScreensPanel.svelte`](../../../src/tad/FigmaScreensPanel.svelte) | Ambil Layar Figma | Panel di modal Dokumen Partner & Link Figma: memilih layar dari link Figma, mengambilnya ke workspace AI, thumbnail hasil, tanda desain berubah, ambil ulang, dan hapus. |
| [`src/lib/tad/validator.ts`](file:///Users/ridwan/mine/tech-lead-cockpit/src/lib/tad/validator.ts) | Core Validator Engine | Memvalidasi integritas dokumen TAD: memastikan setiap item Scope memiliki Detail Task, mencocokkan requirement PRD, dan memeriksa sintaks nama task. |
| [`src/lib/tad/template.ts`](file:///Users/ridwan/mine/tech-lead-cockpit/src/lib/tad/template.ts) | Template & Section Schema | Mendefinisikan 15 section wajib standar TAD v1, regex parser section, dan skema nama task. |
| [`src/lib/confluence/storage.ts`](file:///Users/ridwan/mine/tech-lead-cockpit/src/lib/confluence/storage.ts) | Confluence Converter | Mengonversi Markdown TAD menjadi Confluence Storage Format (XHTML): Document Information (1800px), Detail Task 2-kolom (1688px), breakout code macro, Jira macro, serta konversi user mention spans ke `<ac:link><ri:user ri:account-id="..." /></ac:link>`. |
| [`src/lib/confluence/changelog.ts`](file:///Users/ridwan/mine/tech-lead-cockpit/src/lib/confluence/changelog.ts) | Changelog Helper | Fungsi pembantu manipulasi tabel Change History di dokumen Markdown (`appendChangeHistoryRow`). |

### Backend Connector (`connector/`)
| File Path | Komponen | Deskripsi & Tanggung Jawab |
|---|---|---|
| [`connector/confluence-changelog.ts`](file:///Users/ridwan/mine/tech-lead-cockpit/connector/confluence-changelog.ts) | AI Changelog Engine | Pembuat catatan versi otomatis berbasis diff target: ekstraksi section, ringkasan baris tambah/kurang, prompt builder, dan eksekusi provider AI. |
| [`connector/tad-change-explain.ts`](../../../connector/tad-change-explain.ts) | Penjelasan Laporan Perubahan | `POST /confluence/change-explain` (`connector.explainChanges`): AI menjelaskan laporan perubahan per task (ringkasan, perubahan alur, rincian perubahan dalam kalimat biasa, yang perlu dilakukan) dan bagian umum. Run `text` tanpa tool di folder sementara, timeout 240 detik, body maks. 1 MB. Prompt (`buildExplainPrompt`) memberi nomor task; jawaban JSON (`parseExplanation`) dipetakan balik lewat nomor itu. Test di `tad-change-explain.test.ts`. |
| [`connector/generator-jobs.ts`](file:///Users/ridwan/mine/tech-lead-cockpit/connector/generator-jobs.ts) | Job Manager Generator | Mengelola antrean dan status background job generator (`queued`, `running`, `completed`, `failed`), streaming event, serta proteksi concurrency per draft. |
| [`connector/generator-runner.ts`](file:///Users/ridwan/mine/tech-lead-cockpit/connector/generator-runner.ts) | Runner Eksekusi AI | Mempersiapkan direktori kerja `workspaces/<draftId>`, menyusun prompt, dan menjalankan provider AI (`claude`, `antigravity`, `inferhub`, `9router`). |
| [`connector/drafts-store.ts`](file:///Users/ridwan/mine/tech-lead-cockpit/connector/drafts-store.ts) | File Store Draft | Operasi I/O untuk file draft, metadata, riwayat commit revisi lokal, dan snapshot di bawah `DATA_DIR/workspaces/`. |
| [`connector/workspace-docs.ts`](file:///Users/ridwan/mine/tech-lead-cockpit/connector/workspace-docs.ts) | Attachment Manager | Mengelola file pendukung dalam subdirektori `docs/` pada draft (PDF, gambar layar Figma, spesifikasi partner). |
| [`connector/figma.ts`](../../../connector/figma.ts) | Figma Fetcher | Mengambil screenshot dan teks layar Figma lewat REST API ke `figma/<set>/` di workspace draft. Detail di harness Integrations. |
| [`connector/pdf-unlock.ts`](file:///Users/ridwan/mine/tech-lead-cockpit/connector/pdf-unlock.ts) | PDF Unlock Utility | Membuka kunci PDF yang dilindungi password (menggunakan qpdf) sebelum dianalisis oleh AI. |
| [`connector/tad-tickets.ts`](file:///Users/ridwan/mine/tech-lead-cockpit/connector/tad-tickets.ts) | Jira Ticket Bridge | Mengurai tabel Detail Task dari Markdown TAD dan memanggil Jira API untuk membuat batch tiket dan subtask. |

---

## 📐 Aturan Validasi TAD & Format Standar

Validator pada [`src/lib/tad/validator.ts`](file:///Users/ridwan/mine/tech-lead-cockpit/src/lib/tad/validator.ts) menerapkan aturan ketat:

1. **Section Wajib (TAD v1)**:
   - `Document Information`
   - `Change History`
   - `Objective`
   - `Documentation`
   - `Development Schema`
   - `Development Analysis`
   - `Development Scope`
   - `Detail Task`
   - `Rollout / Rollback Plan`
   - *(Dilarang meninggalkan teks placeholder seperti `TODO`, `TBD`, `<isi ...>`)*
2. **Sinkronisasi Scope ↔ Detail Task**:
   - Setiap entri task yang terdaftar di tabel **Development Scope** WAJIB memiliki section **Detail Task** yang bersesuaian.
   - Tidak boleh ada Detail Task tanpa entri di Development Scope (*orphan task*).
   - **Pembacaan tabel** (`parseScopeTasks` di [`src/lib/tad/task-links.ts`](../../../src/lib/tad/task-links.ts)) hanya mengambil tabel pertama di section Development Scope. Judul yang menempel di baris tabel (`| … | TBD |### Pemetaan …`, kadang ditulis AI) dipisah dulu oleh `separateGluedHeadings` ([`src/lib/markdown/glued-headings.ts`](../../../src/lib/markdown/glued-headings.ts)), sehingga tabel berikutnya (mis. pemetaan requirement) tidak ikut dihitung sebagai task. Hasil TAD dari AI juga dinormalkan dengan fungsi yang sama di `readGeneratorResult`.
3. **Format Penamaan Task**:
   - Format: `[TYPE][SERVICE][CODENAME] - Nama Task`
   - Tipe yang valid: `BACKEND`, `MOBILE-FE`, atau `WEB-FE`.
4. **Coverage Requirement PRD**:
   - Setiap nomor requirement yang diparsing dari tabel requirement `PRD.md` harus dicakup oleh minimal satu task arsitektur.

---

## 🌐 Format Confluence Storage (*tadgen style*)

Fungsi `markdownToStorage()` di [`src/lib/confluence/storage.ts`](file:///Users/ridwan/mine/tech-lead-cockpit/src/lib/confluence/storage.ts) menghasilkan XHTML khusus yang kompatibel dengan Confluence Cloud dan Data Center:

- **Tabel Document Information**: Diberi style lebar `1800px` dengan colgroup dan highlight header abu-abu elegan.
- **Tabel Detail Task (kv_table)**: Format 2-kolom (Kunci & Nilai) selebar `1688px` untuk setiap task.
- **Code Macro**: Menggunakan `<ac:structured-macro ac:name="code">` dengan parameter `breakoutMode="wide"` agar snippet kode lebar tidak terpotong.
- **Jira Issue Keys**: Dikonversi otomatis menjadi `<ac:structured-macro ac:name="jira">` interaktif.
- **Mermaid Diagrams**: Dikonversi menjadi diagram PNG resolusi tinggi sebagai attachment halaman Confluence dan dibungkus dalam expand macro.
- **User Mentions**: Dikonversi menjadi `<ac:link><ri:user ri:account-id="accountId" /></ac:link>`.

---

## 👥 Sistem User Mentions (@mention) & Preservasi Confluence Import

### 1. Format Mention Standar
Sistem mendukung dan mempreservasi dua variasi format mention:
- **Format Cockpit**: `<span data-tlc-user="accountId">@DisplayName</span>`
- **Format Atlassian-CLI**: `<span class="confluence-user-mention" data-account-id="accountId">@DisplayName</span>`
- **Format Gabungan (Editor Insertion)**: `<span class="confluence-user-mention" data-account-id="accountId" data-tlc-user="accountId" contenteditable="false">@DisplayName</span>`

### 2. Autocomplete Interaktif & Penghapusan Atomik (`MentionPicker.svelte` & `WordEditor.svelte`)
- **Dual-Mode Editor Support**: Bekerja mulus baik di mode visual **Dokumen (Word WYSIWYG)** maupun **Mode Kode Markdown**.
- **Trigger Cepat Tanpa Lag**:
  - Pemeriksaan `@` instan dengan O(1) guard check sebelum regex.
  - Kandidat pengguna lokal dari dokumen langsung ditampilkan seketika (**0ms latency**) tanpa memblokir UI atau menunggu roundtrip jaringan.
  - Pencarian direktori remote Jira/Confluence hanya di-trigger setelah mengetik minimal 2 karakter (`q.length >= 2`) dengan debounce 250ms dan pembatalan request usang.
- **Kontras Warna Tinggi (High Contrast Design Tokens)**:
  - Popover autocomplete menggunakan token desain Cockpit (`--surface`, `--surface-2`, `--text`, `--text-2`, `--border-strong`, `--accent`), menjamin keterbacaan tajam pada tema Terang maupun Gelap.
  - Pill mention di lembar kerja Word (`.word-paper`) dan Preview (`.page`) mengunci warna Atlassian kontras tinggi (`color: #0052cc`, `background: #f4f5f7`, `border: 1px solid #dfe1e6`), mencegah pemudaran warna saat aplikasi berada dalam dark mode.
- **Penghapusan Atomik (Atomic Pill Deletion)**:
  - **Mode Word**: Menekan `Backspace` tepat di belakang pill (atau spasi pengikutnya) atau menekan `Delete` di depannya akan menghapus seluruh node pill secara atomik, tanpa meninggalkan sisa tag rusak atau teks tak terhapus. Seleksi yang memotong pill juga menghapusnya secara bersih.
  - **Mode Markdown**: Menekan `Backspace` tepat di belakang tag `<span ...>...</span>` mention akan menghapus seluruh string tag secara atomik, mencegah pemotongan karakter HTML sepotong-sepotong.
- **Navigasi Keyboard**: `ArrowUp` & `ArrowDown` untuk berpindah pilihan, `Enter` atau `Tab` untuk memilih, `Escape` untuk membatalkan.
- **Posisi Caret Adaptif**: Menghitung koordinat caret secara real-time via `getBoundingClientRect` (mode Word) atau reusable mirror positioning (mode Markdown), dengan proteksi boundary viewport agar tidak terpotong tepi layar.

### 3. Preservasi Penuh saat Import Confluence
- **Multi-Attribute & Local-ID Tolerance**: Parser `<ri:user>` pada [`connector/confluence.ts`](file:///Users/ridwan/mine/tech-lead-cockpit/connector/confluence.ts) dan [`src/lib/confluence/storage-to-markdown.ts`](file:///Users/ridwan/mine/tech-lead-cockpit/src/lib/confluence/storage-to-markdown.ts) tidak lagi mengasumsikan `ri:account-id` sebagai atribut pertama. Format Atlassian Cloud modern yang meletakkan `ri:local-id` di depan (e.g. `<ri:user ri:local-id="..." ri:account-id="..." />`) atau memakai `ri:userkey` dan `ri:username` di-parse dengan toleransi penuh.
- **Link Body & CDATA Extraction**: Jika Confluence XHTML memuat display name pada `<ac:plain-text-link-body><![CDATA[@Nama]]></ac:plain-text-link-body>` atau `<ac:link-body>`, nama tersebut diekstraksi langsung secara offline tanpa pemborosan request jaringan.
- **Jira Directory Fallback**: Jika Confluence Cloud me-masking profil pengguna atau endpoint `/rest/api/user` mengembalikan HTTP 403/404, connector otomatis mencoba fallback ke endpoint Jira `/rest/api/3/user?accountId=...` (`JiraClient.getUser()`).
- **Dukungan Format Tag Beragam**: Parser mengenali mention pada:
  - `<ac:link><ri:user ... /></ac:link>`
  - Bare `<ri:user ... />`
  - Tag HTML Confluence: `<span class="confluence-user-mention" ...>` dan `<a class="confluence-user-mention" ...>`
- **Uncapped Batching**: Pada [`connector/confluence.ts`](file:///Users/ridwan/mine/tech-lead-cockpit/connector/confluence.ts), batasan lama (`slice(0, 25)`) telah dihapus. Semua ID pengguna yang ditemukan pada halaman Confluence di-resolve dalam batch 20 pengguna tanpa ada yang dibuang atau diubah menjadi teks polos.
- **PublishDialog Auto-Mapping**: Fungsi `mentionedUsers()` pada [`src/tad/PublishDialog.svelte`](file:///Users/ridwan/mine/tech-lead-cockpit/src/tad/PublishDialog.svelte) membaca riwayat mention halaman Confluence target dengan regex multi-attribute independen, memastikan `@Nama` polos otomatis terikat ke account ID Confluence saat dipublish kembali.
- **Round-Trip Garansi**:
  - `Confluence XHTML` (`<ac:link><ri:user ri:account-id="..." />`) ➡️ `storageToMarkdown` ➡️ Markdown Span Mention (`<span data-tlc-user="accountId">@DisplayName</span>`).
  - Markdown Span Mention ➡️ `WordEditor` (ContentEditable) ➡️ `htmlToMarkdown` ➡️ Markdown.
  - Markdown ➡️ `toConfluenceStorage` ➡️ `Confluence XHTML` (`<ac:link><ri:user ri:account-id="..." /></ac:link>`).
  - Marked parser dan DOMPurify dikonfigurasi untuk mempertahankan tag `<span>` beserta atribut `data-tlc-user`, `data-account-id`, dan `contenteditable="false"`.

---

## 💾 Penyimpanan Draft Confluence (*Save as Draft*)

Fitur ini memungkinkan pengguna menyimpan perubahan TAD langsung ke Confluence sebagai **unpublished draft** tanpa menaikkan nomor versi publik halaman (`version.number` tetap dipertahankan), kompatibel dengan alur kerja `atlassian confluence draft`.

### 1. Dual-Action pada UI (`PublishDialog.svelte` & `TadWorkspace.svelte`)
- **Simpan sebagai Draft**: Mengirim `asDraft: true` pada `PublishRequest`.
  - Jika membuat halaman baru: membuat draft awal dengan `status: "draft"` pada versi 1.
  - Jika meng-update halaman (baik yang sudah berupa draft maupun published): mengirim `status: "draft"` dengan nomor versi tetap sama (`current.version`), sehingga versi publik Confluence tidak naik.
- **Publish Sekarang**: Mengirim `asDraft: false`.
  - Jika mempublikasikan draft aktif: mengubah `status: "current"` dengan nomor versi draft tersebut.
  - Jika meng-update halaman yang sudah terpublikasi: mengubah `status: "current"` dan menaikkan versi menjadi `current.version + 1`.
- **Indikator Visual**:
  - Badge target Confluence di header [`TadWorkspace.svelte`](file:///Users/ridwan/mine/tech-lead-cockpit/src/tad/TadWorkspace.svelte) menampilkan chip aksen `Confluence v{version} (Draft)`.
  - Tombol aksi utama berubah adaptif menjadi `Update / Publish Draft` ketika dokumen terikat ke draft Confluence.
  - Panel preview pada [`PublishDialog.svelte`](file:///Users/ridwan/mine/tech-lead-cockpit/src/tad/PublishDialog.svelte) menampilkan chip `Draft` dan keterangan `v{version} (draft aktif)`.

### 2. Kontrak API & Connector Backend
- **Endpoint**: `POST /api/connector/confluence/publish`
- **Request Payload (`PublishRequest`)**:
  ```ts
  export interface PublishRequest {
    spaceKey: string;
    title: string;
    storage: string;
    parentId?: string;
    pageId?: string;
    expectedVersion?: number;
    versionMessage?: string;
    attachments: AttachmentUpload[];
    context: { draftId: string; mrUrl?: string; jiraKeys?: string[] };
    asDraft?: boolean; // true = simpan draft tanpa naik versi
  }
  ```
- **Response Payload (`PublishResponse`)**:
  ```ts
  export interface PublishResponse {
    page: PageInfo;
    action: 'create' | 'update';
    isDraft?: boolean;
  }
  ```
- **Integrasi Confluence Cloud v2 & Data Center v1** ([`connector/confluence.ts`](file:///Users/ridwan/mine/tech-lead-cockpit/connector/confluence.ts)):
  - Cloud v2 (`PUT /api/v2/pages/{id}`): Mengirim payload `{ id, status: "draft", title, body, version: { number: currentVersion } }`.
  - DC v1 (`PUT /rest/api/content/{id}`): Mengirim payload `{ id, type: "page", status: "draft", title, version: { number: currentVersion }, body }` dengan parameter URL `?status=draft` serta fallback adaptif.
  - Penanganan Attachment Draft (`upsertAttachment`): Memvalidasi lampiran diagram Mermaid pada halaman draft tanpa memicu error 404 (`status [current]`) dari API v1 legacy, dengan proteksi graceful degradation agar draft teks tidak gagal tersimpan.
  - Fallback Pencarian & Get Page: [`getPage`](file:///Users/ridwan/mine/tech-lead-cockpit/connector/confluence.ts) dan [`findPage`](file:///Users/ridwan/mine/tech-lead-cockpit/connector/confluence.ts) memeriksa status `current` dan melakukan fallback pengecekan `status=draft` agar draft halaman yang belum terpublikasi tetap terdeteksi.
- **Audit Trail**: Audit event mencatat flag `isDraft` untuk transparansi riwayat aktivitas.

---

## 🎨 Layar Figma untuk AI Generator

AI generator berjalan headless, sehingga tidak bisa meminta izin tool Figma. Karena itu Cockpit sendiri yang membaca Figma, lalu AI cukup membaca file biasa:

1. User menyimpan token Figma (Setup → Figma, atau Koneksi → Figma).
2. Di modal **Dokumen Partner & Link Figma**, tombol **Ambil layar** pada sebuah link membuka daftar layar ([`FigmaScreensPanel.svelte`](../../../src/tad/FigmaScreensPanel.svelte)). User memilih layar (maks. 30).
3. Connector menulis `workspaces/<draftId>/figma/<fileKey>_<node>/`: `NN-<nama-layar>.png`, `index.md` (daftar layar + seluruh teks yang terlihat, urut atas ke bawah), dan `manifest.json`.
4. [`prepareGeneratorWorkspace`](../../../connector/generator-runner.ts) membaca manifest dan menambahkan instruksi `figmaContextLine`: provider CLI (Claude, Antigravity) diminta membaca `index.md` lalu membuka PNG yang relevan; InferHub/9Router hanya membaca `index.md` karena tool baca mereka berbasis teks. Kalimat lama "Kamu tidak bisa membuka Figma" hanya dipakai bila belum ada layar yang diambil.
5. Saat modal dibuka, versi file Figma dicek ulang; set dari file yang berubah diberi tanda **Desain sudah berubah di Figma** dan bisa diambil ulang.

**Figwright: jalur utama baca Figma (Claude CLI saja).** Run generator (`generator-jobs.ts`) mendapat server MCP [Figwright](https://github.com/awdr74100/figwright) (MIT, versi dipatok `FIGWRIGHT_VERSION` di [`connector/figwright.ts`](../../../connector/figwright.ts)) lewat `--mcp-config` (`figwrightMcpConfig()`, `npx -y @figwright/mcp@<versi>` dengan PATH berisi folder Node). Konfigurasi Claude milik user tidak diubah. Figwright membaca file lewat plugin Figwright di aplikasi Figma desktop user (Plugin API, WebSocket lokal `127.0.0.1:3055`, skema leader/follower untuk banyak agent), sehingga **tidak memakai kuota REST/MCP Figma** (seat View/Collab hanya dapat 6 per bulan). Hanya `FIGWRIGHT_READ_TOOLS` yang masuk `--allowedTools`. Tool tulis ke Figma, tool yang menulis file ke disk, scanner proyek lokal, dan `get_document` tidak diizinkan, jadi CLI menolaknya (teruji: `set_visible` ditolak). `figmaToolHint` mengarahkan urutan ping → list_files → use_file → get_design_context/search_nodes → get_screenshot. Bila plugin belum terhubung, agent memakai `figma/`, `figma-map/`, lalu tool baca konektor Figma claude.ai (`FIGMA_READ_TOOLS`, kuota kecil) seperlunya. Agent juga diminta menyebut bahwa plugin perlu dibuka. `use_figma` tidak lagi diizinkan. Syarat di sisi user: Figma desktop terbuka, plugin Figwright (zip dari GitHub Release versi yang sama) diimpor lewat Plugins → Development → Import plugin from manifest, file target terbuka, dan plugin *Connected* (bisa *Run in background*). Provider lain tetap mendapat kalimat "tidak bisa membuka Figma".

**Chrome: cadangan setelah Figwright (Claude CLI saja).** Toggle **"Baca Figma lewat Chrome bila Figwright belum tersambung"** di pengaturan AI generator ([`ChatGeneratorPane.svelte`](../../../src/tad/ChatGeneratorPane.svelte), default aktif, disimpan di `localStorage` `tlc.tad.figmaViaChrome` dan dipakai semua pemanggil `startGeneratorJob`) mengirim `figmaViaChrome`. Bila provider Claude dan draft punya link Figma, `generator-jobs.ts` menulis hook pengaman ([`connector/figma-chrome.ts`](../../../connector/figma-chrome.ts)) lalu menjalankan Claude CLI dengan `--chrome`, `--settings` (hook PreToolUse untuk `mcp__claude-in-chrome__*`), dan `FIGMA_CHROME_TOOLS` di `--allowedTools`. Bila hook gagal ditulis, Chrome tidak dipakai di run itu. Hook hanya mengizinkan navigasi ke https figma.com, klik/scroll/zoom/screenshot, tombol shift+0/1/2/Escape, dan script baca DOM; yang lolos di-*approve* hook (run headless tidak bisa menjawab prompt izin Claude in Chrome), sisanya ditolak dengan alasan "Diblokir Cockpit". Batasannya: hook tidak tahu URL tab saat ini, jadi klik yang membawa tab keluar Figma tidak tertangkap. `FIGMA_CHROME_HINT` di `figmaToolHint` (urutan: Figwright → figma/ & figma-map/ → Chrome → tool Figma resmi) mengarahkan AI: buka link di satu tab, ambil daftar frame dari panel Layers (DOM `[data-testid="objects-panel"]`, virtual, perlu digulir), klik baris + shift+2 + screenshot untuk membaca layar (kanvas Figma berupa gambar, teksnya tidak ada di DOM), lalu tulis catatan ke `figma-chrome/<fileKey>_<node-id>.md` dan tutup tab. Run berikutnya mendapat daftar catatan itu (`figmaChromeNotesLine`) supaya layar tidak dibuka ulang. Tidak memakai kuota Figma, tapi lebih lambat dan lebih boros token daripada Figwright. Status di UI dari `GET /figma/chrome-status`: Chrome berjalan dan native host ekstensi Claude Code terdaftar (bukan bukti ekstensi sedang tersambung).

**Peta Figma (`figma-map/`).** Link sering menunjuk judul flow, bukan layarnya. Karena itu, sebelum run, `generator-jobs` memanggil `FigmaManager.writeLinkMaps` (dipasang dari `dev-connector`, maksimal 30 detik). Untuk tiap link, Cockpit menulis `figma-map/<fileKey>_<node>.md` lewat REST API (hanya baca). Isinya letak node (halaman → section → …), anak node, dan frame di sekitarnya (terdekat di kanvas dulu, beserta isi tingkat pertama), lengkap dengan fileKey dan node-id. `figmaMapLine` meminta Claude menelusuri peta lalu membuka layar dengan tool baca konektor Figma, tanpa menelusuri ulang dari nol. Peta dipakai ulang 24 jam. Peta yang gagal dicoba lagi di run berikutnya. Begitu Figma membalas 429 karena kuota, link lain tidak dicoba lagi dan pesan errornya menyebut jenis batas serta waktu tunggu dari header Figma. Seat View/Collab hanya dapat sedikit request REST per periode. Endpoint baca `GET /figma/map?url=` menampilkan peta yang sama.

---

## 🤖 Catatan Versi AI (TAD Changelog) & Diff-Driven Summary

Fitur ini mengotomatiskan pembuatan **Catatan versi** (version comment / changelog) pada saat Tech Lead mempublikasikan atau meng-update halaman TAD ke Confluence. Catatan dihasilkan menggunakan model AI berdasarkan kalkulasi perbandingan (diff) antara draft aktif dan baseline halaman Confluence target.

### 1. Alur Kerja (Workflow)
```mermaid
flowchart TD
    Start([Klik 'Generate AI' pada Catatan Versi]) --> CheckPreflight{Target sudah dicek?}
    CheckPreflight -- Belum --> DoCheck[Otomatis jalankan check() / Cek Target]
    CheckPreflight -- Sudah --> CalculateDiff[Kalkulasi Perbandingan & Hunks]
    DoCheck --> CalculateDiff
    CalculateDiff --> Extract[Ekstrak Section Berubah & Cuplikan Diff]
    Extract --> API[POST /confluence/changelog]
    API --> AI[AI Engine: Susun 1-2 kalimat ringkas Tech Lead]
    AI --> FillInput[Isi input 'Catatan versi']
    FillInput --> SyncCheck{Centang 'Catat ke Change History'?}
    SyncCheck -- Ya --> AppendHistory[Tambahkan baris ke tabel Change History dokumen saat publish]
    SyncCheck -- Tidak --> Finish([Siap Publish / Simpan Draft])
    AppendHistory --> Finish
```

1. **Prioritas 'Cek Target Dulu'**:
   - Jika pengguna belum mengklik *Cek target* (`!preflightFresh`), menekan tombol **Generate AI** akan otomatis menjalankan `check()` terlebih dahulu untuk memverifikasi space, parent page, dan keberadaan halaman target di Confluence.
2. **Kalkulasi & Ekstraksi Diff**:
   - Mendeteksi section Markdown yang berubah dari daftar `hunks` (mis. `Development Scope`, `Detail Task: Backend`).
   - Mengambil cuplikan baris yang ditambah (`+`) dan dihapus (`-`) dari line-by-line diff.
3. **Penyusunan Catatan Versi oleh AI**:
   - AI (`generateConfluenceChangelog()`) menerima judul dokumen, flag halaman baru/update, daftar section yang terpengaruh, dan cuplikan diff.
   - Menghasilkan 1–2 kalimat padat (maksimal 200 karakter) dalam Bahasa Indonesia teknis profesional tanpa pembuka atau format berlebihan.
   - Jika dokumen baru, menghasilkan pesan inisiasi dokumen awal.
4. **Sinkronisasi Opsional ke Tabel 'Change History' Dokumen**:
   - Checkbox `Catat juga ke tabel Change History di dokumen` memungkinkan Tech Lead menyinkronkan catatan versi yang baru dibuat langsung ke tabel Change History di Markdown dokumen TAD (`appendChangeHistoryRow()`).
   - Format baris baru: `| <Catatan Versi> | <YYYY-MM-DD> | @<Author/Tech Lead> |`.
5. **Konfigurasi Model & Provider AI**:
   - Tepat di sebelah tombol `Generate AI`, terdapat badge indikator model (ikon bot) yang menampilkan AI aktif saat ini (mis. `claude`, `inferhub`, `9router`, dsb.).
   - Mengklik badge tersebut akan membuka panel dropdown `<AiPicker />` inline untuk mengganti provider atau model kapan saja.
   - Pilihan model secara default mewarisi preferensi AI generator TAD (`loadAiSelection('generator')`) dan disimpan ke `localStorage`.

### 2. Kontrak API & Endpoints
- **Endpoint**: `POST /api/connector/confluence/changelog`
- **Request (`ChangelogRequest`)**:
  ```ts
  export interface ChangelogRequest {
    title: string;
    isNewPage?: boolean;
    sectionsChanged?: string[];
    diffSnippet?: string;
    ai?: AiSelection;
  }
  ```
- **Response (`ChangelogResponse`)**:
  ```ts
  export interface ChangelogResponse {
    message: string;
  }
  ```
- **Client Helper**:
  ```ts
  connector.generateChangelog(req: ChangelogRequest): Promise<ChangelogResponse>
  ```

---

## 📣 Laporan Perubahan untuk Developer

Setelah TAD diubah (oleh AI atau manual), Tech Lead bisa mengirim ringkasan perubahan ke developer. Patokannya selalu **versi halaman di Confluence**, yaitu versi yang sudah dibaca developer, bukan revisi lokal.

- **Pengelompokan**: baris yang berubah dibandingkan baris per baris. Setiap baris masuk ke task tempatnya berada (heading tepat di bawah `Detail Task`), lalu ke sub-heading di dalam task (`Model`, `Acceptance Criteria`, …; baris sebelum sub-heading pertama masuk "Pembuka task"). Baris yang dihapus memakai struktur heading versi Confluence, baris yang ditambah memakai struktur draft.
- **Development Scope**: baris tabel scope yang memuat judul task (mis. story point berubah) masuk ke task itu sebagai bagian "Development Scope". Kunci Jira diambil dari tabel scope (`parseScopeTasks`).
- **Status task**: `berubah`, `baru` (judul hanya ada di draft), atau `dihapus` (judul hanya ada di Confluence). Judul task yang diganti terbaca sebagai satu dihapus dan satu baru.
- **Bagian umum**: perubahan di luar Detail Task (Architecture, Database, konvensi) dilaporkan sebagai bagian umum untuk semua developer. `Document Information` (termasuk Change History) dilewati.
- **Format saja tidak dihitung**: perbedaan spasi, escape Markdown, `**`/backtick, dan lebar/padding tabel antara Markdown hasil konversi Confluence dan draft dinormalkan dulu (`lineKey`), jadi tidak muncul sebagai perubahan.
- **Tanpa baris Markdown mentah**: PDF, penjelasan di modal, dan teks salin (bila ada penjelasan AI) tidak memuat baris diff/Markdown. Isinya penjelasan AI, rincian perubahan dalam kalimat biasa, dan nama bagian TAD yang berubah ("Bagian TAD yang berubah: Model, Acceptance Criteria"). Di modal, baris asli (maks. 4 contoh per bagian, baris tabel ditulis `a · b · c`) tetap bisa dilihat lewat "Lihat baris asli" yang tertutup. Baris lengkap (sampai 80 per bagian, `ChangePart.lines`) hanya dipakai sebagai bahan AI. Teks salin tanpa penjelasan AI masih memakai contoh baris sebagai cadangan.
- **Penjelasan alur oleh AI** (`explainRequest` → `POST /confluence/change-explain`): per task AI menerima baris yang berubah dan isi Detail Task versi Confluence dan draft (`detailTaskSection`, maks. 5.000 karakter per versi). Detail Task dibuang dari task paling akhir lebih dulu bila total lewat 80.000 karakter. AI menjawab JSON: `ringkasan`, `alur` (0–6 poin "Sebelumnya …, sekarang …"), `rincian` (1–8 perubahan konkret dalam kalimat biasa, mis. "Tipe kolom id berubah dari bigint menjadi uuid"), `tindakan`, `umum`, dan `umumRincian`. Prompt melarang menyalin baris Markdown; `parseExplanation` tetap membuang sisa tanda `**`, backtick, dan awalan list/heading. Penjelasan dikosongkan setiap kali laporan berubah.
- **PDF** (`change-report-pdf.ts`, [pdfmake](https://github.com/bpampuch/pdfmake) 0.3.14 dipatok, dimuat dengan `import()` hanya saat tombol Unduh PDF diklik): A4 dengan judul, versi Confluence, tanggal, link halaman, kotak ringkasan jumlah, tabel Daftar task (No, Task, Jira, Status), lalu Detail per task (kotak Penjelasan, Perubahan alur, Rincian perubahan, Yang perlu dilakukan, lalu "Bagian TAD yang berubah") dan Bagian umum; footer judul dan nomor halaman. Font Roboto bawaan pdfmake. Roboto tidak punya glyph panah, jadi `→`/`←` ditulis `->`/`<-`. Ligatur dimatikan supaya teks yang disalin dari PDF utuh. Kotak penjelasan berupa tabel satu kolom (`dontBreakRows`), jadi pindah halaman hanya terjadi di antara blok. Judul dengan `headlineLevel: 1` dipindah ke halaman berikutnya bila tidak ada isi di bawahnya (`pageBreakBefore`).

---

## 🧪 Update TAD dari temuan E2E

Tab E2E Test proyek bisa memulai revisi AI untuk salah satu TAD proyek dari temuan pengujian (lihat [QA Automation](../qa-automation/index.md#update-tad-dari-temuan-e2e)). Jalurnya sama dengan chat (`startGeneratorJob`, `POST /chat/jobs`, AI mengedit `TAD.md` di workspace draft), tapi draft ditandai `pendingReview: true`. Hasilnya selalu jadi **usulan** (`drafts.setProposal`) yang direview di `ProposalReview`, tidak langsung masuk ke TAD, dan tidak ada yang dipublish ke Confluence.

Tab E2E memantau job-nya sendiri, jadi halaman TAD tidak perlu dibuka. Kalau tab E2E ditutup lebih dulu, panel chat TAD mengambil alih saat dibuka (`pendingJobId`). Tombol **Review di TAD** menyimpan `tlc.tad.openReview` di sessionStorage, dan `TadWorkspace` langsung membuka review usulan draft itu.

## 🛠️ Panduan Development & Ekstensi Fitur

### Menambah Section Baru pada Template TAD
1. Buka [`src/lib/tad/template.ts`](file:///Users/ridwan/mine/tech-lead-cockpit/src/lib/tad/template.ts) dan tambahkan section pada array `TAD_SECTIONS`.
2. Perbarui regex pattern atau matcher pada fungsi `findSection()`.
3. Buka [`src/lib/tad/validator.ts`](file:///Users/ridwan/mine/tech-lead-cockpit/src/lib/tad/validator.ts) dan pastikan issue code untuk section baru ditangani.
4. Jalankan unit test validator:
   ```bash
   npm test src/lib/tad/validator.test.ts
   ```

### Mengubah Logika Generator Prompt
1. Buka [`connector/generator-runner.ts`](file:///Users/ridwan/mine/tech-lead-cockpit/connector/generator-runner.ts).
2. Periksa fungsi `prepareGeneratorWorkspace()` dan instruksi sistem yang di-generate untuk Claude CLI (`GENERATOR_CLAUDE_ARGS`) atau Antigravity CLI.
3. Jalankan test generator:
   ```bash
   npm test connector/generator-runner.ts
   ```

> [!NOTE]
> Setelah melakukan perubahan pada modul TAD, pastikan Anda memperbarui dokumen ini jika terdapat modifikasi struktur data, aturan validasi, atau alur publish!
