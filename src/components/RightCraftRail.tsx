/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useEffect, useState } from 'react';
import {
  GitMerge,
  Layers,
  TableProperties,
  Sigma,
  Maximize2,
  Ruler,
  Globe,
  SlidersHorizontal,
  Stethoscope,
  FileSpreadsheet,
  Award,
  KeyRound,
  BookOpen,
  Database,
  FileCode2,
  Terminal,
  PanelRightClose,
  PanelRightOpen,
  Wrench,
} from 'lucide-react';
import { useI18n } from '../core/i18n';
import { useTheme } from '../core/theme';

interface RightCraftRailProps {
  datasetCount: number;
  hasSelectedDataset: boolean;
  hasCertificate: boolean;
  targetCRS: string;
  onOpenJoinModal: () => void;
  onOpenConcatenationModal: () => void;
  onOpenSchemaHarmonizer: () => void;
  onOpenAggregationModal: () => void;
  onCalculateSurfaces: () => void;
  onAddGeometryMetrics: () => void;
  onOpenTargetCRS: () => void;
  onOpenDataCleaning: () => void;
  onOpenSpatialDoctor: () => void;
  onOpenTableEditor: () => void;
  onOpenAuditCertificate: () => void;
  onOpenRelationshipMapper: () => void;
  onOpenPostgresReport: () => void;
  onOpenPostgisModal: () => void;
  onOpenScriptStudio: () => void;
  onOpenPythonModal: () => void;
}

const STORAGE_KEY = 'omnigeo_craft_rail_collapsed';

interface ToolAction {
  id: string;
  label: string;
  sub?: string;
  Icon: React.ElementType;
  disabled?: boolean;
  highlight?: boolean;
  onClick: () => void;
}

/**
 * Right-hand Craft Tools rail mirroring the left pipeline SideRail.
 * Keeps every GIS/data transformation, geometry, audit, and DB tool one click away.
 */
export const RightCraftRail: React.FC<RightCraftRailProps> = ({
  datasetCount,
  hasSelectedDataset,
  hasCertificate,
  targetCRS,
  onOpenJoinModal,
  onOpenConcatenationModal,
  onOpenSchemaHarmonizer,
  onOpenAggregationModal,
  onCalculateSurfaces,
  onAddGeometryMetrics,
  onOpenTargetCRS,
  onOpenDataCleaning,
  onOpenSpatialDoctor,
  onOpenTableEditor,
  onOpenAuditCertificate,
  onOpenRelationshipMapper,
  onOpenPostgresReport,
  onOpenPostgisModal,
  onOpenScriptStudio,
  onOpenPythonModal,
}) => {
  const { lang } = useI18n();
  const { theme } = useTheme();
  const isLight = theme === 'light';

  const [collapsed, setCollapsed] = useState<boolean>(() => {
    try {
      const saved = localStorage.getItem(STORAGE_KEY);
      if (saved !== null) return saved === '1';
    } catch {
      /* storage unavailable */
    }
    return typeof window !== 'undefined' && window.innerWidth < 1380;
  });

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY, collapsed ? '1' : '0');
    } catch {
      /* ignore */
    }
  }, [collapsed]);

  const noData = datasetCount === 0;
  const noSel = !hasSelectedDataset;

  const groups: Array<{ id: string; title: string; items: ToolAction[] }> = [
    {
      id: 'transform',
      title: lang === 'fr' ? 'Transformer & Enrichir' : lang === 'ar' ? 'التحويل والإثراء' : 'Transform & Enrich',
      items: [
        {
          id: 'join',
          label: lang === 'fr' ? 'Jointures' : lang === 'ar' ? 'الربط' : 'Joins',
          sub: lang === 'fr' ? 'Multi-clés & spatial' : 'Multi-key & spatial',
          Icon: GitMerge,
          disabled: datasetCount < 2,
          onClick: onOpenJoinModal,
        },
        {
          id: 'concat',
          label: lang === 'fr' ? 'Fusionner' : lang === 'ar' ? 'دمج الطبقات' : 'Concatenate',
          sub: lang === 'fr' ? 'Empiler des couches' : 'Merge layers',
          Icon: Layers,
          disabled: datasetCount < 2,
          onClick: onOpenConcatenationModal,
        },
        {
          id: 'harmonize',
          label: lang === 'fr' ? 'Harmoniser' : lang === 'ar' ? 'توحيد المخطط' : 'Harmonize',
          sub: lang === 'fr' ? 'Aligner les champs' : 'Align schema',
          Icon: TableProperties,
          disabled: noData,
          onClick: onOpenSchemaHarmonizer,
        },
        {
          id: 'aggregate',
          label: lang === 'fr' ? 'Agréger' : lang === 'ar' ? 'التجميع' : 'Aggregate',
          sub: lang === 'fr' ? 'Stats par groupe' : 'Field summary',
          Icon: Sigma,
          disabled: noSel,
          onClick: onOpenAggregationModal,
        },
      ],
    },
    {
      id: 'geometry',
      title: lang === 'fr' ? 'Géométrie & CRS' : lang === 'ar' ? 'الهندسة والإسقاط' : 'Geometry & CRS',
      items: [
        {
          id: 'surfaces',
          label: lang === 'fr' ? 'Surfaces' : lang === 'ar' ? 'المساحات' : 'Surfaces',
          sub: lang === 'fr' ? 'Calcul ha / m²' : 'Compute area',
          Icon: Maximize2,
          disabled: noSel,
          onClick: onCalculateSurfaces,
        },
        {
          id: 'metrics',
          label: lang === 'fr' ? 'Coords & Long.' : lang === 'ar' ? 'الإحداثيات والطول' : 'Coords & Lengths',
          sub: lang === 'fr' ? 'X/Y & longueurs' : 'XY & line length',
          Icon: Ruler,
          disabled: noSel,
          onClick: onAddGeometryMetrics,
        },
        {
          id: 'crs',
          label: lang === 'fr' ? 'CRS Cible' : lang === 'ar' ? 'نظام الإحداثيات' : 'Target CRS',
          sub: targetCRS,
          Icon: Globe,
          onClick: onOpenTargetCRS,
        },
      ],
    },
    {
      id: 'quality',
      title: lang === 'fr' ? 'Qualité & Édition' : lang === 'ar' ? 'الجودة والتحرير' : 'Audit & Edit',
      items: [
        {
          id: 'clean',
          label: lang === 'fr' ? 'Audit & Nettoyage' : lang === 'ar' ? 'التدقيق والتنظيف' : 'Audit & Clean',
          sub: lang === 'fr' ? 'Types, vides, casse' : 'Nulls, types, case',
          Icon: SlidersHorizontal,
          disabled: noData,
          onClick: onOpenDataCleaning,
        },
        {
          id: 'doctor',
          label: lang === 'fr' ? 'Spatial Doctor' : lang === 'ar' ? 'فحص مكاني' : 'Spatial Doctor',
          sub: lang === 'fr' ? 'Réparation & axes' : 'Repair & axes',
          Icon: Stethoscope,
          disabled: noData,
          onClick: onOpenSpatialDoctor,
        },
        {
          id: 'table',
          label: lang === 'fr' ? 'Éditeur Table' : lang === 'ar' ? 'محرر الجدول' : 'Table Editor',
          sub: lang === 'fr' ? 'Modifier attributs' : 'Edit attributes',
          Icon: FileSpreadsheet,
          disabled: noSel,
          onClick: onOpenTableEditor,
        },
        {
          id: 'cert',
          label: lang === 'fr' ? 'Certificat QA/QC' : lang === 'ar' ? 'شهادة الجودة' : 'QA/QC Report',
          sub: hasCertificate ? (lang === 'fr' ? 'Disponible' : 'Ready') : (lang === 'fr' ? 'Après batch' : 'After batch'),
          Icon: Award,
          highlight: hasCertificate,
          disabled: !hasCertificate,
          onClick: onOpenAuditCertificate,
        },
      ],
    },
    {
      id: 'db',
      title: lang === 'fr' ? 'Base & Code' : lang === 'ar' ? 'قواعد البيانات والكود' : 'Database & Code',
      items: [
        {
          id: 'relations',
          label: lang === 'fr' ? 'Relations FK' : lang === 'ar' ? 'العلاقات' : 'Relationships',
          sub: lang === 'fr' ? 'PK / FK & MCD' : 'PK / FK & ERD',
          Icon: KeyRound,
          disabled: noData,
          onClick: onOpenRelationshipMapper,
        },
        {
          id: 'pg_report',
          label: lang === 'fr' ? 'Dictionnaire DB' : lang === 'ar' ? 'قاموس القاعدة' : 'DB Report',
          sub: 'PostgreSQL HTML',
          Icon: BookOpen,
          onClick: onOpenPostgresReport,
        },
        {
          id: 'postgis',
          label: 'PostGIS',
          sub: lang === 'fr' ? 'Export SQL / ogr' : 'SQL & ogr2ogr',
          Icon: Database,
          disabled: noData,
          onClick: onOpenPostgisModal,
        },
        {
          id: 'scripts',
          label: lang === 'fr' ? 'Scripts SQL/Py' : lang === 'ar' ? 'السكربتات' : 'Script Studio',
          sub: 'ArcPy & SQL',
          Icon: FileCode2,
          onClick: onOpenScriptStudio,
        },
        {
          id: 'python',
          label: 'Python Core',
          sub: lang === 'fr' ? 'Moteur desktop' : 'Desktop engine',
          Icon: Terminal,
          onClick: onOpenPythonModal,
        },
      ],
    },
  ];

  const heading = lang === 'fr' ? 'Outils Craft' : lang === 'ar' ? 'أدوات المعالجة' : 'Craft Tools';
  const expandLabel = lang === 'fr' ? 'Déplier Craft Tools' : lang === 'ar' ? 'توسيع الأدوات' : 'Expand Craft Tools';
  const collapseLabel = lang === 'fr' ? 'Replier' : lang === 'ar' ? 'طي' : 'Collapse';

  return (
    <aside
      aria-label={heading}
      className={`hidden md:flex shrink-0 flex-col border-s border-[var(--og-line)] bg-[var(--og-surface)] transition-[width] duration-200 ${
        collapsed ? 'w-[60px]' : 'w-[236px]'
      }`}
    >
      {/* Rail Header */}
      <div
        className={`flex items-center h-[60px] shrink-0 border-b border-[var(--og-line)] ${
          collapsed ? 'justify-center px-0' : 'justify-between px-4'
        }`}
      >
        {!collapsed ? (
          <div className="flex items-center gap-2 min-w-0">
            <Wrench className="w-4 h-4 text-[#24b47e] shrink-0" />
            <span className="font-display text-[14px] font-medium tracking-[-0.02em] text-[var(--og-fg)] truncate">
              {heading}
            </span>
          </div>
        ) : (
          <button
            type="button"
            onClick={() => setCollapsed(false)}
            title={expandLabel}
            aria-label={expandLabel}
            className="grid place-items-center w-9 h-9 rounded-[6px] text-[#24b47e] hover:bg-[var(--og-surface-2)] transition-colors"
          >
            <Wrench className="w-4 h-4" />
          </button>
        )}
        {!collapsed && (
          <button
            type="button"
            onClick={() => setCollapsed(true)}
            title={collapseLabel}
            aria-label={collapseLabel}
            className="grid place-items-center w-7 h-7 rounded-[6px] text-[var(--og-fg-3)] hover:text-[var(--og-fg)] hover:bg-[var(--og-surface-2)] transition-colors"
          >
            <PanelRightClose className="w-4 h-4 rtl:-scale-x-100" />
          </button>
        )}
      </div>

      {/* Grouped Tools */}
      <nav className="flex-1 overflow-y-auto px-2.5 py-3 space-y-4" aria-label={heading}>
        {groups.map((group) => (
          <div key={group.id}>
            {!collapsed && (
              <div className="og-eyebrow px-2 mb-1.5">{group.title}</div>
            )}
            <ul className="space-y-0.5">
              {group.items.map(({ id, label, sub, Icon, disabled, highlight, onClick }) => (
                <li key={id}>
                  <button
                    type="button"
                    disabled={disabled}
                    onClick={onClick}
                    title={collapsed ? (sub ? `${label} — ${sub}` : label) : undefined}
                    className={`w-full flex items-center gap-2.5 rounded-[6px] transition-colors text-start disabled:opacity-38 disabled:cursor-not-allowed ${
                      collapsed ? 'justify-center px-0 py-2' : 'px-2.5 py-1.5'
                    } ${
                      highlight
                        ? isLight
                          ? 'bg-[#eefbf5] text-[#146c4d] hover:bg-[#dff6ec]'
                          : 'bg-[#3ecf8e]/15 text-[#3ecf8e] hover:bg-[#3ecf8e]/22'
                        : isLight
                          ? 'text-[#171717] hover:bg-[#fafafa]'
                          : 'text-[#e5e5e5] hover:bg-[#2a2a2a]'
                    }`}
                  >
                    <span
                      className={`grid place-items-center w-7 h-7 rounded-[5px] shrink-0 border ${
                        highlight
                          ? 'border-[#3ecf8e]/50 bg-[#3ecf8e]/15 text-[#24b47e]'
                          : isLight
                            ? 'border-[#ededed] bg-white text-[#525252]'
                            : 'border-[#2e2e2e] bg-[#1c1c1c] text-[#a3a3a3]'
                      }`}
                    >
                      <Icon className="w-3.5 h-3.5" />
                    </span>
                    {!collapsed && (
                      <span className="min-w-0 flex-1 leading-tight">
                        <span className="block text-[12.5px] font-medium truncate">{label}</span>
                        {sub && (
                          <span className="block mt-0.5 text-[10.5px] font-mono text-[var(--og-fg-3)] truncate">
                            {sub}
                          </span>
                        )}
                      </span>
                    )}
                  </button>
                </li>
              ))}
            </ul>
          </div>
        ))}
      </nav>

      {/* Footer Collapse Toggle */}
      <button
        type="button"
        onClick={() => setCollapsed((c) => !c)}
        aria-label={collapsed ? expandLabel : collapseLabel}
        title={collapsed ? expandLabel : collapseLabel}
        className={`flex items-center gap-2 h-11 shrink-0 border-t border-[var(--og-line)] text-[12px] text-[var(--og-fg-3)] hover:text-[var(--og-fg)] transition-colors ${
          collapsed ? 'justify-center' : 'px-4'
        }`}
      >
        {collapsed ? (
          <PanelRightOpen className="w-4 h-4 rtl:-scale-x-100" />
        ) : (
          <PanelRightClose className="w-4 h-4 rtl:-scale-x-100" />
        )}
        {!collapsed && <span>{collapseLabel}</span>}
      </button>
    </aside>
  );
};
