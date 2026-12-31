/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState, useRef, useEffect } from 'react';
import { 
  Sparkles,
  Layers, 
  Settings2, 
  Map as MapIcon, 
  Activity, 
  Play, 
  Search, 
  ChevronDown,
  Terminal, 
  CheckCircle2, 
  AlertTriangle,
  Bookmark,
  Stethoscope,
  TableProperties,
  Award,
  Sun,
  Moon,
  Globe,
  Check,
  Database,
  BookOpen,
  GitMerge,
  KeyRound,
  SlidersHorizontal,
  FileCode2,
  ShieldCheck,
  Undo2
} from 'lucide-react';
import { Logo } from './Logo';
import { BatchSettings, PresetProfile } from '../types/gis';
import { LicenseStatus } from '../core/licenseClient';
import { PRESET_PROFILES } from '../core/presets';
import { useI18n } from '../core/i18n';
import { useTheme } from '../core/theme';
import { UiSelect } from './UiSelect';

export type NavTab = 'craft' | 'workspace' | 'explore' | 'dashboard' | 'map' | 'monitor' | 'scripts' | 'showcase';

interface HeaderProps {
  activeTab: NavTab;
  setActiveTab: (tab: NavTab) => void;
  datasetCount: number;
  readyCount: number;
  runningJobCount: number;
  settings: BatchSettings;
  setSettings: React.Dispatch<React.SetStateAction<BatchSettings>>;
  onOpenCommandPalette: () => void;
  onOpenPythonModal: () => void;
  onOpenSpatialDoctor: () => void;
  onOpenSchemaHarmonizer: () => void;
  onOpenAuditCertificate: () => void;
  hasCertificate: boolean;
  onStartBatch: () => void;
  selectedPresetId: string;
  onSelectPreset: (preset: PresetProfile) => void;
  onOpenConcatenationModal?: () => void;
  onOpenPostgisModal?: () => void;
  onOpenJoinModal?: () => void;
  onOpenPostgresReport?: () => void;
  onOpenRelationshipMapper?: () => void;
  onOpenDataCleaning?: () => void;
  onOpenLicenseModal?: () => void;
  licenseStatus?: LicenseStatus | null;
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
  setSettings,
  onOpenCommandPalette,
  onOpenPythonModal,
  onOpenSpatialDoctor,
  onOpenSchemaHarmonizer,
  onOpenAuditCertificate,
  hasCertificate,
  onStartBatch,
  selectedPresetId,
  onSelectPreset,
  onOpenConcatenationModal,
  onOpenPostgisModal,
  onOpenJoinModal,
  onOpenPostgresReport,
  onOpenRelationshipMapper,
  onOpenDataCleaning,
  onOpenLicenseModal,
  licenseStatus,
  canUndo = false,
  undoLabel = null,
  undoCount = 0,
  onUndo,
}) => {
  const { lang, setLang, t } = useI18n();
  const { theme, toggleTheme } = useTheme();
  const [isToolsOpen, setIsToolsOpen] = useState(false);
  const [isLangOpen, setIsLangOpen] = useState(false);
  const toolsMenuRef = useRef<HTMLDivElement>(null);
  const langMenuRef = useRef<HTMLDivElement>(null);

  // Close dropdowns on click outside
  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      if (toolsMenuRef.current && !toolsMenuRef.current.contains(e.target as Node)) {
        setIsToolsOpen(false);
      }
      if (langMenuRef.current && !langMenuRef.current.contains(e.target as Node)) {
        setIsLangOpen(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  const activePreset = PRESET_PROFILES.find(p => p.id === selectedPresetId);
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

        {/* Specialized Tools & Presets Dropdown */}
        <div className="relative" ref={toolsMenuRef}>
          <button
            onClick={() => setIsToolsOpen(!isToolsOpen)}
            title={t.header.toolsAndPresets}
            aria-label={t.header.toolsAndPresets}
            className={`flex h-9 items-center gap-1.5 rounded-[6px] border px-2.5 text-xs font-medium transition-colors ${
              isToolsOpen || hasCertificate
                ? theme === 'light'
                  ? 'border-[#3ecf8e] bg-[#eefbf5] text-[#171717] font-semibold'
                  : 'border-[#3ecf8e] bg-[#3ecf8e]/12 text-white'
                : theme === 'light'
                  ? 'border-[#dfdfdf] bg-white text-[#171717] hover:border-[#c7c7c7] hover:bg-[#fafafa]'
                  : 'border-[#363636] bg-[#1c1c1c] text-[#d4d4d4] hover:border-[#4d4d4d]'
            }`}
          >
            <Settings2 className="h-4 w-4 xl:hidden" />
            <span className="hidden xl:inline">{t.header.toolsAndPresets}</span>
            <ChevronDown className={`h-3.5 w-3.5 transition-transform ${theme === 'light' ? 'text-[#707070]' : 'text-[#9a9a9a]'} ${isToolsOpen ? 'rotate-180' : ''}`} />
            {hasCertificate && (
              <span className="w-2 h-2 rounded-full bg-[#3ecf8e]" />
            )}
          </button>

          {/* Tools Menu Popover */}
          {isToolsOpen && (
            <div className={`absolute right-0 mt-2 w-72 max-h-[calc(100dvh-5rem)] overflow-y-auto overscroll-contain rounded-[8px] border p-2 z-50 text-xs font-sans ${
              theme === 'light'
                ? 'bg-white border-[#dfdfdf] text-[#171717] shadow-[0_8px_24px_rgba(0,0,0,0.08)]'
                : 'bg-[#202020] border-[#363636] text-white shadow-[0_8px_24px_rgba(0,0,0,0.45)]'
            }`}>
              {/* Presets Sub-section */}
              <div className={`p-2 border-b ${theme === 'light' ? 'border-[#ededed]' : 'border-[#2e2e2e]'}`}>
                <div className="flex items-center justify-between mb-1.5">
                  <span className={`text-[10px] font-mono uppercase font-semibold tracking-wider flex items-center space-x-1 ${theme === 'light' ? 'text-[#707070]' : 'text-[#9a9a9a]'}`}>
                    <Bookmark className="w-3 h-3 text-[#24b47e]" />
                    <span>{t.header.activePreset}</span>
                  </span>
                  <span className={`text-[10px] font-mono font-semibold ${theme === 'light' ? 'text-[#146c4d]' : 'text-[#3ecf8e]'}`}>{settings.targetCRS}</span>
                </div>
                <UiSelect
                  compact
                  value={selectedPresetId}
                  onChange={(val) => {
                    const p = PRESET_PROFILES.find((pr) => pr.id === val);
                    if (p) onSelectPreset(p);
                  }}
                  ariaLabel={t.header.activePreset}
                  options={PRESET_PROFILES.map((p) => ({
                    value: p.id,
                    label: p.name,
                  }))}
                />
              </div>

              {/* Specialized GIS Integrity Tools */}
              <div className={`py-1.5 space-y-0.5 border-b ${theme === 'light' ? 'border-[#ededed]' : 'border-stone-800'}`}>
                <button
                  onClick={() => {
                    setIsToolsOpen(false);
                    onOpenSpatialDoctor();
                  }}
                  className={`w-full flex items-center space-x-2.5 px-2.5 py-2 rounded-lg text-left transition-colors ${
                    theme === 'light'
                      ? 'hover:bg-[#f4f4f4] text-stone-800 hover:text-amber-800'
                      : 'hover:bg-[#262626] text-stone-200 hover:text-amber-300'
                  }`}
                >
                  <Stethoscope className="w-4 h-4 text-amber-500 flex-shrink-0" />
                  <div>
                    <div className="font-semibold text-xs">{t.header.spatialDoctor}</div>
                    <div className={`text-[10px] ${theme === 'light' ? 'text-stone-500' : 'text-stone-400'}`}>{t.header.spatialDoctorDesc}</div>
                  </div>
                </button>

                {onOpenDataCleaning && (
                  <button
                    onClick={() => {
                      setIsToolsOpen(false);
                      onOpenDataCleaning();
                    }}
                    className={`w-full flex items-center space-x-2.5 px-2.5 py-2 rounded-lg text-left transition-colors ${
                      theme === 'light'
                        ? 'hover:bg-[#f4f4f4] text-stone-800 hover:text-amber-800'
                        : 'hover:bg-[#262626] text-stone-200 hover:text-amber-300'
                    }`}
                  >
                    <SlidersHorizontal className="w-4 h-4 text-amber-500 flex-shrink-0" />
                    <div>
                      <div className="font-semibold text-xs">
                        {lang === 'fr' ? 'Audit & Nettoyage Attributaire' : 'Data Cleaning & Numeric Audit'}
                      </div>
                      <div className={`text-[10px] ${theme === 'light' ? 'text-stone-500' : 'text-stone-400'}`}>
                        {lang === 'fr'
                          ? 'Reparer nombres (19,.7 -> Double), casse & separateurs'
                          : 'Fix malformed numbers (-> Double/Float), case & separators'}
                      </div>
                    </div>
                  </button>
                )}

                <button
                  onClick={() => {
                    setIsToolsOpen(false);
                    onOpenSchemaHarmonizer();
                  }}
                  className={`w-full flex items-center space-x-2.5 px-2.5 py-2 rounded-lg text-left transition-colors ${
                    theme === 'light'
                      ? 'hover:bg-[#f4f4f4] text-stone-800 hover:text-orange-800'
                      : 'hover:bg-[#262626] text-stone-200 hover:text-orange-300'
                  }`}
                >
                  <TableProperties className="w-4 h-4 text-orange-500 flex-shrink-0" />
                  <div>
                    <div className="font-semibold text-xs">{t.header.schemaHarmonizer}</div>
                    <div className={`text-[10px] ${theme === 'light' ? 'text-stone-500' : 'text-stone-400'}`}>{t.header.schemaHarmonizerDesc}</div>
                  </div>
                </button>

                {hasCertificate && (
                  <button
                    onClick={() => {
                      setIsToolsOpen(false);
                      onOpenAuditCertificate();
                    }}
                    className={`w-full flex items-center space-x-2.5 px-2.5 py-2 rounded-lg text-left transition-colors border ${
                      theme === 'light'
                        ? 'bg-emerald-50 hover:bg-emerald-100 text-emerald-900 border-emerald-300'
                        : 'bg-emerald-950/40 hover:bg-emerald-900/50 text-emerald-300 border-emerald-700/40'
                    }`}
                  >
                    <Award className="w-4 h-4 text-emerald-600 flex-shrink-0" />
                    <div>
                      <div className="font-semibold text-xs">{t.header.qaqcAudit}</div>
                      <div className={`text-[10px] ${theme === 'light' ? 'text-emerald-700' : 'text-emerald-400/80'}`}>{t.header.qaqcAuditDesc}</div>
                    </div>
                  </button>
                )}

                {onOpenConcatenationModal && (
                  <button
                    onClick={() => {
                      setIsToolsOpen(false);
                      onOpenConcatenationModal();
                    }}
                    className={`w-full flex items-center space-x-2.5 px-2.5 py-2 rounded-lg text-left transition-colors ${
                      theme === 'light'
                        ? 'hover:bg-[#f4f4f4] text-stone-800 hover:text-amber-800'
                        : 'hover:bg-[#262626] text-stone-200 hover:text-amber-300'
                    }`}
                  >
                    <Layers className="w-4 h-4 text-amber-500 flex-shrink-0" />
                    <div>
                      <div className="font-semibold text-xs">Concatenate & Merge Layers</div>
                      <div className={`text-[10px] ${theme === 'light' ? 'text-stone-500' : 'text-stone-400'}`}>Map columns, reproject, & consolidate into one output</div>
                    </div>
                  </button>
                )}

                {onOpenJoinModal && (
                  <button
                    onClick={() => {
                      setIsToolsOpen(false);
                      onOpenJoinModal();
                    }}
                    className={`w-full flex items-center space-x-2.5 px-2.5 py-2 rounded-lg text-left transition-colors ${
                      theme === 'light'
                        ? 'hover:bg-[#f4f4f4] text-stone-800 hover:text-purple-800'
                        : 'hover:bg-[#262626] text-stone-200 hover:text-purple-300'
                    }`}
                  >
                    <GitMerge className="w-4 h-4 text-purple-500 flex-shrink-0" />
                    <div>
                      <div className="font-semibold text-xs">
                        {lang === 'fr' ? 'Jointures (Attributs & Spatiale)' : lang === 'ar' ? 'الربط المكاني والجدولي' : 'Spatial & Attribute Joins'}
                      </div>
                      <div className={`text-[10px] ${theme === 'light' ? 'text-stone-500' : 'text-stone-400'}`}>
                        {lang === 'fr' ? 'Lier des tables par clé commune ou prédicat spatial' : lang === 'ar' ? 'ربط الجداول بواسطة المفاتيح أو التراكب المكاني' : 'Join tables by key field or spatial overlay (intersects, within)'}
                      </div>
                    </div>
                  </button>
                )}

                {onOpenPostgisModal && (
                  <button
                    onClick={() => {
                      setIsToolsOpen(false);
                      onOpenPostgisModal();
                    }}
                    className={`w-full flex items-center space-x-2.5 px-2.5 py-2 rounded-lg text-left transition-colors ${
                      theme === 'light'
                        ? 'hover:bg-[#f4f4f4] text-stone-800 hover:text-indigo-800'
                        : 'hover:bg-[#262626] text-stone-200 hover:text-indigo-300'
                    }`}
                  >
                    <Database className="w-4 h-4 text-indigo-500 flex-shrink-0" />
                    <div>
                      <div className="font-semibold text-xs">PostgreSQL / PostGIS Exporter</div>
                      <div className={`text-[10px] ${theme === 'light' ? 'text-stone-500' : 'text-stone-400'}`}>Generate SQL dump, ogr2ogr, and psql scripts</div>
                    </div>
                  </button>
                )}

                <button
                  onClick={() => {
                    setIsToolsOpen(false);
                    setActiveTab('scripts');
                  }}
                  className={`w-full flex items-center space-x-2.5 px-2.5 py-2 rounded-lg text-left transition-colors cursor-pointer ${
                    theme === 'light'
                      ? 'hover:bg-[#f4f4f4] text-stone-800 hover:text-amber-800'
                      : 'hover:bg-[#262626] text-stone-200 hover:text-amber-300'
                  }`}
                >
                  <FileCode2 className="w-4 h-4 text-amber-500 flex-shrink-0" />
                  <div>
                    <div className="font-semibold text-xs">
                      {lang === 'fr' ? 'Scripts d\'Enrichissement (ArcPy / SQL)' : 'Schema Enrichment Scripts (ArcPy / SQL)'}
                    </div>
                    <div className={`text-[10px] ${theme === 'light' ? 'text-stone-500' : 'text-stone-400'}`}>
                      {lang === 'fr'
                        ? 'Ajouter les colonnes manquantes et alimenter une table cible'
                        : 'Add missing columns & populate target table via ArcPy or SQL'}
                    </div>
                  </div>
                </button>

                {onOpenRelationshipMapper && (
                  <button
                    onClick={() => {
                      setIsToolsOpen(false);
                      onOpenRelationshipMapper();
                    }}
                    className={`w-full flex items-center space-x-2.5 px-2.5 py-2 rounded-lg text-left transition-colors ${
                      theme === 'light'
                        ? 'hover:bg-[#f4f4f4] text-stone-800 hover:text-emerald-800'
                        : 'hover:bg-[#262626] text-stone-200 hover:text-emerald-300'
                    }`}
                  >
                    <KeyRound className="w-4 h-4 text-emerald-500 flex-shrink-0" />
                    <div>
                      <div className="font-semibold text-xs">
                        {lang === 'fr' ? 'IDs, Relations & Mapping FK' : 'ID Generation & FK Relations'}
                      </div>
                      <div className={`text-[10px] ${theme === 'light' ? 'text-stone-500' : 'text-stone-400'}`}>
                        {lang === 'fr'
                          ? 'Definir les relations, generer les PK et mapper les FK'
                          : 'Define table relationships, PK generators & auto-map FKs'}
                      </div>
                    </div>
                  </button>
                )}

                {onOpenPostgresReport && (
                  <button
                    onClick={() => {
                      setIsToolsOpen(false);
                      onOpenPostgresReport();
                    }}
                    className={`w-full flex items-center space-x-2.5 px-2.5 py-2 rounded-lg text-left transition-colors ${
                      theme === 'light'
                        ? 'hover:bg-[#f4f4f4] text-stone-800 hover:text-amber-800'
                        : 'hover:bg-[#262626] text-stone-200 hover:text-amber-300'
                    }`}
                  >
                    <TableProperties className="w-4 h-4 text-amber-500 flex-shrink-0" />
                    <div>
                      <div className="font-semibold text-xs">
                        {lang === 'fr' ? 'Rapport Global Base de Données (PostgreSQL)' : 'Global Database Report (PostgreSQL)'}
                      </div>
                      <div className={`text-[10px] ${theme === 'light' ? 'text-stone-500' : 'text-stone-400'}`}>
                        {lang === 'fr' ? 'Tables, relations FK, volumétrie et rapport HTML complet' : 'Tables, foreign keys, row counts, & standalone HTML report'}
                      </div>
                    </div>
                  </button>
                )}

                <button
                  onClick={() => {
                    setIsToolsOpen(false);
                    onOpenPythonModal();
                  }}
                  className={`w-full flex items-center space-x-2.5 px-2.5 py-2 rounded-lg text-left transition-colors ${
                    theme === 'light'
                      ? 'hover:bg-[#f4f4f4] text-stone-800 hover:text-amber-800'
                      : 'hover:bg-[#262626] text-stone-200 hover:text-amber-300'
                  }`}
                >
                  <Terminal className="w-4 h-4 text-amber-500 flex-shrink-0" />
                  <div>
                    <div className="font-semibold text-xs">{t.header.desktopApp}</div>
                    <div className={`text-[10px] ${theme === 'light' ? 'text-stone-500' : 'text-stone-400'}`}>{t.header.desktopAppDesc}</div>
                  </div>
                </button>

                {onOpenLicenseModal && (
                  <button
                    onClick={() => {
                      setIsToolsOpen(false);
                      onOpenLicenseModal();
                    }}
                    className={`w-full flex items-center space-x-2.5 px-2.5 py-2 rounded-lg text-left transition-colors cursor-pointer ${
                      theme === 'light'
                        ? 'hover:bg-[#f4f4f4] text-stone-800 hover:text-emerald-800'
                        : 'hover:bg-[#262626] text-stone-200 hover:text-emerald-300'
                    }`}
                  >
                    <ShieldCheck className="w-4 h-4 text-emerald-500 flex-shrink-0" />
                    <div className="min-w-0">
                      <div className="font-semibold text-xs">
                        {lang === 'fr' ? 'Licence Desktop (Hors Ligne)' : 'Desktop License (Offline)'}
                      </div>
                      <div className={`text-[10px] font-mono truncate ${theme === 'light' ? 'text-stone-500' : 'text-stone-400'}`}>
                        {licenseStatus?.isDesktopElectron
                          ? licenseStatus.isLifetime
                            ? (lang === 'fr' ? 'Perpétuelle · Active' : 'Lifetime · Active')
                            : licenseStatus.tier === 'annual'
                              ? `${lang === 'fr' ? '1 An' : 'Annual'} · ${licenseStatus.daysRemaining ?? 0}d`
                              : licenseStatus.tier === 'trial'
                                ? `${lang === 'fr' ? 'Essai' : 'Trial'} · ${licenseStatus.daysRemaining ?? 0}d`
                                : (lang === 'fr' ? 'Activation requise' : 'Activation required')
                          : (lang === 'fr' ? 'Clé Ed25519 · Essai / 1 An / Illimitée' : 'Ed25519 · Trial / Annual / Lifetime')}
                      </div>
                    </div>
                  </button>
                )}
              </div>

              {/* Dry-Run Toggle */}
              <div className="p-2">
                <button
                  onClick={() => setSettings(s => ({ ...s, isDryRun: !s.isDryRun }))}
                  className={`w-full flex items-center justify-between px-2.5 py-2 rounded-lg border text-xs transition-colors ${
                    settings.isDryRun
                      ? theme === 'light'
                        ? 'bg-[#eefbf5] border-[#3ecf8e] text-[#146c4d] font-bold'
                        : 'bg-amber-950/60 border-amber-600/70 text-amber-300 font-semibold'
                      : theme === 'light'
                        ? 'bg-[#fafafa] border-[#dfdfdf] text-stone-700 hover:bg-[#f4f4f4]'
                        : 'bg-[#1c1c1c] border-stone-800 text-stone-400 hover:text-stone-200'
                  }`}
                >
                  <div className="flex items-center space-x-2">
                    {settings.isDryRun ? (
                      <AlertTriangle className="w-3.5 h-3.5 text-amber-600" />
                    ) : (
                      <CheckCircle2 className={`w-3.5 h-3.5 ${theme === 'light' ? 'text-stone-400' : 'text-stone-500'}`} />
                    )}
                    <span>{t.header.dryRun}</span>
                  </div>
                  <span className="font-mono text-[10px] uppercase font-bold">{settings.isDryRun ? 'ON' : 'OFF'}</span>
                </button>
              </div>
            </div>
          )}
        </div>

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
