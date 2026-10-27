# Middleware API

Express.js middleware yang berfungsi sebagai proxy antara client dan upstream API. Semua response dari upstream akan **dienkripsi** menggunakan AES-256-CBC sebelum dikirim ke client. Untuk request `POST`, payload yang sudah dienkripsi dari client akan **didekripsi** terlebih dahulu sebelum diteruskan ke upstream.

---

## Daftar Isi

- [Arsitektur](#arsitektur)
- [Fitur](#fitur)
- [Struktur Project](#struktur-project)
- [Konfigurasi Environment](#konfigurasi-environment)
- [Instalasi & Menjalankan](#instalasi--menjalankan)
- [Menjalankan dengan Docker](#menjalankan-dengan-docker)
- [Endpoint](#endpoint)
- [Format Request & Response](#format-request--response)
- [Enkripsi & Dekripsi](#enkripsi--dekripsi)

---

## Arsitektur

```
Client  ──[encrypted POST body]──►  Middleware API  ──[plain body]──►  Upstream API
Client  ◄──[encrypted response]──   Middleware API  ◄──[plain response]──  Upstream API
```

---

## Fitur

- **Proxy transparan** — meneruskan semua method HTTP (GET, POST, PUT, PATCH, DELETE, dll.) ke upstream.
- **Enkripsi response** — seluruh response dari upstream dienkripsi AES-256-CBC sebelum dikirim ke client.
- **Dekripsi request** — payload yang sudah dienkripsi oleh client akan didekripsi sebelum diteruskan ke upstream, berlaku untuk semua method yang memiliki body (POST, PUT, PATCH, dll.).
- **Header forwarding** — headers dari client (kecuali hop-by-hop headers) diteruskan ke upstream.
- **Query string forwarding** — query parameter diteruskan ke upstream secara otomatis.
- **Health check endpoint** — untuk monitoring tanpa enkripsi.
- **Konfigurasi via `.env`** — semua credential dan konfigurasi disimpan di file `.env`.

---

## Struktur Project

```
middleware-api/
├── documentation/
│   └── README.md           # Dokumentasi project
├── src/
│   ├── index.js            # Entry point, routing, dan proxy logic
│   └── crypto.js           # Fungsi encrypt & decrypt AES-256-CBC
├── .env                    # Konfigurasi environment (tidak di-commit)
├── .env.example            # Template konfigurasi environment
├── .gitignore
├── docker-compose.yml
├── Dockerfile
└── package.json
```

---

## Konfigurasi Environment

Buat file `.env` di root project berdasarkan contoh berikut:

```env
# Port server
PORT=3000

# URL upstream API yang dituju
UPSTREAM_URL=http://202.91.30.242:8080/

# Secret key untuk enkripsi AES-256-CBC (harus tepat 32 karakter)
ENCRYPT_SECRET=ilyasai-encrypt-secret-32chars!!
```

| Variable | Wajib | Deskripsi |
|---|---|---|
| `PORT` | Tidak | Port server berjalan. Default: `3000` |
| `UPSTREAM_URL` | Ya | Base URL upstream API tujuan |
| `ENCRYPT_SECRET` | Ya | Secret key AES-256-CBC, **harus tepat 32 karakter** |

> **Penting:** Jangan commit file `.env` ke repository. File ini sudah terdaftar di `.gitignore`.

---

## Instalasi & Menjalankan

### Prerequisites

- Node.js >= 20

### Langkah

```bash
# 1. Clone repository
git clone <repo-url>
cd middleware-api

# 2. Install dependencies
npm install

# 3. Buat file .env
cp .env.example .env
# Edit .env sesuai kebutuhan

# 4. Jalankan server
npm start

# Atau mode development (auto-restart)
npm run dev
```

Server berjalan di `http://localhost:3000`.

---

## Menjalankan dengan Docker

```bash
# Build dan jalankan
docker compose up -d

# Cek log
docker compose logs -f

# Stop
docker compose down
```

Container akan membaca konfigurasi dari file `.env` secara otomatis.

Port mapping: `localhost:8081` → container port `3000`.

---

## Endpoint

| Method | Path | Enkripsi | Deskripsi |
|---|---|---|---|
| `GET` | `/` | Tidak | Info status middleware |
| `GET` | `/health` | Tidak | Health check untuk monitoring |
| `*` | `/*` | Ya | Proxy ke upstream, response dienkripsi |

---

## Format Request & Response

### Request dengan payload terenkripsi (POST, PUT, PATCH, dll.)

Jika client mengirim payload yang sudah dienkripsi, gunakan format berikut:

```json
{
  "encrypted": true,
  "algorithm": "AES-256-CBC",
  "data": "<iv_hex>:<ciphertext_base64>"
}
```

Middleware akan mendekripsi `data`, lalu meneruskan isinya (plaintext JSON) ke upstream. Berlaku untuk semua method HTTP yang memiliki body.

### Request biasa (tidak terenkripsi)

Kirim JSON body seperti biasa — middleware akan langsung meneruskan ke upstream tanpa dekripsi.

```json
{
  "key": "value"
}
```

### Response terenkripsi (semua endpoint selain `/` dan `/health`)

```json
{
  "encrypted": true,
  "algorithm": "AES-256-CBC",
  "data": "<iv_hex>:<ciphertext_base64>"
}
```

Field `data` berisi response dari upstream yang sudah dienkripsi. Client perlu mendekripsi menggunakan `ENCRYPT_SECRET` yang sama.

---

## Enkripsi & Dekripsi

Algoritma yang digunakan: **AES-256-CBC**

- **IV (Initialization Vector):** 16 bytes random, di-generate setiap enkripsi
- **Key:** 32 karakter pertama dari `ENCRYPT_SECRET`
- **Format output:** `<iv_hex>:<ciphertext_base64>`

### Contoh dekripsi di Node.js (sisi client)

```js
const crypto = require("crypto");

function decrypt(encryptedText, secret) {
  const [ivHex, encrypted] = encryptedText.split(":");
  const iv = Buffer.from(ivHex, "hex");
  const key = Buffer.from(secret.slice(0, 32));
  const decipher = crypto.createDecipheriv("aes-256-cbc", key, iv);
  let decrypted = decipher.update(encrypted, "base64", "utf8");
  decrypted += decipher.final("utf8");
  return JSON.parse(decrypted);
}

// Contoh penggunaan
const result = decrypt(response.data.data, "ilyasai-encrypt-secret-32chars!!");
console.log(result);
```

### Contoh enkripsi payload request di Node.js (sisi client)

```js
const crypto = require("crypto");

function encrypt(payload, secret) {
  const iv = crypto.randomBytes(16);
  const key = Buffer.from(secret.slice(0, 32));
  const cipher = crypto.createCipheriv("aes-256-cbc", key, iv);
  let encrypted = cipher.update(JSON.stringify(payload), "utf8", "base64");
  encrypted += cipher.final("base64");
  return iv.toString("hex") + ":" + encrypted;
}

const body = {
  encrypted: true,
  algorithm: "AES-256-CBC",
  data: encrypt({ username: "admin", password: "secret" }, "ilyasai-encrypt-secret-32chars!!"),
};
```
