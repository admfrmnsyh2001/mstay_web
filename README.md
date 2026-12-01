# M-STAY Frontend

Frontend booking brand **M-STAY** (folder sibling Luckey).

```
/root/
├── luckey_platform/   ← backend + FE Luckey (API di port 7010)
└── mstay_web/         ← FE M-STAY (folder ini)
```

Bukan backend baru. Login/booking/pembayaran tetap ke API Luckey. User yang daftar di sini = **akun Luckey**.

## Domain

| URL | Isi |
|-----|-----|
| https://mstay.luckey.id | Booking FE M-STAY |
| https://mstay.luckey.id/admin | **Proxy** UI admin Luckey (login operator/platform) |
| https://mstay.luckey.id/reception | **Proxy** UI reception Luckey |
| https://svt.luckey.id | Marketplace Luckey |

Opsional (setelah DNS A/CNAME ke IP server yang sama):

| URL | Isi |
|-----|-----|
| https://admin.mstay.luckey.id | → `/admin` |
| https://reception.mstay.luckey.id | → `/reception` |

Keduanya tetap 1 backend port **7010**.

## Env

```bash
MSTAY_WEB_DIR=/root/mstay_web
MSTAY_HOSTS=mstay.luckey.id
MSTAY_ADMIN_HOSTS=admin.mstay.luckey.id
MSTAY_RECEPTION_HOSTS=reception.mstay.luckey.id
```

## Properti

FE mengunci ke slug `m-stay` (`index.html` → `MSTAY_CONFIG.propertySlug`).

Cek ketersediaan **tanpa login**; login hanya saat pelanggan klik **Pesan**.
