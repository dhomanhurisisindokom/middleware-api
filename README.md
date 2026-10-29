# Middleware API Gateway

Express.js gateway dengan UI admin, beberapa target berdasarkan prefix path, dan enkripsi response AES-256-CBC. Target URL dan secret bisa diganti tanpa restart; API upstream tidak perlu diubah.

## Kemampuan

- UI di `/admin/` untuk menambah, mengubah, menonaktifkan, dan menghapus target.
- Setiap target memiliki nama, prefix path, target URL, dan pilihan menghapus prefix.
- Prefix paling panjang yang cocok pada batas segmen dipilih terlebih dahulu.
- Satu secret enkripsi global untuk semua target, bisa dirotasi dari UI.
- Secret aktif tidak dikembalikan melalui API admin.
- Konfigurasi tersimpan atomik di file dengan mode `0600`, bukan di browser.
- Perubahan langsung aktif. Request yang sedang berjalan tetap memakai snapshot konfigurasi awal.
- Meneruskan method, query asli (termasuk parameter berulang), header aplikasi, dan body JSON.
- Mendekripsi request dengan envelope `encrypted: true`; mengenkripsi body response upstream.
- Status HTTP upstream dipertahankan. Timeout 30 detik; redirect upstream tidak diikuti.

## Mulai

Butuh Node.js 20+ atau Docker Compose.

1. Buat `.env` lokal. Jangan commit file ini:

   ```dotenv
   PORT=3000
   UPSTREAM_URL=http://host.docker.internal:8080
   ENCRYPT_SECRET=<secret-acak-tepat-32-karakter-ASCII>
   ADMIN_TOKEN=<token-admin-acak-minimal-32-karakter>
   ```

   Buat nilai berbeda untuk secret dan token admin:

   ```bash
   node -e 'console.log(require("crypto").randomBytes(24).toString("base64url"))'
   node -e 'console.log(require("crypto").randomBytes(32).toString("hex"))'
   ```

   Perintah pertama menghasilkan secret 32 karakter. Perintah kedua menghasilkan token admin 64 karakter. Simpan keduanya secara aman. Placeholder dalam contoh `.env` harus diganti, bukan dipakai apa adanya.

2. Jalankan:

   ```bash
   npm ci
   npm start
   ```

   Buka `http://localhost:3000/admin/`, lalu masukkan `ADMIN_TOKEN`.

   Atau dengan Docker:

   ```bash
   sudo install -d -m 700 /opt/middleware-api/data
   docker compose up -d --build
   ```

   Buka `http://localhost:8081/admin/`. Konfigurasi tersimpan di `/opt/middleware-api/data` melalui bind mount dan tetap ada saat container dibuat ulang. Jika memakai named volume versi lama, ikuti bagian migrasi sebelum menjalankan konfigurasi baru.

3. Ubah target dan secret lewat UI, lalu pilih **Save changes**. Tidak perlu restart.

Tanpa `ADMIN_TOKEN`, proxy tetap berjalan tetapi API admin ditutup dengan `503`. Mengaktifkan/mengganti token admin membutuhkan restart; token ini tidak dapat diedit melalui UI.

## Deploy ke server (Docker + Cloudflare Tunnel)

Konfigurasi Docker mempublikasikan port `8081` pada semua interface host (`8081:3000`). Akses langsung dari perangkat lain tersedia di `http://IP-SERVER:8081/admin/`, jika firewall/security group dan routing jaringan mengizinkan. Untuk akses internet di belakang router, diperlukan port forwarding.

**Keamanan:** port langsung memakai HTTP. Jangan mengirim token admin atau secret melalui HTTP pada jaringan tidak tepercaya. Batasi akses port `8081` ke IP/jaringan tepercaya; jangan mengandalkan firewall host tanpa memeriksa aturan Docker, karena published port dapat melewati sebagian aturan firewall.

Cloudflare Tunnel tetap dapat meneruskan HTTPS dari subdomain ke `http://localhost:8081`. TLS domain ditangani Cloudflare, jadi tidak perlu nginx atau certbot. Jika ingin akses hanya lewat tunnel, ubah mapping menjadi `127.0.0.1:8081:3000`.

Prasyarat: Docker + Docker Compose, `cloudflared` yang sudah berjalan sebagai service dengan tunnel aktif, dan domain yang dikelola Cloudflare.

### 1. Ambil kode dan siapkan `.env`

```bash
git clone https://github.com/dhomanhurisisindokom/middleware-api.git
cd middleware-api
cp .env.example .env
chmod 600 .env
```

Isi `ENCRYPT_SECRET` dan `ADMIN_TOKEN` dengan nilai acak (lihat perintah di bagian **Mulai**), serta `UPSTREAM_URL` sebagai target fallback awal.

### 2. Jalankan container

```bash
sudo install -d -m 700 /opt/middleware-api/data
docker compose up -d --build
docker compose ps
curl -s http://127.0.0.1:8081/health   # {"status":"ok"}
```

Container memakai `restart: unless-stopped`, jadi otomatis hidup lagi setelah reboot.

### 3. Hubungkan subdomain lewat Cloudflare Tunnel

Di Cloudflare Zero Trust, buka **Networks → Tunnels → (tunnel Anda) → Public Hostname → Add**:

| Field | Nilai |
|---|---|
| Subdomain | `middleware` (contoh) |
| Domain | domain Anda |
| Service | `HTTP` → `localhost:8081` |

Cloudflare otomatis membuat CNAME `middleware.<domain>` → `<tunnel-id>.cfargotunnel.com` (proxied). Jika tunnel dikelola lewat file `config.yml` lokal, tambahkan rule sebelum catch-all `http_status:404`:

```yaml
ingress:
  - hostname: middleware.example.com
    service: http://localhost:8081
  # ...rule lain...
  - service: http_status:404
```

lalu restart `cloudflared` dan buat DNS-nya:

```bash
cloudflared tunnel route dns <nama-tunnel> middleware.example.com
```

### 4. Verifikasi

```bash
curl -s https://middleware.example.com/health
curl -s -o /dev/null -w '%{http_code}\n' https://middleware.example.com/admin/api/config   # 401
```

Buka `https://middleware.example.com/admin/` dan login dengan `ADMIN_TOKEN`.

### Update versi

```bash
git pull
docker compose up -d --build
```

Konfigurasi di `/opt/middleware-api/data` tetap utuh. Folder bind mount tidak dihapus oleh `docker compose down` maupun `docker compose down -v`. Menghapus folder host tetap akan menghapus konfigurasi.

### Lokasi data

Tidak perlu database. Konfigurasi (route, secret, revisi) disimpan sebagai satu file JSON melalui bind mount:

- Di dalam container: `/app/data/config.json`
- Di host: `/opt/middleware-api/data/config.json`

Folder berizin `700`, file berizin `600`, dan berisi secret plaintext. Container saat ini berjalan sebagai root sehingga folder dimiliki root. Folder harus dibuat sebelum container dijalankan; `create_host_path: false` mencegah pembuatan folder kosong secara tidak sengaja.

Backup ke folder privat:

```bash
sudo install -d -m 700 /opt/middleware-api/backups
sudo cp -p /opt/middleware-api/data/config.json "/opt/middleware-api/backups/config-$(date +%Y%m%d-%H%M%S).json"
```

Simpan backup di tempat aman; jangan commit ke Git.

### Migrasi dari named volume versi lama

Lakukan sebelum menjalankan Compose baru. Container lama harus masih tersedia. Pastikan `/opt/middleware-api/data/config.json` belum ada; jangan menimpa konfigurasi tujuan tanpa memeriksanya.

```bash
sudo install -d -m 700 /opt/middleware-api/data
sudo test ! -e /opt/middleware-api/data/config.json || exit 1
docker stop middleware-api
sudo docker cp middleware-api:/app/data/config.json /opt/middleware-api/data/config.json
sudo chown root:root /opt/middleware-api/data/config.json
sudo chmod 600 /opt/middleware-api/data/config.json
docker compose up -d
curl --fail http://127.0.0.1:8081/health
```

Periksa target dan revisi melalui UI. Named volume lama `middleware-api_gateway-data` tidak terhapus otomatis; biarkan sebagai cadangan sampai hasil migrasi terverifikasi. Jangan menghapus volume lama sebelum memastikan secret dan route tetap sama. Jika penyalinan gagal sebelum container dibuat ulang, jalankan `docker start middleware-api` untuk menghidupkan container lama.

### Troubleshooting

| Gejala | Penyebab umum |
|---|---|
| `502 Bad Gateway` dari Cloudflare | Container mati atau port ingress salah; cek `docker compose ps` dan `docker compose logs` |
| Admin API `503` | `ADMIN_TOKEN` belum diisi di `.env`; isi lalu `docker compose up -d` |
| Admin API `403 Origin not allowed` | Reverse proxy tidak meneruskan header `Host` asli |
| Container restart terus | `ENCRYPT_SECRET` bukan 32 karakter atau `config.json` rusak; cek `docker compose logs` |
| Mengubah `.env` tidak berefek | Setelah `config.json` ada, secret dan route dibaca dari file itu; ubah lewat UI |

## Routing beberapa target

Contoh konfigurasi melalui UI:

| Nama | Prefix | Target URL | Hapus prefix |
|---|---|---|---|
| Layanan A | `/layanan-a` | `https://a.example.com/api` | Ya |
| Layanan B | `/layanan-b` | `https://b.example.com` | Ya |
| Detail A | `/layanan-a/detail` | `https://detail.example.com/v2` | Ya |
| Fallback opsional | `/` | `https://default.example.com` | Tidak |

Hasil:

- `/layanan-a/users?id=1` diteruskan ke `https://a.example.com/api/users?id=1`.
- `/layanan-b/orders` diteruskan ke `https://b.example.com/orders`.
- `/layanan-a/detail/42` diteruskan ke `https://detail.example.com/v2/42` karena prefix lebih spesifik.
- `/layanan-abc` tidak cocok dengan `/layanan-a`; masuk fallback jika tersedia.
- Jika **Hapus prefix** dimatikan, path lengkap dipertahankan setelah base path target.
- Target nonaktif diabaikan. Request masih bisa cocok dengan prefix lain, termasuk fallback `/`.
- Tanpa target yang cocok, gateway mengembalikan `404`.

Prefix unik, case-sensitive, hanya berisi segmen huruf/angka/`_`/`-`, tanpa slash penutup. `/admin` dan `/health` dicadangkan, termasuk subpath-nya. `GET /` tetap menjadi info service, bukan request proxy.

Target wajib HTTP/HTTPS, boleh memiliki base path, tetapi tidak boleh mengandung username/password, query, atau fragment. Target internal/private diperbolehkan untuk integrasi service. Karena itu, akses admin harus dibatasi ke operator tepercaya.

Instalasi pertama membuat fallback `/` dari `UPSTREAM_URL`, sehingga routing lama tetap berfungsi. Hapus fallback di UI jika hanya prefix tertentu yang boleh diterima.

## Environment dan prioritas konfigurasi

| Variable | Penggunaan |
|---|---|
| `PORT` | Port server; default `3000` |
| `ADMIN_TOKEN` | Token login admin; minimal 32 karakter ASCII tanpa spasi; tidak memiliki default |
| `CONFIG_FILE` | File konfigurasi; default `data/config.json`; Docker Compose memakai `/app/data/config.json` |
| `ENCRYPT_SECRET` | Bootstrap saat file konfigurasi belum ada; tepat 32 karakter ASCII yang dapat dicetak |
| `UPSTREAM_URL` | Bootstrap fallback `/`; default `http://host.docker.internal:8080` |

**Setelah file konfigurasi dibuat, secret dan target di file tersebut menjadi sumber konfigurasi utama.** Mengubah `.env` tidak menimpa nilai yang telah disimpan UI. File invalid membuat startup gagal, bukan diam-diam kembali ke nilai lama.

`data/`, `.env`, dan `node_modules/` diabaikan Git. File konfigurasi berisi secret plaintext agar server dapat memakainya; lindungi host, volume, backup, dan akses file. Jalankan satu instance proses untuk satu file konfigurasi. Penyimpanan ini bukan database bersama dan tidak mendukung beberapa proses penulis sekaligus.

## Rotasi secret

1. Siapkan secret baru tepat 32 karakter ASCII, atau pilih **Buat acak** di UI.
2. Salin secara aman dan siapkan perubahan di semua client. UI tidak akan mengembalikan secret setelah disimpan.
3. Centang konfirmasi rotasi, lalu simpan pada waktu yang disepakati dengan client.
4. Perbarui secret aktif client. Kunci lama tidak lagi diterima untuk request baru. Tidak ada masa transisi dua kunci.

Secret berlaku untuk semua target, bukan per target. Rotasi tidak mengubah `ADMIN_TOKEN` atau `.env`. Utilitas client di `utils/` memakai `ENCRYPT_SECRET` environment/`.env`; setelah rotasi, sesuaikan nilainya secara eksplisit dengan secret aktif gateway.

## Request dan response

Request JSON biasa diteruskan tanpa perlu dienkripsi. Untuk request terenkripsi:

```json
{
  "encrypted": true,
  "algorithm": "AES-256-CBC",
  "data": "<iv_hex>:<ciphertext_base64>"
}
```

Dekripsi berlaku pada method dengan body, termasuk `POST`, `PUT`, `PATCH`, dan `DELETE`; body `GET`/`HEAD` tidak diteruskan.

Response upstream dibungkus:

```json
{
  "encrypted": true,
  "algorithm": "AES-256-CBC",
  "data": "<iv_hex>:<ciphertext_base64>"
}
```

IV acak 16 byte, hex 32 karakter; ciphertext Base64 dengan padding PKCS#7. Client harus memakai secret yang sama. Status yang secara protokol tidak memiliki body, seperti `204`/`304`, tetap tidak memiliki body; respons `HEAD` juga tidak membawa body.

```bash
curl 'http://localhost:8081/layanan-a/users?id=1' \
  --header 'apiKey: your-api-key'

node utils/encrypt.js '{"id":42}'
node utils/decrypt.js '<iv_hex>:<ciphertext_base64>'
```

Utilitas membutuhkan secret aktif di environment. Jangan menaruh secret dalam source code atau command history.

Header autentikasi aplikasi diteruskan ke upstream. Header hop-by-hop seperti `Host`, `Connection`, dan `Content-Length` tidak diteruskan. Header response upstream, termasuk cookie dan redirect `Location`, tidak disalin; ini wrapper body API, bukan reverse proxy transparan untuk browser.

Kesalahan gateway/admin tidak dienkripsi: `400` payload/konfigurasi invalid, `401` token admin invalid, `403` origin admin ditolak, `404` tidak ada target, `409` revisi konfigurasi usang, `413` payload terlalu besar, `429` terlalu banyak login gagal, `502` upstream gagal, `503` admin belum aktif, `504` timeout upstream. Body request/response upstream maksimal 10 MiB; konfigurasi admin maksimal 128 KiB.

## API admin

Semua API di bawah `/admin/api` memerlukan `Authorization: Bearer <ADMIN_TOKEN>`. Tidak memakai cookie/session browser. Token hanya berada di memori halaman dan hilang saat reload/keluar.

- `GET /admin/api/config`: membaca `{ revision, secretConfigured, routes }`, tanpa secret.
- `PUT /admin/api/config`: menyimpan seluruh daftar target dan secret baru opsional.

Contoh body penyimpanan:

```json
{
  "revision": 1,
  "routes": [
    {
      "id": "layanan-a",
      "name": "Layanan A",
      "prefix": "/layanan-a",
      "targetUrl": "https://a.example.com/api",
      "stripPrefix": true,
      "enabled": true
    }
  ]
}
```

Untuk rotasi, sertakan field `secret`. Jika tidak ada, secret lama dipertahankan. Secret kosong ditolak. Gunakan revisi dari GET terakhir; revisi usang menghasilkan `409` agar perubahan operator lain tidak tertimpa. UI mempertahankan draft saat penyimpanan gagal.

## Keamanan dan batasan

- HTTPS wajib untuk akses lewat jaringan tak tepercaya. Enkripsi CBC tidak menggantikan TLS dan tidak memberi autentikasi/integritas ciphertext.
- Jangan gunakan kunci default lama yang pernah dipublikasikan. Instalasi yang sudah memakai `.env` lama harus melakukan rotasi.
- Jangan gunakan token admin sebagai kredensial API upstream.
- Batasi `/admin` melalui firewall/VPN/reverse proxy. API admin memiliki pemeriksaan origin, CSP, cache `no-store`, dan pembatasan login gagal; bukan pengganti pembatasan jaringan.
- Jika di belakang reverse proxy, teruskan `Host` asli. Rate limit memakai alamat koneksi langsung; di belakang proxy beberapa pengguna bisa berbagi batas yang sama.
- Jangan membuka proxy untuk pengguna tak tepercaya jika target memiliki akses jaringan internal. Autentikasi client API tetap ditangani upstream/Kong.
- JSON saja; belum mendukung multipart, file, streaming, raw XML, WebSocket, atau retry otomatis.
- Cocok sebagai adapter enkripsi di belakang Kong; bukan pengganti autentikasi/governance API utama.

## Pengujian

```bash
npm test
npm audit --omit=dev
```

Pengujian memakai upstream lokal dan direktori konfigurasi sementara: pemilihan prefix, forwarding, validasi, akses admin, konflik revisi, persistensi, kegagalan tulis, rotasi secret, request berjalan, timeout, dan redirect.

## Struktur

```text
src/
  index.js          # Bootstrap environment, store, server
  app.js            # API admin, static UI, proxy
  config.js         # Validasi, revisi, persistensi atomik
  routing.js        # Pencocokan prefix dan URL upstream
  crypto.js         # AES-256-CBC
  admin/            # HTML, CSS, JavaScript UI
utils/              # Utilitas enkripsi/dekripsi client
test/               # Tes integrasi dan unit
```

Dokumentasi di `documentation/` adalah catatan versi awal single-upstream. README ini menjadi acuan perilaku multi-target dan UI saat ini.
