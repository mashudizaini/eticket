import { useState, useEffect, useMemo, useRef } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { ticketsAPI } from '../services/api'
import * as XLSX from 'xlsx'
import toast from 'react-hot-toast'
import {
  ArrowDownTrayIcon,
  MagnifyingGlassIcon,
  XMarkIcon,
  ViewColumnsIcon,
  ChevronUpIcon,
  ChevronDownIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  ArrowPathIcon,
  TableCellsIcon,
  DocumentTextIcon,
} from '@heroicons/react/24/outline'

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

// Urutan logis untuk sort (bukan alfabet)
const PRIORITY_RANK = { low: 1, medium: 2, high: 3, critical: 4 }
const STATUS_RANK = { new: 1, assigned: 2, in_progress: 3, pending: 4, resolved: 5, closed: 6, cancelled: 7 }

// Dashboard filter groups → actual statuses
const FILTER_GROUPS = {
  all: [],
  open: ['new'],
  progress: ['assigned', 'in_progress', 'pending'],
  resolved: ['resolved'],
  closed: ['closed'],
  cancelled: ['cancelled'],
}

const PAGE_SIZE_OPTIONS = [10, 25, 50, 100]
const MIN_COL_WIDTH = 60
const NO_COL_WIDTH = 44
const LAYOUT_KEY = 'eticket_tickets_report_v1'
// Urutan default: tiket terbaru di atas (dipakai jika user belum memilih urutan)
const DEFAULT_SORT = { key: 'created_at', dir: 'desc' }

const formatDate = (date) =>
  new Date(date).toLocaleDateString('en-GB', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  })

const toTime = (d) => (d ? new Date(d).getTime() : null)
const teamText = (t) => t.team_desc || t.department || ''
const requesterText = (t) => t.requester_fullname || t.requester_name || ''
const picText = (t) => t.pic_fullname || t.pic_name || ''
// Resolved = saat PIC resolve; Closed = saat requester close / auto-close
const closedAt = (t) => (t.status === 'closed' ? t.closed_at : null)

const Badge = ({ value, colors }) => (
  <span className={`px-2 py-1 rounded-full text-xs font-medium whitespace-nowrap ${colors[value] || 'bg-gray-100'}`}>
    {value || '-'}
  </span>
)

// Pilihan bersegmen kecil untuk panel download
const Choice = ({ value, onChange, options }) => (
  <div className="flex p-0.5 rounded-lg bg-gray-100">
    {options.map((o) => (
      <button
        key={o.value}
        type="button"
        onClick={() => onChange(o.value)}
        className={`flex-1 px-3 py-1.5 text-xs rounded-md transition ${
          value === o.value ? 'bg-white text-gray-900 font-medium shadow-sm' : 'text-gray-500 hover:text-gray-800'
        }`}
      >
        {o.label}
      </button>
    ))}
  </div>
)

const FieldLabel = ({ children }) => (
  <span className="block text-[11px] font-medium uppercase tracking-wide text-gray-400 mb-1.5">{children}</span>
)

const DateCell = ({ value }) => (
  <span className="text-xs text-gray-500 whitespace-nowrap">{value ? formatDate(value) : '-'}</span>
)

/**
 * Definisi kolom report.
 * sortValue: nilai untuk sort (null/'' selalu di bawah), exportValue: isi Excel.
 */
const COLUMNS = [
  {
    key: 'ticket_id', label: 'Ticket ID', width: 170,
    sortValue: (t) => t.ticket_id,
    exportValue: (t) => t.ticket_id,
    render: (t) => (
      <Link to={`/tickets/${t.id}`} className="text-blue-600 hover:underline font-medium text-xs break-all">
        {t.ticket_id}
      </Link>
    ),
  },
  {
    key: 'title', label: 'Title', width: 240,
    sortValue: (t) => t.title,
    exportValue: (t) => t.title,
    render: (t) => <span className="leading-snug">{t.title}</span>,
  },
  {
    key: 'requester', label: 'Requester', width: 160,
    sortValue: requesterText,
    exportValue: (t) => requesterText(t) || '-',
    render: (t) => requesterText(t) || '-',
  },
  {
    key: 'team', label: 'Team', width: 150,
    sortValue: teamText,
    exportValue: (t) => teamText(t) || '-',
    render: (t) => teamText(t) || '-',
  },
  {
    key: 'category', label: 'Category', width: 130, hiddenByDefault: true,
    sortValue: (t) => t.category,
    exportValue: (t) => t.category || '-',
    render: (t) => t.category || '-',
  },
  {
    key: 'priority', label: 'Priority', width: 95,
    sortValue: (t) => PRIORITY_RANK[t.priority] ?? null,
    exportValue: (t) => t.priority || '-',
    render: (t) => <Badge value={t.priority} colors={priorityColors} />,
  },
  {
    key: 'status', label: 'Status', width: 110,
    sortValue: (t) => STATUS_RANK[t.status] ?? null,
    exportValue: (t) => t.status,
    render: (t) => <Badge value={t.status} colors={statusColors} />,
  },
  {
    key: 'pic', label: 'PIC', width: 160,
    sortValue: picText,
    exportValue: (t) => picText(t) || '-',
    render: (t) => picText(t) || '-',
  },
  {
    key: 'created_at', label: 'Created', width: 150,
    sortValue: (t) => toTime(t.created_at),
    exportValue: (t) => (t.created_at ? formatDate(t.created_at) : '-'),
    render: (t) => <DateCell value={t.created_at} />,
  },
  {
    key: 'resolved_at', label: 'Resolved', width: 150,
    sortValue: (t) => toTime(t.resolved_at),
    exportValue: (t) => (t.resolved_at ? formatDate(t.resolved_at) : '-'),
    render: (t) => <DateCell value={t.resolved_at} />,
  },
  {
    key: 'closed_at', label: 'Closed', width: 150,
    sortValue: (t) => toTime(closedAt(t)),
    exportValue: (t) => (closedAt(t) ? formatDate(closedAt(t)) : '-'),
    render: (t) => <DateCell value={closedAt(t)} />,
  },
]
const COLUMN_MAP = Object.fromEntries(COLUMNS.map((c) => [c.key, c]))

const defaultLayout = () => ({
  order: COLUMNS.map((c) => c.key),
  hidden: COLUMNS.filter((c) => c.hiddenByDefault).map((c) => c.key),
  widths: {},
  sort: null, // { key, dir: 'asc' | 'desc' }; null = DEFAULT_SORT (terbaru)
  pageSize: 10,
})

// Baca layout tersimpan; kolom baru otomatis ditambahkan, kolom yang sudah tidak ada dibuang
function loadLayout() {
  const def = defaultLayout()
  try {
    const saved = JSON.parse(localStorage.getItem(LAYOUT_KEY))
    if (!saved) return def
    const order = (saved.order || []).filter((k) => COLUMN_MAP[k])
    COLUMNS.forEach((c) => {
      if (!order.includes(c.key)) order.push(c.key)
    })
    return {
      order,
      hidden: (saved.hidden || []).filter((k) => COLUMN_MAP[k]),
      widths: saved.widths || {},
      sort: saved.sort && COLUMN_MAP[saved.sort.key] ? saved.sort : null,
      pageSize: PAGE_SIZE_OPTIONS.includes(saved.pageSize) ? saved.pageSize : def.pageSize,
    }
  } catch {
    return def
  }
}

function compareValues(a, b) {
  if (typeof a === 'number' && typeof b === 'number') return a - b
  return String(a).localeCompare(String(b), 'id', { numeric: true, sensitivity: 'base' })
}

export default function Tickets() {
  const [searchParams, setSearchParams] = useSearchParams()
  const [tickets, setTickets] = useState([])
  const [allTickets, setAllTickets] = useState([])
  const [loading, setLoading] = useState(true)
  const [currentPage, setCurrentPage] = useState(1)
  const [filters, setFilters] = useState({
    status: searchParams.get('filter') || '',
    priority: '',
    pic: '',
    search: '',
  })
  const [layout, setLayout] = useState(loadLayout)
  const [showColumnMenu, setShowColumnMenu] = useState(false)
  const columnMenuRef = useRef(null)
  const [showDownload, setShowDownload] = useState(false)
  const [downloading, setDownloading] = useState(false)
  const [dl, setDl] = useState({
    scope: 'view', // view = sesuai filter & pencarian, all = semua tiket
    columns: 'visible', // visible = kolom yang tampil, all = semua kolom
    dateField: 'created_at',
    from: '',
    to: '',
    format: 'xlsx',
    summary: true,
  })
  const resizeRef = useRef(null)
  const lastResizeEndRef = useRef(0)

  useEffect(() => {
    fetchTickets()
  }, [])

  useEffect(() => {
    applyFilters()
  }, [filters, allTickets])

  // Sync URL param to filter state
  useEffect(() => {
    const urlFilter = searchParams.get('filter')
    if (urlFilter && urlFilter !== filters.status) {
      setFilters((prev) => ({ ...prev, status: urlFilter }))
    }
  }, [searchParams])

  // Simpan pengaturan report per browser
  useEffect(() => {
    localStorage.setItem(LAYOUT_KEY, JSON.stringify(layout))
  }, [layout])

  // Tutup menu kolom saat klik di luar
  useEffect(() => {
    if (!showColumnMenu) return
    const onClick = (e) => {
      if (columnMenuRef.current && !columnMenuRef.current.contains(e.target)) setShowColumnMenu(false)
    }
    document.addEventListener('mousedown', onClick)
    return () => document.removeEventListener('mousedown', onClick)
  }, [showColumnMenu])

  // Popup download: tutup dengan Esc
  useEffect(() => {
    if (!showDownload) return
    const onKey = (e) => e.key === 'Escape' && setShowDownload(false)
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [showDownload])

  const fetchTickets = async () => {
    try {
      const response = await ticketsAPI.getAll()
      setAllTickets(response.data)
    } catch (error) {
      console.error('Failed to fetch tickets:', error)
    } finally {
      setLoading(false)
    }
  }

  const applyFilters = () => {
    let filtered = [...allTickets]

    // Status filter (supports grouped filters from dashboard)
    if (filters.status && filters.status !== 'all') {
      const groupStatuses = FILTER_GROUPS[filters.status]
      if (groupStatuses) {
        filtered = filtered.filter((t) => groupStatuses.includes(t.status))
      } else {
        filtered = filtered.filter((t) => t.status === filters.status)
      }
    }

    // Priority filter
    if (filters.priority) {
      filtered = filtered.filter((t) => t.priority === filters.priority)
    }

    // PIC filter ('__none__' = tiket tanpa PIC)
    if (filters.pic === '__none__') {
      filtered = filtered.filter((t) => !t.pic_name)
    } else if (filters.pic) {
      filtered = filtered.filter((t) => t.pic_name === filters.pic)
    }

    // Pencarian teks: semua kata harus cocok di salah satu kolom
    const words = filters.search.toLowerCase().trim().split(/\s+/).filter(Boolean)
    if (words.length) {
      filtered = filtered.filter((t) => {
        const haystack = [
          t.ticket_id,
          t.title,
          t.requester_fullname,
          t.requester_name,
          t.team_desc,
          t.department,
          t.category,
          t.pic_fullname,
          t.pic_name,
          t.status,
        ]
          .filter(Boolean)
          .join(' ')
          .toLowerCase()
        return words.every((w) => haystack.includes(w))
      })
    }

    setTickets(filtered)
    setCurrentPage(1) // reset ke halaman pertama saat filter berubah
  }

  const handleFilterChange = (key, value) => {
    setFilters((prev) => ({ ...prev, [key]: value }))
    // Update URL
    if (key === 'status') {
      if (value) {
        setSearchParams({ filter: value })
      } else {
        setSearchParams({})
      }
    }
  }

  // Daftar PIC unik dari tiket yang dimuat, urut nama
  const picOptions = Object.values(
    allTickets.reduce((acc, t) => {
      if (t.pic_name && !acc[t.pic_name]) {
        acc[t.pic_name] = { value: t.pic_name, label: t.pic_fullname || t.pic_name }
      }
      return acc
    }, {})
  ).sort((a, b) => a.label.localeCompare(b.label))

  // ---- Report: kolom, sort, lebar ----
  const visibleColumns = layout.order.filter((k) => !layout.hidden.includes(k)).map((k) => COLUMN_MAP[k])
  const colWidth = (c) => layout.widths[c.key] || c.width
  const tableWidth = NO_COL_WIDTH + visibleColumns.reduce((sum, c) => sum + colWidth(c), 0)

  const activeSort = layout.sort || DEFAULT_SORT

  const sortList = (list) => {
    const col = COLUMN_MAP[activeSort.key]
    const dir = activeSort.dir === 'desc' ? -1 : 1
    const isEmpty = (v) => v === null || v === undefined || v === ''
    // Nilai sama (mis. priority sama) -> tiket terbaru dulu
    const newestFirst = (a, b) => (toTime(b.created_at) || 0) - (toTime(a.created_at) || 0) || b.id - a.id
    return [...list].sort((a, b) => {
      const va = col.sortValue(a)
      const vb = col.sortValue(b)
      if (isEmpty(va) && isEmpty(vb)) return newestFirst(a, b)
      if (isEmpty(va)) return 1 // kosong selalu di bawah
      if (isEmpty(vb)) return -1
      return compareValues(va, vb) * dir || newestFirst(a, b)
    })
  }

  const sortedTickets = useMemo(() => sortList(tickets), [tickets, activeSort.key, activeSort.dir])

  const updateLayout = (patch) => setLayout((prev) => ({ ...prev, ...patch }))

  // Klik judul kolom: kolom baru -> naik; kolom yang sama -> bolak-balik naik/turun.
  // Kembali ke default (terbaru) lewat tombol x di atas tabel.
  const toggleSort = (key) => {
    // Lepas mouse setelah resize memicu event click di judul kolom: abaikan
    if (Date.now() - lastResizeEndRef.current < 300) return
    const next =
      activeSort.key === key
        ? { key, dir: activeSort.dir === 'asc' ? 'desc' : 'asc' }
        : { key, dir: 'asc' }
    const isDefault = next.key === DEFAULT_SORT.key && next.dir === DEFAULT_SORT.dir
    updateLayout({ sort: isDefault ? null : next })
    setCurrentPage(1)
  }

  const setSort = (key, dir) => {
    updateLayout({ sort: dir ? { key, dir } : null })
    setCurrentPage(1)
  }

  const toggleColumn = (key) => {
    const hidden = layout.hidden.includes(key)
      ? layout.hidden.filter((k) => k !== key)
      : [...layout.hidden, key]
    if (hidden.length >= COLUMNS.length) return // minimal 1 kolom tampil
    updateLayout({ hidden })
  }

  const moveColumn = (key, delta) => {
    const order = [...layout.order]
    const i = order.indexOf(key)
    const j = i + delta
    if (j < 0 || j >= order.length) return
    ;[order[i], order[j]] = [order[j], order[i]]
    updateLayout({ order })
  }

  const resetLayout = () => {
    setLayout(defaultLayout())
    setCurrentPage(1)
  }

  // Drag tepi kanan judul kolom untuk mengubah lebar; double-click = kembali ke lebar awal
  const startResize = (e, col) => {
    e.preventDefault()
    e.stopPropagation()
    resizeRef.current = { key: col.key, startX: e.clientX, startWidth: colWidth(col) }
    const onMove = (ev) => {
      const r = resizeRef.current
      if (!r) return
      const width = Math.max(MIN_COL_WIDTH, Math.round(r.startWidth + ev.clientX - r.startX))
      setLayout((prev) => ({ ...prev, widths: { ...prev.widths, [r.key]: width } }))
    }
    const onUp = () => {
      resizeRef.current = null
      lastResizeEndRef.current = Date.now()
      document.removeEventListener('mousemove', onMove)
      document.removeEventListener('mouseup', onUp)
      document.body.style.cursor = ''
      document.body.style.userSelect = ''
    }
    document.addEventListener('mousemove', onMove)
    document.addEventListener('mouseup', onUp)
    document.body.style.cursor = 'col-resize'
    document.body.style.userSelect = 'none'
  }

  const resetWidth = (e, key) => {
    e.stopPropagation()
    const widths = { ...layout.widths }
    delete widths[key]
    updateLayout({ widths })
  }

  // Excel mengikuti filter, urutan sort, serta kolom yang tampil & urutannya
  // ---- Download report ----
  const dateValue = (t, field) => (field === 'closed_at' ? closedAt(t) : t[field])

  // Filter periode (tanggal Created/Resolved/Closed) untuk report
  const applyPeriod = (rows) => {
    const from = dl.from ? new Date(`${dl.from}T00:00:00`).getTime() : null
    const to = dl.to ? new Date(`${dl.to}T23:59:59.999`).getTime() : null
    if (!from && !to) return rows
    return rows.filter((t) => {
      const v = toTime(dateValue(t, dl.dateField))
      if (v === null) return false
      return (!from || v >= from) && (!to || v <= to)
    })
  }

  // Jumlah per pilihan Data sudah termasuk filter periode, agar sama dengan yang diunduh
  const viewRows = useMemo(() => applyPeriod(sortedTickets),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [dl.from, dl.to, dl.dateField, sortedTickets])
  const allRows = useMemo(() => applyPeriod(sortList(allTickets)),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [dl.from, dl.to, dl.dateField, allTickets, activeSort.key, activeSort.dir])
  const reportRows = dl.scope === 'all' ? allRows : viewRows

  const countBy = (rows, fn) => {
    const m = {}
    rows.forEach((t) => {
      const k = fn(t) || '-'
      m[k] = (m[k] || 0) + 1
    })
    return Object.entries(m).sort((a, b) => b[1] - a[1])
  }

  const reportMeta = () => {
    const dateLabel = { created_at: 'Created', resolved_at: 'Resolved', closed_at: 'Closed' }[dl.dateField]
    return [
      ['Generated', formatDate(new Date())],
      ['Data', dl.scope === 'all' ? 'All tickets' : 'Current view (filters & search)'],
      ['Period', dl.from || dl.to ? `${dateLabel}: ${dl.from || '...'} to ${dl.to || '...'}` : 'All dates'],
      ['Total tickets', String(reportRows.length)],
    ]
  }

  const summaryGroups = () => [
    ['Status', countBy(reportRows, (t) => t.status)],
    ['Priority', countBy(reportRows, (t) => t.priority)],
    ['Team', countBy(reportRows, teamText)],
    ['PIC', countBy(reportRows, picText)],
  ]

  const downloadExcel = (cols, fileBase) => {
    const data = reportRows.map((t, i) => {
      const row = { No: i + 1 }
      cols.forEach((c) => {
        row[c.label] = c.exportValue(t) ?? '-'
      })
      return row
    })
    const ws = XLSX.utils.json_to_sheet(data)
    ws['!cols'] = Object.keys(data[0]).map((key) => ({
      wch: Math.min(60, Math.max(key.length, ...data.map((row) => String(row[key] || '').length)) + 2),
    }))
    const wb = XLSX.utils.book_new()
    XLSX.utils.book_append_sheet(wb, ws, 'Tickets')

    if (dl.summary) {
      const aoa = [['Ticket Report'], ...reportMeta()]
      summaryGroups().forEach(([title, entries]) => {
        aoa.push([], [title, 'Tickets'])
        entries.forEach(([k, v]) => aoa.push([k, v]))
      })
      const sum = XLSX.utils.aoa_to_sheet(aoa)
      sum['!cols'] = [{ wch: 36 }, { wch: 40 }]
      XLSX.utils.book_append_sheet(wb, sum, 'Summary')
    }
    XLSX.writeFile(wb, `${fileBase}.xlsx`)
  }

  const downloadPdf = async (cols, fileBase) => {
    // Library PDF dimuat hanya saat dibutuhkan
    const [{ jsPDF }, { default: autoTable }] = await Promise.all([import('jspdf'), import('jspdf-autotable')])
    const doc = new jsPDF({ orientation: 'landscape', unit: 'pt', format: 'a4' })
    const margin = 36
    const pageWidth = doc.internal.pageSize.getWidth()
    const pageHeight = doc.internal.pageSize.getHeight()
    const INK = [31, 41, 55]
    const MUTED = [107, 114, 128]
    const LINE = [229, 231, 235]

    // Header
    doc.setFont('helvetica', 'bold')
    doc.setFontSize(16)
    doc.setTextColor(...INK)
    doc.text('Ticket Report', margin, margin + 8)
    doc.setFont('helvetica', 'normal')
    doc.setFontSize(8.5)
    doc.setTextColor(...MUTED)
    doc.text(reportMeta().map(([k, v]) => `${k}: ${v}`).join('    ·    '), margin, margin + 26)
    doc.setDrawColor(...LINE)
    doc.setLineWidth(0.75)
    doc.line(margin, margin + 38, pageWidth - margin, margin + 38)

    const baseTable = {
      theme: 'plain',
      styles: { font: 'helvetica', fontSize: 7.5, textColor: INK, cellPadding: 5, lineColor: LINE, valign: 'middle' },
      headStyles: { fontStyle: 'bold', textColor: MUTED, fillColor: [243, 244, 246], lineWidth: { bottom: 0.75 } },
      bodyStyles: { lineWidth: { bottom: 0.5 } },
    }

    let y = margin + 54
    if (dl.summary) {
      // Ringkasan: 4 tabel kecil berdampingan, maks 8 baris + "Others"
      const groups = summaryGroups()
      const gap = 20
      const w = (pageWidth - margin * 2 - gap * (groups.length - 1)) / groups.length
      let maxY = y
      groups.forEach(([title, entries], i) => {
        const top = entries.slice(0, 8)
        const rest = entries.slice(8)
        const body = top.map(([k, v]) => [k, v])
        if (rest.length) body.push([`Others (${rest.length})`, rest.reduce((sum, e) => sum + e[1], 0)])
        autoTable(doc, {
          ...baseTable,
          startY: y,
          margin: { left: margin + i * (w + gap) },
          tableWidth: w,
          head: [[title, 'Tickets']],
          body,
          styles: { ...baseTable.styles, overflow: 'ellipsize' },
          columnStyles: { 1: { halign: 'right', cellWidth: 46 } },
          didParseCell: (d) => {
            if (d.section === 'body' && d.column.index === 0) d.cell.text = d.cell.text.map((x) => (x.charAt(0).toUpperCase() + x.slice(1)).replace('_', ' '))
          },
        })
        maxY = Math.max(maxY, doc.lastAutoTable.finalY)
      })
      y = maxY + 24
    }

    // Tabel tiket: lebar kolom tetap, Title mengisi sisa ruang
    const WIDTHS = {
      ticket_id: 96, requester: 84, team: 84, category: 58, priority: 46,
      status: 52, pic: 84, created_at: 58, resolved_at: 58, closed_at: 58,
    }
    const RAW_DATE = { created_at: (t) => t.created_at, resolved_at: (t) => t.resolved_at, closed_at: closedAt }
    const pdfDate = (d) => {
      if (!d) return '-'
      const dt = new Date(d)
      const day = dt.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' })
      const time = dt.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })
      return `${day}\n${time}`
    }
    const cap = (v) => (v ? String(v).replace('_', ' ').replace(/^./, (c) => c.toUpperCase()) : '-')
    const pdfValue = (c, t) => {
      if (RAW_DATE[c.key]) return pdfDate(RAW_DATE[c.key](t))
      if (c.key === 'priority' || c.key === 'status') return cap(t[c.key])
      return String(c.exportValue(t) ?? '-')
    }
    const columnStyles = { 0: { halign: 'right', cellWidth: 24, textColor: MUTED } }
    cols.forEach((c, i) => {
      if (WIDTHS[c.key]) columnStyles[i + 1] = { cellWidth: WIDTHS[c.key] }
    })

    autoTable(doc, {
      ...baseTable,
      startY: y,
      margin: { left: margin, right: margin, top: margin, bottom: 36 },
      head: [['No', ...cols.map((c) => c.label)]],
      body: reportRows.map((t, i) => [i + 1, ...cols.map((c) => pdfValue(c, t))]),
      alternateRowStyles: { fillColor: [249, 250, 251] },
      columnStyles,
      rowPageBreak: 'avoid',
    })

    // Footer di setiap halaman
    const pages = doc.getNumberOfPages()
    for (let i = 1; i <= pages; i++) {
      doc.setPage(i)
      doc.setFont('helvetica', 'normal')
      doc.setFontSize(7.5)
      doc.setTextColor(...MUTED)
      doc.text('E-Ticket CKD OTTO', margin, pageHeight - 18)
      doc.text(`Page ${i} of ${pages}`, pageWidth - margin, pageHeight - 18, { align: 'right' })
    }
    doc.save(`${fileBase}.pdf`)
  }

  const handleDownload = async () => {
    if (reportRows.length === 0) return
    const cols = dl.columns === 'all' ? layout.order.map((k) => COLUMN_MAP[k]) : visibleColumns
    const fileBase = `Tickets_${new Date().toISOString().slice(0, 10)}`
    setDownloading(true)
    try {
      if (dl.format === 'pdf') await downloadPdf(cols, fileBase)
      else downloadExcel(cols, fileBase)
      setShowDownload(false)
    } catch (err) {
      console.error('Download failed:', err)
      toast.error('Failed to create the report')
    } finally {
      setDownloading(false)
    }
  }

  // Pagination computed values
  const pageSize = layout.pageSize
  const totalPages = Math.ceil(sortedTickets.length / pageSize)
  const pagedTickets = sortedTickets.slice((currentPage - 1) * pageSize, currentPage * pageSize)

  const getPageNumbers = () => {
    const pages = []
    const delta = 2
    const left = Math.max(1, currentPage - delta)
    const right = Math.min(totalPages, currentPage + delta)
    for (let i = left; i <= right; i++) pages.push(i)
    if (left > 1) pages.unshift('...')
    if (left > 1) pages.unshift(1)
    if (right < totalPages) pages.push('...')
    if (right < totalPages) pages.push(totalPages)
    // deduplicate
    return [...new Set(pages)]
  }

  const sortLabel = layout.sort
    ? `${COLUMN_MAP[layout.sort.key].label} ${layout.sort.dir === 'asc' ? '↑' : '↓'}`
    : null

  return (
    // Halaman mengisi tinggi area konten; hanya list data yang di-scroll
    <div className="flex-1 min-h-0 flex flex-col">
      <div className="flex justify-between items-center mb-3 shrink-0">
        <h1 className="text-xl font-bold text-gray-900">List Tickets</h1>
        <Link
          to="/tickets/new"
          className="px-3 py-1.5 text-sm bg-blue-600 text-white rounded-md hover:bg-blue-700"
        >
          + New Ticket
        </Link>
      </div>

      {/* Filters */}
      <div className="bg-white rounded-lg shadow px-3 py-2 mb-3 flex flex-wrap items-center gap-2 shrink-0">
        <div className="relative w-64">
          <MagnifyingGlassIcon className="h-4 w-4 text-gray-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={filters.search}
            onChange={(e) => handleFilterChange('search', e.target.value)}
            placeholder="Search ID, title, requester, team, PIC..."
            className="border rounded-md pl-8 pr-7 py-1.5 text-sm w-full"
          />
          {filters.search && (
            <button
              type="button"
              onClick={() => handleFilterChange('search', '')}
              className="absolute right-2 top-1/2 -translate-y-1/2 text-gray-400 hover:text-gray-600"
              title="Clear search"
            >
              <XMarkIcon className="h-4 w-4" />
            </button>
          )}
        </div>
        <select
          value={filters.status}
          onChange={(e) => handleFilterChange('status', e.target.value)}
          className="border rounded-md px-2.5 py-1.5 text-sm"
        >
          <option value="">All Status</option>
          <option value="new">New</option>
          <option value="in_progress">In Progress</option>
          <option value="pending">Pending</option>
          <option value="resolved">Resolved</option>
          <option value="closed">Closed</option>
          <option value="cancelled">Cancelled</option>
        </select>
        <select
          value={filters.priority}
          onChange={(e) => handleFilterChange('priority', e.target.value)}
          className="border rounded-md px-2.5 py-1.5 text-sm"
        >
          <option value="">All Priority</option>
          <option value="low">Low</option>
          <option value="medium">Medium</option>
          <option value="high">High</option>
          <option value="critical">Critical</option>
        </select>
        <select
          value={filters.pic}
          onChange={(e) => handleFilterChange('pic', e.target.value)}
          className="border rounded-md px-2.5 py-1.5 text-sm"
        >
          <option value="">All PIC</option>
          <option value="__none__">Unassigned</option>
          {picOptions.map((p) => (
            <option key={p.value} value={p.value}>
              {p.label}
            </option>
          ))}
        </select>

        <div className="ml-auto flex gap-2">
          {/* Atur kolom */}
          <div className="relative" ref={columnMenuRef}>
            <button
              type="button"
              onClick={() => setShowColumnMenu((v) => !v)}
              className="flex items-center gap-1.5 px-3 py-1.5 text-sm border rounded-md hover:bg-gray-50"
              title="Show / hide and reorder columns"
            >
              <ViewColumnsIcon className="h-4 w-4" />
              Columns
            </button>
            {showColumnMenu && (
              <div className="absolute right-0 mt-2 w-72 bg-white border rounded-lg shadow-lg z-30 p-3">
                <p className="text-xs text-gray-500 mb-2">
                  Check to show, use the arrows to reorder.
                </p>
                <ul className="space-y-1 max-h-80 overflow-y-auto">
                  {layout.order.map((key, idx) => {
                    const col = COLUMN_MAP[key]
                    const visible = !layout.hidden.includes(key)
                    return (
                      <li key={key} className="flex items-center gap-2 text-sm">
                        <label className="flex items-center gap-2 flex-1 cursor-pointer">
                          <input type="checkbox" checked={visible} onChange={() => toggleColumn(key)} />
                          <span className={visible ? '' : 'text-gray-400'}>{col.label}</span>
                        </label>
                        <button
                          type="button"
                          onClick={() => moveColumn(key, -1)}
                          disabled={idx === 0}
                          className="p-1 text-gray-500 hover:text-gray-800 disabled:opacity-30"
                          title="Move left"
                        >
                          <ChevronUpIcon className="h-4 w-4" />
                        </button>
                        <button
                          type="button"
                          onClick={() => moveColumn(key, 1)}
                          disabled={idx === layout.order.length - 1}
                          className="p-1 text-gray-500 hover:text-gray-800 disabled:opacity-30"
                          title="Move right"
                        >
                          <ChevronDownIcon className="h-4 w-4" />
                        </button>
                      </li>
                    )
                  })}
                </ul>
                <button
                  type="button"
                  onClick={resetLayout}
                  className="mt-3 w-full flex items-center justify-center gap-2 py-1.5 text-sm border rounded-lg hover:bg-gray-50"
                >
                  <ArrowPathIcon className="h-4 w-4" />
                  Reset view
                </button>
              </div>
            )}
          </div>

          <button
            type="button"
            onClick={() => setShowDownload(true)}
            disabled={allTickets.length === 0}
            className="flex items-center gap-1.5 px-3 py-1.5 text-sm bg-green-600 text-white rounded-md hover:bg-green-700 disabled:opacity-50 disabled:cursor-not-allowed"
          >
            <ArrowDownTrayIcon className="h-4 w-4" />
            Download
          </button>
        </div>
      </div>

      {sortLabel && (
        <div className="mb-2 flex items-center gap-2 text-sm text-gray-600 shrink-0">
          <span>Sorted by: <b>{sortLabel}</b></span>
          <button
            type="button"
            onClick={() => setSort(null)}
            className="text-gray-400 hover:text-gray-700"
            title="Back to default order (newest first)"
          >
            <XMarkIcon className="h-4 w-4" />
          </button>
        </div>
      )}

      {/* Table */}
      {/* Scroll (vertikal & horizontal) hanya di dalam list data */}
      <div className="flex-1 min-h-0 bg-white rounded-lg shadow overflow-auto">
        {loading ? (
          <div className="flex items-center justify-center h-64">
            <div className="animate-spin rounded-full h-12 w-12 border-b-2 border-blue-600"></div>
          </div>
        ) : sortedTickets.length === 0 ? (
          <div className="text-center py-12 text-gray-500">
            No tickets found
          </div>
        ) : (
          <table
            className="divide-y divide-gray-200 text-sm"
            style={{ tableLayout: 'fixed', width: tableWidth, minWidth: '100%' }}
          >
            <colgroup>
              <col style={{ width: NO_COL_WIDTH }} />
              {visibleColumns.map((c) => (
                <col key={c.key} style={{ width: colWidth(c) }} />
              ))}
            </colgroup>
            <thead>
              <tr>
                <th className="sticky top-0 z-10 bg-gray-50 border-b px-3 py-2 text-left text-xs font-medium text-gray-500 uppercase">#</th>
                {visibleColumns.map((c) => {
                  const active = activeSort.key === c.key
                  return (
                    <th
                      key={c.key}
                      onClick={() => toggleSort(c.key)}
                      className="group sticky top-0 z-10 bg-gray-50 border-b px-3 py-2 text-left text-xs font-medium text-gray-500 uppercase cursor-pointer select-none hover:bg-gray-100"
                      title="Click to sort (ascending / descending)"
                    >
                      <span className="flex items-center gap-1 pr-2">
                        <span className="truncate">{c.label}</span>
                        <span className={active ? 'text-blue-600' : 'text-gray-300 group-hover:text-gray-400'}>
                          {active ? (activeSort.dir === 'asc' ? '▲' : '▼') : '↕'}
                        </span>
                      </span>
                      {/* Handle resize */}
                      <span
                        onMouseDown={(e) => startResize(e, c)}
                        onClick={(e) => e.stopPropagation()}
                        onDoubleClick={(e) => resetWidth(e, c.key)}
                        className="absolute top-0 right-0 h-full w-2 cursor-col-resize border-r-2 border-transparent hover:border-blue-400"
                        title="Drag to resize, double-click to reset width"
                      />
                    </th>
                  )
                })}
              </tr>
            </thead>
            <tbody className="bg-white divide-y divide-gray-200">
              {pagedTickets.map((ticket, index) => (
                <tr key={ticket.id} className="hover:bg-gray-50">
                  <td className="px-3 py-2 text-xs text-gray-500">
                    {(currentPage - 1) * pageSize + index + 1}
                  </td>
                  {visibleColumns.map((c) => (
                    <td key={c.key} className="px-3 py-2 break-words align-middle">
                      {c.render(ticket)}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      {/* Pagination */}
      {!loading && sortedTickets.length > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-3 mt-2 px-1 shrink-0 text-sm">
          <div className="flex items-center gap-3 text-gray-500">
            <span className="tabular-nums">
              <b className="font-medium text-gray-800">
                {(currentPage - 1) * pageSize + 1}–{Math.min(currentPage * pageSize, sortedTickets.length)}
              </b>{' '}
              of {sortedTickets.length}
            </span>
            <span className="h-4 w-px bg-gray-300" />
            <label className="flex items-center gap-1.5">
              Rows
              <select
                value={pageSize}
                onChange={(e) => {
                  updateLayout({ pageSize: Number(e.target.value) })
                  setCurrentPage(1)
                }}
                className="bg-transparent text-gray-800 font-medium focus:outline-none cursor-pointer"
                title="Rows per page"
              >
                {PAGE_SIZE_OPTIONS.map((n) => (
                  <option key={n} value={n}>{n}</option>
                ))}
              </select>
            </label>
          </div>
          <nav className="flex items-center gap-0.5" aria-label="Pagination">
            <button
              onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
              disabled={currentPage === 1}
              className="h-8 w-8 flex items-center justify-center rounded-md text-gray-500 hover:bg-gray-200 disabled:opacity-30 disabled:hover:bg-transparent"
              title="Previous page"
            >
              <ChevronLeftIcon className="h-4 w-4" />
            </button>
            {getPageNumbers().map((page, idx) =>
              page === '...' ? (
                <span key={`ellipsis-${idx}`} className="w-6 text-center text-gray-400">…</span>
              ) : (
                <button
                  key={page}
                  onClick={() => setCurrentPage(page)}
                  aria-current={currentPage === page ? 'page' : undefined}
                  className={`h-8 min-w-8 px-2 rounded-md tabular-nums ${
                    currentPage === page
                      ? 'bg-blue-600 text-white font-medium shadow-sm'
                      : 'text-gray-600 hover:bg-gray-200'
                  }`}
                >
                  {page}
                </button>
              )
            )}
            <button
              onClick={() => setCurrentPage((p) => Math.min(totalPages, p + 1))}
              disabled={currentPage === totalPages}
              className="h-8 w-8 flex items-center justify-center rounded-md text-gray-500 hover:bg-gray-200 disabled:opacity-30 disabled:hover:bg-transparent"
              title="Next page"
            >
              <ChevronRightIcon className="h-4 w-4" />
            </button>
          </nav>
        </div>
      )}

      {/* Popup download report */}
      {showDownload && (
        <div
          className="fixed inset-0 bg-gray-900/40 flex items-center justify-center z-50 p-4"
          onMouseDown={(e) => e.target === e.currentTarget && !downloading && setShowDownload(false)}
        >
          <div className="bg-white rounded-2xl shadow-2xl w-full max-w-md text-sm">
            <div className="flex items-start justify-between px-6 pt-5">
              <div>
                <h3 className="text-base font-semibold text-gray-900">Download report</h3>
                <p className="text-xs text-gray-500 mt-0.5">Export tickets with the current sort order.</p>
              </div>
              <button
                type="button"
                onClick={() => setShowDownload(false)}
                className="p-1 -mr-1 rounded-md text-gray-400 hover:text-gray-700 hover:bg-gray-100"
                title="Close"
              >
                <XMarkIcon className="h-5 w-5" />
              </button>
            </div>

            <div className="px-6 py-5 space-y-5">
              {/* Format */}
              <div className="grid grid-cols-2 gap-3">
                {[
                  { value: 'xlsx', label: 'Excel', hint: '.xlsx spreadsheet', icon: TableCellsIcon, tone: 'text-green-600 bg-green-50' },
                  { value: 'pdf', label: 'PDF', hint: 'Printable document', icon: DocumentTextIcon, tone: 'text-red-600 bg-red-50' },
                ].map((f) => (
                  <button
                    key={f.value}
                    type="button"
                    onClick={() => setDl({ ...dl, format: f.value })}
                    className={`flex items-center gap-3 p-3 rounded-xl border text-left transition ${
                      dl.format === f.value ? 'border-blue-500 ring-1 ring-blue-500' : 'border-gray-200 hover:border-gray-300'
                    }`}
                  >
                    <span className={`h-9 w-9 rounded-lg flex items-center justify-center ${f.tone}`}>
                      <f.icon className="h-5 w-5" />
                    </span>
                    <span>
                      <span className="block font-medium text-gray-900">{f.label}</span>
                      <span className="block text-xs text-gray-500">{f.hint}</span>
                    </span>
                  </button>
                ))}
              </div>

              <div>
                <FieldLabel>Data</FieldLabel>
                <Choice
                  value={dl.scope}
                  onChange={(v) => setDl({ ...dl, scope: v })}
                  options={[
                    { value: 'view', label: `Current view · ${viewRows.length}` },
                    { value: 'all', label: `All tickets · ${allRows.length}` },
                  ]}
                />
                <p className="text-xs text-gray-400 mt-1.5">
                  {filters.status || filters.priority || filters.pic || filters.search.trim()
                    ? 'Current view follows the filters and search on the list.'
                    : 'No filter or search is active on the list, so current view includes all tickets.'}
                </p>
              </div>

              <div>
                <div className="flex items-center justify-between">
                  <FieldLabel>Period</FieldLabel>
                  {(dl.from || dl.to) && (
                    <button
                      type="button"
                      onClick={() => setDl({ ...dl, from: '', to: '' })}
                      className="text-xs text-blue-600 hover:text-blue-800 mb-1.5"
                    >
                      Clear
                    </button>
                  )}
                </div>
                <div className="grid grid-cols-[auto_1fr_1fr] gap-2">
                  <select
                    value={dl.dateField}
                    onChange={(e) => setDl({ ...dl, dateField: e.target.value })}
                    className="border border-gray-200 rounded-lg px-2 py-1.5 text-xs bg-white focus:outline-none focus:ring-1 focus:ring-blue-500"
                  >
                    <option value="created_at">Created</option>
                    <option value="resolved_at">Resolved</option>
                    <option value="closed_at">Closed</option>
                  </select>
                  <input
                    type="date"
                    value={dl.from}
                    max={dl.to || undefined}
                    onChange={(e) => setDl({ ...dl, from: e.target.value })}
                    className="min-w-0 border border-gray-200 rounded-lg px-2 py-1.5 text-xs focus:outline-none focus:ring-1 focus:ring-blue-500"
                    title="From"
                  />
                  <input
                    type="date"
                    value={dl.to}
                    min={dl.from || undefined}
                    onChange={(e) => setDl({ ...dl, to: e.target.value })}
                    className="min-w-0 border border-gray-200 rounded-lg px-2 py-1.5 text-xs focus:outline-none focus:ring-1 focus:ring-blue-500"
                    title="To"
                  />
                </div>
              </div>

              <div>
                <FieldLabel>Columns</FieldLabel>
                <Choice
                  value={dl.columns}
                  onChange={(v) => setDl({ ...dl, columns: v })}
                  options={[
                    { value: 'visible', label: 'Visible columns' },
                    { value: 'all', label: 'All columns' },
                  ]}
                />
              </div>

              {/* Toggle ringkasan */}
              <button
                type="button"
                role="switch"
                aria-checked={dl.summary}
                onClick={() => setDl({ ...dl, summary: !dl.summary })}
                className="w-full flex items-center justify-between"
              >
                <span className="text-left">
                  <span className="block text-sm text-gray-800">Include summary</span>
                  <span className="block text-xs text-gray-500">
                    Totals by status, priority, team and PIC {dl.format === 'pdf' ? 'on the first page' : 'in a separate sheet'}
                  </span>
                </span>
                <span className={`relative h-5 w-9 rounded-full transition shrink-0 ${dl.summary ? 'bg-blue-600' : 'bg-gray-300'}`}>
                  <span className={`absolute top-0.5 h-4 w-4 rounded-full bg-white shadow transition-all ${dl.summary ? 'left-[18px]' : 'left-0.5'}`} />
                </span>
              </button>
            </div>

            <div className="flex items-center justify-between gap-3 px-6 py-4 border-t">
              <span className="text-xs text-gray-500">
                <b className="text-gray-900 font-semibold tabular-nums">{reportRows.length}</b> tickets
              </span>
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => setShowDownload(false)}
                  className="px-4 py-2 text-sm rounded-lg text-gray-700 hover:bg-gray-100"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={handleDownload}
                  disabled={reportRows.length === 0 || downloading}
                  className="flex items-center gap-1.5 px-4 py-2 text-sm bg-blue-600 text-white rounded-lg hover:bg-blue-700 disabled:opacity-50 disabled:cursor-not-allowed"
                >
                  <ArrowDownTrayIcon className="h-4 w-4" />
                  {downloading ? 'Preparing...' : `Download ${dl.format === 'pdf' ? 'PDF' : 'Excel'}`}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
