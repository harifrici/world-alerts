import { NavLink, Outlet } from 'react-router';

const tabs = [
  { to: '/admin/users', label: 'Users' },
  { to: '/admin/alerts', label: 'Alerts' },
  { to: '/admin/notifications', label: 'Notifications' },
];

/**
 * Basic auth has no logout API: the browser keeps sending cached credentials. Best effort: send a request with
 * bogus credentials so the browser replaces its cached ones (works in Chrome/Firefox; Safari may keep them until
 * it quits). The server answers 401, which is expected. Then leave the admin area.
 */
async function logOutAdmin() {
  await new Promise<void>((resolve) => {
    const xhr = new XMLHttpRequest();
    xhr.open('GET', '/api/admin/session', true, 'logout', `logout-${Date.now()}`);
    xhr.onloadend = () => resolve();
    xhr.send();
  });
  window.location.assign('/');
}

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
          <button
            type="button"
            onClick={() => void logOutAdmin()}
            className="ml-auto rounded-md px-3 py-1.5 text-sm text-slate-600 hover:bg-slate-100"
            data-testid="admin-logout"
          >
            Log out as admin
          </button>
        </div>
      </header>
      <main className="mx-auto max-w-5xl px-6 py-8">
        <Outlet />
      </main>
    </div>
  );
}
