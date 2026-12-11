# Brief Junie: fix Rovo 500 `contextToken` (durable) + draf Ecosystem Support Request TWG — v4.6.0 → v4.7.0

Kamu bekerja di app Forge `context-brief`, root `~/workspace/codegeist/context-brief/` (BUKAN git repo). Baca dulu `~/workspace/codegeist/PLAN.md` (status terbaru) dan file yang kamu ubah sebelum menyentuh apa pun. Aturan rumah ada di `AGENTS.md` di root app (Forge CLI hanya di app root, `--non-interactive` untuk deploy/install, redeploy LALU reinstall setelah perubahan manifest/scope, UI Kit hanya dari @forge/react, JANGAN ubah panel/tagline/baris Source/rovo:agent kecuali perlu untuk bug ini, TIDAK ADA scope baru kecuali terbukti perlu). Jangan pakai Forge LLM. Jangan re-seed data demo.

## FAKTA (dari `forge logs -e development --since 2h`, 2 Des 2026 — JANGAN ulangi investigasi ini)

### BUG 2 — Rovo 500, penyebab PASTI sudah ketemu (bukan orgId lagi, bukan TWG)

- `getIssueBrief` dan `listRelatedIssues` TIDAK PERNAH memanggil Teamwork Graph (baca `src/mcp-core.mjs`: hanya `loadIssue`/`loadSpecs`/`loadDecisions`/`loadRelated` via REST). Hipotesis "MCP tool manggil TWG tanpa fallback" TERBUKTI SALAH — jangan implementasikan fallback TWG di MCP tools.
- Log lama (sebelum fix v4.6.0): `Unknown payload field: orgId` — 07:25:12 UTC inv `edf136d6-3e6f-475e-933c-835b8668d482`, 07:26:24 UTC inv `33a575b5-4d2b-48b8-b86f-e83dc03f857e`.
- Log BARU (verifikasi browser 2 Des 14:41–14:46 WIB = 07:41–07:46 UTC, SETELAH deploy v4.6.0): `Unknown payload field: contextToken` di `validatePayload` (`src/mcp-core.mjs:15`) — 07:45:27 UTC inv `9a8de85d-e337-409f-a63a-af18750f2997` (getIssueBrief), 07:45:30 UTC inv `f46fe842-10fb-4546-a19a-70e3d6b9e975` (getIssueBrief), 07:45:33 UTC inv `27bf245c-b336-4616-a63c-12322f7915d0` (listRelatedIssues). Ini persis 3 pemanggilan yang dilihat debug Rovo (Get issue brief 2x + List related issues 1x, request `3a4bac1f-ddd2-45e3-8be4-ec5c7cd2da1e`).
- Jadi Rovo menyuntikkan field platform top-level yang TIDAK terdokumentasi di skema action: `orgId`, lalu `contextToken`. Bukti independen: kasus komunitas https://community.developer.atlassian.com/t/requestteamworkgraph-works-from-a-ui-resolver-but-returns-user-is-not-permitted-to-query-this-organization-inside-a-rovo-action/104086 — "The action's `payload.context` contains `agentId`, `accountId`, `cloudId`, `moduleKey` and `userAccess`, and `payload` also has `orgId` and `contextToken`."

### BUG 1 — TWG, TIDAK ada perbaikan kode yang dibenarkan bukti

- Introspeksi `__type` (`contextbrief_inspectUserTypes`, line 41 `teamwork-graph.mjs`) SUKSES di setiap invokasi — bukan penyebab. Yang gagal SELALU `contextbrief_projectWorkItems` (line 56) di gateway internal: `User is not permitted to query this organization; The field at path '/graphStore/cypherQueryV2' was declared as a non null type, but the code involved in retrieving data has wrongly returned a null value... 'GraphStoreCypherQueryV2Connection' within parent type 'GraphStore'`. `cypherQueryV2` adalah field INTERNAL gateway, bukan field yang dipilih query app. 6 kegagalan 2 Des: 07:23:56 inv `67dd7f90-b761-467b-adf8-15e1db15a095`, 07:26:18 inv `ca4bc099-7cea-4acb-bf68-7e614ed36ede`, 07:26:54 inv `1ca570ee-9226-46c8-a852-32800f3f5983`, 07:44:00 inv `f08762a4-3c7d-456f-92e5-b05fea689748`, 07:44:24 inv `d295bf50-a6cc-40f6-93b8-d158f52fec3c`, 07:44:39 inv `2e45ad70-26f4-4214-b61e-4aeb859218d7`.
- Consent admin SUDAH diverifikasi penuh 2 Des 14:41–14:46 WIB (admin.atlassian.com, app "context-brief DEV" v4.6.0 up to date, Connections Jira + Confluence Connected, TIDAK ADA tombol UPDATE, ketiga toggle Teamwork Graph AKTIF). Teori consent MATI.
- Query + user + site yang SAMA sempat SUKSES 2 Des 11:33 WIB (label "via Teamwork Graph", dicek 3x), lalu gagal konsisten sejak 14:22 WIB. Bentuk query TIDAK BISA menjelaskan perubahan itu.
- Koroborasi publik: https://community.developer.atlassian.com/t/teamwork-graph-curated-fields-intermittently-return-user-is-not-permitted-to-query-this-organization/103690 — error persis sama, intermiten, di Forge demo site (`forge site provision`), ~70% read gagal, "It follows the site, not the work item or the query", app yang sama di developer site sendiri 60/60 sukses. Juga entri Devpost "Four Hours": curated query dari backend gagal di demo site dengan error yang sama, dari frontend bridge jalan.
- KESIMPULAN: kegagalan di sisi gateway/site Atlassian (Preview API, intermiten, spesifik demo site). JANGAN ubah kode TWG, JANGAN ganti bentuk query, JANGAN tambah scope — tidak ada bukti itu membantu, dan panel SUDAH fallback jujur ke Jira REST dengan label sumber. Satu-satunya jalan yang benar: draf Ecosystem Support Request (lihat tugas 2).

## TUGAS 1 — Perbaiki BUG 2 secara DURABLE (bukan whack-a-mole per field)

Perubahan desain yang disengaja (dari pendekatan v4.6.0 "allowlist tetap ketat", yang sudah menyebabkan DUA KALI 500 produksi berturut-turut — orgId lalu contextToken):
- `src/mcp-core.mjs` `validatePayload`: BERHENTI menolak field top-level yang tidak dikenal. Alasan (tulis sebagai komentar kode): Rovo menyuntikkan field platform yang tidak terdokumentasi di skema action; tool HANYA PERNAH membaca field yang dideklarasikan (`issueKey`, `limit`, `query`) — field lain terbukti inert, jadi mengabaikannya aman, sedangkan menolaknya memutus produksi tiap kali Rovo menambah field. TETAP PERTAHANKAN: payload harus object (bukan array/null), validasi KETAT atas field yang dideklarasikan (format `issueKey`, `limit` 1–50 integer, `query` non-empty ≤500 tanpa control char) — itu yang melindungi perilaku tool.
- `manifest.yml`: tambahkan `contextToken` sebagai optional string di keempat action (cerminan `orgId` di v4.6.0 — dokumentasi field yang diketahui disuntikkan Rovo).
- `tests/mcp-core.test.mjs`: perbarui test yang menegaskan "reject truly unknown fields" menjadi perilaku baru — field tak dikenal DIABAIKAN (hasil tool sama), field `context`/`orgId`/`contextToken` diterima, validasi field yang dideklarasikan TETAP menolak input buruk (issueKey jelek, limit di luar 1–50, query kosong/kontrol char). Tambah test regresi eksplisit: keempat tool jalan dengan payload `{issueKey, context, orgId, contextToken}`.
- `tests/rovo-agent-manifest.test.mjs`: assert keempat action mendeklarasikan optional string `contextToken` (seperti `orgId`).

## TUGAS 2 — Draf Ecosystem Support Request untuk TWG (TANPA mengubah kode TWG)

Tulis file `~/workspace/codegeist/ecosystem-support-request-twg.md` (di LUAR folder app — ini dokumen untuk ilham, bukan kode app) berisi draf LENGKAP yang siap dikirim ilham ke Atlassian Developer Support → Ecosystem Support Request, dengan:
- Identitas: app `context-brief` (id `1096bc63-e56e-4b93-9051-84ad81a30559`), environment development v4.6.0, site `https://one-atlas-vjxe.atlassian.net` (Forge demo site), operasi `contextbrief_inspectUserTypes` (sukses) + `contextbrief_projectWorkItems` (gagal).
- Error lengkap + stack (dari log di atas), 6 timestamp + invocation ID TWG, dan 3 timestamp + invocation ID Rovo 500 `contextToken` (catat bahwa yang Rovo sudah diperbaiki di kode v4.7.0 — JANGAN minta Atlassian memperbaiki itu).
- Bukti consent: admin.atlassian.com 2 Des 14:41–14:46 WIB — Connections Jira + Confluence Connected, tidak ada tombol UPDATE, ketiga toggle Teamwork Graph aktif.
- Riwayat: TWG sempat sukses 2 Des 11:33 WIB (3x reload, label "via Teamwork Graph"), gagal konsisten sejak 14:22 WIB; query/user/site tidak berubah di antaranya; tidak ada perubahan scope.
- Koroborasi: 2 link komunitas + 1 Devpost di atas; pertanyaan eksplisit ke Atlassian: apakah ini keterbatasan/intermitensi Preview API di demo site/organisasi ini, dan apa yang harus dilakukan app (selain fallback REST yang sudah ada).
- Peringatan: JANGAN cantumkan kredensial apa pun di draf; cloud ID/site hanya yang sudah publik di atas.

## VERIFIKASI (wajib sebelum selesai)

- `node --test` semua lolos (target: 55 test lama + test baru, 0 gagal).
- `forge lint` bersih.
- `forge deploy --non-interactive -e development` → catat versi yang ter-deploy (diharapkan v4.7.0).
- `forge install --non-interactive --upgrade` untuk Jira + Confluence di `https://one-atlas-vjxe.atlassian.net` → up-to-date.
- Tulis laporan hasil di `.junie/briefs/twg-rovo-fix-v46-result.md` + log kerja di `.junie/junie-twg-rovo-fix-v46.log`: penyebab pasti tiap 500 (dengan bukti log), apa yang diubah + alasan perubahan desain validatePayload, hasil test/lint/deploy, isi draf support request, dan apakah verifikasi browser ulang masih dibutuhkan (untuk Rovo: YA — uji agen Context Brief minta brief CB-1; untuk TWG: verifikasi browser hanya membuktikan fallback, bukan perbaikan gateway).
- JANGAN menulis token Junie ke file/log/laporan mana pun. Jangan sentuh token API Atlassian ilham (tidak ada di brief ini).
