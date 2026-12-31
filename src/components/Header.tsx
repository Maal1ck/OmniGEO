/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState, useRef, useEffect } from 'react';
import { 
  Play, 
  Search, 
  ChevronDown,
  Sun,
  Moon,
  Globe,
  Check,
  Undo2
} from 'lucide-react';
import { Logo } from './Logo';
import { BatchSettings } from '../types/gis';
import { useI18n } from '../core/i18n';
import { useTheme } from '../core/theme';

export type NavTab = 'craft' | 'workspace' | 'explore' | 'dashboard' | 'map' | 'monitor' | 'scripts' | 'showcase';

interface HeaderProps {
  activeTab: NavTab;
  setActiveTab: (tab: NavTab) => void;
  datasetCount: number;
  readyCount: number;
  runningJobCount: number;
  settings: BatchSettings;
  onOpenCommandPalette: () => void;
  onStartBatch: () => void;
  canUndo?: boolean;
  undoLabel?: string | null;
  undoCount?: number;
  onUndo?: () => void;
}

export const Header: React.FC<HeaderProps> = ({
  activeTab,
  setActiveTab,
  datasetCount,
  readyCount,
  runningJobCount,
  settings,
  onOpenCommandPalette,
  onStartBatch,
  canUndo = false,
  undoLabel = null,
  undoCount = 0,
  onUndo,
}) => {
  const { lang, setLang, t } = useI18n();
  const { theme, toggleTheme } = useTheme();
  const [isLangOpen, setIsLangOpen] = useState(false);
  const langMenuRef = useRef<HTMLDivElement>(null);

  // Close dropdowns on click outside
  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      if (langMenuRef.current && !langMenuRef.current.contains(e.target as Node)) {
        setIsLangOpen(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);
  const sh = t.shell;
  const SECTIONS: Record<NavTab, { step?: string; title: string; hint: string }> = {
    craft: { step: '01', title: t.header.workspaceTab, hint: sh.hintWorkspace },
    workspace: { step: '01', title: t.header.workspaceTab, hint: sh.hintWorkspace },
    explore: { step: '02', title: t.header.exploreTab, hint: sh.hintExplore },
    dashboard: { step: '03', title: t.header.dashboardTab, hint: sh.hintDashboard },
    map: { step: '04', title: t.header.mapTab, hint: sh.hintMap },
    monitor: { step: '05', title: t.header.monitorTab, hint: sh.hintMonitor },
    scripts: { title: t.header.scriptsTab, hint: sh.hintScripts },
    showcase: { title: t.header.showcaseTab, hint: sh.hintShowcase },
  };
  const section = SECTIONS[activeTab];

  return (
    <header className={`h-[60px] shrink-0 border-b select-none z-[100] sticky top-0 flex items-center justify-between gap-2 px-3 sm:gap-4 sm:px-6 transition-colors ${
      theme === 'light'
        ? 'bg-white border-[#ededed] text-[#171717]'
        : 'bg-[#1c1c1c] border-[#2e2e2e] text-white'
    }`}>
      {/* Left: current section (brand + navigation live in the side rail) */}
      <div className="flex min-w-0 items-center gap-2 sm:gap-4">
        <button type="button" className="md:hidden shrink-0" onClick={() => setActiveTab('workspace')} title="OmniGeo by Maodo">
          <Logo size={30} />
        </button>
        <div className="min-w-0 flex items-baseline gap-2 sm:gap-3">
          {section.step && (
            <span className="font-mono text-[11px] font-medium tracking-[0.08em] text-[#707070] dark:text-[#9a9a9a]">{section.step}</span>
          )}
          <h1 className="truncate font-display text-[18px] font-medium tracking-[-0.025em] text-[var(--og-fg)]">{section.title}</h1>
          <span className="hidden 2xl:inline truncate text-[13px] text-[var(--og-fg-3)]">{section.hint}</span>
        </div>
      </div>

      {/* Right: Streamlined Clean Controls & Primary CTA */}
      <div className="flex shrink-0 items-center gap-1.5">
        {onUndo && (
          <button
            type="button"
            onClick={onUndo}
            disabled={!canUndo}
            title={
              canUndo && undoLabel
                ? (lang === 'fr' ? `Annuler : ${undoLabel} (Ctrl+Z)` : lang === 'ar' ? `تراجع: ${undoLabel} (Ctrl+Z)` : `Undo: ${undoLabel} (Ctrl+Z)`)
                : (lang === 'fr' ? 'Rien à annuler (Ctrl+Z)' : lang === 'ar' ? 'لا يوجد إجراء للتراجع (Ctrl+Z)' : 'Nothing to undo (Ctrl+Z)')
            }
            aria-label={
              canUndo && undoLabel
                ? (lang === 'fr' ? `Annuler : ${undoLabel}` : `Undo: ${undoLabel}`)
                : (lang === 'fr' ? 'Annuler' : 'Undo')
            }
            className={`flex h-9 items-center gap-1.5 rounded-[6px] border px-3 text-[13px] font-medium transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#3ecf8e] disabled:opacity-40 disabled:cursor-not-allowed ${
              canUndo
                ? theme === 'light'
                  ? 'border-[#c7c7c7] bg-white text-[#171717] hover:bg-[#fafafa]'
                  : 'border-[#404040] bg-[#202020] text-white hover:bg-[#2a2a2a]'
                : theme === 'light'
                  ? 'border-[#ededed] bg-white text-[#9a9a9a]'
                  : 'border-[#2e2e2e] bg-[#1c1c1c] text-[#707070]'
            }`}
          >
            <Undo2 className="h-3.5 w-3.5 shrink-0" />
            <span className="hidden sm:inline font-medium">
              {lang === 'fr' ? 'Annuler' : lang === 'ar' ? 'تراجع' : 'Undo'}
            </span>
            {canUndo && undoCount > 0 && (
              <span className={`hidden md:inline rounded-[4px] px-1.5 py-0.5 font-mono text-[10px] leading-none ${
                theme === 'light' ? 'bg-[#fafafa] text-[#707070] border border-[#ededed]' : 'bg-[#2a2a2a] text-[#d4d4d4]'
              }`}>
                {undoCount}
              </span>
            )}
          </button>
        )}
        {/* Theme-Matched Custom Language Dropdown */}
        <div className="relative" ref={langMenuRef}>
          <button
            type="button"
            onClick={() => setIsLangOpen(!isLangOpen)}
            aria-expanded={isLangOpen}
            aria-label={lang === 'fr' ? 'Changer de langue' : lang === 'ar' ? 'تغيير اللغة' : 'Change language'}
            className={`flex h-9 items-center gap-1.5 rounded-[6px] border px-2.5 text-xs font-medium transition-colors ${
              isLangOpen
                ? theme === 'light'
                  ? 'border-[#3ecf8e] bg-[#eefbf5] text-[#171717] ring-2 ring-[#3ecf8e]/20'
                  : 'border-[#3ecf8e] bg-[#3ecf8e]/12 text-white ring-2 ring-[#3ecf8e]/20'
                : theme === 'light'
                  ? 'border-[#dfdfdf] bg-white text-[#171717] hover:border-[#c7c7c7] hover:bg-[#fafafa]'
                  : 'border-[#363636] bg-[#1c1c1c] text-[#d4d4d4] hover:border-[#4d4d4d] hover:text-white'
            }`}
          >
            <Globe className={`h-3.5 w-3.5 shrink-0 ${isLangOpen ? 'text-[#24b47e]' : (theme === 'light' ? 'text-[#707070]' : 'text-[#9a9a9a]')}`} />
            <span className="font-semibold">{lang === 'en' ? 'EN' : lang === 'fr' ? 'FR' : 'عربي'}</span>
            <ChevronDown className={`h-3 w-3 transition-transform duration-150 ${theme === 'light' ? 'text-[#707070]' : 'text-[#9a9a9a]'} ${isLangOpen ? 'rotate-180' : ''}`} />
          </button>

          {isLangOpen && (
            <div
              role="menu"
              className={`absolute right-0 top-full mt-1.5 w-44 rounded-[8px] border p-1 z-50 ${
                theme === 'light'
                  ? 'bg-white border-[#dfdfdf] text-[#171717] shadow-[0_8px_24px_rgba(0,0,0,0.08)]'
                  : 'bg-[#202020] border-[#363636] text-white shadow-[0_8px_24px_rgba(0,0,0,0.45)]'
              }`}
            >
              {[
                { code: 'en' as const, label: t.common.langEn, short: 'EN' },
                { code: 'fr' as const, label: t.common.langFr, short: 'FR' },
                { code: 'ar' as const, label: t.common.langAr, short: 'عربي' },
              ].map((item) => {
                const isActive = lang === item.code;
                return (
                  <button
                    key={item.code}
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setLang(item.code);
                      setIsLangOpen(false);
                    }}
                    className={`w-full flex items-center justify-between px-2.5 py-2 rounded-[5px] text-xs font-medium transition-colors ${
                      isActive
                        ? theme === 'light'
                          ? 'bg-[#eefbf5] text-[#146c4d] font-semibold'
                          : 'bg-[#3ecf8e]/15 text-[#3ecf8e] font-semibold'
                        : theme === 'light'
                          ? 'text-[#171717] hover:bg-[#fafafa]'
                          : 'text-[#d4d4d4] hover:bg-[#2a2a2a]'
                    }`}
                  >
                    <div className="flex items-center gap-2">
                      <span className={`text-[10px] font-mono px-1 py-0.5 rounded-[4px] border ${
                        isActive
                          ? 'border-[#3ecf8e]/50 bg-[#3ecf8e]/15 text-[#146c4d] dark:text-[#3ecf8e] font-semibold'
                          : theme === 'light'
                            ? 'border-[#dfdfdf] text-[#707070]'
                            : 'border-[#363636] text-[#9a9a9a]'
                      }`}>
                        {item.short}
                      </span>
                      <span>{item.label}</span>
                    </div>
                    {isActive && <Check className="w-3.5 h-3.5 text-[#24b47e] shrink-0" />}
                  </button>
                );
              })}
            </div>
          )}
        </div>

        {/* Minimalist Theme Toggle (Light with white background / Default Dark) */}
        <button
          type="button"
          onClick={toggleTheme}
          className={`flex h-9 w-9 items-center justify-center rounded-lg border transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-500 ${
            theme === 'light'
              ? 'border-[#dfdfdf] bg-white text-stone-700 hover:bg-[#f4f4f4] hover:text-stone-950 shadow-xs'
              : 'border-transparent text-stone-400 hover:bg-white/[0.06] hover:text-stone-100'
          }`}
          title={
            theme === 'dark' 
              ? (lang === 'fr' ? 'Activer le thème clair (fond blanc)' : 'Switch to Light theme (white background)') 
              : (lang === 'fr' ? 'Activer le thème sombre par défaut' : 'Switch to Default Dark theme')
          }
          aria-label={theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'}
        >
          {theme === 'dark' ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
        </button>

        {/* Command Palette Trigger */}
        <button
          onClick={onOpenCommandPalette}
          className="hidden lg:flex h-9 min-w-[220px] items-center gap-2 rounded-lg border border-[var(--og-line)] bg-[var(--og-surface)] ps-3 pe-2 text-xs text-[var(--og-fg-3)] transition-colors hover:border-[var(--og-line-strong)] hover:text-[var(--og-fg-2)]"
          title={`${t.header.commands} (${t.header.commandsKbd})`}
          aria-label={t.header.commands}
        >
          <Search className="h-3.5 w-3.5" />
          <span className="flex-1 text-start">{sh.searchPill}</span>
          <kbd className="og-kbd">{t.header.commandsKbd}</kbd>
        </button>
        <button
          onClick={onOpenCommandPalette}
          className="lg:hidden flex h-9 w-9 items-center justify-center rounded-lg text-[var(--og-fg-2)] hover:bg-[var(--og-surface-2)]"
          title={`${t.header.commands} (${t.header.commandsKbd})`}
          aria-label={t.header.commands}
        >
          <Search className="h-4 w-4" />
        </button>

        {/* Primary Action: Process Batch (Single Signature Emerald CTA) */}
        <button
          onClick={onStartBatch}
          disabled={datasetCount === 0 || runningJobCount > 0}
          className="flex h-9 items-center gap-2 rounded-[6px] bg-[#3ecf8e] px-4 text-[13px] font-medium text-[#171717] transition-colors hover:bg-[#24b47e] disabled:cursor-not-allowed disabled:opacity-40 whitespace-nowrap shrink-0"
          title="Execute Batch Processing Pipeline"
          aria-label={settings.isDryRun ? t.header.dryCheck : t.header.processBatch}
        >
          <Play className="w-3.5 h-3.5 fill-current" />
          <span className="hidden xl:inline">{settings.isDryRun ? t.header.dryCheck : t.header.processBatch}</span>
          {readyCount > 0 && (
            <span className="hidden xl:inline font-mono text-[11px] opacity-80">
              {readyCount}
            </span>
          )}
        </button>
      </div>
    </header>
  );
};
