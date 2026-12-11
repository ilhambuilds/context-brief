# Brief Junie — Context Brief: TWG operation-name fix + selidiki MCP tidak muncul di Rovo (v3) (Codegeist 2026)

Tanggal: 2 Des 2026. Koordinator: Max. Target: TWG + MCP selesai 4–5 Des 2026.
Event: Codegeist 2026 (Atlassian, Devpost, $120.000+). Submit Devpost target 22 Des, deadline 23 Des 03:00 WIB.

## App yang dikerjakan (SUDAH ADA — JANGAN buat app baru)

- Folder: `/home/hatch/workspace/codegeist/context-brief` (ini working directory kamu).
- App id: `1096bc63-e56e-4b93-9051-84ad81a30559`. Preset: `global-ui-jira-issue-panel` (Custom UI React + UI Kit).
- Demo site: https://one-atlas-vjxe.atlassian.net (Jira + Confluence, app ter-install v4.1.0, panel inti LIVE).
- Baca dulu `AGENTS.md` di folder app ini dan patuhi: UI Kit HANYA dari `@forge/react` (dilarang `<div>`, `<strong>`, komponen React standar, dan paket `@forge/ui` yang deprecated), panggil product API dari frontend pakai `requestJira` / `requestConfluence` dari `@forge/bridge` bila memungkinkan, resolver pakai `.asUser()`, scope seminimal mungkin.
- Status saat ini (SUDAH JADI — JANGAN dikerjakan ulang, JANGAN re-seed):
  - Panel inti v1 + Teamwork Graph read + modul `rovo:mcp` (4 tools) + metadata `app.rovo` — semua SUDAH ada, deploy development v4.1.0 DONE, install/upgrade Jira + Confluence DONE di site demo.
  - Seed data SUDAH ada di site demo: proyek Jira CB, 20 issue CB-1..CB-20, 4 halaman Confluence di space CB.
  - Panel TERVERIFIKASI render di CB-1 (2 Des ~10:38 dan 2 Des 11:20–11:23). Verifikasi browser terakhir menemukan 2 masalah di bawah — inilah yang harus kamu kerjakan.

## Masalah 1 — Teamwork Graph GAGAL (WAJIB diperbaiki)

- Error verbatim dari panel (2 Des 11:20–11:23): "Teamwork Graph unavailable: There was an error invoking the function - Teamwork Graph error: You must set an operation name of the shape '[company]_[operation]' with company >= 3 chars and operation >= 4 ch... (truncated). Showing Jira assignments instead."
- Panel fallback ke "via Jira REST · Current and related issue assignments" — fallback ini BENAR dan harus TETAP ada sebagai safety net, jangan dihapus.
- Penyebab (sudah didiagnosa koordinator dari kode): query GraphQL di `src/teamwork-graph.mjs` memakai operation name `InspectUserTypes` dan `ProjectWorkItems` — keduanya TIDAK berbentuk `[company]_[operation]`.
- Perbaikan: beri KEDUA query operation name yang sesuai format itu (contoh: `contextbrief_inspectUserTypes` dan `contextbrief_projectWorkItems` — company >= 3 karakter, operation >= 4 karakter). Query tetap curated `jiraSpaceWorkItems` via `asUser().requestTeamworkGraph` (POST /gateway/api/graphql/twg), jangan ubah isi query selain operation name-nya — kecuali dokumentasi Forge menyatakan cara lain yang benar (cek dulu, jangan menebak).
- Pastikan operation name itu benar-benar terkirim ke gateway (cek bagaimana `requestTeamworkGraph` meneruskan query; kalau SDK menurunkan operation name dari tempat lain, sesuaikan di sana).
- Tambah/ubah test: test HARUS menegaskan setiap query GraphQL di `src/teamwork-graph.mjs` membawa operation name berbentuk `[company]_[operation]` (company >= 3 karakter, operation >= 4 karakter). Test harus lolos (`node --test`).

## Masalah 2 — MCP tools TIDAK MUNCUL / TIDAK DIPAKAI di Rovo (selidiki + perbaiki kalau bisa)

- Fakta dari verifikasi browser (2 Des 11:20–11:23, jangan diragukan, jangan diklaim sebaliknya):
  - Modul `rovo:mcp` (4 tools: get-issue-brief, list-related-issues, find-owner, search-confluence-spec) deploy + install TANPA error.
  - Rovo menjawab "give me the brief for CB-1" dan "list related issues for CB-1" dengan pembacaan Jira standar saja — TIDAK ADA langkah yang menamai tool MCP Context Brief.
  - Pencarian "Context Brief" di menu Rovo "Switch to another agent" TIDAK menampilkan agen bernama Context Brief (yang ada: Readiness Checker, Progress Tracker, Meeting Insights Reporter, Product Requirements Guide, Transcript Insights Reporter, OKR Generator).
- Selidiki dari dokumentasi resmi Forge (developer.atlassian.com/platform/forge) — JANGAN menebak:
  - Bagaimana Rovo menemukan/memakai tool dari modul `rovo:mcp`? Apakah perlu modul `rovo:agent` agar agen "Context Brief" muncul di daftar agent? Apakah site admin harus meng-enable MCP server / third-party tools di Admin? Apakah ada batasan site gratis/dev? Apakah ada langkah registrasi, delay propagasi, atau field manifest yang kurang (definisi action sudah ada: `actionVerb`, inputs bertipe + required; metadata `app.rovo` sudah ada)?
  - Cek juga apakah format action Forge yang dipakai sudah benar untuk Rovo (misal: apakah `rovo:mcp` butuh properti tambahan di `manifest.yml` yang belum ada).
- Kalau perbaikan KODE dimungkinkan dan didukung dokumentasi, implementasikan (contoh: koreksi manifest; kalau dokumentasi menyatakan modul `rovo:agent` memang diperlukan agar tool ditawarkan Rovo, buat modul `rovo:agent` MINIMAL "Context Brief" yang mengekspos 4 tool itu — TAPI hanya kalau dokumentasi mengonfirmasi mekanisme ini; jangan mengarang).
- Kalau penghalangnya ada di sisi admin/site (perlu site admin meng-enable sesuatu, fitur trial/berbayar, atau batasan yang tidak bisa diubah dari kode), JANGAN memaksakan perbaikan palsu: laporkan TEPAT apa yang menghalangi (pesan error / kutipan dokumentasi + link) dan langkah persis apa yang harus dilakukan admin/user sebagai alternatif.
- JANGAN mengklaim MCP tools bekerja di Rovo kecuali terverifikasi lewat pemanggilan Rovo nyata — pemanggilan itu TIDAK bisa dilakukan dari sini, jadi nyatakan itu apa adanya.

## Aturan teknis

- UI Kit saja untuk perubahan UI apa pun. Loading state (Spinner) + error state (ErrorMessage/SectionMessage) + empty state (EmptyState) untuk bagian yang berubah.
- Semua teks UI dan deskripsi tool dalam bahasa Inggris (audience Devpost internasional).
- Komentar kode verbose, gaya AGENTS.md (developer menengah, minim pengalaman Forge, harus paham).
- JANGAN pakai Forge LLM / AI — 0 kredit gratis, semua ringkasan tetap deterministik dari data.
- JANGAN menjalankan seed (`scripts/seed-demo-data.mjs`) — kamu tidak punya token, dan data demo sudah ada.
- JANGAN ubah konten Jira, JANGAN re-seed, JANGAN buat app baru, JANGAN sentuh file di luar folder app ini (kecuali brief ini sendiri).
- Perluas test untuk fungsi baru/berubah; test harus lolos (`node --test`).

## Setelah selesai

1. Jalankan `forge lint` — harus bersih.
2. Jalankan `forge deploy --non-interactive -e development` — laporkan hasil deploy (sukses/gagal + pesan error lengkap kalau gagal).
3. JANGAN install/upgrade app ke site (itu tugas koordinator setelah verifikasi).
4. Tulis ringkasan hasil kerjamu di akhir output: file apa yang diubah/dibuat (dengan baris kunci), masalah 1 teratasi atau tidak + bukti (apa yang berubah di query), masalah 2: apa penyebab pastinya (dengan link dokumentasi) + apa yang diperbaiki ATAU persis apa yang menghalangi + alternatifnya, dan apa yang belum terverifikasi (panel CB-1 + Rovo perlu cek browser ulang — kamu tidak bisa melakukannya dari sini).

## Batasan

- Jangan ubah app id, jangan ganti preset, jangan buat app baru.
- Jangan sentuh file di luar folder app ini, kecuali brief ini sendiri.
- Kalau ada API yang ternyata tidak bisa diakses dari Forge (misal butuh scope yang tidak tersedia di free site, atau Rovo tidak tersedia di site demo gratis), catat di ringkasan dan pakai fallback paling sederhana yang tetap jujur (empty state + alasan), jangan mengarang data.
