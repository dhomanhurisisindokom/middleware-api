# 🔐 Middleware API Gateway

Express.js API gateway ringan yang meneruskan request ke upstream API secara dinamis, lalu mengembalikan response dalam bentuk **terenkripsi (AES-256-CBC)**.

Project ini cocok dipakai sebagai layer middleware di depan API existing, tanpa perlu mendefinisikan route satu per satu.

---

## ✨ Fitur

- Proxy **semua path** secara dinamis
- Mendukung **semua method HTTP** (`GET`, `POST`, `PUT`, `PATCH`, `DELETE`, dll)
- **Query param** diteruskan apa adanya
- **Header** diteruskan apa adanya ke upstream
- **Payload/body JSON** diteruskan apa adanya
- Payload **terenkripsi** dari client akan **didekripsi** terlebih dahulu sebelum diteruskan ke upstream, berlaku untuk semua method dengan body (POST, PUT, PATCH, dll.)
- Response upstream dibungkus dalam format terenkripsi
- Status code asli dari upstream tetap dipertahankan
- Siap dijalankan via **Docker Compose**

---

## 🏗 Arsitektur

```text
Client
  │
  │  request ke path apa pun
  ▼
Middleware API Gateway :8081
  │
  │  forward path + query + headers + body
  ▼
Upstream API
  │
  │  response asli
  ▼
Middleware API Gateway
  │
  │  encrypt response body
  ▼
Client  ← { encrypted: true, algorithm: "AES-256-CBC", data: "..." }
```

> Gateway ini tidak memvalidasi header auth sendiri. Header dari client diteruskan ke upstream.

---

## 🛠 Tech Stack

- Node.js 20
- Express.js 4
- Axios
- AES-256-CBC (`crypto` bawaan Node.js)
- Docker
- Docker Compose

---

## 📁 Struktur Project

```text
middleware-api/
├── documentation/
│   ├── README.md       # Dokumentasi teknis lengkap
│   └── HIGHLEVEL.md    # Dokumentasi konsep high-level
├── docker-compose.yml
├── Dockerfile
├── package.json
├── README.md
├── .env                # Konfigurasi environment (tidak di-commit)
└── src/
    ├── index.js
    └── crypto.js
```

---

## ⚙️ Environment Variables

Semua konfigurasi disimpan di file `.env` di root project:

```env
PORT=3000
UPSTREAM_URL=http://202.91.30.242:8080/
ENCRYPT_SECRET=ilyasai-encrypt-secret-32chars!!
```

| Variable | Default | Keterangan |
|---|---|---|
| `PORT` | `3000` | Port aplikasi di dalam container |
| `UPSTREAM_URL` | `http://host.docker.internal:8080` | Base URL upstream API |
| `ENCRYPT_SECRET` | `ilyasai-encrypt-secret-32chars!!` | Secret untuk AES-256-CBC |

> ⚠️ `ENCRYPT_SECRET` harus 32 karakter agar cocok untuk AES-256.
> File `.env` sudah terdaftar di `.gitignore` — jangan di-commit ke repository.

---

## 🚀 Menjalankan dengan Docker Compose

File `docker-compose.yml` sudah disediakan.

### 1. Masuk ke folder project

```bash
cd /root/.openclaw/workspace/middleware-api
```

### 2. Build dan jalankan container

```bash
docker compose up -d --build
```

### 3. Cek container

```bash
docker compose ps
```

### 4. Lihat log

```bash
docker compose logs -f
```

### 5. Stop container

```bash
docker compose down
```

---

## 🧩 Contoh `docker-compose.yml`

```yaml
services:
  middleware-api:
    build:
      context: .
      dockerfile: Dockerfile
    container_name: middleware-api
    restart: unless-stopped
    ports:
      - "8081:3000"
    env_file:
      - .env
    extra_hosts:
      - "host.docker.internal:host-gateway"
```

> Konfigurasi dibaca otomatis dari file `.env` via `env_file`.

---

## 📡 Cara Kerja Routing

Gateway ini akan meneruskan semua request selain:
- `GET /`
- `GET /health`

Contoh mapping request:

| Request ke Gateway | Diteruskan ke Upstream |
|---|---|
| `GET /testExample?id_register=123` | `GET {UPSTREAM_URL}/testExample?id_register=123` |
| `POST /users` | `POST {UPSTREAM_URL}/users` |
| `PUT /orders/10` | `PUT {UPSTREAM_URL}/orders/10` |
| `DELETE /items/99` | `DELETE {UPSTREAM_URL}/items/99` |

Jadi kalau `UPSTREAM_URL` adalah:

```text
https://api-stag.jasaraharja.co.id
```

maka request ini:

```bash
curl --location 'http://localhost:8081/testExample?id_register=40001-2019-000002' \
--header 'apiKey: your-api-key'
```

akan diteruskan menjadi:

```bash
curl --location 'https://api-stag.jasaraharja.co.id/testExample?id_register=40001-2019-000002' \
--header 'apiKey: your-api-key'
```

---

## 🧪 Contoh Penggunaan

### GET dengan query param

```bash
curl --location 'http://localhost:8081/testExample?id_register=40001-2019-000002' \
--header 'apiKey: your-api-key'
```

### POST dengan JSON body biasa (tidak terenkripsi)

```bash
curl --location 'http://localhost:8081/some-endpoint' \
--header 'Content-Type: application/json' \
--header 'Authorization: Bearer token-anda' \
--data '{
  "name": "Ilyas",
  "email": "ilyas@example.com"
}'
```

### POST/PUT/PATCH dengan payload terenkripsi

Jika client mengirim payload yang sudah dienkripsi, gunakan format berikut (berlaku untuk semua method dengan body):

```bash
curl --location 'http://localhost:8081/some-endpoint' \
--header 'Content-Type: application/json' \
--data '{
  "encrypted": true,
  "algorithm": "AES-256-CBC",
  "data": "<iv_hex>:<ciphertext_base64>"
}'
```

Middleware akan mendekripsi field `data` terlebih dahulu sebelum meneruskan plaintext body ke upstream.

### PUT dengan JSON body

```bash
curl --location --request PUT 'http://localhost:8081/some-endpoint/123' \
--header 'Content-Type: application/json' \
--data '{
  "status": "active"
}'
```

---

## 📦 Format Response Terenkripsi

Semua response dari upstream dibungkus seperti ini:

```json
{
  "encrypted": true,
  "algorithm": "AES-256-CBC",
  "data": "<iv_hex>:<base64_ciphertext>"
}
```

Keterangan:
- `encrypted`: penanda bahwa body sudah dienkripsi
- `algorithm`: algoritma enkripsi yang dipakai
- `data`: gabungan IV dan ciphertext

> Bahkan jika upstream mengembalikan error JSON seperti `401`, `404`, atau `500`, body response tetap akan dienkripsi dengan format yang sama.

---

## 🔓 Cara Decrypt di Sisi Client

### Node.js

```js
const crypto = require("crypto");

const ENCRYPT_SECRET = "ilyasai-encrypt-secret-32chars!!";

function decrypt(encryptedData) {
  const [ivHex, enc] = encryptedData.split(":");
  const iv = Buffer.from(ivHex, "hex");
  const key = Buffer.from(ENCRYPT_SECRET.slice(0, 32));
  const decipher = crypto.createDecipheriv("aes-256-cbc", key, iv);
  let decrypted = decipher.update(enc, "base64", "utf8");
  decrypted += decipher.final("utf8");
  return JSON.parse(decrypted);
}

async function main() {
  const response = await fetch("http://localhost:8081/testExample?id_register=40001-2019-000002", {
    headers: {
      apiKey: "your-api-key"
    }
  });

  const body = await response.json();
  const data = decrypt(body.data);
  console.log(data);
}

main();
```

### Python

```python
import base64, json
from Crypto.Cipher import AES

SECRET = b"ilyasai-encrypt-secret-32chars!!"

def decrypt(encrypted_data: str):
    iv_hex, enc = encrypted_data.split(":")
    iv = bytes.fromhex(iv_hex)
    enc_bytes = base64.b64decode(enc)
    cipher = AES.new(SECRET[:32], AES.MODE_CBC, iv)
    decrypted = cipher.decrypt(enc_bytes)
    pad = decrypted[-1]
    return json.loads(decrypted[:-pad].decode())
```

---

## ❤️ Endpoint Internal Gateway

### `GET /`
Menampilkan info service.

Contoh response:

```json
{
  "message": "Middleware API is running 🚀",
  "upstream": "https://api-stag.jasaraharja.co.id",
  "encryption": "AES-256-CBC"
}
```

### `GET /health`
Health check sederhana.

```json
{
  "status": "ok"
}
```

---

## 📋 Catatan Penting

- Saat ini body request paling aman untuk **JSON**
- Header auth seperti `apiKey`, `Authorization`, dan custom header lain akan diteruskan ke upstream
- Gateway ini tidak melakukan validasi schema request atau response
- Gateway ini bukan load balancer, tapi proxy middleware sederhana dengan enkripsi response
- Jika upstream tidak bisa diakses, gateway akan mengembalikan `502 Bad Gateway`

---

## 🚧 Pengembangan Lanjutan

Kalau ingin dibuat lebih lengkap, next improvement yang masuk akal:

- dukungan `x-www-form-urlencoded`
- dukungan `multipart/form-data`
- dukungan raw XML / plain text
- configurable timeout
- retry policy ke upstream
- whitelist / blacklist path tertentu
- rate limiting
- request/response logging

---

## 🧭 Opsi Penggunaan

Project ini bisa dipakai dalam beberapa skenario:

- **Dynamic encrypted API gateway** untuk upstream API internal atau eksternal
- **Pass-through proxy** saat endpoint upstream bersifat dinamis dan sering bertambah
- **Adapter layer** untuk third-party API yang ingin dibungkus sebelum dikonsumsi client
- **Secure façade** di depan legacy API tanpa perlu mengubah API asli
- **Internal integration layer** antar service, bila ingin menambahkan enkripsi response tanpa mengubah upstream
- **Staging/testing gateway** untuk simulasi behavior production

---

## 🧩 Jika Customer Sudah Menggunakan Kong API Gateway

Jika customer sudah memakai **Kong API Gateway**, project ini **bukan pengganti Kong**. Posisi yang paling tepat adalah sebagai **service pelengkap** di belakang Kong.

### Posisi yang direkomendasikan

```text
Client
  ↓
Kong API Gateway
  ↓
middleware-api
  ↓
Upstream API
```

Dalam pola ini:
- **Kong** menangani routing, auth, rate limiting, monitoring, dan governance API
- **middleware-api** menangani custom logic seperti **response encryption**

### Opsi penggunaan bersama Kong

1. **Sebagai upstream service di belakang Kong**
   - cocok jika semua endpoint pada satu integrasi perlu response terenkripsi

2. **Sebagai adapter khusus untuk endpoint tertentu**
   - hanya route sensitif yang diarahkan ke middleware ini
   - route lain tetap langsung ke upstream melalui Kong

3. **Sebagai pengganti custom plugin Kong**
   - cocok jika implementasi encrypt response di Kong plugin terlalu rumit atau mahal untuk di-maintain

4. **Sebagai transition layer sementara**
   - dipakai lebih dulu sebagai service terpisah
   - nanti logic dapat dipindahkan ke plugin Kong atau service lain jika sudah matang

### Yang tidak direkomendasikan

- Menjadikan project ini sebagai **gateway utama kedua** di samping Kong
- Mendobelkan fungsi utama Kong seperti auth, rate limit, atau API governance di service ini

### Rekomendasi

Jika customer sudah punya Kong, maka positioning terbaik project ini adalah:

- **custom encrypted upstream adapter behind Kong**

Dengan begitu, project ini tetap bernilai tanpa menabrak peran Kong sebagai gateway utama.

---

## 📌 Ringkasan

Project ini sekarang berfungsi sebagai:

- **dynamic API gateway**
- **pass-through request proxy**
- **encrypted response wrapper**
- **encrypted request decryptor** — mendekripsi payload terenkripsi dari client sebelum diteruskan ke upstream
- **custom encrypted adapter** untuk integrasi API tertentu

Jadi tidak perlu lagi mendefinisikan endpoint satu per satu saat upstream API bertambah.
