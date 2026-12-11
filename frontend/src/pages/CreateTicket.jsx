import { useState, useEffect } from 'react'
import { useNavigate } from 'react-router-dom'
import { ticketsAPI } from '../services/api'
import toast from 'react-hot-toast'
import { XMarkIcon, PaperClipIcon } from '@heroicons/react/24/outline'

const categories = ['Hardware', 'Software', 'Network', 'Access', 'Other']
const priorities = ['low', 'medium', 'high', 'critical']
const MAX_FILES = 5
const MAX_FILE_SIZE = 2 * 1024 * 1024

const inputClass =
  'w-full px-3 py-1.5 text-sm border border-gray-300 rounded-md focus:outline-none focus:ring-1 focus:ring-blue-500 focus:border-blue-500 disabled:bg-gray-50 disabled:text-gray-500'
const labelClass = 'block text-xs font-medium text-gray-600 mb-1'

export default function CreateTicket() {
  const navigate = useNavigate()
  const [loading, setLoading] = useState(false)
  const [teams, setTeams] = useState([])
  const [myTeamId, setMyTeamId] = useState(null) // null = belum selesai fetch
  const [teamSource, setTeamSource] = useState('') // oracle | last_ticket | profile
  const [form, setForm] = useState({
    title: '',
    description: '',
    department: '',
    category: '',
    priority: 'medium',
  })
  const [files, setFiles] = useState([])

  useEffect(() => {
    // Fetch paralel: teams list & my team dari Oracle
    Promise.all([
      ticketsAPI.getTeams().catch(() => ({ data: [] })),
      ticketsAPI.getMyTeam().catch(() => ({ data: { team_id: '', team_desc: '', source: '' } })),
    ]).then(([teamsRes, myTeamRes]) => {
      const teamList = teamsRes.data || []
      const tid = myTeamRes.data?.team_id || ''
      setTeams(teamList)
      setMyTeamId(tid)
      setTeamSource(myTeamRes.data?.source || '')
      // Set department hanya setelah kedua data tersedia
      if (tid) {
        setForm((prev) => ({ ...prev, department: tid }))
      }
    })
  }, [])

  const handleChange = (e) => {
    setForm({ ...form, [e.target.name]: e.target.value })
  }

  const handleFileChange = (e) => {
    const newFiles = Array.from(e.target.files)
    e.target.value = '' // allow picking the same file again
    if (files.length + newFiles.length > MAX_FILES) {
      toast.error(`Maximum ${MAX_FILES} files allowed`)
      return
    }
    const tooBig = newFiles.find((f) => f.size > MAX_FILE_SIZE)
    if (tooBig) {
      toast.error(`${tooBig.name}: maximum size is 2MB`)
      return
    }
    setFiles([...files, ...newFiles])
  }

  const removeFile = (index) => {
    setFiles(files.filter((_, i) => i !== index))
  }

  const handleSubmit = async (e) => {
    e.preventDefault()
    setLoading(true)

    try {
      await ticketsAPI.create({ ...form, files })
      toast.success('Ticket created successfully!')
      navigate('/tickets')
    } catch (error) {
      toast.error(error.response?.data?.detail || 'Failed to create ticket')
    } finally {
      setLoading(false)
    }
  }

  return (
    <div className="max-w-2xl mx-auto w-full">
      <h1 className="text-xl font-bold text-gray-900 mb-3">Create New Ticket</h1>

      <form onSubmit={handleSubmit} className="bg-white rounded-lg shadow p-5 space-y-4">
        <div>
          <label className={labelClass}>
            Title <span className="text-red-500">*</span>
          </label>
          <input
            type="text"
            name="title"
            value={form.title}
            onChange={handleChange}
            className={inputClass}
            placeholder="Brief summary of the issue"
            required
          />
        </div>

        <div>
          <label className={labelClass}>
            Description <span className="text-red-500">*</span>
          </label>
          <textarea
            name="description"
            value={form.description}
            onChange={handleChange}
            rows={4}
            className={inputClass}
            placeholder="Describe the issue in detail..."
            required
          />
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label className={labelClass}>Team</label>
            <select
              key={`team-${form.department}`}
              name="department"
              value={form.department}
              onChange={handleChange}
              className={inputClass}
              required
              disabled={!!myTeamId && teamSource === 'oracle'}
            >
              <option value="">Select team</option>
              {teams.map((team) => (
                <option key={team.team_id} value={team.team_id}>
                  {team.team_desc}
                </option>
              ))}
            </select>
            {teamSource && teamSource !== 'oracle' && form.department === myTeamId && (
              <p className="text-xs text-gray-400 mt-1">
                {teamSource === 'last_ticket' ? 'Filled from your last ticket' : 'Filled from your employee profile'} – you can change it
              </p>
            )}
          </div>

          <div>
            <label className={labelClass}>
              Category <span className="text-red-500">*</span>
            </label>
            <select
              name="category"
              value={form.category}
              onChange={handleChange}
              className={inputClass}
              required
            >
              <option value="">Select category</option>
              {categories.map((cat) => (
                <option key={cat} value={cat}>
                  {cat}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div>
          <span className={labelClass}>Priority</span>
          <div className="inline-flex rounded-md border border-gray-300 overflow-hidden" role="radiogroup">
            {priorities.map((p) => (
              <button
                key={p}
                type="button"
                role="radio"
                aria-checked={form.priority === p}
                onClick={() => setForm({ ...form, priority: p })}
                className={`px-3 py-1 text-xs capitalize border-l border-gray-300 first:border-l-0 ${
                  form.priority === p ? 'bg-blue-600 text-white' : 'text-gray-600 hover:bg-gray-50'
                }`}
              >
                {p}
              </button>
            ))}
          </div>
        </div>

        <div>
          <span className={labelClass}>Attachments</span>
          <div className="flex items-center gap-3">
            <label
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs border border-gray-300 rounded-md text-gray-700 ${
                files.length >= MAX_FILES ? 'opacity-50 cursor-not-allowed' : 'cursor-pointer hover:bg-gray-50'
              }`}
            >
              <PaperClipIcon className="h-4 w-4" />
              Add files
              <input
                type="file"
                multiple
                onChange={handleFileChange}
                disabled={files.length >= MAX_FILES}
                className="hidden"
                accept=".jpg,.jpeg,.png,.pdf,.doc,.docx,.xls,.xlsx"
              />
            </label>
            <span className="text-xs text-gray-400">
              Max {MAX_FILES} files, 2MB each (jpg, png, pdf, doc, xls)
            </span>
          </div>
          {files.length > 0 && (
            <ul className="mt-2 divide-y border rounded-md">
              {files.map((file, index) => (
                <li key={`${file.name}-${index}`} className="flex items-center gap-2 px-3 py-1.5 text-sm">
                  <PaperClipIcon className="h-4 w-4 text-gray-400 shrink-0" />
                  <span className="truncate flex-1">{file.name}</span>
                  <span className="text-xs text-gray-400 shrink-0">{(file.size / 1024).toFixed(1)} KB</span>
                  <button
                    type="button"
                    onClick={() => removeFile(index)}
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

        <div className="flex justify-end gap-2 pt-3 border-t">
          <button
            type="button"
            onClick={() => navigate('/tickets')}
            className="px-4 py-1.5 text-sm border border-gray-300 text-gray-700 rounded-md hover:bg-gray-50"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={loading}
            className="px-4 py-1.5 text-sm bg-blue-600 text-white rounded-md hover:bg-blue-700 disabled:opacity-50"
          >
            {loading ? 'Creating...' : 'Create Ticket'}
          </button>
        </div>
      </form>
    </div>
  )
}
