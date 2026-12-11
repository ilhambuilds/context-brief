# Brief Junie — Context Brief: Teamwork Graph read + modul rovo:mcp (v2) (Codegeist 2026)

Tanggal: 2 Des 2026. Koordinator: Max. Target: TWG + MCP selesai 4–5 Des 2026.
Event: Codegeist 2026 (Atlassian, Devpost, $120.000+). Submit Devpost target 22 Des, deadline 23 Des 03:00 WIB.

## App yang dikerjakan (SUDAH ADA — JANGAN buat app baru)

- Folder: `/home/hatch/workspace/codegeist/context-brief` (ini working directory kamu).
- App id: `1096bc63-e56e-4b93-9051-84ad81a30559`. Preset: `global-ui-jira-issue-panel` (Custom UI React + UI Kit).
- Demo site: https://one-atlas-vjxe.atlassian.net (Jira + Confluence, app ter-install, panel inti v1 LIVE).
- Baca dulu `AGENTS.md` di folder app ini dan patuhi: UI Kit HANYA dari `@forge/react` (dilarang `<div>`, `<strong>`, komponen React standar, dan paket `@forge/ui` yang deprecated), panggil product API dari frontend pakai `requestJira` / `requestConfluence` dari `@forge/bridge` bila memungkinkan, resolver pakai `.asUser()`, scope seminimal mungkin.
- Status saat ini (SUDAH JADI — JANGAN dikerjakan ulang, JANGAN re-seed):
  - Panel inti v1: 5 bagian (spec Confluence, issue terkait, keputusan terakhir, siapa mengerjakan apa, ringkasan 1 paragraf rule-based). Data diambil dari frontend via `src/frontend/main-ui-kit/brief-data.mjs` (`loadIssue`, `loadRelated`, `loadDecisions`, `loadSpecs`, `buildPeople`, `buildSummary`) memakai `requestJira` / `requestConfluence`. Resolver `src/resolvers/jira-issue-panel.js` saat ini cuma punya `getText` (praktis tidak dipakai panel).
  - Bagian "Who is working on what" saat ini dibangun `buildPeople(issue, relatedItems)` dari data assignee Jira REST — BUKAN Teamwork Graph.
  - Seed data SUDAH ada di site demo: proyek Jira CB, 20 issue CB-1..CB-20, 4 halaman Confluence di space CB. Panel TERVERIFIKASI render di CB-1 (2 Des ~10:38).
  - Scope di `manifest.yml` saat ini: `read:jira-work`, `search:confluence`. BELUM ada metadata `app.rovo`, BELUM ada modul `rovo:mcp`.

## Tugas (HANYA ini — JANGAN kerjakan rovo:agent, itu run berikutnya kalau ada waktu)

### (a) Teamwork Graph read — "Who is working on what" via Teamwork Graph

- Tambahkan query Teamwork Graph (TWG) untuk bagian "Who is working on what": orang + issue yang mereka kerjakan di project issue ini, diambil dari Teamwork Graph, BUKAN hanya dari field assignee Jira REST.
- TWG adalah Preview API: endpoint + scope + cara query (Cypher) HARUS dicek dulu di dokumentasi resmi Forge (developer.atlassian.com/platform/forge) — jangan menebak endpoint/scope. Catat di ringkasan: endpoint apa yang dipakai, scope apa yang ditambah, dan apakah query Cypher perlu registrasi.
- Implementasi yang diharapkan: fungsi resolver (backend, pakai `.asUser()` bila memungkinkan) yang menjalankan query TWG untuk project ini dan mengembalikan daftar orang (accountId, displayName) + issue yang mereka kerjakan (key, summary, status). Panel memanggilnya dan menampilkan hasil TWG dengan label kecil "via Teamwork Graph". Kalau TWG mengembalikan data kosong, tampilkan empty state yang jujur.
- FALLBACK WAJIB: kalau TWG ternyata tidak bisa diakses dari Forge / diblokir di free dev site / butuh registrasi Cypher yang tidak bisa dilakukan dari sini, JANGAN mengarang data dan JANGAN memaksakan. Panel tetap memakai `buildPeople` (Jira REST) seperti sekarang, dan kamu catat di ringkasan: persis apa yang terblokir (pesan error / batasan site), dan apa alternatifnya (misal: trial, site lain, registrasi Cypher manual). Fallback ini BUKAN kegagalan — kejujuran soal batasan lebih penting daripada klaim palsu.
- Jangan ubah 4 bagian panel lainnya kecuali perlu untuk integrasi TWG. Jangan hardcode data demo.

### (b) Modul `rovo:mcp` — 4 tools

- Tambahkan modul `rovo:mcp` di `manifest.yml` dengan 4 tools berikut (nama + deskripsi dalam bahasa Inggris, input schema JSON Schema yang ketat):
  1. `get-issue-brief` — input: `issueKey` (string, wajib). Output: ringkasan Context Brief satu issue (status, prioritas, due date, spec Confluence ter-link, keputusan terakhir, assignee).
  2. `list-related-issues` — input: `issueKey` (wajib), `limit` (opsional, default 10). Output: daftar issue terkait (key, summary, status, assignee).
  3. `find-owner` — input: `issueKey` (wajib). Output: siapa pemilik/assignee issue ini + issue terkait yang mereka kerjakan.
  4. `search-confluence-spec` — input: `query` (wajib, teks bebas) dan/atau `issueKey` (opsional). Output: halaman Confluence yang relevan (judul, link, excerpt).
- Sintaks manifest untuk `rovo:mcp` HARUS dicek di dokumentasi resmi Forge (modul ini baru — jangan menebak struktur YAML-nya; validasi dengan `forge lint`). Tools dijalankan lewat fungsi resolver backend (bukan dari frontend): implementasikan handler resolver yang memanggil Jira/Confluence REST via `@forge/api` (`.asUser()` bila memungkinkan), memakai ulang logika dari `brief-data.mjs` sebisa mungkin (pindahkan logika murni yang bisa dipakai ulang ke modul bersama, jangan duplikasi besar-besaran).
- Scope: tambahkan HANYA yang benar-benar dibutuhkan tools di atas (cek apa yang sudah ada: `read:jira-work`, `search:confluence`). Setelah ubah manifest, jalankan `forge lint`.
- Setiap tool HARUS mengembalikan data ASLI dari site (atau error/empty yang jujur kalau tidak ada). Jangan mengarang data, jangan hardcode hasil demo.

### (c) Metadata `app.rovo` di manifest

- Tambahkan metadata `app.rovo` di `manifest.yml` sesuai dokumentasi resmi Forge (mandatory dari 5 Jan 2027 — sebelum submit, jadi harus ada). Validasi dengan `forge lint`.

## Aturan teknis

- UI Kit saja untuk perubahan UI apa pun. Loading state (Spinner) + error state (ErrorMessage/SectionMessage) + empty state (EmptyState) untuk bagian yang berubah.
- Semua teks UI dan deskripsi tool dalam bahasa Inggris (audience Devpost internasional).
- Komentar kode verbose, gaya AGENTS.md (developer menengah, minim pengalaman Forge, harus paham).
- JANGAN pakai Forge LLM / AI — 0 kredit gratis, semua ringkasan tetap deterministik dari data.
- JANGAN menjalankan seed (`scripts/seed-demo-data.mjs`) — kamu tidak punya token, dan data demo sudah ada.
- Perluas `tests/brief-data.test.mjs` (atau tambah file test) untuk fungsi murni baru yang kamu buat; test harus lolos (`node --test` atau sesuai setup yang ada).

## Setelah selesai

1. Jalankan `forge lint` — harus bersih.
2. Jalankan `forge deploy --non-interactive -e development` — laporkan hasil deploy (sukses/gagal + pesan error lengkap kalau gagal).
3. JANGAN install/upgrade app ke site (itu tugas koordinator setelah verifikasi).
4. Tulis ringkasan hasil kerjamu di akhir output: file apa yang diubah/dibuat, scope apa yang ditambah, endpoint TWG apa yang dipakai (atau persis apa yang terblokir + alternatifnya), definisi tiap MCP tool + handler-nya, dan apa yang belum terverifikasi.

## Batasan

- Jangan ubah app id, jangan ganti preset, jangan buat app baru.
- Jangan sentuh file di luar folder app ini, kecuali brief ini sendiri.
- Kalau ada API yang ternyata tidak bisa diakses dari Forge (misal butuh scope yang tidak tersedia di free site, atau Rovo tidak tersedia di site demo gratis), catat di ringkasan dan pakai fallback paling sederhana yang tetap jujur (empty state + alasan), jangan mengarang data.
