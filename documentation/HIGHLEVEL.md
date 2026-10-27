# High-Level Overview — Middleware API

## Apa Itu Middleware API?

Middleware API adalah sebuah **lapisan perantara** (*proxy layer*) yang berada di antara aplikasi client dan upstream API. Tujuan utamanya adalah memastikan bahwa **data yang berjalan di jaringan selalu dalam keadaan terenkripsi**, sehingga komunikasi antara client dan server tidak dapat dibaca oleh pihak ketiga meskipun traffic berhasil disadap.

---

## Masalah yang Diselesaikan

Dalam skenario integrasi sistem, seringkali upstream API sudah berjalan dan tidak bisa dimodifikasi. Namun ada kebutuhan untuk:

1. **Mengenkripsi response** sebelum sampai ke client — agar data sensitif tidak terekspos di jaringan.
2. **Mendekripsi request** dari client sebelum diteruskan ke upstream — agar client bisa mengirim payload terenkripsi tanpa upstream perlu tahu.
3. **Menyembunyikan detail upstream** dari client — client hanya berkomunikasi dengan middleware, tidak langsung ke upstream.

Middleware API menyelesaikan ketiga kebutuhan ini **tanpa mengubah upstream API sama sekali**.

---

## Konsep Arsitektur

```
┌──────────┐        Encrypted         ┌─────────────────┐        Plain         ┌──────────────┐
│          │ ───[POST encrypted body]─►│                 │──[POST plain body]──►│              │
│  Client  │                          │  Middleware API  │                      │  Upstream API│
│          │ ◄──[encrypted response]── │                 │◄──[plain response]── │              │
└──────────┘                          └─────────────────┘                      └──────────────┘

         Layer 1: Client ↔ Middleware          Layer 2: Middleware ↔ Upstream
              (selalu terenkripsi)                   (komunikasi biasa)
```

Ada dua lapisan komunikasi yang terpisah:

| Layer | Dari | Ke | Format Data |
|---|---|---|---|
| Layer 1 | Client | Middleware | **Terenkripsi** (AES-256-CBC) |
| Layer 2 | Middleware | Upstream | Plain / normal |

Middleware bertindak sebagai **penerjemah** antara kedua lapisan ini.

---

## Alur Data

### Alur GET / Request Tanpa Body

```
Client                    Middleware                   Upstream
  │                           │                            │
  │── GET /api/resource ──────►│                            │
  │                           │── GET /api/resource ───────►│
  │                           │                            │
  │                           │◄── { "data": [...] } ───────│
  │◄── { encrypted: true,     │                            │
  │      data: "iv:cipher" } ─│                            │
```

### Alur Request dengan Payload Terenkripsi (POST, PUT, PATCH, dll.)

```
Client                    Middleware                   Upstream
  │                           │                            │
  │── POST/PUT /api/submit ───►│                            │
  │   { encrypted: true,      │                            │
  │     data: "iv:cipher" }   │── Decrypt payload ──┐      │
  │                           │                     │      │
  │                           │◄────────────────────┘      │
  │                           │── POST/PUT /api/submit ────►│
  │                           │   { "field": "value" }     │
  │                           │                            │
  │                           │◄── { "status": "ok" } ─────│
  │◄── { encrypted: true,     │                            │
  │      data: "iv:cipher" } ─│                            │
```

---

## Prinsip Enkripsi

Middleware menggunakan algoritma **AES-256-CBC** (Advanced Encryption Standard, 256-bit key, Cipher Block Chaining mode).

### Mengapa AES-256-CBC?

- **AES-256** adalah standar enkripsi simetris yang digunakan secara luas, termasuk oleh institusi keuangan dan pemerintah.
- **CBC mode** memastikan setiap blok data dienkripsi secara bergantung dengan blok sebelumnya, sehingga pola data tidak terlihat meski plaintext-nya sama.
- **IV (Initialization Vector) acak** di-generate setiap kali enkripsi dilakukan, menjamin bahwa enkripsi dari plaintext yang sama akan selalu menghasilkan ciphertext yang berbeda.

### Format Ciphertext

```
<iv_hex>:<ciphertext_base64>
```

Contoh:
```
a3f1c2d4e5b6a7f8c9d0e1f2a3b4c5d6:SGVsbG8gV29ybGQ=
```

- Bagian sebelum `:` adalah IV dalam format hexadecimal (32 karakter = 16 bytes).
- Bagian sesudah `:` adalah data terenkripsi dalam format Base64.

---

## Konsep Keamanan

### Apa yang Dilindungi

| Ancaman | Perlindungan |
|---|---|
| Penyadapan jaringan (*man-in-the-middle*) | Payload selalu terenkripsi di Layer 1 |
| Ekspos data response upstream | Semua response dienkripsi sebelum dikirim ke client |
| Ekspos credential di kode | Semua secret disimpan di `.env`, tidak di-commit ke repository |
| Ekspos URL dan detail upstream | Client tidak pernah tahu alamat upstream secara langsung |

### Apa yang Tidak Dilindungi

- Middleware ini **tidak menggantikan HTTPS**. Sebaiknya middleware tetap dijalankan di belakang HTTPS/TLS untuk keamanan berlapis.
- Middleware ini **tidak melakukan autentikasi** — jika upstream membutuhkan API key atau token, header tersebut diteruskan dari client.
- Enkripsi ini bersifat **simetris** — client dan server menggunakan secret key yang sama (`ENCRYPT_SECRET`). Key ini harus dijaga kerahasiaannya.

---

## Deployment Concept

```
Internet
    │
    ▼
[ HTTPS / TLS Termination ]  ← nginx / load balancer / API gateway
    │
    ▼
[ Middleware API ]            ← container Docker, port 8081
    │
    ▼
[ Upstream API ]              ← server internal / existing API, port 8080
```

Middleware di-deploy sebagai Docker container dan idealnya diletakkan di belakang reverse proxy (nginx, Traefik, dll.) yang menangani TLS termination.

---

## Ringkasan

| Aspek | Detail |
|---|---|
| **Pola arsitektur** | Proxy / Middleware Layer |
| **Protokol** | HTTP (proxy transparan) |
| **Enkripsi** | AES-256-CBC, simetris |
| **Arah enkripsi** | Response: upstream → client (selalu) |
| | Request: client → upstream (jika payload bertanda `encrypted: true`, semua method dengan body) |
| **Konfigurasi** | File `.env` |
| **Runtime** | Node.js 20, Express.js |
| **Deployment** | Docker / Docker Compose |
