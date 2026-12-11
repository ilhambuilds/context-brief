# Brief Junie — Context Brief: Panel Inti v1 (Codegeist 2026)

Tanggal: 2 Des 2026. Koordinator: Max. Target: panel inti selesai 4–5 Des 2026.
Event: Codegeist 2026 (Atlassian, Devpost, $120.000+). Submit Devpost target 22 Des, deadline 23 Des 03:00 WIB.

## App yang dikerjakan (SUDAH ADA — JANGAN buat app baru)

- Folder: `/home/hatch/workspace/codegeist/context-brief` (ini working directory kamu).
- App id: `1096bc63-e56e-4b93-9051-84ad81a30559`. Preset: `global-ui-jira-issue-panel` (Custom UI React + UI Kit).
- Demo site: https://one-atlas-vjxe.atlassian.net (Jira + Confluence, app sudah ter-install 1 Des, masih hello-world).
- Baca dulu `AGENTS.md` di folder app ini dan patuhi: UI Kit HANYA dari `@forge/react` (dilarang `<div>`, `<strong>`, komponen React standar, dan paket `@forge/ui` yang deprecated), panggil product API dari frontend pakai `requestJira` / `requestConfluence` dari `@forge/bridge` bila memungkinkan, resolver pakai `.asUser()`, scope seminimal mungkin.
- File yang relevan: `manifest.yml`, `src/frontend/main-ui-kit/jira-issue-panel.jsx` (panel, saat ini cuma "Hello world!"), `src/resolvers/jira-issue-panel.js` (resolver, saat ini cuma `getText`).

## Tugas (HANYA ini — JANGAN kerjakan Teamwork Graph read dan JANGAN modul MCP/rovo, itu run berikutnya)

Bangun PANEL INTI "Context Brief" di `jira:issuePanel`: saat user membuka sebuah issue Jira, panel menampilkan 5 bagian:

1. **Spec Confluence ter-link** — halaman Confluence yang terhubung dengan issue ini (cari lewat: remote links / issue links ke Confluence, lalu fallback CQL `text ~ "ISSUE-KEY"`). Tampilkan judul + link + 1 baris ringkasan/excerpt tiap halaman. Kalau tidak ada, tampilkan empty state yang jelas.
2. **Issue terkait** — issue yang ter-link (issue links: relates to, blocks, is blocked by, dll) + issue lain di project/epic yang sama. Tampilkan dalam DynamicTable: key, summary, status (Lozenge), assignee. Maksimal 10 baris.
3. **Keputusan terakhir** — 3 komentar/aktivitas terbaru yang mengandung keputusan (ambil dari comments issue, tampilkan author, tanggal, cuplikan teks). Kalau tidak ada komentar, tampilkan empty state.
4. **Siapa mengerjakan apa** — assignee issue ini + assignee tiap issue terkait, tampilkan sebagai daftar User (nama + issue yang dikerjakan + status issue itu).
5. **Ringkasan 1 paragraf status** — ringkasan yang DIBANGUN DARI DATA (rule-based, di resolver atau frontend): status issue, prioritas, due date, progres subtask, aktivitas terakhir. JANGAN pakai Forge LLM / AI — 0 kredit gratis, jadi ringkasan harus deterministik dari field issue.

## Aturan teknis

- UI Kit saja. Loading state (Spinner) + error state (ErrorMessage/SectionMessage) + empty state (EmptyState) untuk tiap bagian.
- Scope di `manifest.yml`: tambahkan HANYA yang benar-benar dibutuhkan (contoh: `read:jira-work`, `read:jira-user`, `read:confluence-content.summary`, `search:confluence` — sesuaikan dengan API yang benar-benar kamu pakai). Setelah ubah manifest, jalankan `forge lint`.
- Semua teks UI dalam bahasa Inggris (audience Devpost internasional).
- Komentar kode verbose, gaya AGENTS.md (developer menengah, minim pengalaman Forge, harus paham).
- Jangan hardcode data demo di panel — panel harus baca data ASLI dari site. Data kosong harus ditangani dengan empty state, bukan data palsu.

## Seed data (opsional, JANGAN dijalankan)

- Tulis script `scripts/seed-demo-data.mjs` (Node, tanpa dependensi aneh) yang membuat ~20 issue demo + beberapa halaman Confluence di site demo via Jira/Confluence REST API. Auth HARUS dari env var `JIRA_EMAIL` + `JIRA_API_TOKEN` (JANGAN hardcode token/secret apapun, JANGAN tulis token ke file/log).
- Sertakan README singkat di `scripts/README.md`: cara menjalankan seed (isi env var dulu, lalu `node scripts/seed-demo-data.mjs`).
- JANGAN menjalankan seed itu sendiri — kamu tidak punya token. Koordinator yang akan menjalankan / meminta pemilik akun menjalankannya kalau site demo ternyata kosong.

## Setelah selesai

1. Jalankan `forge lint` — harus bersih.
2. Jalankan `forge deploy --non-interactive -e development` — laporkan hasil deploy (sukses/gagal + pesan error lengkap kalau gagal).
3. JANGAN install/upgrade app ke site (itu tugas koordinator setelah verifikasi).
4. Tulis ringkasan hasil kerjamu di akhir output: file apa yang diubah/dibuat, scope apa yang ditambah, bagaimana tiap 5 bagian mengambil datanya, dan apa yang belum terverifikasi.

## Batasan

- Jangan ubah app id, jangan ganti preset, jangan buat app baru.
- Jangan sentuh file di luar folder app ini, kecuali brief ini sendiri.
- Kalau ada API yang ternyata tidak bisa diakses dari Forge (misal butuh scope yang tidak tersedia di free site), catat di ringkasan dan pakai fallback paling sederhana yang tetap jujur (tampilkan empty state + alasan), jangan mengarang data.
