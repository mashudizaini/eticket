"""
Notifikasi email E-Ticket.

Dipanggil sebagai background task setelah response dikirim, sehingga kegagalan
SMTP tidak pernah menggagalkan aksi tiket (mis. resolve tetap berhasil).
Aktif hanya jika EMAIL_ENABLED=true dan SMTP_HOST terisi.
"""

import html
import smtplib
import ssl
from email.message import EmailMessage
from email.utils import formataddr, make_msgid
from typing import Optional

from sqlalchemy import text
from sqlalchemy.orm import Session

from app.config import get_settings
from app.database import SessionLocal, OracleSessionLocal
from app.models.ticket import Ticket, TicketAttachment, TicketHistory
from app.models.user_local import UserLocal

settings = get_settings()


def email_enabled() -> bool:
    return bool(settings.EMAIL_ENABLED and settings.SMTP_HOST and settings.SMTP_FROM)


def _valid_email(addr: Optional[str]) -> Optional[str]:
    addr = (addr or "").strip()
    return addr if "@" in addr and " " not in addr and len(addr) <= 254 else None


def get_employee_email(pg_db: Session, nik: Optional[str]) -> Optional[str]:
    """Email karyawan (requester/PIC): Oracle VUSER_TICKET (by NIK), cadangan email login SSO di tabel users."""
    if not nik:
        return None
    try:
        oracle_db = OracleSessionLocal()
        try:
            row = oracle_db.execute(
                text("""
                    SELECT LOWER(TRIM(EMAIL_ADDRESS))
                    FROM VUSER_TICKET
                    WHERE TRIM(EMPLOYEE_NUMBER) = :nik
                      AND EMAIL_ADDRESS IS NOT NULL
                      AND ROWNUM = 1
                """),
                {"nik": nik.strip()},
            ).fetchone()
        finally:
            oracle_db.close()
        if row and _valid_email(row[0]):
            return row[0]
    except Exception as e:
        print(f"[EMAIL] Oracle lookup email gagal untuk NIK {nik}: {e}")

    user = (
        pg_db.query(UserLocal)
        .filter(UserLocal.employee_number == nik.strip(), UserLocal.email.isnot(None))
        .order_by(UserLocal.updated_at.desc())
        .first()
    )
    return _valid_email(user.email) if user else None


def send_email(to: str, subject: str, body_text: str, body_html: str,
               from_name: Optional[str] = None, reply_to: Optional[str] = None) -> None:
    msg = EmailMessage()
    msg["Subject"] = subject
    # Alamat pengirim selalu akun SMTP; nama tampilan boleh "<PIC> via E-Ticket"
    msg["From"] = formataddr((from_name or settings.SMTP_FROM_NAME, settings.SMTP_FROM))
    msg["To"] = to
    if reply_to:
        msg["Reply-To"] = reply_to
    msg["Message-ID"] = make_msgid(domain=settings.SMTP_FROM.split("@")[-1])
    msg.set_content(body_text)
    msg.add_alternative(body_html, subtype="html")

    security = (settings.SMTP_SECURITY or "starttls").lower()
    timeout = 20
    helo = settings.SMTP_HELO or None  # Google SMTP relay mencocokkan domain HELO
    if security == "ssl":
        server = smtplib.SMTP_SSL(settings.SMTP_HOST, settings.SMTP_PORT, timeout=timeout,
                                  local_hostname=helo, context=ssl.create_default_context())
    else:
        server = smtplib.SMTP(settings.SMTP_HOST, settings.SMTP_PORT, timeout=timeout,
                              local_hostname=helo)
    try:
        server.ehlo()
        if security == "starttls":
            server.starttls(context=ssl.create_default_context())
            server.ehlo()
        if settings.SMTP_USER:
            server.login(settings.SMTP_USER, settings.SMTP_PASSWORD)
        server.send_message(msg)
    finally:
        try:
            server.quit()
        except Exception:
            pass


def _fmt(dt) -> str:
    return dt.strftime("%d-%m-%Y %H:%M") if dt else "-"


def build_resolved_email(ticket: Ticket, evidence_count: int):
    url = f"{settings.APP_URL.rstrip('/')}/tickets/{ticket.id}"
    # Membuka tiket dengan konfirmasi Close langsung tampil (tetap lewat login SSO)
    close_url = f"{url}?action=close"
    pic = ticket.pic_fullname or ticket.pic_name or "-"
    requester = ticket.requester_fullname or ticket.requester_name or "Sir/Madam"
    result = "Accepted" if ticket.resolution_status == "accepted" else (
        "Declined" if ticket.resolution_status == "declined" else (ticket.resolution_status or "-")
    )
    subject = f"[E-Ticket] Ticket {ticket.ticket_id} has been resolved - {ticket.title}"

    rows = [
        ("Ticket ID", ticket.ticket_id),
        ("Title", ticket.title or "-"),
        ("Team", ticket.team_desc or ticket.department or "-"),
        ("PIC", pic),
        ("Result", result),
        ("Resolved at", _fmt(ticket.resolved_at)),
        ("Evidence", f"{evidence_count} file(s)" if evidence_count else "-"),
    ]
    resolution = ticket.resolution or "-"
    note = ("Please review the result. If everything is fine, close the ticket. "
            "It will be closed automatically 3 days after it was resolved.")

    body_text = (
        f"Dear {requester},\n\n"
        f"Your ticket has been resolved by the PIC.\n\n"
        + "\n".join(f"{k:16}: {v}" for k, v in rows)
        + f"\n\nResolution note:\n{resolution}\n\n{note}\n\n"
        f"Close ticket: {close_url}\nView ticket: {url}\n\n"
        "Not solved yet? Reply to this email to contact the PIC.\n"
        "This email was sent automatically by E-Ticket CKD OTTO.\n"
    )

    e = html.escape
    table_rows = "".join(
        f'<tr><td style="padding:4px 12px 4px 0;color:#6b7280;white-space:nowrap">{e(k)}</td>'
        f'<td style="padding:4px 0;color:#111827">{e(str(v))}</td></tr>'
        for k, v in rows
    )
    body_html = f"""<!DOCTYPE html>
<html><body style="font-family:Arial,Helvetica,sans-serif;font-size:14px;color:#111827;margin:0;padding:24px;background:#f9fafb">
<div style="max-width:600px;margin:0 auto;background:#ffffff;border:1px solid #e5e7eb;border-radius:8px;padding:24px">
  <p style="margin:0 0 16px">Dear {e(requester)},</p>
  <p style="margin:0 0 16px">Your ticket has been <b>resolved</b> by the PIC.</p>
  <table style="border-collapse:collapse;margin:0 0 16px">{table_rows}</table>
  <p style="margin:0 0 4px;color:#6b7280">Resolution note:</p>
  <div style="margin:0 0 16px;padding:12px;background:#f0fdf4;border-radius:6px;white-space:pre-wrap">{e(resolution)}</div>
  <p style="margin:0 0 20px">{e(note)}</p>
  <p style="margin:0 0 16px">
    <a href="{e(close_url)}" style="display:inline-block;background:#0d9488;color:#ffffff;text-decoration:none;padding:10px 18px;border-radius:6px;font-weight:bold">Close Ticket</a>
    &nbsp;
    <a href="{e(url)}" style="display:inline-block;background:#ffffff;color:#374151;text-decoration:none;padding:9px 17px;border-radius:6px;border:1px solid #d1d5db">View Ticket</a>
  </p>
  <p style="margin:0 0 24px;font-size:13px;color:#6b7280">Not solved yet? Reply to this email to contact the PIC.</p>
  <p style="margin:0;font-size:12px;color:#9ca3af">This email was sent automatically by E-Ticket CKD OTTO.</p>
</div></body></html>"""
    return subject, body_text, body_html


def notify_ticket_resolved(ticket_pk: int) -> None:
    """Background task: kirim email ke requester bahwa tiket sudah di-resolve, catat di timeline."""
    if not email_enabled():
        return
    db = SessionLocal()
    try:
        ticket = db.query(Ticket).filter(Ticket.id == ticket_pk).first()
        if not ticket:
            return
        to = get_employee_email(db, ticket.requester_name)
        if not to:
            print(f"[EMAIL] Tiket {ticket.ticket_id}: email requester {ticket.requester_name} tidak ditemukan, notifikasi dilewati")
            db.add(TicketHistory(
                ticket_id=ticket.id, action="EMAIL",
                description="Resolve notification not sent: requester email not found",
                actor_name="system",
            ))
            db.commit()
            return

        evidence_count = db.query(TicketAttachment).filter(
            TicketAttachment.ticket_id == ticket.id,
            TicketAttachment.category == "evidence",
        ).count()
        subject, body_text, body_html = build_resolved_email(ticket, evidence_count)
        try:
            # Tampil atas nama PIC; balasan requester langsung ke email PIC
            pic_name = (ticket.pic_fullname or "").strip()
            pic_email = get_employee_email(db, ticket.pic_name)
            from_name = f"{pic_name.title()} via E-Ticket" if pic_name else None
            send_email(to, subject, body_text, body_html, from_name=from_name, reply_to=pic_email)
            print(f"[EMAIL] Tiket {ticket.ticket_id}: notifikasi resolve terkirim ke {to}")
            desc = f"Resolve notification sent to {to}"
        except Exception as e:
            print(f"[EMAIL] Tiket {ticket.ticket_id}: GAGAL kirim ke {to}: {e}")
            desc = f"Resolve notification FAILED to send to {to}"
        db.add(TicketHistory(ticket_id=ticket.id, action="EMAIL", description=desc, actor_name="system"))
        db.commit()
    except Exception as e:
        print(f"[EMAIL] Error notifikasi resolve tiket id {ticket_pk}: {e}")
        db.rollback()
    finally:
        db.close()


# Nama lama tetap tersedia
get_requester_email = get_employee_email
