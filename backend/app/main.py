from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from fastapi.staticfiles import StaticFiles
from sqlalchemy import text
import mimetypes
import os

# Image python:slim tidak punya /etc/mime.types, sehingga file Office (docx/xlsx/...)
# dikirim sebagai text/plain dan browser menampilkannya sebagai teks acak.
# Daftarkan tipe lampiran yang diizinkan secara eksplisit.
for _ext, _type in {
    ".doc":  "application/msword",
    ".docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    ".xls":  "application/vnd.ms-excel",
    ".xlsx": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    ".pdf":  "application/pdf",
    ".jpg":  "image/jpeg",
    ".jpeg": "image/jpeg",
    ".png":  "image/png",
}.items():
    mimetypes.add_type(_type, _ext)

from app.config import get_settings
from app.database import engine, PostgresBase
from app.routers import auth, tickets, dashboard

settings = get_settings()

# Import model agar PostgresBase mengenali tabel yang perlu dibuat
import app.models.user_local  # noqa: F401

os.makedirs(settings.UPLOAD_DIR, exist_ok=True)

app = FastAPI(
    title=settings.APP_NAME,
    description="E-Ticket Management System API",
    version="2.0.0",
)

# CORS — izinkan frontend E-Ticket dan Dashboard
app.add_middleware(
    CORSMiddleware,
    allow_origins=[
        "http://localhost",
        "http://localhost:80",
        "http://localhost:5173",
        "http://localhost:3000",
        "http://172.21.2.60",
        "http://172.21.2.60:80",
        "http://helpdesk.ckd-otto.com",
        "http://dashboard-dev.ckd-otto.com",
        "http://dashboard.ckd-otto.com",
    ],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

app.mount("/uploads", StaticFiles(directory=settings.UPLOAD_DIR), name="uploads")

app.include_router(auth.router)
app.include_router(tickets.router)
app.include_router(dashboard.router)


@app.on_event("startup")
def startup():
    # Buat tabel PostgreSQL baru jika belum ada (idempotent)
    PostgresBase.metadata.create_all(bind=engine, checkfirst=True)

    # Migration: tambah kolom SSO ke tabel users yang sudah ada
    with engine.connect() as conn:
        migrations = [
            "ALTER TABLE users ADD COLUMN IF NOT EXISTS keycloak_id VARCHAR(255) UNIQUE",
            "ALTER TABLE users ADD COLUMN IF NOT EXISTS employee_number VARCHAR(50)",
            "ALTER TABLE users ADD COLUMN IF NOT EXISTS jabatan VARCHAR(100)",
            "ALTER TABLE users ADD COLUMN IF NOT EXISTS divisi VARCHAR(100)",
            "ALTER TABLE users ADD COLUMN IF NOT EXISTS team VARCHAR(50)",
            "ALTER TABLE users ADD COLUMN IF NOT EXISTS person_id INTEGER",
            "ALTER TABLE users ALTER COLUMN password DROP NOT NULL",
            "ALTER TABLE users ALTER COLUMN full_name DROP NOT NULL",
            "CREATE INDEX IF NOT EXISTS ix_users_keycloak_id ON users(keycloak_id)",
        ]
        for sql in migrations:
            try:
                conn.execute(text(sql))
            except Exception:
                pass
        conn.commit()

    # Migration: kolom category lampiran (request/evidence).
    # Transaksi terpisah: error pada migrasi di atas membatalkan seluruh transaksinya,
    # sedangkan kolom ini WAJIB ada karena dipakai model TicketAttachment.
    try:
        with engine.begin() as conn:
            conn.execute(text(
                "ALTER TABLE ticket_attachments "
                "ADD COLUMN IF NOT EXISTS category VARCHAR(20) DEFAULT 'request'"
            ))
    except Exception as e:
        print(f"[Startup] ERROR migrasi ticket_attachments.category: {e}")

    # Migration: pisahkan tanggal resolve (resolved_at) dari tanggal close (closed_at).
    # Dulu closed_at diisi saat resolve lalu ditimpa saat close. Idempotent: aman dijalankan
    # setiap startup (resolve tidak lagi mengisi closed_at).
    try:
        with engine.begin() as conn:
            conn.execute(text(
                "ALTER TABLE tickets ADD COLUMN IF NOT EXISTS resolved_at TIMESTAMPTZ"
            ))
            # 1) Isi dari history resolve terakhir (ACCEPTED/DECLINED -> resolved)
            conn.execute(text("""
                UPDATE tickets t SET resolved_at = h.resolved_at
                FROM (
                    SELECT ticket_id, MAX(created_at) AS resolved_at
                    FROM ticket_history
                    WHERE new_status = 'resolved'
                    GROUP BY ticket_id
                ) h
                WHERE h.ticket_id = t.id AND t.resolved_at IS NULL
            """))
            # 2) Tanpa history: pakai closed_at lama (untuk status resolved = tanggal resolve;
            #    untuk status closed = perkiraan, tanggal resolve sebenarnya tidak tercatat)
            conn.execute(text("""
                UPDATE tickets SET resolved_at = closed_at
                WHERE resolved_at IS NULL AND closed_at IS NOT NULL
                  AND status IN ('resolved', 'closed')
            """))
            # 3) Tiket yang masih resolved belum ditutup: closed_at dikosongkan
            conn.execute(text("""
                UPDATE tickets SET closed_at = NULL
                WHERE status = 'resolved' AND closed_at IS NOT NULL
            """))
    except Exception as e:
        print(f"[Startup] ERROR migrasi tickets.resolved_at: {e}")
    print("[Startup] Database migration selesai.")


@app.get("/")
def root():
    return {"message": "E-Ticket API", "version": "2.0.0"}


@app.get("/health")
def health_check():
    return {"status": "healthy"}
