from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException, UploadFile, File, Form
from sqlalchemy.orm import Session
from sqlalchemy import text
from typing import List, Optional
from datetime import datetime
import os
import re
import uuid
import random

from app.database import get_db, get_oracle_db
from app.config import get_settings
from app.dependencies import get_current_user, CurrentUser
from app.services.notify import email_enabled, notify_ticket_resolved
from app.models.ticket import Ticket, TicketAttachment, TicketHistory
from app.models.user_local import UserLocal
from app.schemas.ticket import (
    MyTeamResponse,
    TicketCreate,
    TicketResponse,
    TicketListResponse,
    TicketAssignPIC,
    TicketFinish,
    TicketCancel,
    TicketPostpone,
    TicketHistoryResponse,
    TicketAttachmentResponse,
    DepartmentResponse,
    TeamResponse,
)
from app.services.oracle_lookup import get_employee_info, get_employee_name, get_team_list, get_employee_team_id, get_team_description

router = APIRouter(prefix="/tickets", tags=["Tickets"])
settings = get_settings()


def _display_filename(name: str) -> str:
    """Nama file asli tanpa path (klien bisa mengirim 'C:\\..\\a.png' atau '../a.png')."""
    name = name.replace("\\", "/").split("/")[-1].strip() or "file"
    if len(name) > 200:  # kolom file_name VARCHAR(255)
        stem, dot, ext = name.rpartition(".")
        name = (stem[: 200 - len(ext) - 1] + "." + ext) if dot and len(ext) <= 10 else name[:200]
    return name


def _disk_filename(name: str) -> str:
    """Nama file aman untuk disk & URL: hanya huruf, angka, . _ - ( ), maks 150 karakter."""
    base = re.sub(r"[^A-Za-z0-9._()\-]", "_", _display_filename(name))
    base = re.sub(r"\.{2,}", ".", base).lstrip(".") or "file"
    if len(base) > 150:
        stem, dot, ext = base.rpartition(".")
        base = (stem[: 150 - len(ext) - 1] + "." + ext) if dot else base[:150]
    return f"{uuid.uuid4().hex[:8]}_{base}"

# Status constants
STATUS_NEW = "new"
STATUS_ASSIGNED = "assigned"
STATUS_IN_PROGRESS = "in_progress"
STATUS_PENDING = "pending"
STATUS_RESOLVED = "resolved"
STATUS_CLOSED = "closed"
STATUS_CANCELLED = "cancelled"

# Solver users who can see all tickets (by username)
ADMIN_USERS = ["system", "itsupport", "itsupport@ckd-otto.com", "mashudi@ckd-otto.com", "achmad.maulana@ckd-otto.com", "usep@ckd-otto.com"]

# Solver employees: can see all tickets and resolve/postpone/cancel (by employee_number)
# MASHUDI (A25002), HARDRYAN PRASETYO UTOMO (A24010), USEP HERMAWAN FAJAR (A20001),
# ACHMAD MAULANA MASYHUR (A26003, pengganti Mashudi)
SOLVER_EMPLOYEES = ["A25002", "A24010", "A20001", "A26003"]

# Teams allowed to resolve tickets
RESOLVE_TEAMS = ["IT", "PLANT"]

# Department list
DEPARTMENTS = [
    {"name": "IT", "label": "IT Department"},
    {"name": "ENG", "label": "Engineering"},
]


def generate_ticket_id() -> str:
    """Generate unique ticket ID: YYYYMMDDHHMMSS + 6 random digits"""
    dt_part = datetime.now().strftime("%Y%m%d%H%M%S")
    rand_part = str(random.randint(100000, 999999))
    return f"{dt_part}{rand_part}"


def find_ticket(db: Session, ticket_id: str) -> Optional[Ticket]:
    """Find ticket by string ticket_id (new format: 20-digit) or legacy numeric DB id"""
    # New format ticket_id is 20 chars (YYYYMMDDHHMMSS + 6 digits)
    # Legacy numeric id (DB primary key) is typically short (< 10 digits)
    if ticket_id.isdigit() and len(ticket_id) <= 10:
        return db.query(Ticket).filter(Ticket.id == int(ticket_id)).first()
    return db.query(Ticket).filter(Ticket.ticket_id == ticket_id).first()


def auto_close_stale_resolved_tickets(db: Session):
    """Auto-close resolved tickets that have been unacted on for 3+ days"""
    from datetime import timedelta
    cutoff = datetime.now() - timedelta(days=3)

    stale = db.query(Ticket).filter(
        Ticket.status == STATUS_RESOLVED,
        Ticket.resolved_at != None,
        Ticket.resolved_at <= cutoff,
    ).all()

    for ticket in stale:
        old_status = ticket.status
        ticket.status = STATUS_CLOSED
        ticket.closed_at = datetime.now()
        ticket.updated_at = datetime.now()
        db.add(TicketHistory(
            ticket_id=ticket.id,
            action="AUTO_CLOSE",
            description="Automatically closed after 3 days in resolved status",
            old_status=old_status,
            new_status=STATUS_CLOSED,
            actor_name="system",
        ))

    if stale:
        db.commit()


def apply_ticket_visibility_filter(query, current_user: CurrentUser, oracle_db: Session) -> any:
    """Apply authorization filter berdasarkan user role/team.

    Rules:
    - Admin users & solver employees: lihat semua tickets
    - IT/ENG/PLANT teams: lihat semua tickets (support team)
    - User biasa: lihat hanya tickets yang mereka buat
    """
    team = current_user.team
    requester = current_user.employee_number

    is_admin = (
        current_user.username.lower() in ADMIN_USERS
        or requester.lower() in ADMIN_USERS
        or requester in SOLVER_EMPLOYEES
    )

    if not is_admin:
        if team == "USER":
            # Regular user: hanya lihat tickets yang mereka buat
            query = query.filter(Ticket.requester_name == requester)
        # IT/ENG/PLANT teams: lihat semua tickets (no additional filter)

    return query


@router.get("/departments", response_model=List[DepartmentResponse])
def get_departments():
    """Get list of departments (legacy)"""
    return DEPARTMENTS


@router.get("/teams", response_model=List[TeamResponse])
def get_teams(
    oracle_db: Session = Depends(get_oracle_db),
):
    """Get list of teams from Oracle"""
    try:
        teams = get_team_list(oracle_db)
        return teams
    except Exception as e:
        print(f"Error fetching teams from Oracle: {e}")
        return []


@router.get("/my-team", response_model=MyTeamResponse)
def get_my_team(
    db: Session = Depends(get_db),
    oracle_db: Session = Depends(get_oracle_db),
    current_user: CurrentUser = Depends(get_current_user),
):
    """Team default untuk form tiket baru.

    1. Oracle assignment (PER_ALL_ASSIGNMENTS_F.ass_attribute30)
    2. Profil: TEAM/DEPT di VUSER_TICKET atau team/department user E-Ticket yang
       namanya sama persis dengan salah satu team
    3. Team pada tiket terakhir yang dibuat user ini
    """
    nik = (current_user.employee_number or "").strip()
    try:
        team_id = get_employee_team_id(oracle_db, nik)
        if team_id:
            return {"team_id": team_id, "team_desc": get_team_description(oracle_db, team_id) or "", "source": "oracle"}
    except Exception as e:
        print(f"Error fetching my-team from Oracle: {e}")

    if nik:
        # 2. Profil karyawan: TEAM/DEPT di VUSER_TICKET, lalu team/department user E-Ticket
        names = []
        try:
            row = oracle_db.execute(
                text("SELECT UPPER(TRIM(TEAM)), UPPER(TRIM(DEPT)) FROM VUSER_TICKET WHERE TRIM(EMPLOYEE_NUMBER) = :n AND ROWNUM = 1"),
                {"n": nik},
            ).fetchone()
            if row:
                names += [x for x in row if x]
        except Exception as e:
            print(f"Error fetching my-team profile fallback: {e}")
        local = db.query(UserLocal).filter(UserLocal.employee_number == nik).order_by(UserLocal.updated_at.desc()).first()
        if local:
            names += [x.strip().upper() for x in (local.team, local.department) if x and x.strip()]
        if names:
            try:
                by_desc = {t["team_desc"].upper(): t for t in get_team_list(oracle_db) if t["team_id"] not in ("00", "98", "99")}
                for name in names:
                    if name in by_desc:
                        t = by_desc[name]
                        return {"team_id": t["team_id"], "team_desc": t["team_desc"], "source": "profile"}
            except Exception as e:
                print(f"Error fetching team list for my-team: {e}")

        # 3. Team pada tiket terakhir yang dibuat user ini
        last = (
            db.query(Ticket)
            .filter(Ticket.requester_name == nik, Ticket.department.isnot(None), Ticket.department != "")
            .order_by(Ticket.created_at.desc())
            .first()
        )
        if last:
            return {"team_id": last.department, "team_desc": last.team_desc or "", "source": "last_ticket"}

    return {"team_id": "", "team_desc": "", "source": ""}


@router.get("/", response_model=List[TicketListResponse])
def get_all_tickets(
    db: Session = Depends(get_db),
    oracle_db: Session = Depends(get_oracle_db),
    current_user: CurrentUser = Depends(get_current_user),
):
    """Get all tickets"""
    auto_close_stale_resolved_tickets(db)

    query = db.query(Ticket)
    query = apply_ticket_visibility_filter(query, current_user, oracle_db)

    tickets = query.order_by(Ticket.created_at.desc()).all()
    return tickets


@router.get("/open", response_model=List[TicketListResponse])
def get_open_tickets(
    db: Session = Depends(get_db),
    oracle_db: Session = Depends(get_oracle_db),
    current_user: CurrentUser = Depends(get_current_user),
):
    """Get open tickets (status: new, assigned, in_progress)"""
    query = db.query(Ticket).filter(
        Ticket.status.in_([STATUS_NEW, STATUS_ASSIGNED, STATUS_IN_PROGRESS, STATUS_PENDING])
    )

    query = apply_ticket_visibility_filter(query, current_user, oracle_db)

    tickets = query.order_by(Ticket.created_at.desc()).all()
    return tickets


@router.get("/closed", response_model=List[TicketListResponse])
def get_closed_tickets(
    db: Session = Depends(get_db),
    oracle_db: Session = Depends(get_oracle_db),
    current_user: CurrentUser = Depends(get_current_user),
):
    """Get closed tickets (status: resolved, closed, cancelled)"""
    query = db.query(Ticket).filter(
        Ticket.status.in_([STATUS_RESOLVED, STATUS_CLOSED, STATUS_CANCELLED])
    )

    query = apply_ticket_visibility_filter(query, current_user, oracle_db)

    tickets = query.order_by(Ticket.closed_at.desc().nullsfirst()).all()
    return tickets


@router.get("/{ticket_id}", response_model=TicketResponse)
def get_ticket(
    ticket_id: str,
    db: Session = Depends(get_db),
    current_user: CurrentUser = Depends(get_current_user),
):
    """Get ticket detail by ticket_id or numeric id"""
    auto_close_stale_resolved_tickets(db)
    ticket = find_ticket(db, ticket_id)
    if not ticket:
        raise HTTPException(status_code=404, detail="Ticket not found")
    return ticket


@router.get("/{ticket_id}/history", response_model=List[TicketHistoryResponse])
def get_ticket_history(
    ticket_id: str,
    db: Session = Depends(get_db),
    current_user: CurrentUser = Depends(get_current_user),
):
    """Get ticket history/timeline"""
    ticket = find_ticket(db, ticket_id)
    if not ticket:
        raise HTTPException(status_code=404, detail="Ticket not found")

    history = (
        db.query(TicketHistory)
        .filter(TicketHistory.ticket_id == ticket.id)
        .order_by(TicketHistory.created_at.asc())
        .all()
    )
    return history


# Alias for timeline (frontend uses /timeline, backend has /history)
@router.get("/{ticket_id}/timeline", response_model=List[TicketHistoryResponse])
def get_ticket_timeline(
    ticket_id: str,
    db: Session = Depends(get_db),
    current_user: CurrentUser = Depends(get_current_user),
):
    """Get ticket timeline (alias for history)"""
    return get_ticket_history(ticket_id, db, current_user)


@router.get("/{ticket_id}/attachments", response_model=List[TicketAttachmentResponse])
def get_ticket_attachments(
    ticket_id: str,
    db: Session = Depends(get_db),
    current_user: CurrentUser = Depends(get_current_user),
):
    """Get ticket attachments"""
    ticket = find_ticket(db, ticket_id)
    if not ticket:
        raise HTTPException(status_code=404, detail="Ticket not found")

    attachments = (
        db.query(TicketAttachment)
        .filter(TicketAttachment.ticket_id == ticket.id)
        .all()
    )
    return attachments


@router.post("/", response_model=TicketResponse)
async def create_ticket(
    title: str = Form(...),
    description: str = Form(...),
    department: str = Form(...),
    category: str = Form(...),
    priority: Optional[str] = Form("medium"),
    files: List[UploadFile] = File(default=[]),
    db: Session = Depends(get_db),
    oracle_db: Session = Depends(get_oracle_db),
    current_user: CurrentUser = Depends(get_current_user),
):
    """Create new ticket"""
    requester_name = current_user.employee_number
    requester_username = current_user.username

    # Enrich with Oracle data
    # requester_fullname from requester's employee record
    # team_id/team_desc from destination team (department form field = Oracle flex_value)
    requester_fullname = None
    team_desc = None
    try:
        requester_fullname = get_employee_name(oracle_db, requester_name)
        team_desc = get_team_description(oracle_db, department)
    except Exception as e:
        print(f"Warning: Could not fetch Oracle employee info: {e}")

    # Generate unique ticket_id
    ticket_id = generate_ticket_id()

    # Create ticket
    ticket = Ticket(
        ticket_id=ticket_id,
        title=title,
        description=description,
        department=department,
        category=category,
        priority=priority,
        status=STATUS_NEW,
        requester_name=requester_name,
        requester_fullname=requester_fullname,
        team_id=department,
        team_desc=team_desc,
    )
    db.add(ticket)
    db.flush()  # Get the ticket.id

    # Handle file uploads
    if files:
        upload_dir = os.path.join(settings.UPLOAD_DIR, ticket_id)
        os.makedirs(upload_dir, exist_ok=True)

        for file in files[:5]:  # Max 5 files
            if file.filename:
                display_name = _display_filename(file.filename)
                ext = display_name.rsplit(".", 1)[-1].lower() if "." in display_name else ""
                if ext not in settings.ALLOWED_EXTENSIONS:
                    continue

                content = await file.read()
                if len(content) > settings.MAX_FILE_SIZE:
                    continue

                # Save file
                file_path = os.path.join(upload_dir, _disk_filename(display_name))

                with open(file_path, "wb") as f:
                    f.write(content)

                # Create attachment record
                attachment = TicketAttachment(
                    ticket_id=ticket.id,
                    file_name=display_name,
                    file_path=file_path,
                    file_type=ext,
                    file_size=len(content),
                )
                db.add(attachment)

    # Create history entry
    history = TicketHistory(
        ticket_id=ticket.id,
        action="CREATE",
        description=f"Ticket created by {requester_username}",
        new_status=STATUS_NEW,
        actor_name=requester_name,
    )
    db.add(history)

    db.commit()
    db.refresh(ticket)
    return ticket


@router.patch("/{ticket_id}/assign")
def assign_pic(
    ticket_id: str,
    data: TicketAssignPIC,
    db: Session = Depends(get_db),
    oracle_db: Session = Depends(get_oracle_db),
    current_user: CurrentUser = Depends(get_current_user),
):
    """Assign PIC to ticket"""
    ticket = find_ticket(db, ticket_id)
    if not ticket:
        raise HTTPException(status_code=404, detail="Ticket not found")

    old_status = ticket.status

    # Enrich PIC fullname from Oracle
    pic_fullname = None
    try:
        pic_fullname = get_employee_name(oracle_db, data.pic_name)
    except Exception as e:
        print(f"Warning: Could not fetch PIC name from Oracle: {e}")

    # Update ticket
    ticket.pic_id = data.pic_id
    ticket.pic_name = data.pic_name
    ticket.pic_fullname = pic_fullname
    ticket.pic_assigned_at = datetime.now()
    ticket.status = STATUS_IN_PROGRESS
    ticket.updated_at = datetime.now()

    # Create history entry
    display_name = pic_fullname or data.pic_name
    history = TicketHistory(
        ticket_id=ticket.id,
        action="ASSIGN",
        description=data.description or f"Assigned to {display_name}",
        old_status=old_status,
        new_status=STATUS_IN_PROGRESS,
        actor_name=current_user.employee_number,
    )
    db.add(history)

    db.commit()
    return {"message": "PIC assigned successfully", "ticket_id": ticket_id}


@router.patch("/{ticket_id}/progress")
def update_progress(
    ticket_id: str,
    description: str = Form(...),
    db: Session = Depends(get_db),
    current_user: CurrentUser = Depends(get_current_user),
):
    """Update ticket progress"""
    ticket = find_ticket(db, ticket_id)
    if not ticket:
        raise HTTPException(status_code=404, detail="Ticket not found")

    old_status = ticket.status
    ticket.status = STATUS_IN_PROGRESS
    ticket.updated_at = datetime.now()

    # Create history entry
    history = TicketHistory(
        ticket_id=ticket.id,
        action="UPDATE",
        description=description,
        old_status=old_status,
        new_status=STATUS_IN_PROGRESS,
        actor_name=current_user.employee_number,
    )
    db.add(history)

    db.commit()
    return {"message": "Progress updated", "ticket_id": ticket_id}


@router.post("/{ticket_id}/evidence", response_model=List[TicketAttachmentResponse])
async def upload_resolve_evidence(
    ticket_id: str,
    files: List[UploadFile] = File(...),
    db: Session = Depends(get_db),
    current_user: CurrentUser = Depends(get_current_user),
):
    """Upload lampiran bukti (evidence) sebelum resolve - hak akses sama dengan resolve"""
    if current_user.team not in RESOLVE_TEAMS and current_user.employee_number not in SOLVER_EMPLOYEES:
        raise HTTPException(
            status_code=403,
            detail="Only IT and PLANT teams can upload resolve evidence"
        )

    ticket = find_ticket(db, ticket_id)
    if not ticket:
        raise HTTPException(status_code=404, detail="Ticket not found")

    if ticket.status not in [STATUS_IN_PROGRESS, STATUS_PENDING]:
        raise HTTPException(
            status_code=400,
            detail="Evidence can only be added to in_progress or pending tickets"
        )

    files = [f for f in files if f.filename]
    if not files:
        raise HTTPException(status_code=400, detail="No file uploaded")
    if len(files) > 5:
        raise HTTPException(status_code=400, detail="Maximum 5 evidence files")

    # Validasi semua file dulu, baru simpan (tidak ada file tersimpan sebagian)
    contents = []
    for file in files:
        display_name = _display_filename(file.filename)
        ext = display_name.rsplit(".", 1)[-1].lower() if "." in display_name else ""
        if ext not in settings.ALLOWED_EXTENSIONS:
            raise HTTPException(
                status_code=400,
                detail=f"File type not allowed: {display_name} (allowed: {', '.join(settings.ALLOWED_EXTENSIONS)})"
            )
        content = await file.read()
        if len(content) > settings.MAX_FILE_SIZE:
            raise HTTPException(
                status_code=400,
                detail=f"File too large: {display_name} (max {settings.MAX_FILE_SIZE // (1024 * 1024)}MB)"
            )
        contents.append((display_name, ext, content))

    upload_dir = os.path.join(settings.UPLOAD_DIR, ticket.ticket_id)
    os.makedirs(upload_dir, exist_ok=True)

    attachments = []
    for filename, ext, content in contents:
        file_path = os.path.join(upload_dir, _disk_filename(filename))
        with open(file_path, "wb") as f:
            f.write(content)

        attachment = TicketAttachment(
            ticket_id=ticket.id,
            file_name=filename,
            file_path=file_path,
            file_type=ext,
            file_size=len(content),
            category="evidence",
        )
        db.add(attachment)
        attachments.append(attachment)

    db.add(TicketHistory(
        ticket_id=ticket.id,
        action="EVIDENCE",
        description="Resolve evidence uploaded: " + ", ".join(c[0] for c in contents),
        actor_name=current_user.employee_number,
    ))

    db.commit()
    for a in attachments:
        db.refresh(a)
    return attachments


@router.patch("/{ticket_id}/resolve")
def resolve_ticket(
    ticket_id: str,
    data: TicketFinish,
    background_tasks: BackgroundTasks,
    db: Session = Depends(get_db),
    current_user: CurrentUser = Depends(get_current_user),
):
    """Resolve/finish ticket - only IT and PLANT teams, or solver employees"""
    if current_user.team not in RESOLVE_TEAMS and current_user.employee_number not in SOLVER_EMPLOYEES:
        raise HTTPException(
            status_code=403,
            detail="Only IT and PLANT teams can resolve tickets"
        )

    ticket = find_ticket(db, ticket_id)
    if not ticket:
        raise HTTPException(status_code=404, detail="Ticket not found")

    if ticket.status not in [STATUS_IN_PROGRESS, STATUS_PENDING]:
        raise HTTPException(
            status_code=400,
            detail="Only in_progress or pending tickets can be resolved"
        )

    old_status = ticket.status
    ticket.resolution = data.resolution
    ticket.resolution_status = data.resolution_status
    ticket.status = STATUS_RESOLVED
    ticket.updated_at = datetime.now()
    ticket.resolved_at = datetime.now()

    # Create history entry
    action = "ACCEPTED" if data.resolution_status == "accepted" else "DECLINED"
    history = TicketHistory(
        ticket_id=ticket.id,
        action=action,
        description=data.resolution,
        old_status=old_status,
        new_status=STATUS_RESOLVED,
        actor_name=current_user.employee_number,
    )
    db.add(history)

    db.commit()

    # Email ke requester dikirim setelah response (gagal kirim tidak menggagalkan resolve)
    if email_enabled():
        background_tasks.add_task(notify_ticket_resolved, ticket.id)

    return {"message": f"Ticket {action.lower()}", "ticket_id": ticket_id}


@router.patch("/{ticket_id}/postpone")
def postpone_ticket(
    ticket_id: str,
    data: TicketPostpone,
    db: Session = Depends(get_db),
    current_user: CurrentUser = Depends(get_current_user),
):
    """Postpone ticket - set status to pending. Only IT and PLANT teams, or solver employees."""
    if current_user.team not in RESOLVE_TEAMS and current_user.employee_number not in SOLVER_EMPLOYEES:
        raise HTTPException(
            status_code=403,
            detail="Only IT and PLANT teams can postpone tickets"
        )

    ticket = find_ticket(db, ticket_id)
    if not ticket:
        raise HTTPException(status_code=404, detail="Ticket not found")

    if ticket.status not in [STATUS_IN_PROGRESS, STATUS_PENDING]:
        raise HTTPException(
            status_code=400,
            detail="Only in_progress or pending tickets can be postponed"
        )

    old_status = ticket.status
    ticket.status = STATUS_PENDING
    ticket.updated_at = datetime.now()

    history = TicketHistory(
        ticket_id=ticket.id,
        action="POSTPONE",
        description=data.description or "Ticket postponed",
        old_status=old_status,
        new_status=STATUS_PENDING,
        actor_name=current_user.employee_number,
    )
    db.add(history)

    db.commit()
    return {"message": "Ticket postponed", "ticket_id": ticket_id}


@router.patch("/{ticket_id}/cancel")
def cancel_ticket(
    ticket_id: str,
    data: TicketCancel,
    db: Session = Depends(get_db),
    current_user: CurrentUser = Depends(get_current_user),
):
    """Cancel ticket"""
    ticket = find_ticket(db, ticket_id)
    if not ticket:
        raise HTTPException(status_code=404, detail="Ticket not found")

    old_status = ticket.status
    ticket.cancel_reason = data.cancel_reason
    ticket.status = STATUS_CANCELLED
    ticket.cancelled_at = datetime.now()
    ticket.updated_at = datetime.now()

    # Create history entry
    history = TicketHistory(
        ticket_id=ticket.id,
        action="CANCEL",
        description=data.cancel_reason,
        old_status=old_status,
        new_status=STATUS_CANCELLED,
        actor_name=current_user.employee_number,
    )
    db.add(history)

    db.commit()
    return {"message": "Ticket cancelled", "ticket_id": ticket_id}


@router.patch("/{ticket_id}/close")
def close_ticket(
    ticket_id: str,
    db: Session = Depends(get_db),
    current_user: CurrentUser = Depends(get_current_user),
):
    """Close a resolved ticket - only the requester can close"""
    ticket = find_ticket(db, ticket_id)
    if not ticket:
        raise HTTPException(status_code=404, detail="Ticket not found")

    if ticket.status != STATUS_RESOLVED:
        raise HTTPException(
            status_code=400,
            detail="Ticket must be in resolved status before closing"
        )

    if ticket.requester_name != current_user.employee_number:
        raise HTTPException(
            status_code=403,
            detail="Only the requester can close a resolved ticket"
        )

    old_status = ticket.status
    ticket.status = STATUS_CLOSED
    ticket.closed_at = datetime.now()
    ticket.updated_at = datetime.now()

    history = TicketHistory(
        ticket_id=ticket.id,
        action="CLOSE",
        description="Ticket closed by requester",
        old_status=old_status,
        new_status=STATUS_CLOSED,
        actor_name=current_user.employee_number,
    )
    db.add(history)

    db.commit()
    return {"message": "Ticket closed", "ticket_id": ticket_id}
