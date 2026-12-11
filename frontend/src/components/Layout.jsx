import { Outlet, Link, useLocation } from 'react-router-dom'
import { useAuth } from '../context/AuthContext'
import {
  HomeIcon,
  TicketIcon,
  PlusCircleIcon,
  ArrowRightOnRectangleIcon,
} from '@heroicons/react/24/outline'

const navigation = [
  { name: 'Dashboard', href: '/dashboard', icon: HomeIcon },
  { name: 'List Tickets', href: '/tickets', icon: TicketIcon },
  { name: 'New Ticket', href: '/tickets/new', icon: PlusCircleIcon },
]

export default function Layout() {
  const { user, logout } = useAuth()
  const location = useLocation()

  return (
    // Tinggi tetap = layar; yang di-scroll hanya area konten (dan list data di halaman Tickets)
    <div className="h-screen flex overflow-hidden">
      {/* Sidebar */}
      <div className="w-64 shrink-0 bg-gray-900 text-white overflow-y-auto">
        <div className="p-4 flex items-center gap-3">
          <img src="/logo-sidebar.png" alt="CKD Otto" className="h-10 w-auto" />
          <h1 className="text-xl font-bold">E-Ticket</h1>
        </div>
        <nav className="mt-4">
          {navigation.map((item) => {
            const isActive = location.pathname === item.href
            return (
              <Link
                key={item.name}
                to={item.href}
                className={`flex items-center px-4 py-3 text-sm ${
                  isActive
                    ? 'bg-gray-800 border-l-4 border-blue-500'
                    : 'hover:bg-gray-800'
                }`}
              >
                <item.icon className="h-5 w-5 mr-3" />
                {item.name}
              </Link>
            )
          })}
        </nav>
      </div>

      {/* Main content */}
      {/* min-w-0: konten lebar (tabel) di-scroll di dalam, tidak mendorong sidebar */}
      <div className="flex-1 min-w-0 min-h-0 flex flex-col">
        {/* Top bar */}
        <header className="bg-white shadow h-14 shrink-0 flex items-center justify-between px-6">
          <img src="/logo-header-full.png" alt="CKD Otto" className="h-8 w-auto" />
          {/* User info di kanan */}
          <div className="flex items-center gap-4">
            {/* Nama & akun dari token SSO (Keycloak), NIK & role dari data E-Ticket */}
            <div className="text-right leading-tight" title={`SSO login: ${user?.username || '-'}`}>
              <div className="text-sm font-medium text-gray-800">
                {user?.name || user?.username || '-'}
                {user?.role && <span className="font-normal text-gray-500"> ({user.role})</span>}
              </div>
              <div className="text-xs text-gray-500">
                {user?.email || user?.username}
                {user?.employeeNumber && ` · ${user.employeeNumber}`}
              </div>
            </div>
            <button
              onClick={logout}
              className="flex items-center text-sm text-gray-600 hover:text-gray-900"
            >
              <ArrowRightOnRectangleIcon className="h-5 w-5 mr-1" />
              Logout
            </button>
          </div>
        </header>

        {/* Page content */}
        <main className="flex-1 min-h-0 p-5 overflow-auto flex flex-col">
          <Outlet />
        </main>
      </div>
    </div>
  )
}
