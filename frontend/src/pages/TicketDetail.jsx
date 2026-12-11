import { useState, useEffect } from 'react'
import { useParams, useNavigate, useSearchParams } from 'react-router-dom'
import { ticketsAPI, dashboardAPI } from '../services/api'
import { useAuth } from '../context/AuthContext'
import toast from 'react-hot-toast'
import {
  ArrowLeftIcon,
  CheckCircleIcon,
  CheckIcon,
  ClockIcon,
  EnvelopeIcon,
  LockClosedIcon,
  PauseIcon,
  PencilSquareIcon,
  PlusIcon,
  UserIcon,
  PaperClipIcon,
  ChevronDownIcon,
  XMarkIcon,
} from '@heroicons/react/24/outline'

// Sama dengan ALLOWED_EXTENSIONS & MAX_FILE_SIZE di backend (config.py)
const EVIDENCE_EXTENSIONS = ['jpg', 'jpeg', 'png', 'pdf', 'doc', 'docx', 'xls', 'xlsx']
const EVIDENCE_MAX_SIZE = 2 * 1024 * 1024
const EVIDENCE_MAX_FILES = 5

function AttachmentLink({ att }) {
  return (
    <a
      href={`/${att.file_path}`}
      target="_blank"
      rel="noopener noreferrer"
      className="flex items-center gap-2 px-3 py-2 text-sm hover:bg-gray-50"
    >
      <PaperClipIcon className="h-4 w-4 text-gray-400 shrink-0" />
      <span className="text-blue-600 hover:underline truncate flex-1">{att.file_name}</span>
      <span className="text-xs text-gray-400 shrink-0">{(att.file_size / 1024).toFixed(1)} KB</span>
    </a>
  )
}

function AttachmentList({ items }) {
  return (
    <div className="border rounded-md divide-y">
      {items.map((att) => (
        <AttachmentLink key={att.id} att={att} />
      ))}
    </div>
  )
}

function Badge({ className, children }) {
  return (
    <span className={`inline-flex items-center px-2 py-0.5 rounded-full text-xs font-medium capitalize ${className}`}>
      {children}
    </span>
  )
}

function Field({ label, children }) {
  return (
    <div className="flex justify-between gap-3 py-2 text-sm">
      <dt className="text-gray-500 shrink-0">{label}</dt>
      <dd className="text-gray-900 text-right min-w-0 break-words">{children}</dd>
    </div>
  )
}

// Alur status tiket untuk penanda progres
const STEPS = [
  { key: 'new', label: 'New' },
  { key: 'in_progress', label: 'In Progress' },
  { key: 'resolved', label: 'Resolved' },
  { key: 'closed', label: 'Closed' },
]
const stepIndex = (status) =>
  ({ new: 0, assigned: 1, in_progress: 1, pending: 1, resolved: 2, closed: 3 }[status] ?? 0)

function StatusSteps({ status }) {
  if (status === 'cancelled') {
    return (
      <div className="bg-white rounded-lg shadow px-5 py-3 mb-4 text-sm text-red-600 font-medium">
        This ticket has been cancelled
      </div>
    )
  }
  const current = stepIndex(status)
  return (
    <div className="bg-white rounded-lg shadow px-5 py-3 mb-4">
      <ol className="flex items-center">
        {STEPS.map((step, i) => {
          const done = i < current || (i === current && status === 'closed')
          const active = i === current && status !== 'closed'
          const label = active && status === 'pending' ? 'Pending' : step.label
          return (
            <li key={step.key} className={`flex items-center ${i < STEPS.length - 1 ? 'flex-1' : ''}`}>
              <div className="flex items-center gap-2 shrink-0">
                <span
                  className={`h-6 w-6 rounded-full flex items-center justify-center text-xs font-semibold ${
                    done
                      ? 'bg-green-500 text-white'
                      : active
                        ? 'bg-blue-600 text-white ring-4 ring-blue-100'
                        : 'bg-gray-100 text-gray-400'
                  }`}
                >
                  {done ? <CheckIcon className="h-3.5 w-3.5" /> : i + 1}
                </span>
                <span className={`text-xs ${active ? 'font-semibold text-gray-900' : done ? 'text-gray-700' : 'text-gray-400'}`}>
                  {label}
                </span>
              </div>
              {i < STEPS.length - 1 && (
                <span className={`flex-1 h-px mx-3 ${i < current ? 'bg-green-400' : 'bg-gray-200'}`} />
              )}
            </li>
          )
        })}
      </ol>
    </div>
  )
}

const statusColors = {
  new: 'bg-yellow-100 text-yellow-800',
  assigned: 'bg-blue-100 text-blue-800',
  in_progress: 'bg-purple-100 text-purple-800',
  pending: 'bg-orange-100 text-orange-800',
  resolved: 'bg-green-100 text-green-800',
  closed: 'bg-green-100 text-green-800',
  cancelled: 'bg-red-100 text-red-800',
}

const priorityColors = {
  low: 'bg-gray-100 text-gray-800',
  medium: 'bg-blue-100 text-blue-800',
  high: 'bg-orange-100 text-orange-800',
  critical: 'bg-red-100 text-red-800',
}

// Label, ikon & warna per jenis aktivitas
const ACTIVITY = {
  CREATE: { label: 'Ticket created', icon: PlusIcon, tone: 'bg-blue-50 text-blue-600' },
  ASSIGN: { label: 'PIC assigned', icon: UserIcon, tone: 'bg-purple-50 text-purple-600' },
  UPDATE: { label: 'Updated', icon: PencilSquareIcon, tone: 'bg-gray-100 text-gray-600' },
  EVIDENCE: { label: 'Evidence uploaded', icon: PaperClipIcon, tone: 'bg-gray-100 text-gray-600' },
  ACCEPTED: { label: 'Resolved', icon: CheckIcon, tone: 'bg-green-50 text-green-600' },
  DECLINED: { label: 'Resolved (declined)', icon: CheckIcon, tone: 'bg-orange-50 text-orange-600' },
  POSTPONE: { label: 'Postponed', icon: PauseIcon, tone: 'bg-orange-50 text-orange-600' },
  CANCEL: { label: 'Cancelled', icon: XMarkIcon, tone: 'bg-red-50 text-red-600' },
  CLOSE: { label: 'Closed', icon: LockClosedIcon, tone: 'bg-teal-50 text-teal-600' },
  AUTO_CLOSE: { label: 'Auto-closed', icon: LockClosedIcon, tone: 'bg-teal-50 text-teal-600' },
  EMAIL: { label: 'Email notification', icon: EnvelopeIcon, tone: 'bg-gray-100 text-gray-600' },
}
const activityMeta = (action = '') =>
  ACTIVITY[action.toUpperCase()] || {
    label: action.charAt(0).toUpperCase() + action.slice(1).toLowerCase().replace('_', ' '),
    icon: ClockIcon,
    tone: 'bg-gray-100 text-gray-600',
  }

export default function TicketDetail() {
  const { id } = useParams()
  const navigate = useNavigate()
  const [searchParams, setSearchParams] = useSearchParams()
  const { user } = useAuth()
  // NIK user login (AuthContext menyimpannya sebagai employeeNumber)
  const myNik = user?.employeeNumber || user?.employee_number || ''
  const [ticket, setTicket] = useState(null)
  const [users, setUsers] = useState([])
  const [loading, setLoading] = useState(true)
  const [showAssignModal, setShowAssignModal] = useState(false)
  const [showFinishModal, setShowFinishModal] = useState(false)
  const [showPostponeModal, setShowPostponeModal] = useState(false)
  const [showCancelModal, setShowCancelModal] = useState(false)
  const [showCloseModal, setShowCloseModal] = useState(false)
  const [showActionMenu, setShowActionMenu] = useState(false)
  const [expanded, setExpanded] = useState({})

  // Form states
  const [assignForm, setAssignForm] = useState({ pic_id: '', pic_name: '', description: '' })
  const [finishForm, setFinishForm] = useState({ resolution_status: 'accepted', resolution: '' })
  const [evidenceFiles, setEvidenceFiles] = useState([])
  const [resolving, setResolving] = useState(false)
  const [postponeForm, setPostponeForm] = useState({ description: '' })
  const [cancelForm, setCancelForm] = useState({ cancel_reason: '' })
  const [closeNote, setCloseNote] = useState('')

  useEffect(() => {
    fetchTicket()
    fetchUsers()
  }, [id])

  // Link "Close Ticket" dari email (?action=close): buka konfirmasi Close sekali, lalu hapus parameternya
  useEffect(() => {
    if (!ticket || searchParams.get('action') !== 'close' || !myNik) return
    const isRequester = ticket.requester_name === myNik
    if (ticket.status === 'closed') toast('This ticket is already closed')
    else if (!isRequester) toast.error('Only the requester can close this ticket')
    else if (ticket.status === 'resolved') setShowCloseModal(true)
    else toast('This ticket is not resolved yet')
    const next = new URLSearchParams(searchParams)
    next.delete('action')
    setSearchParams(next, { replace: true })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ticket, myNik])

  const fetchTicket = async () => {
    try {
      console.log('[DEBUG] Fetching ticket with id:', id)
      const response = await ticketsAPI.getOne(id)
      console.log('[DEBUG] Response:', response)
      console.log('[DEBUG] Response data:', response.data)
      setTicket(response.data)
    } catch (error) {
      console.error('[DEBUG] Error fetching ticket:', error)
      toast.error('Failed to fetch ticket')
      navigate('/tickets')
    } finally {
      setLoading(false)
    }
  }

  const fetchUsers = async () => {
    try {
      const response = await dashboardAPI.getUsers()
      setUsers(response.data)
    } catch (error) {
      console.error('Failed to fetch users:', error)
    }
  }

  const handleAssign = async () => {
    try {
      await ticketsAPI.assign(id, {
        pic_id: parseInt(assignForm.pic_id),
        pic_name: assignForm.pic_name,
        description: assignForm.description,
      })
      toast.success('PIC assigned successfully')
      setShowAssignModal(false)
      setAssignForm({ pic_id: '', pic_name: '', description: '' })
      fetchTicket()
    } catch (error) {
      toast.error('Failed to assign PIC')
    }
  }

  const handleEvidenceSelect = (e) => {
    const picked = Array.from(e.target.files || [])
    e.target.value = '' // agar file yang sama bisa dipilih lagi
    const valid = []
    for (const file of picked) {
      const ext = file.name.split('.').pop().toLowerCase()
      if (!EVIDENCE_EXTENSIONS.includes(ext)) {
        toast.error(`${file.name}: file type not allowed`)
      } else if (file.size > EVIDENCE_MAX_SIZE) {
        toast.error(`${file.name}: maximum size is 2MB`)
      } else {
        valid.push(file)
      }
    }
    setEvidenceFiles((prev) => {
      const next = [...prev, ...valid]
      if (next.length > EVIDENCE_MAX_FILES) {
        toast.error(`Maximum ${EVIDENCE_MAX_FILES} evidence files`)
      }
      return next.slice(0, EVIDENCE_MAX_FILES)
    })
  }

  const handleFinish = async () => {
    if (resolving) return
    setResolving(true)
    // Upload evidence dulu; jika gagal, tiket tidak di-resolve
    if (evidenceFiles.length > 0) {
      try {
        await ticketsAPI.uploadEvidence(id, evidenceFiles)
        setEvidenceFiles([]) // sudah tersimpan, jangan di-upload ulang saat retry
      } catch (error) {
        toast.error(error.response?.data?.detail || 'Failed to upload evidence')
        setResolving(false)
        return
      }
    }
    try {
      await ticketsAPI.finish(id, finishForm)
      toast.success('Ticket resolved successfully')
      setShowFinishModal(false)
      fetchTicket()
    } catch (error) {
      toast.error(error.response?.data?.detail || 'Failed to resolve ticket')
      fetchTicket() // evidence yang sudah ter-upload tetap tampil
    } finally {
      setResolving(false)
    }
  }

  const handleCancel = async () => {
    try {
      await ticketsAPI.cancel(id, cancelForm)
      toast.success('Ticket cancelled')
      setShowCancelModal(false)
      fetchTicket()
    } catch (error) {
      toast.error('Failed to cancel ticket')
    }
  }

  const handlePostpone = async () => {
    try {
      await ticketsAPI.postpone(id, postponeForm)
      toast.success('Ticket postponed')
      setShowPostponeModal(false)
      setPostponeForm({ description: '' })
      fetchTicket()
    } catch (error) {
      toast.error(error.response?.data?.detail || 'Failed to postpone ticket')
    }
  }

  const handleClose = async () => {
    try {
      await ticketsAPI.close(id)
      toast.success('Ticket closed successfully')
      setShowCloseModal(false)
      fetchTicket()
    } catch (error) {
      toast.error(error.response?.data?.detail || 'Failed to close ticket')
    }
  }

  const formatDate = (date) => {
    return new Date(date).toLocaleDateString('en-GB', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    })
  }

  if (loading) {
    return (
      <div className="flex items-center justify-center h-64">
        <div className="animate-spin rounded-full h-12 w-12 border-b-2 border-blue-600"></div>
      </div>
    )
  }

  if (!ticket) return null

  const userTeam = user?.team?.trim().toUpperCase()
  const canAssign = ['IT', 'PLANT', 'ADM'].includes(userTeam) && ticket.status === 'new'
  const canAction = ['IT', 'PLANT'].includes(userTeam) && ['in_progress', 'pending'].includes(ticket.status)
  const canClose = !!myNik && ticket.requester_name === myNik && ticket.status === 'resolved'
  const requestAttachments = (ticket.attachments || []).filter((a) => a.category !== 'evidence')
  const resolveEvidence = (ticket.attachments || []).filter((a) => a.category === 'evidence')
  // Kejadian penutupan terakhir: CLOSE (oleh requester) atau AUTO_CLOSE (otomatis)
  const closeEvent = [...(ticket.history || [])].reverse().find((h) => ['CLOSE', 'AUTO_CLOSE'].includes(h.action))
  // Pelaku aktivitas: NIK requester/PIC ditampilkan sebagai nama
  const actorLabel = (actor) => {
    if (!actor) return 'System'
    if (actor === 'system') return 'System'
    if (actor === ticket.requester_name && ticket.requester_fullname) return ticket.requester_fullname
    if (actor === ticket.pic_name && ticket.pic_fullname) return ticket.pic_fullname
    return actor
  }

  const btn = 'inline-flex items-center gap-1.5 px-3 py-1.5 text-sm rounded-md'

  return (
    // Layar lebar: tinggi halaman tetap, isi & timeline di-scroll di dalam kolomnya masing-masing
    <div className="max-w-6xl mx-auto w-full lg:flex-1 lg:min-h-0 flex flex-col">
      <button
        onClick={() => navigate('/tickets')}
        className="self-start shrink-0 inline-flex items-center gap-1 text-xs text-gray-500 hover:text-gray-800 mb-2"
      >
        <ArrowLeftIcon className="h-3.5 w-3.5" />
        List Tickets
      </button>

      {/* Header */}
      <div className="shrink-0 flex flex-wrap justify-between items-start gap-3 mb-4">
        <div className="min-w-0">
          <h1 className="text-xl font-semibold text-gray-900 break-words">{ticket.title}</h1>
          <div className="flex flex-wrap items-center gap-2 mt-1.5">
            <span className="font-mono text-xs text-gray-500">#{ticket.ticket_id}</span>
            <Badge className={statusColors[ticket.status]}>{ticket.status?.replace('_', ' ')}</Badge>
            <Badge className={priorityColors[ticket.priority]}>{ticket.priority}</Badge>
          </div>
        </div>
        <div className="flex gap-2">
          {canAssign && (
            <button
              onClick={() => setShowAssignModal(true)}
              className={`${btn} bg-purple-600 text-white hover:bg-purple-700`}
            >
              Assign PIC
            </button>
          )}
          {canAction && (
            <div className="relative">
              <button
                onClick={() => setShowActionMenu(!showActionMenu)}
                className={`${btn} bg-blue-600 text-white hover:bg-blue-700`}
              >
                Action
                <ChevronDownIcon className="h-4 w-4" />
              </button>
              {showActionMenu && (
                <div className="absolute right-0 mt-1 w-36 bg-white border rounded-md shadow-lg z-10 py-1">
                  <button
                    onClick={() => { setShowActionMenu(false); setShowFinishModal(true) }}
                    className="w-full text-left px-3 py-1.5 hover:bg-gray-50 text-sm"
                  >
                    Resolve
                  </button>
                  <button
                    onClick={() => { setShowActionMenu(false); setShowPostponeModal(true) }}
                    className="w-full text-left px-3 py-1.5 hover:bg-gray-50 text-sm"
                  >
                    Postpone
                  </button>
                  <button
                    onClick={() => { setShowActionMenu(false); setShowCancelModal(true) }}
                    className="w-full text-left px-3 py-1.5 hover:bg-gray-50 text-sm text-red-600"
                  >
                    Cancel
                  </button>
                </div>
              )}
            </div>
          )}
          {canClose && (
            <button
              onClick={() => setShowCloseModal(true)}
              className={`${btn} bg-teal-600 text-white hover:bg-teal-700`}
            >
              Close Ticket
            </button>
          )}
        </div>
      </div>

      <StatusSteps status={ticket.status} />

      <div className="grid grid-cols-1 lg:grid-cols-3 lg:grid-rows-[minmax(0,1fr)] gap-4 lg:flex-1 lg:min-h-0">
        {/* Konten utama */}
        <div className="lg:col-span-2 lg:min-h-0 lg:overflow-y-auto">
        <div className="bg-white rounded-lg shadow p-5 space-y-5">
          {ticket.status === 'new' && (
            <div className="flex items-start gap-3 rounded-md bg-amber-50 px-3 py-2.5 text-sm">
              <ClockIcon className="h-5 w-5 text-amber-500 shrink-0" />
              <div>
                <p className="font-medium text-gray-900">Waiting for PIC assignment</p>
                <p className="text-gray-600 text-xs mt-0.5">
                  The IT/PLANT team will assign a PIC to handle this ticket.
                </p>
              </div>
            </div>
          )}

          <section>
            <h2 className="text-xs font-medium text-gray-500 uppercase tracking-wide mb-2">Description</h2>
            <p className="text-sm text-gray-800 whitespace-pre-wrap break-words">{ticket.description || '-'}</p>
          </section>

          {requestAttachments.length > 0 && (
            <section>
              <h2 className="text-xs font-medium text-gray-500 uppercase tracking-wide mb-2">
                Attachments <span className="text-gray-400 normal-case">({requestAttachments.length})</span>
              </h2>
              <AttachmentList items={requestAttachments} />
            </section>
          )}

          {(ticket.resolution || resolveEvidence.length > 0 || ['resolved', 'closed'].includes(ticket.status)) &&
            ticket.status !== 'cancelled' && (
            <section className="rounded-md border border-green-200 bg-green-50/50 p-4 space-y-3">
              <div className="flex items-start gap-3">
                <CheckCircleIcon className="h-5 w-5 text-green-600 shrink-0" />
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-semibold text-gray-900">
                    Resolved
                    {ticket.resolution_status && (
                      <Badge
                        className={`ml-2 align-middle ${
                          ticket.resolution_status === 'declined' ? 'bg-red-100 text-red-700' : 'bg-green-100 text-green-700'
                        }`}
                      >
                        {ticket.resolution_status}
                      </Badge>
                    )}
                  </p>
                  <p className="text-xs text-gray-500 mt-0.5">
                    {ticket.pic_fullname || ticket.pic_name || '-'}
                    {ticket.resolved_at && ` · ${formatDate(ticket.resolved_at)}`}
                  </p>
                </div>
              </div>
              {ticket.resolution && (
                <p className="text-sm text-gray-800 whitespace-pre-wrap break-words">{ticket.resolution}</p>
              )}
              {resolveEvidence.length > 0 && (
                <div>
                  <p className="text-xs font-medium text-gray-500 mb-1.5">Evidence ({resolveEvidence.length})</p>
                  <div className="bg-white rounded-md">
                    <AttachmentList items={resolveEvidence} />
                  </div>
                </div>
              )}
              {ticket.status === 'closed' && (
                <div className="flex items-center gap-2 pt-3 border-t border-green-200 text-xs text-gray-600">
                  <LockClosedIcon className="h-4 w-4 text-gray-400 shrink-0" />
                  <span>
                    {closeEvent?.action === 'AUTO_CLOSE'
                      ? 'Auto-closed 3 days after resolve'
                      : `Closed by requester${ticket.requester_fullname ? ` (${ticket.requester_fullname})` : ''}`}
                    {ticket.closed_at && ` · ${formatDate(ticket.closed_at)}`}
                  </span>
                </div>
              )}
              {canClose && (
                <div className="flex flex-wrap items-center justify-between gap-2 pt-3 border-t border-green-200">
                  <p className="text-xs text-gray-600">
                    Please review the result. The ticket closes automatically 3 days after it was resolved.
                  </p>
                  <button
                    onClick={() => setShowCloseModal(true)}
                    className="px-3 py-1.5 text-sm rounded-md bg-teal-600 text-white hover:bg-teal-700"
                  >
                    Close Ticket
                  </button>
                </div>
              )}
            </section>
          )}

          {ticket.cancel_reason && (
            <section className="border-l-2 border-red-500 pl-3">
              <h2 className="text-xs font-medium text-gray-500 uppercase tracking-wide mb-1">Cancel Reason</h2>
              <p className="text-sm text-gray-800 whitespace-pre-wrap break-words">{ticket.cancel_reason}</p>
            </section>
          )}
        </div>

        {/* Riwayat aktivitas */}
        <div className="bg-white rounded-lg shadow p-5 mt-4">
          <h2 className="text-xs font-medium text-gray-500 uppercase tracking-wide mb-4">
            Activity <span className="text-gray-400 normal-case">({ticket.history?.length || 0})</span>
          </h2>
          <ol className="space-y-0">
            {ticket.history?.map((item, idx) => {
              const meta = activityMeta(item.action)
              const long = (item.description || '').length > 160
              const open = expanded[item.id]
              const last = idx === ticket.history.length - 1
              return (
                <li key={item.id} className="relative flex gap-3 pb-5 last:pb-0">
                  {!last && <span className="absolute left-[13px] top-7 bottom-0 w-px bg-gray-200" />}
                  <span className={`relative h-7 w-7 rounded-full flex items-center justify-center shrink-0 ${meta.tone}`}>
                    <meta.icon className="h-3.5 w-3.5" />
                  </span>
                  <div className="min-w-0 flex-1 pt-0.5">
                    <div className="flex flex-wrap items-baseline justify-between gap-x-3">
                      <p className="text-sm font-medium text-gray-900">
                        {meta.label}
                        <span className="font-normal text-gray-500"> · {actorLabel(item.actor_name)}</span>
                      </p>
                      <time className="text-xs text-gray-400 tabular-nums">{formatDate(item.created_at)}</time>
                    </div>
                    {item.description && (
                      <div className="mt-1">
                        <p className={`text-sm text-gray-600 whitespace-pre-wrap break-words ${long && !open ? 'line-clamp-2' : ''}`}>
                          {item.description}
                        </p>
                        {long && (
                          <button
                            type="button"
                            onClick={() => setExpanded((e) => ({ ...e, [item.id]: !e[item.id] }))}
                            className="text-xs text-blue-600 hover:text-blue-800 mt-0.5"
                          >
                            {open ? 'Show less' : 'Show more'}
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                </li>
              )
            })}
          </ol>
        </div>
        </div>

        {/* Panel kanan: properti tiket */}
        <div className="lg:min-h-0 lg:overflow-y-auto">
          <div className="bg-white rounded-lg shadow px-5 py-3">
            <dl className="divide-y">
              <Field label="Requester">{ticket.requester_fullname || ticket.requester_name || '-'}</Field>
              <Field label="Team">{ticket.team_desc || ticket.department || '-'}</Field>
              <Field label="Category">{ticket.category || '-'}</Field>
              <Field label="PIC">{ticket.pic_fullname || ticket.pic_name || '-'}</Field>
              <Field label="Created">{formatDate(ticket.created_at)}</Field>
              <Field label="Resolved">{ticket.resolved_at ? formatDate(ticket.resolved_at) : '-'}</Field>
              <Field label="Closed">
                {ticket.status === 'closed' && ticket.closed_at ? formatDate(ticket.closed_at) : '-'}
              </Field>
            </dl>
          </div>
        </div>
      </div>

      {/* Assign Modal */}
      {showAssignModal && (
        <div className="fixed inset-0 bg-gray-900/40 flex items-center justify-center z-50 p-4">
          <div className="bg-white rounded-xl shadow-xl p-5 w-full max-w-md">
            <h3 className="text-base font-semibold text-gray-900 mb-4">Assign PIC</h3>
            <div className="space-y-4">
              <div>
                <label className="block text-xs font-medium text-gray-600 mb-1">
                  Select PIC
                </label>
                <select
                  value={assignForm.pic_id}
                  onChange={(e) => {
                    const selectedUser = users.find(u => u.person_id === parseInt(e.target.value))
                    setAssignForm({
                      ...assignForm,
                      pic_id: e.target.value,
                      pic_name: selectedUser?.employee_number || ''
                    })
                  }}
                  className="w-full px-3 py-1.5 text-sm border border-gray-300 rounded-md focus:outline-none focus:ring-1 focus:ring-blue-500 focus:border-blue-500"
                >
                  <option value="">Select User</option>
                  {users.map((u) => (
                    <option key={u.person_id} value={u.person_id}>
                      {u.full_name} ({u.department})
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-gray-600 mb-1">
                  Note
                </label>
                <textarea
                  value={assignForm.description}
                  onChange={(e) => setAssignForm({ ...assignForm, description: e.target.value })}
                  rows={3}
                  className="w-full px-3 py-1.5 text-sm border border-gray-300 rounded-md focus:outline-none focus:ring-1 focus:ring-blue-500 focus:border-blue-500"
                />
              </div>
            </div>
            <div className="flex justify-end gap-2 mt-5">
              <button
                onClick={() => setShowAssignModal(false)}
                className="px-4 py-1.5 text-sm border border-gray-300 text-gray-700 rounded-md hover:bg-gray-50"
              >
                Cancel
              </button>
              <button
                onClick={handleAssign}
                disabled={!assignForm.pic_id}
                className="px-4 py-1.5 text-sm rounded-md bg-purple-600 text-white hover:bg-purple-700 disabled:opacity-50"
              >
                Assign
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Finish Modal */}
      {showFinishModal && (
        <div className="fixed inset-0 bg-gray-900/40 flex items-center justify-center z-50 p-4">
          <div className="bg-white rounded-xl shadow-xl p-5 w-full max-w-md">
            <h3 className="text-base font-semibold text-gray-900 mb-4">Resolve Ticket</h3>
            <div>
              <label className="block text-xs font-medium text-gray-600 mb-1">
                Resolution Note
              </label>
              <textarea
                value={finishForm.resolution}
                onChange={(e) => setFinishForm({ ...finishForm, resolution: e.target.value })}
                rows={3}
                className="w-full px-3 py-1.5 text-sm border border-gray-300 rounded-md focus:outline-none focus:ring-1 focus:ring-blue-500 focus:border-blue-500"
              />
            </div>
            <div className="mt-4">
              <label className="block text-xs font-medium text-gray-600 mb-1">
                Evidence <span className="font-normal text-gray-400">(optional)</span>
              </label>
              <label
                className={`flex items-center justify-center gap-2 w-full px-4 py-2.5 border border-dashed border-gray-300 rounded-md text-sm ${
                  evidenceFiles.length >= EVIDENCE_MAX_FILES
                    ? 'text-gray-300 cursor-not-allowed'
                    : 'text-gray-600 hover:bg-gray-50 cursor-pointer'
                }`}
              >
                <PaperClipIcon className="h-5 w-5" />
                Choose files
                <input
                  type="file"
                  multiple
                  accept={EVIDENCE_EXTENSIONS.map((e) => `.${e}`).join(',')}
                  onChange={handleEvidenceSelect}
                  disabled={evidenceFiles.length >= EVIDENCE_MAX_FILES}
                  className="hidden"
                />
              </label>
              <p className="text-xs text-gray-400 mt-1">
                Max {EVIDENCE_MAX_FILES} files, 2MB per file ({EVIDENCE_EXTENSIONS.join(', ')})
              </p>
              {evidenceFiles.length > 0 && (
                <ul className="mt-2 space-y-1">
                  {evidenceFiles.map((file, i) => (
                    <li key={`${file.name}-${i}`} className="flex items-center gap-2 text-sm">
                      <PaperClipIcon className="h-4 w-4 text-gray-400 shrink-0" />
                      <span className="truncate flex-1">{file.name}</span>
                      <span className="text-gray-400 shrink-0">{(file.size / 1024).toFixed(1)} KB</span>
                      <button
                        type="button"
                        onClick={() => setEvidenceFiles((prev) => prev.filter((_, idx) => idx !== i))}
                        className="text-gray-400 hover:text-red-600"
                        title="Remove"
                      >
                        <XMarkIcon className="h-4 w-4" />
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
            <div className="flex justify-end gap-2 mt-5">
              <button
                onClick={() => {
                  setShowFinishModal(false)
                  setEvidenceFiles([])
                }}
                disabled={resolving}
                className="px-4 py-1.5 text-sm border border-gray-300 text-gray-700 rounded-md hover:bg-gray-50 disabled:opacity-50"
              >
                Cancel
              </button>
              <button
                onClick={handleFinish}
                disabled={resolving}
                className="px-4 py-1.5 text-sm rounded-md bg-green-600 text-white hover:bg-green-700 disabled:opacity-50"
              >
                {resolving ? 'Resolving...' : 'Resolve Ticket'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Postpone Modal */}
      {showPostponeModal && (
        <div className="fixed inset-0 bg-gray-900/40 flex items-center justify-center z-50 p-4">
          <div className="bg-white rounded-xl shadow-xl p-5 w-full max-w-md">
            <h3 className="text-base font-semibold text-gray-900 mb-4">Postpone Ticket</h3>
            <div>
              <label className="block text-xs font-medium text-gray-600 mb-1">
                Description
              </label>
              <textarea
                value={postponeForm.description}
                onChange={(e) => setPostponeForm({ description: e.target.value })}
                rows={3}
                placeholder="Reason for postponing..."
                className="w-full px-3 py-1.5 text-sm border border-gray-300 rounded-md focus:outline-none focus:ring-1 focus:ring-blue-500 focus:border-blue-500"
              />
            </div>
            <div className="flex justify-end gap-2 mt-5">
              <button
                onClick={() => { setShowPostponeModal(false); setPostponeForm({ description: '' }) }}
                className="px-4 py-1.5 text-sm border border-gray-300 text-gray-700 rounded-md hover:bg-gray-50"
              >
                Back
              </button>
              <button
                onClick={handlePostpone}
                className="px-4 py-1.5 text-sm rounded-md bg-orange-500 text-white hover:bg-orange-600"
              >
                Postpone
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Cancel Modal */}
      {showCancelModal && (
        <div className="fixed inset-0 bg-gray-900/40 flex items-center justify-center z-50 p-4">
          <div className="bg-white rounded-xl shadow-xl p-5 w-full max-w-md">
            <h3 className="text-base font-semibold text-gray-900 mb-4">Cancel Ticket</h3>
            <div>
              <label className="block text-xs font-medium text-gray-600 mb-1">
                Cancel Reason
              </label>
              <textarea
                value={cancelForm.cancel_reason}
                onChange={(e) => setCancelForm({ cancel_reason: e.target.value })}
                rows={3}
                className="w-full px-3 py-1.5 text-sm border border-gray-300 rounded-md focus:outline-none focus:ring-1 focus:ring-blue-500 focus:border-blue-500"
                required
              />
            </div>
            <div className="flex justify-end gap-2 mt-5">
              <button
                onClick={() => setShowCancelModal(false)}
                className="px-4 py-1.5 text-sm border border-gray-300 text-gray-700 rounded-md hover:bg-gray-50"
              >
                Back
              </button>
              <button
                onClick={handleCancel}
                disabled={!cancelForm.cancel_reason}
                className="px-4 py-1.5 text-sm rounded-md bg-red-600 text-white hover:bg-red-700 disabled:opacity-50"
              >
                Cancel Ticket
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Close Modal */}
      {showCloseModal && (
        <div className="fixed inset-0 bg-gray-900/40 flex items-center justify-center z-50 p-4">
          <div className="bg-white rounded-xl shadow-xl p-5 w-full max-w-md">
            <h3 className="text-base font-semibold text-gray-900 mb-4">Close Ticket</h3>
            <p className="text-sm text-gray-600 mb-4">
              This ticket has been resolved by the IT/PLANT team. Do you confirm closing this ticket?
            </p>
            <div>
              <label className="block text-xs font-medium text-gray-600 mb-1">
                Note (optional)
              </label>
              <textarea
                value={closeNote}
                onChange={(e) => setCloseNote(e.target.value)}
                rows={3}
                placeholder="Add a closing note..."
                className="w-full px-3 py-1.5 text-sm border border-gray-300 rounded-md focus:outline-none focus:ring-1 focus:ring-blue-500 focus:border-blue-500"
              />
            </div>
            <div className="flex justify-end gap-2 mt-5">
              <button
                onClick={() => setShowCloseModal(false)}
                className="px-4 py-1.5 text-sm border border-gray-300 text-gray-700 rounded-md hover:bg-gray-50"
              >
                Cancel
              </button>
              <button
                onClick={handleClose}
                className="px-4 py-1.5 text-sm rounded-md bg-teal-600 text-white hover:bg-teal-700"
              >
                Confirm Close
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
