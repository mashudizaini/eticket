import { useState, useEffect } from 'react'
import { useNavigate } from 'react-router-dom'
import { dashboardAPI } from '../services/api'
import {
  PieChart, Pie, Cell, ResponsiveContainer, BarChart, Bar, XAxis, YAxis, Tooltip, CartesianGrid,
} from 'recharts'

// Palet kategorikal (urutan tetap, warna mengikuti entitas, bukan peringkat)
const SERIES = ['#257de0', '#f47230', '#00b894', '#f2a600', '#ee7fac', '#008a17', '#6a4ce2', '#ec4647']
const OTHER_COLOR = '#9ca3af'
const MAX_SLICES = 7 // sisanya digabung menjadi "Lainnya" untuk pie/donut

const PRIORITY_ORDER = ['low', 'medium', 'high', 'critical']

const CHART_TYPES = [
  { key: 'bar', label: 'Bar' },
  { key: 'hbar', label: 'Bar ↔' },
  { key: 'pie', label: 'Pie' },
  { key: 'donut', label: 'Donut' },
  { key: 'table', label: 'Table' },
]

const CHART_PREF_KEY = 'eticket_dashboard_charts_v1'

function loadChartPrefs() {
  try {
    return JSON.parse(localStorage.getItem(CHART_PREF_KEY)) || {}
  } catch {
    return {}
  }
}

function ChartTooltip({ active, payload, total }) {
  if (!active || !payload?.length) return null
  const { name, value } = payload[0].payload
  const pct = total ? Math.round((value / total) * 100) : 0
  return (
    <div className="bg-white border rounded-md shadow-sm px-2.5 py-1.5 text-xs">
      <div className="font-medium text-gray-800">{name}</div>
      <div className="text-gray-600">{value} tickets · {pct}%</div>
    </div>
  )
}

function ChartCard({ title, data, type, onTypeChange, colorOf, onSelect }) {
  const total = data.reduce((s, d) => s + d.value, 0)

  // Pie/donut: batasi jumlah irisan, sisanya "Lainnya"
  const sliceData = (() => {
    if (data.length <= MAX_SLICES + 1) return data
    const sorted = [...data].sort((a, b) => b.value - a.value)
    const top = sorted.slice(0, MAX_SLICES)
    const rest = sorted.slice(MAX_SLICES).reduce((s, d) => s + d.value, 0)
    return [...top, { name: 'Others', value: rest, other: true }]
  })()
  // Tanpa colorOf: bar satu warna; pie/donut diberi warna urut alfabet dari irisan yang tampil (maks 8)
  const pieNames = sliceData.filter((d) => !d.other).map((d) => d.name).sort()
  const sliceColor = (d) =>
    d.other ? OTHER_COLOR : colorOf ? colorOf(d.name) : SERIES[pieNames.indexOf(d.name) % SERIES.length]
  const barColor = (name) => (colorOf ? colorOf(name) : SERIES[0])

  const tooltip = <Tooltip content={<ChartTooltip total={total} />} cursor={{ fill: '#f3f4f6' }} />

  const renderChart = () => {
    if (data.length === 0) {
      return <p className="text-gray-400 text-sm text-center py-16">No data available</p>
    }
    if (type === 'table') {
      return (
        <div className="max-h-64 overflow-auto">
          <table className="w-full text-sm">
            <thead className="sticky top-0 bg-white">
              <tr className="text-xs text-gray-500 border-b">
                <th className="text-left font-medium py-1.5">Name</th>
                <th className="text-right font-medium py-1.5">Tickets</th>
                <th className="text-right font-medium py-1.5">%</th>
              </tr>
            </thead>
            <tbody>
              {data.map((d) => (
                <tr
                  key={d.name}
                  className={`border-b last:border-0 ${onSelect ? 'cursor-pointer hover:bg-gray-50' : ''}`}
                  onClick={() => onSelect?.(d.name)}
                >
                  <td className="py-1.5 text-gray-800">{d.name}</td>
                  <td className="py-1.5 text-right tabular-nums">{d.value}</td>
                  <td className="py-1.5 text-right tabular-nums text-gray-500">
                    {total ? Math.round((d.value / total) * 100) : 0}%
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )
    }
    if (type === 'pie' || type === 'donut') {
      return (
        <div className="flex items-center gap-4 h-64">
          <div className="flex-1 h-full min-w-0">
            <ResponsiveContainer width="100%" height="100%">
              <PieChart>
                <Pie
                  data={sliceData}
                  dataKey="value"
                  nameKey="name"
                  innerRadius={type === 'donut' ? '55%' : 0}
                  outerRadius="85%"
                  stroke="#ffffff"
                  strokeWidth={2}
                  isAnimationActive={false}
                >
                  {sliceData.map((d) => (
                    <Cell key={d.name} fill={sliceColor(d)} />
                  ))}
                </Pie>
                {tooltip}
              </PieChart>
            </ResponsiveContainer>
          </div>
          {/* Legenda dengan angka: identitas tidak bergantung pada warna saja */}
          <ul className="w-40 shrink-0 space-y-1 text-xs max-h-64 overflow-auto">
            {sliceData.map((d) => (
              <li key={d.name} className="flex items-center gap-2">
                <span className="h-2.5 w-2.5 rounded-sm shrink-0" style={{ background: sliceColor(d) }} />
                <span className="truncate text-gray-700 flex-1" title={d.name}>{d.name}</span>
                <span className="tabular-nums text-gray-900">{d.value}</span>
              </li>
            ))}
          </ul>
        </div>
      )
    }
    const horizontal = type === 'hbar'
    // Bar vertikal: label miring; jika kategori banyak, grafik melebar dan bisa di-scroll ke samping
    const manyLabels = !horizontal && data.length > 6
    const height = horizontal ? Math.max(256, data.length * 28 + 30) : manyLabels ? 300 : 256
    const minWidth = horizontal ? undefined : Math.max(data.length * 34, 0)
    return (
      <div className={horizontal ? 'max-h-64 overflow-y-auto' : 'overflow-x-auto'}>
        <div style={{ height, minWidth }}>
          <ResponsiveContainer width="100%" height="100%">
            <BarChart
              data={data}
              layout={horizontal ? 'vertical' : 'horizontal'}
              margin={{ top: 8, right: 16, left: 0, bottom: 0 }}
              barCategoryGap="25%"
            >
              <CartesianGrid stroke="#f0f0f0" vertical={horizontal} horizontal={!horizontal} />
              {horizontal ? (
                <>
                  <XAxis type="number" allowDecimals={false} tick={{ fontSize: 11, fill: '#6b7280' }} axisLine={false} tickLine={false} />
                  <YAxis type="category" dataKey="name" width={130} tick={{ fontSize: 11, fill: '#374151' }} axisLine={false} tickLine={false} interval={0} />
                </>
              ) : (
                <>
                  <XAxis
                    dataKey="name"
                    interval={0}
                    tickLine={false}
                    axisLine={{ stroke: '#d1d5db' }}
                    height={manyLabels ? 80 : 30}
                    tick={{ fontSize: 10, fill: '#374151' }}
                    angle={manyLabels ? -40 : 0}
                    textAnchor={manyLabels ? 'end' : 'middle'}
                    tickFormatter={(v) => (manyLabels && v.length > 14 ? `${v.slice(0, 13)}…` : v)}
                  />
                  <YAxis allowDecimals={false} tick={{ fontSize: 11, fill: '#6b7280' }} axisLine={false} tickLine={false} width={32} />
                </>
              )}
              {tooltip}
              <Bar
                dataKey="value"
                radius={horizontal ? [0, 4, 4, 0] : [4, 4, 0, 0]}
                maxBarSize={36}
                isAnimationActive={false}
                onClick={onSelect ? (d) => onSelect(d.name) : undefined}
                className={onSelect ? 'cursor-pointer' : ''}
              >
                {data.map((d) => (
                  <Cell key={d.name} fill={barColor(d.name)} />
                ))}
              </Bar>
            </BarChart>
          </ResponsiveContainer>
        </div>
      </div>
    )
  }

  return (
    <div className="bg-white rounded-lg shadow p-4">
      <div className="flex items-center justify-between mb-3 gap-2">
        <h3 className="text-sm font-semibold text-gray-800">
          {title} <span className="font-normal text-gray-400">· {total}</span>
        </h3>
        <div className="flex rounded-md border overflow-hidden text-xs" role="group" aria-label="Chart type">
          {CHART_TYPES.map((t) => (
            <button
              key={t.key}
              type="button"
              onClick={() => onTypeChange(t.key)}
              className={`px-2 py-1 border-l first:border-l-0 ${
                type === t.key ? 'bg-blue-600 text-white' : 'text-gray-600 hover:bg-gray-50'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>
      </div>
      {renderChart()}
    </div>
  )
}

export default function Dashboard() {
  const navigate = useNavigate()
  const [stats, setStats] = useState(null)
  const [loading, setLoading] = useState(true)
  const [chartPrefs, setChartPrefs] = useState(loadChartPrefs)

  useEffect(() => {
    fetchStats()
  }, [])

  const fetchStats = async () => {
    try {
      const response = await dashboardAPI.getStats()
      setStats(response.data)
    } catch (error) {
      console.error('Failed to fetch stats:', error)
    } finally {
      setLoading(false)
    }
  }

  const setChartType = (chart, type) => {
    const next = { ...chartPrefs, [chart]: type }
    setChartPrefs(next)
    localStorage.setItem(CHART_PREF_KEY, JSON.stringify(next))
  }

  if (loading) {
    return (
      <div className="flex items-center justify-center h-64">
        <div className="animate-spin rounded-full h-10 w-10 border-b-2 border-blue-600"></div>
      </div>
    )
  }

  const statCards = [
    { name: 'Total', value: stats?.total_tickets || 0, dot: 'bg-blue-500', filter: 'all' },
    { name: 'Open', value: stats?.open_tickets || 0, dot: 'bg-yellow-500', filter: 'open' },
    { name: 'In Progress', value: stats?.in_progress_tickets || 0, dot: 'bg-purple-500', filter: 'progress' },
    { name: 'Resolved', value: stats?.resolved_tickets || 0, dot: 'bg-teal-500', filter: 'resolved' },
    { name: 'Closed', value: stats?.closed_tickets || 0, dot: 'bg-green-500', filter: 'closed' },
    { name: 'Cancelled', value: stats?.cancelled_tickets || 0, dot: 'bg-red-500', filter: 'cancelled' },
  ]

  const monthCards = [
    { name: 'New', value: stats?.new_this_month || 0 },
    { name: 'Resolved', value: stats?.resolved_this_month || 0 },
    { name: 'Closed', value: stats?.closed_this_month || 0 },
  ]

  const priorityData = stats?.tickets_by_priority
    ? Object.entries(stats.tickets_by_priority)
        .map(([name, value]) => ({ name, value }))
        .sort((a, b) => {
          const ia = PRIORITY_ORDER.indexOf(a.name)
          const ib = PRIORITY_ORDER.indexOf(b.name)
          return (ia < 0 ? 99 : ia) - (ib < 0 ? 99 : ib)
        })
    : []

  const teamData = stats?.tickets_by_department
    ? Object.entries(stats.tickets_by_department)
        .map(([name, value]) => ({ name, value }))
        .sort((a, b) => b.value - a.value)
    : []

  // Warna tetap per entitas: prioritas mengikuti urutan baku,
  // team mengikuti urutan alfabet (tidak berubah saat jumlah tiket berubah)
  const priorityColor = (name) => {
    const i = PRIORITY_ORDER.indexOf(name)
    return i >= 0 ? SERIES[i] : OTHER_COLOR
  }
  const teamType = chartPrefs.team || 'hbar'

  return (
    <div>
      <h1 className="text-xl font-bold text-gray-900 mb-3">Dashboard</h1>

      {/* Ringkasan status */}
      <div className="grid grid-cols-3 lg:grid-cols-6 gap-3 mb-3">
        {statCards.map((card) => (
          <button
            key={card.name}
            type="button"
            onClick={() => navigate(`/tickets?filter=${card.filter}`)}
            className="bg-white rounded-lg shadow px-3 py-2.5 text-left hover:ring-1 hover:ring-blue-300 transition"
          >
            <div className="flex items-center gap-1.5 text-xs text-gray-500">
              <span className={`h-2 w-2 rounded-full ${card.dot}`} />
              {card.name}
            </div>
            <div className="text-xl font-semibold text-gray-900 tabular-nums mt-0.5">{card.value}</div>
          </button>
        ))}
      </div>

      {/* Bulan ini */}
      <div className="bg-white rounded-lg shadow px-4 py-2 mb-3 flex flex-wrap items-center gap-x-6 gap-y-1 text-sm">
        <span className="text-xs font-medium text-gray-500 uppercase">This month</span>
        {monthCards.map((m) => (
          <span key={m.name} className="text-gray-600">
            {m.name}: <b className="text-gray-900 tabular-nums">{m.value}</b>
          </span>
        ))}
      </div>

      {/* Grafik */}
      <div className="grid grid-cols-1 xl:grid-cols-2 gap-3">
        <ChartCard
          title="Tickets by Priority"
          data={priorityData}
          type={chartPrefs.priority || 'donut'}
          onTypeChange={(t) => setChartType('priority', t)}
          colorOf={priorityColor}
        />
        <ChartCard
          title="Tickets by Team"
          data={teamData}
          type={teamType}
          onTypeChange={(t) => setChartType('team', t)}
        />
      </div>
    </div>
  )
}
