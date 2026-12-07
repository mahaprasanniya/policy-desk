import React, { useState } from 'react';
import { api, setAuthToken } from './api';
import { LoginView } from './components/LoginView';
import { PolicyAssistantView } from './components/PolicyAssistantView';
import { DocumentsView } from './components/DocumentsView';
import { TicketsView } from './components/TicketsView';
import { FeedbackView } from './components/FeedbackView';
import { AdminDashboardView } from './components/AdminDashboardView';
import type { AuthUser } from './types';

type NavTab = 'assistant' | 'tickets' | 'documents' | 'feedback' | 'admin';

export default function App() {
  const [user, setUser] = useState<AuthUser | null>(null);
  const [activeTab, setActiveTab] = useState<NavTab>('assistant');
  const [selectedDocId, setSelectedDocId] = useState<string | null>(null);

  function handleAuthenticated(token: string, authUser: AuthUser) {
    setAuthToken(token);
    setUser(authUser);
    setActiveTab('assistant');
  }

  async function handleLogout() {
    try {
      await api.logout();
    } catch {
      // Ignore network errors on logout and clear in-memory session
    } finally {
      setAuthToken(null);
      setUser(null);
    }
  }

  if (!user) {
    return <LoginView onAuthenticated={handleAuthenticated} />;
  }

  const tabs: Array<{ id: NavTab; label: string; adminOnly?: boolean }> = [
    { id: 'assistant', label: 'Ask' },
    { id: 'tickets', label: 'Helpdesk' },
    { id: 'documents', label: 'Policies' },
    { id: 'feedback', label: 'Feedback' },
    { id: 'admin', label: 'Admin', adminOnly: true },
  ];

  const visibleTabs = tabs.filter((t) => !t.adminOnly || user.role === 'admin');

  return (
    <div className="min-h-screen bg-[#f4f6f8] flex flex-col">
      {/* Deep Teal Top Bar matching PolicyDesk screenshot */}
      <header className="h-14 bg-[#0F4C68] text-white px-4 sm:px-6 flex items-center justify-between gap-4 shrink-0">
        <span className="text-lg font-bold tracking-tight whitespace-nowrap shrink-0">
          PolicyDesk
        </span>

        <div className="flex items-center gap-4 text-xs sm:text-sm min-w-0">
          <span className="text-slate-100 truncate">
            {user.email} ({user.role})
          </span>
          <button
            type="button"
            onClick={handleLogout}
            className="text-white hover:underline whitespace-nowrap shrink-0 cursor-pointer"
          >
            Sign out
          </button>
        </div>
      </header>

      {/* Main Content Container */}
      <div className="flex-1 w-full max-w-4xl mx-auto px-4 sm:px-6 py-5">
        {/* Clean Tab Bar matching screenshot */}
        <nav className="flex flex-wrap items-center gap-2 mb-5" aria-label="Workspace sections">
          {visibleTabs.map((tab) => {
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => {
                  setActiveTab(tab.id);
                  if (tab.id !== 'documents') setSelectedDocId(null);
                }}
                className={`min-h-[38px] px-4 py-1.5 rounded text-sm font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  active
                    ? 'bg-[#0F4C68] text-white border border-[#0F4C68]'
                    : 'bg-white text-[#0F4C68] border border-slate-300 hover:bg-slate-50'
                }`}
              >
                {tab.label}
              </button>
            );
          })}
        </nav>

        <main>
          {activeTab === 'assistant' && (
            <PolicyAssistantView
              user={user}
              onOpenDocument={(docId) => {
                setSelectedDocId(docId);
                setActiveTab('documents');
              }}
              onTicketCreated={() => setActiveTab('tickets')}
            />
          )}
          {activeTab === 'documents' && (
            <DocumentsView user={user} initialDocId={selectedDocId} />
          )}
          {activeTab === 'tickets' && <TicketsView user={user} />}
          {activeTab === 'feedback' && <FeedbackView user={user} />}
          {activeTab === 'admin' && user.role === 'admin' && <AdminDashboardView />}
        </main>
      </div>

      <footer className="py-5 text-center text-xs text-slate-500">
        Demonstration product with fictional company data.
      </footer>
    </div>
  );
}
