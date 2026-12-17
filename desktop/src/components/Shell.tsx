import type { ReactNode } from 'react';
import { Button } from './ui';

export type Section = 'pairing' | 'devices' | 'transfers' | 'local' | 'settings';

const ITEMS: { id: Section; label: string }[] = [
  { id: 'pairing', label: 'Pair a phone' },
  { id: 'devices', label: 'Paired devices' },
  { id: 'transfers', label: 'Transfers' },
  { id: 'local', label: 'Local network' },
  { id: 'settings', label: 'Settings' },
];

interface ShellProps {
  section: Section;
  onSection: (s: Section) => void;
  userName: string;
  onSignOut: () => void;
  children: ReactNode;
}

export function Shell({ section, onSection, userName, onSignOut, children }: ShellProps) {
  return (
    <div className="shell">
      <aside className="sidebar">
        <div className="wordmark" aria-label="NEXORA">
          <span className="wordmark-name">NEXORA</span>
          <span className="wordmark-sub">Desktop</span>
        </div>
        <nav aria-label="Main">
          {ITEMS.map((item) => (
            <button
              key={item.id}
              type="button"
              className={`nav-item ${section === item.id ? 'is-active' : ''}`}
              aria-current={section === item.id ? 'page' : undefined}
              onClick={() => onSection(item.id)}
            >
              {item.label}
            </button>
          ))}
        </nav>
        <div className="sidebar-foot">
          <span className="muted small" title={userName}>
            {userName}
          </span>
          <Button onClick={onSignOut}>Sign out</Button>
        </div>
      </aside>
      <main className="content">{children}</main>
    </div>
  );
}
