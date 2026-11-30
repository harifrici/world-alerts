import { NavLink, Outlet } from 'react-router';

const tabs = [
  { to: '/admin/users', label: 'Users' },
  { to: '/admin/alerts', label: 'Alerts' },
  { to: '/admin/notifications', label: 'Notifications' },
];

export default function AdminLayout() {
  return (
    <div className="min-h-screen">
      <header className="border-b border-slate-200 bg-white">
        <div className="mx-auto flex max-w-5xl items-center gap-8 px-6 py-3">
          <span className="font-semibold">World Alerts · Admin</span>
          <nav className="flex gap-1">
            {tabs.map((t) => (
              <NavLink
                key={t.to}
                to={t.to}
                className={({ isActive }) =>
                  `rounded-md px-3 py-1.5 text-sm ${isActive ? 'bg-slate-900 text-white' : 'text-slate-600 hover:bg-slate-100'}`
                }
              >
                {t.label}
              </NavLink>
            ))}
          </nav>
        </div>
      </header>
      <main className="mx-auto max-w-5xl px-6 py-8">
        <Outlet />
      </main>
    </div>
  );
}

export function ComingSoon({ title, task }: { title: string; task: string }) {
  return (
    <div>
      <h1 className="text-xl font-semibold">{title}</h1>
      <p className="mt-2 text-sm text-slate-500">Not built yet ({task}).</p>
    </div>
  );
}
