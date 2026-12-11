# Seed data demo Context Brief

Skrip ini **membuat data nyata**, bukan fixture lokal. Jalankan hanya pada site,
proyek Jira, dan space Confluence yang memang disiapkan untuk demo. Dibutuhkan
Node.js 18.17 atau lebih baru (dengan `fetch` dan `AbortSignal.timeout` bawaan);
tidak perlu memasang dependensi tambahan.

Siapkan proyek dan space yang sudah ada. Akun Atlassian harus memiliki akses
Jira dan Confluence, izin melihat proyek/space, membuat issue dan halaman,
menambahkan komentar, serta membuat remote link dan issue link. Jira harus
mengizinkan issue type yang dipilih dan field bawaan yang dikirim skrip;
field wajib tambahan pada proyek dapat menyebabkan pembuatan issue gagal.

Di root proyek dengan Bash, isi variabel berikut lalu jalankan secara manual:

```bash
export JIRA_EMAIL='email-atlassian@example.com'
read -rs -p 'Atlassian API token: ' JIRA_API_TOKEN; printf '\n'; export JIRA_API_TOKEN
export JIRA_PROJECT_KEY='DEMO'
export CONFLUENCE_SPACE_KEY='DEMO'
# Opsional: default adalah site demo dalam brief; harus HTTPS *.atlassian.net.
export JIRA_SITE_URL='https://one-atlas-vjxe.atlassian.net'
# Opsional: nama issue type yang tersedia pada proyek, default "Task".
export JIRA_ISSUE_TYPE='Task'
node scripts/seed-demo-data.mjs
unset JIRA_API_TOKEN
```

Gunakan email akun dan API token Atlassian milik operator yang memiliki izin
tersebut. Jangan menaruh token di source, file, riwayat shell, atau log; perintah
`read` di atas tidak menampilkan token. Jangan gunakan shell tracing (`set -x`).
Skrip memakai Basic authentication langsung ke site Cloud, tanpa Forge resolver
atau perubahan scope aplikasi. Jangan membagikan output jika URL objek demo
dianggap sensitif.

Skrip membuat 20 issue dalam empat tema dan empat halaman spesifikasi. Setiap
halaman berisi key issue, setiap issue memiliki remote link ke halaman dan
komentar keputusan; issue pertama pada setiap tema memiliki tiga komentar.
Jika tipe link `relates to` tersedia, issue dalam satu tema juga saling terhubung
melalui issue pertama. Assignee, status, dan field lain mengikuti default proyek;
skrip tidak membuat user atau mengubah workflow. Pengindeksan CQL Confluence
dapat memerlukan waktu sebelum halaman ditemukan lewat pencarian.

Skrip berhenti pada kesalahan, menampilkan operasi dan status HTTP tanpa body
respons, dan tidak otomatis mengulang POST. Data yang sudah dibuat **tidak**
di-rollback. Catat URL yang dicetak untuk pemeriksaan dan penghapusan manual;
pada timeout atau respons tidak valid, server mungkin telah membuat objek yang
URL-nya belum tercetak, jadi periksa Jira dan Confluence juga. Skrip tidak
idempoten: menjalankannya ulang membuat duplikat. Periksa dan bersihkan data
parsial terlebih dahulu, terutama setelah 429, masalah izin, atau field wajib.

## Demo 60 detik (skrip terpisah)

`seed-demo-60s.mjs` membuat **data nyata** hanya ketika dijalankan operator:
satu tema onboarding, tiga issue, satu halaman spesifikasi, satu komentar
keputusan dan remote link pada setiap issue, serta dua issue link `relates to`
dari issue pertama. Proyek dan space harus sudah tersedia, terpisah dari data
yang ada; project **CB** dan space **CB** ditolak tanpa membedakan huruf besar.
Script memerlukan izin seperti di atas, termasuk tipe link `relates to` yang
tersedia; untuk reset akun juga perlu izin menghapus issue dan halaman.

Di root proyek, dengan Node.js 18.17+ dan Bash, siapkan variabel lingkungan
(contoh di bawah bukan ajakan menjalankan terhadap site produksi):

```bash
export JIRA_EMAIL='email-atlassian@example.com'
read -rs -p 'Atlassian API token: ' JIRA_API_TOKEN; printf '\n'; export JIRA_API_TOKEN
export JIRA_SITE_URL='https://your-site.atlassian.net'
export JIRA_PROJECT_KEY='DEMO60'
export CONFLUENCE_SPACE_KEY='DEMO60'
# Opsional; default Task dan kedua key default DEMO60 jika tidak disetel.
export JIRA_ISSUE_TYPE='Task'
node scripts/seed-demo-60s.mjs
# Setelah demo, hanya bila benar-benar ingin menghapus objek yang tercatat:
node scripts/seed-demo-60s.mjs --reset
unset JIRA_API_TOKEN
```

Jangan gunakan `set -x`, simpan token dalam file, atau bagikan output sensitif.
Hanya origin HTTPS `*.atlassian.net` yang diterima; kredensial berasal dari env,
redirect ditolak, dan body respons maupun detail error jaringan tidak dicetak.
Tidak ada perubahan scope Forge dan tidak ada deploy/install oleh skrip ini.

Manifest lokal `scripts/demo-60s-manifest.json` mencatat target, ID/key, marker,
dan checkpoint, **tanpa kredensial**. Simpan dan lindungi file ini: pengulangan
dengan manifest lengkap yang sama tidak melakukan request. Sebelum seed baru
atau melanjutkan manifest parsial, skrip mencari issue yang terlihat di project
target dengan JQL dan halaman yang terlihat di space target dengan CQL; semua
halaman hasil diperiksa untuk marker pada summary/title tanpa membedakan kapital.
Pencarian seluruh target menghindari masalah tanda baca dan tokenisasi marker.
Jika ada marker yang identitasnya tidak tercatat di manifest, pencarian gagal,
atau pagination tidak lengkap, skrip berhenti sebelum membuat manifest baru atau
melakukan write ke produk. Objek tersebut tidak diadopsi atau dihapus otomatis;
periksa secara manual dan jangan hapus data orang lain. Manifest parsial hanya
dilanjutkan setelah identitas yang tercatat diverifikasi dan pencarian aman.
Reset tetap hanya menggunakan manifest; tanpa manifest reset tidak menghapus apa pun.

Pencarian bukan jaminan idempotensi global: hasil hanya mencakup objek yang bisa
dilihat akun operator (termasuk batasan issue security/restriksi halaman), dan
hanya halaman current yang dicakup CQL. Jira/Confluence dapat mengindeks data
secara tertunda, sehingga objek baru atau perubahan yang belum terindeks bisa
tidak ditemukan; perubahan lain juga dapat terjadi antara pencarian dan write.
Gunakan project/space demo khusus, pastikan akun melihat semua objek terkait,
tunggu indeks dan lakukan inventaris manual jika manifest hilang atau hasil write
tidak pasti. Jangan menjalankan beberapa salinan skrip dengan manifest berbeda
pada target yang sama. Pencarian berhenti aman jika melebihi 1.000 halaman hasil
per produk. Lock lokal
`scripts/demo-60s-manifest.json.lock` mencegah proses paralel berbagi manifest;
jika proses terhenti paksa, pastikan tidak ada proses yang masih berjalan sebelum
menghapus lock yang tertinggal secara manual.

Reset hanya menggunakan manifest tersebut, mengecek target dan identitas,
project/space, serta summary/title ber-marker **semua** objek sebelum menghapus.
Penghapusan issue juga menghapus komentar dan link terkait; Confluence menempatkan
halaman di trash. Jangan gunakan reset jika issue atau halaman berisi pekerjaan
yang ingin disimpan. Objek yang dipindahkan, diganti marker-nya, tidak dapat
diakses, atau manifest berbeda target menyebabkan reset berhenti. Reset parsial
yang sudah tercatat dapat dilanjutkan dengan `--reset`, bukan dengan seed.

Setiap write dicatat sebagai `pending` sebelum request dan tidak diulang otomatis.
Timeout, HTTP error, respons rusak, atau proses mati dapat berarti write berhasil
meski tidak ada respons. Dalam keadaan ini seed **dan** reset berhenti: periksa
manifest dan objek di Jira/Confluence secara manual, termasuk objek yang mungkin
belum tercatat; rekonsiliasi hasilnya dan bersihkan objek terkait secara manual
sebelum memakai manifest kembali. Jangan sekadar menghapus `pending` atau
manifest, karena dapat menghasilkan duplikat atau objek yatim. Bila manifest
rusak/terhapus, inventaris dan pembersihan juga harus dilakukan manual.

Jalur demo untuk juri: buka URL issue pertama yang dicetak, buka panel Context
Brief, dan tunjukkan lima section (spec Confluence, related issues, possible
recent decisions, who is working on what, dan status summary) beserta deep-link
yang tersedia. Data mengikuti status/assignee default proyek; visibilitas dan
kelengkapan section bergantung pada izin akun, data produk, Teamwork Graph, dan
indeks pencarian Confluence. Angka 60 detik menggambarkan alur demo, bukan
jaminan waktu pembuatan data atau ketersediaan indeks/API.

Verifikasi offline tanpa kredensial atau koneksi Atlassian:

```bash
node --check scripts/seed-demo-60s.mjs
node --test tests/seed-demo-60s.test.mjs
```