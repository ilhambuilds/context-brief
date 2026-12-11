# Laporan TWG dan Rovo: v4.6.0 → v4.7.0

## Hasil

- **Rovo 500:** diperbaiki dalam kode, diuji otomatis dan di-deploy v4.7.0; verifikasi end-to-end di browser masih diperlukan.
- **TWG:** belum diperbaiki; bukti mengarah ke kegagalan otorisasi/gateway Atlassian pada demo site, tetapi mekanisme akar di platform belum dikonfirmasi Atlassian. Tidak ada perubahan kode/query TWG maupun scope. Panel mempertahankan fallback Jira REST dan label sumbernya.
- Draf siap kirim: `../ecosystem-support-request-twg.md`. Log kerja sesi: `.junie/junie-twg-rovo-fix-v46.log`. Tidak ada demo data yang di-seed ulang dan tidak ada Forge LLM yang dipakai.

## Bukti penyebab dan desain perbaikan Rovo

Pada log lama, 2 Des 2026 **07:25:12.935 UTC** invokasi `edf136d6-3e6f-475e-933c-835b8668d482` dan **07:26:24.234 UTC** `33a575b5-4d2b-48b8-b86f-e83dc03f857e` gagal `Unknown payload field: orgId` di `validatePayload` (`src/mcp-core.mjs:15`); v4.6.0 mengizinkan `orgId`.

Sesudah deploy v4.6.0, log yang disediakan di brief menunjukkan 500 baru **`Unknown payload field: contextToken`** pada `validatePayload` (versi saat itu `src/mcp-core.mjs:15`), sesuai tiga pemanggilan Rovo request `3a4bac1f-ddd2-45e3-8be4-ec5c7cd2da1e`, 2 Des 2026 UTC:

| Waktu | Tool | Invocation ID |
| --- | --- | --- |
| 07:45:27 | `getIssueBrief` | `9a8de85d-e337-409f-a63a-af18750f2997` |
| 07:45:30 | `getIssueBrief` | `f46fe842-10fb-4546-a19a-70e3d6b9e975` |
| 07:45:33 | `listRelatedIssues` | `27bf245c-b336-4616-a63c-12322f7915d0` |

Keduanya adalah penolakan field top-level oleh validator, bukan kegagalan TWG: kedua tool hanya membaca Jira/Confluence REST. [Kasus komunitas](https://community.developer.atlassian.com/t/requestteamworkgraph-works-from-a-ui-resolver-but-returns-user-is-not-permitted-to-query-this-organization-inside-a-rovo-action/104086) juga melaporkan Rovo menyuntikkan `orgId` dan `contextToken` di payload.

- `src/mcp-core.mjs`: hilangkan penolakan field top-level tak dikenal, agar metadata platform baru tidak kembali memutus produksi. Tool hanya membaca field yang dideklarasikan (`issueKey`, `limit`, `query`); field lain inert dan tidak dipakai untuk routing/otorisasi. Origin dan request adapter tetap dari handler tepercaya dan `asUser()`.
- Validator masih mensyaratkan object biasa (bukan array/null), format issue key yang ketat, `limit` integer 1–50, dan `query` non-empty maksimal 500 karakter tanpa control character atau karakter Unicode tak well-formed.
- `manifest.yml`: `contextToken` opsional bertipe string pada keempat action, seperti `orgId`; metadata diabaikan. Tidak ada perubahan `rovo:agent`, panel, tagline, baris Source, scope, egress, atau dependency.
- `tests/mcp-core.test.mjs`: seluruh tool dibandingkan hasilnya dengan dan tanpa `context`, `orgId`, `contextToken`, dan field tak dikenal; tes negatif memastikan field yang dideklarasikan tetap divalidasi sebelum request. `tests/rovo-agent-manifest.test.mjs` memeriksa dua field opsional di keempat action.

## Bukti TWG dan draf eskalasi

Operasi introspeksi `contextbrief_inspectUserTypes` berhasil; `contextbrief_projectWorkItems` gagal dengan `User is not permitted to query this organization; The field at path '/graphStore/cypherQueryV2' was declared as a non null type, but the code involved in retrieving data has wrongly returned a null value...` dan tipe `GraphStoreCypherQueryV2Connection` pada parent `GraphStore`. `cypherQueryV2` adalah field gateway internal, bukan pilihan query app. Stack error lengkap tersedia di draf dukungan dan laporan v4.5 sebelumnya.

Enam kegagalan TWG pada 2 Des 2026 UTC, dari bukti log dalam brief dan laporan sebelumnya:

| Waktu | Invocation ID |
| --- | --- |
| 07:23:56.275 | `67dd7f90-b761-467b-adf8-15e1db15a095` |
| 07:26:18.269 | `ca4bc099-7cea-4acb-bf68-7e614ed36ede` |
| 07:26:54.064 | `1ca570ee-9226-46c8-a852-32800f3f5983` |
| 07:44:00 | `f08762a4-3c7d-456f-92e5-b05fea689748` |
| 07:44:24 | `d295bf50-a6cc-40f6-93b8-d158f52fec3c` |
| 07:44:39 | `2e45ad70-26f4-4214-b61e-4aeb859218d7` |

Menurut bukti browser yang diberikan, query/user/site yang sama sukses tiga reload pada 11:33 WIB, lalu gagal konsisten sejak 14:22 WIB tanpa perubahan scope. Pengecekan admin 14:41–14:46 WIB menunjukkan Jira dan Confluence Connected, tidak ada UPDATE, dan ketiga toggle Teamwork Graph aktif. Kasus komunitas lain menunjukkan error serupa intermiten pada demo site; korelasi ini bukan bukti akar penyebab platform.

Draf berisi identitas app/site/versi, langkah reproduksi, error dan stack lengkap, keenam ID TWG, tiga ID Rovo yang sudah diperbaiki, bukti consent dan riwayat, dua tautan komunitas dan tautan Devpost Four Hours. Pertanyaan meminta Atlassian menyelidiki keadaan gateway/organisasi dan menjelaskan mitigasi selain fallback REST; tidak meminta Atlassian memperbaiki bug Rovo. Tidak ada kredensial dalam draf.

## Verifikasi aktual

- Sebelum implementasi: `node --test tests/mcp-core.test.mjs tests/rovo-agent-manifest.test.mjs` menghasilkan 11 lulus dan 3 gagal, termasuk reproduksi `Unknown payload field: contextToken` dan deklarasi manifest yang belum ada.
- Sesudah implementasi: `node --test` **56 lulus, 0 gagal**; `forge lint` **No issues found**.
- `forge deploy --non-interactive -e development` berhasil, versi **4.7.0**; lint bawaan deploy juga bersih.
- `forge install --non-interactive --upgrade --site https://one-atlas-vjxe.atlassian.net --product jira --environment development` dan perintah serupa dengan `--product confluence`: keduanya **Site is already at the latest version**. Pesan akhir CLI Confluence menyebut Jira, tetapi `forge install list` secara terpisah menunjukkan kedua koneksi Jira dan Confluence, development major version 4, **Up-to-date**. Daftar hanya menampilkan major version, bukan minor 4.7.0.

## Verifikasi browser yang masih dibutuhkan

1. **Rovo: YA.** Pilih agen **Context Brief**, minta brief untuk **CB-1**, dan pastikan Get issue brief selesai tanpa HTTP 500 serta menghasilkan brief bersumber. Tes lokal dan deploy belum membuktikan alur live.
2. **TWG:** reload CB-1 dan periksa peringatan serta label **via Jira REST** saat gateway gagal. Ini hanya memverifikasi fallback, **bukan** perbaikan gateway; penyelidikan Support tetap diperlukan. Jika TWG berhasil lagi, catat waktu dan label tanpa menganggap kestabilan sudah terbukti.