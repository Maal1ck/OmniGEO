/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState, useMemo, useEffect } from 'react';
import { 
  GitMerge, 
  X, 
  ArrowRight, 
  Check, 
  Layers, 
  MapPin, 
  Database, 
  Sparkles, 
  AlertCircle, 
  CheckCircle2, 
  Sliders, 
  TableProperties, 
  Globe, 
  Compass, 
  HelpCircle,
  Plus,
  Trash2,
} from 'lucide-react';
import { SpatialDataset } from '../types/gis';
import { 
  AttributeJoinKeyPair,
  AttributeJoinType, 
  SpatialPredicate, 
  executeAttributeJoin, 
  executeSpatialJoin, 
  JoinExecutionSummary 
} from '../core/spatialJoinEngine';
import {
  executeAttributeJoinAsync,
  executeSpatialJoinAsync,
} from '../core/geoWorkerClient';
import { useTheme } from '../core/theme';
import { useI18n } from '../core/i18n';
import { UiSelect } from './UiSelect';

interface JoinModalProps {
  isOpen: boolean;
  onClose: () => void;
  datasets: SpatialDataset[];
  onAddJoinedDataset: (newDataset: SpatialDataset) => void;
  initialTargetDatasetId?: string | null;
}

export const JoinModal: React.FC<JoinModalProps> = ({
  isOpen,
  onClose,
  datasets,
  onAddJoinedDataset,
  initialTargetDatasetId,
}) => {
  const { theme } = useTheme();
  const { lang } = useI18n();

  const [joinMode, setJoinMode] = useState<'attribute' | 'spatial'>('attribute');

  // Layer selections
  const [targetDatasetId, setTargetDatasetId] = useState<string>('');
  const [sourceDatasetId, setSourceDatasetId] = useState<string>('');

  // Attribute Join settings (supports 1 or more composite key column pairs)
  const [keyPairs, setKeyPairs] = useState<AttributeJoinKeyPair[]>([{ targetField: '', sourceField: '' }]);
  const [attributeJoinType, setAttributeJoinType] = useState<AttributeJoinType>('left');
  const [caseSensitive, setCaseSensitive] = useState<boolean>(false);
  const [fuzzyMatching, setFuzzyMatching] = useState<boolean>(true);
  const [fuzzyThreshold, setFuzzyThreshold] = useState<number>(0.85);

  // Spatial Join settings
  const [spatialPredicate, setSpatialPredicate] = useState<SpatialPredicate>('intersects');
  const [spatialJoinType, setSpatialJoinType] = useState<AttributeJoinType>('left');

  // Attribute selection and output
  const [selectedSourceFields, setSelectedSourceFields] = useState<Set<string>>(new Set());
  const [fieldPrefix, setFieldPrefix] = useState<string>('join_');
  const [outputName, setOutputName] = useState<string>('');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [isProcessing, setIsProcessing] = useState<boolean>(false);
  const [completedSummary, setCompletedSummary] = useState<JoinExecutionSummary | null>(null);

  // Initialize datasets
  useEffect(() => {
    if (datasets.length >= 2) {
      const targetId = initialTargetDatasetId && datasets.some(d => d.id === initialTargetDatasetId)
        ? initialTargetDatasetId
        : datasets[0].id;
      setTargetDatasetId(targetId);

      const sourceCandidate = datasets.find(d => d.id !== targetId);
      if (sourceCandidate) {
        setSourceDatasetId(sourceCandidate.id);
      }
    } else if (datasets.length === 1) {
      setTargetDatasetId(datasets[0].id);
      setSourceDatasetId('');
    }
    setCompletedSummary(null);
    setErrorMsg(null);
  }, [datasets, initialTargetDatasetId, isOpen]);

  const targetDataset = useMemo(() => datasets.find(d => d.id === targetDatasetId), [datasets, targetDatasetId]);
  const sourceDataset = useMemo(() => datasets.find(d => d.id === sourceDatasetId), [datasets, sourceDatasetId]);
  const validKeyPairs = useMemo(
    () => keyPairs.filter(pair => Boolean(pair.targetField && pair.sourceField)),
    [keyPairs]
  );

  const hasFuzzyEligiblePair = useMemo(() => {
    if (!targetDataset || !sourceDataset) return false;
    return validKeyPairs.some(pair => {
      const tType = targetDataset.fields.find(field => field.name === pair.targetField)?.type;
      const sType = sourceDataset.fields.find(field => field.name === pair.sourceField)?.type;
      return !((tType === 'number' || tType === 'boolean') && (sType === 'number' || sType === 'boolean'));
    });
  }, [targetDataset, sourceDataset, validKeyPairs]);

  // Set default output name and preselect fields when datasets change
  useEffect(() => {
    if (targetDataset && sourceDataset) {
      setOutputName(`${targetDataset.name}_joined_${sourceDataset.name}`);
      // Select all non-geometry fields from source
      setSelectedSourceFields(new Set(sourceDataset.fields.map(f => f.name)));

      // Auto-detect matching keys for attribute join (1: exact case-insensitive, 2: normalized, 3: id/code heuristic)
      const normCol = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '');
      let matchedTarget = targetDataset.fields[0]?.name || '';
      let matchedSource = sourceDataset.fields[0]?.name || '';
      let foundMatch = false;

      for (const tf of targetDataset.fields) {
        const exact = sourceDataset.fields.find(sf => sf.name.toLowerCase() === tf.name.toLowerCase());
        if (exact) {
          matchedTarget = tf.name;
          matchedSource = exact.name;
          foundMatch = true;
          break;
        }
      }

      if (!foundMatch) {
        for (const tf of targetDataset.fields) {
          const tn = normCol(tf.name);
          const normMatch = sourceDataset.fields.find(sf => normCol(sf.name) === tn);
          if (normMatch) {
            matchedTarget = tf.name;
            matchedSource = normMatch.name;
            foundMatch = true;
            break;
          }
        }
      }

      if (!foundMatch) {
        for (const tf of targetDataset.fields) {
          const found = sourceDataset.fields.find(sf =>
            (tf.name.toLowerCase().includes('id') && sf.name.toLowerCase().includes('id')) ||
            (tf.name.toLowerCase().includes('code') && sf.name.toLowerCase().includes('code'))
          );
          if (found) {
            matchedTarget = tf.name;
            matchedSource = found.name;
            break;
          }
        }
      }

      setKeyPairs([{ targetField: matchedTarget, sourceField: matchedSource }]);
    }
  }, [targetDatasetId, sourceDatasetId]);

  const handleUpdateKeyPair = (index: number, side: 'targetField' | 'sourceField', value: string) => {
    setKeyPairs(prev => prev.map((pair, i) => (i === index ? { ...pair, [side]: value } : pair)));
  };

  const handleAddKeyPair = () => {
    if (!targetDataset || !sourceDataset) return;
    const usedTarget = new Set(keyPairs.map(pair => pair.targetField));
    const usedSource = new Set(keyPairs.map(pair => pair.sourceField));
    const nextTarget = targetDataset.fields.find(f => !usedTarget.has(f.name))?.name
      || targetDataset.fields[0]?.name
      || '';
    const normCol = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '');
    const matchingSource = sourceDataset.fields.find(
      f => !usedSource.has(f.name) && normCol(f.name) === normCol(nextTarget)
    );
    const nextSource = matchingSource?.name
      || sourceDataset.fields.find(f => !usedSource.has(f.name))?.name
      || sourceDataset.fields[0]?.name
      || '';
    setKeyPairs(prev => [...prev, { targetField: nextTarget, sourceField: nextSource }]);
  };

  const handleRemoveKeyPair = (index: number) => {
    setKeyPairs(prev => (prev.length <= 1 ? prev : prev.filter((_, i) => i !== index)));
  };

  // Pre-calculate live match preview on a fast sample so large datasets stay instant while typing/toggling
  const previewSummary = useMemo<JoinExecutionSummary | null>(() => {
    if (!targetDataset || !sourceDataset) return null;

    try {
      if (joinMode === 'attribute') {
        if (validKeyPairs.length === 0 || validKeyPairs.length !== keyPairs.length) return null;
        return executeAttributeJoin({
          targetDataset,
          sourceDataset,
          targetKeyField: validKeyPairs[0].targetField,
          sourceKeyField: validKeyPairs[0].sourceField,
          keyPairs: validKeyPairs,
          joinType: attributeJoinType,
          selectedSourceFields: Array.from(selectedSourceFields),
          prefix: fieldPrefix,
          outputName: 'preview_join',
          caseSensitive,
          fuzzyMatching: fuzzyMatching && hasFuzzyEligiblePair,
          fuzzyThreshold,
          previewMaxRows: 1000,
        });
      } else {
        return executeSpatialJoin({
          targetDataset,
          sourceDataset,
          predicate: spatialPredicate,
          joinType: spatialJoinType,
          selectedSourceFields: Array.from(selectedSourceFields),
          prefix: fieldPrefix,
          outputName: 'preview_join',
          previewMaxRows: 1000,
        });
      }
    } catch {
      return null;
    }
  }, [
    targetDataset, 
    sourceDataset, 
    joinMode, 
    keyPairs,
    validKeyPairs,
    attributeJoinType, 
    caseSensitive, 
    fuzzyMatching,
    fuzzyThreshold,
    hasFuzzyEligiblePair,
    spatialPredicate, 
    spatialJoinType, 
    selectedSourceFields, 
    fieldPrefix,
  ]);

  if (!isOpen) return null;

  const toggleSourceField = (field: string) => {
    const next = new Set(selectedSourceFields);
    if (next.has(field)) {
      next.delete(field);
    } else {
      next.add(field);
    }
    setSelectedSourceFields(next);
  };

  const selectAllSourceFields = () => {
    if (!sourceDataset) return;
    setSelectedSourceFields(new Set(sourceDataset.fields.map(f => f.name)));
  };

  const deselectAllSourceFields = () => {
    setSelectedSourceFields(new Set());
  };

  const handleExecute = () => {
    if (!targetDataset || !sourceDataset) {
      setErrorMsg(lang === 'fr' ? 'Veuillez sélectionner deux couches valides.' : 'Please select two valid layers.');
      return;
    }

    if (joinMode === 'attribute' && (validKeyPairs.length === 0 || validKeyPairs.length !== keyPairs.length)) {
      setErrorMsg(
        lang === 'fr'
          ? 'Veuillez sélectionner les deux colonnes clés pour chaque paire d\'association.'
          : 'Please select both key fields for every matching column pair.'
      );
      return;
    }

    if (joinMode === 'spatial' && (targetDataset.isNonSpatial || sourceDataset.isNonSpatial)) {
      setErrorMsg(
        lang === 'fr'
          ? 'La jointure spatiale nécessite deux couches géométriques. Utilisez l\'onglet Jointure Attributaire pour les tables CSV/Excel non spatiales.'
          : 'Spatial Join requires two geometry layers. Switch to Attribute Join (Common Key) for non-spatial CSV/Excel tables.'
      );
      return;
    }

    setIsProcessing(true);
    setErrorMsg(null);

    const runJoin = async () => {
      try {
        let result: JoinExecutionSummary;
        if (joinMode === 'attribute') {
          result = await executeAttributeJoinAsync({
            targetDataset,
            sourceDataset,
            targetKeyField: validKeyPairs[0].targetField,
            sourceKeyField: validKeyPairs[0].sourceField,
            keyPairs: validKeyPairs,
            joinType: attributeJoinType,
            selectedSourceFields: Array.from(selectedSourceFields),
            prefix: fieldPrefix,
            outputName: outputName.trim() || `${targetDataset.name}_joined_${sourceDataset.name}`,
            caseSensitive,
            fuzzyMatching: fuzzyMatching && hasFuzzyEligiblePair,
            fuzzyThreshold,
          });
        } else {
          result = await executeSpatialJoinAsync({
            targetDataset,
            sourceDataset,
            predicate: spatialPredicate,
            joinType: spatialJoinType,
            selectedSourceFields: Array.from(selectedSourceFields),
            prefix: fieldPrefix,
            outputName: outputName.trim() || `${targetDataset.name}_spatial_${sourceDataset.name}`,
          });
        }

        onAddJoinedDataset(result.dataset);
        setIsProcessing(false);
        setCompletedSummary(result);
      } catch (err) {
        setIsProcessing(false);
        setErrorMsg(err instanceof Error ? err.message : String(err));
      }
    };

    void runJoin();
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-md animate-in fade-in-0 duration-200">
      <div 
        className={`w-full max-w-3xl rounded-2xl border shadow-2xl overflow-hidden flex flex-col max-h-[92vh] transition-colors ${
          theme === 'light'
            ? 'bg-white border-[#D4DFD3] text-stone-900 shadow-amber-950/20'
            : 'bg-[#101917] border-stone-800 text-stone-100 shadow-stone-950/90'
        }`}
      >
        {/* Header */}
        <div className={`p-4 border-b flex items-center justify-between ${
          theme === 'light' ? 'bg-[#F3F8F1] border-[#D4DFD3]' : 'bg-[#0C1412] border-stone-800'
        }`}>
          <div className="flex items-center space-x-3">
            <div className="w-9 h-9 rounded-xl bg-amber-500/20 border border-amber-500/40 flex items-center justify-center text-amber-600 dark:text-amber-400">
              <GitMerge className="w-5 h-5" />
            </div>
            <div>
              <div className="flex items-center space-x-2">
                <span className="px-2 py-0.5 rounded-full text-[10px] font-mono font-bold uppercase bg-amber-500/10 text-amber-600 dark:text-amber-400 border border-amber-500/20">
                  {lang === 'fr' ? 'Jointures SIG' : 'GIS Join Tool'}
                </span>
                <span className="text-xs font-mono text-stone-400">
                  {joinMode === 'attribute' ? (lang === 'fr' ? 'Jointure Attributaire' : 'Attribute Join') : (lang === 'fr' ? 'Jointure Spatiale' : 'Spatial Join')}
                </span>
              </div>
              <h2 className="text-base font-display font-bold mt-0.5">
                {lang === 'fr' ? 'Fusionner et enrichir des couches par jointure' : 'Join & Enrich Geospatial Layers'}
              </h2>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className={`p-1.5 rounded-lg transition-colors ${
              theme === 'light' ? 'text-stone-500 hover:bg-stone-200 text-stone-800' : 'text-stone-400 hover:bg-stone-800 text-stone-200'
            }`}
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Mode Selector Tabs */}
        <div className={`px-4 pt-3 border-b flex items-center space-x-2 text-xs font-mono ${
          theme === 'light' ? 'bg-[#F7FAF5] border-[#D4DFD3]' : 'bg-[#0D1413] border-stone-800'
        }`}>
          <button
            type="button"
            onClick={() => setJoinMode('attribute')}
            className={`flex items-center space-x-2 px-3.5 py-2 border-b-2 font-semibold transition-all ${
              joinMode === 'attribute'
                ? 'border-amber-500 text-amber-600 dark:text-amber-400 font-bold'
                : 'border-transparent text-stone-400 hover:text-stone-200'
            }`}
          >
            <TableProperties className="w-4 h-4" />
            <span>{lang === 'fr' ? '1. Jointure Attributaire (Clé commune)' : '1. Attribute Join (Common Key)'}</span>
          </button>

          <button
            type="button"
            onClick={() => setJoinMode('spatial')}
            className={`flex items-center space-x-2 px-3.5 py-2 border-b-2 font-semibold transition-all ${
              joinMode === 'spatial'
                ? 'border-amber-500 text-amber-600 dark:text-amber-400 font-bold'
                : 'border-transparent text-stone-400 hover:text-stone-200'
            }`}
          >
            <Globe className="w-4 h-4" />
            <span>{lang === 'fr' ? '2. Jointure Spatiale (Localisation)' : '2. Spatial Join (Location)'}</span>
          </button>
        </div>

        {/* Modal Body */}
        <div className="p-5 space-y-5 overflow-y-auto flex-1 text-xs">
          
          {/* Layer Selection Grid */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            {/* Target Layer (Left) */}
            <div className={`p-3.5 rounded-xl border space-y-2 ${
              theme === 'light' ? 'bg-[#F7FAF5] border-[#D4DFD3]' : 'bg-[#0E1514] border-stone-800'
            }`}>
              <div className="flex items-center justify-between">
                <div className="flex items-center space-x-2">
                  <span className="w-2 h-2 rounded-full bg-emerald-500" />
                  <label className="font-display font-bold text-xs">
                    {lang === 'fr' ? 'Couche cible (Base géométrique) :' : 'Target Layer (Base Geometry) :'}
                  </label>
                </div>
                {targetDataset && (
                  <span className="text-[10px] font-mono text-stone-400">
                    {targetDataset.featureCount} feats
                  </span>
                )}
              </div>

              <UiSelect
                compact
                value={targetDatasetId}
                onChange={(val) => {
                  setTargetDatasetId(val);
                  setCompletedSummary(null);
                }}
                ariaLabel={lang === 'fr' ? 'Couche cible' : 'Target layer'}
                options={datasets.map((d) => ({
                  value: d.id,
                  label: d.name,
                  sublabel: `${d.isNonSpatial ? 'Table' : d.geometryType} · ${d.featureCount.toLocaleString()} rows`,
                }))}
              />
              <p className="text-[10px] text-stone-500">
                {lang === 'fr' 
                  ? 'La géométrie de cette couche (ou sa structure tabulaire) sera conservée dans le résultat.' 
                  : 'Geometries (or tabular schema) from this dataset will be preserved in the output.'}
              </p>
            </div>

            {/* Source Layer (Right) */}
            <div className={`p-3.5 rounded-xl border space-y-2 ${
              theme === 'light' ? 'bg-[#F7FAF5] border-[#D4DFD3]' : 'bg-[#0E1514] border-stone-800'
            }`}>
              <div className="flex items-center justify-between">
                <div className="flex items-center space-x-2">
                  <span className="w-2 h-2 rounded-full bg-amber-500" />
                  <label className="font-display font-bold text-xs">
                    {lang === 'fr' ? 'Couche à joindre (Attributs à ajouter) :' : 'Join Layer (Attributes to Append) :'}
                  </label>
                </div>
                {sourceDataset && (
                  <span className="text-[10px] font-mono text-stone-400">
                    {sourceDataset.featureCount} rows
                  </span>
                )}
              </div>

              <UiSelect
                compact
                value={sourceDatasetId}
                onChange={(val) => {
                  setSourceDatasetId(val);
                  setCompletedSummary(null);
                }}
                ariaLabel={lang === 'fr' ? 'Couche à joindre' : 'Join layer'}
                options={datasets.map((d) => ({
                  value: d.id,
                  label: d.name,
                  sublabel: `${d.isNonSpatial ? 'Table' : d.geometryType} · ${d.featureCount.toLocaleString()} rows`,
                  disabled: d.id === targetDatasetId,
                }))}
              />
              <p className="text-[10px] text-stone-500">
                {lang === 'fr' 
                  ? 'Ses attributs seront fusionnés avec la couche cible.' 
                  : 'Its attributes will be attached to matching target features.'}
              </p>
            </div>
          </div>

          {/* PARAMETERS SECTION (Attribute vs Spatial) */}
          {joinMode === 'attribute' ? (
            /* Attribute Join Parameters */
            <div className={`p-4 rounded-xl border space-y-3 ${
              theme === 'light' ? 'bg-[#F7FAF5] border-[#D4DFD3]' : 'bg-[#0E1514] border-stone-800'
            }`}>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <span className="font-display font-bold text-xs text-amber-600 dark:text-amber-400 block uppercase font-mono tracking-wider">
                    {lang === 'fr' ? 'Configuration des clés d\'association :' : 'Key Matching Fields :'}
                  </span>
                  <span className="text-[10px] font-mono text-stone-500">
                    {keyPairs.length > 1
                      ? (lang === 'fr'
                        ? `${keyPairs.length} colonnes clés — toutes les paires doivent correspondre`
                        : `${keyPairs.length} key columns — all pairs must match`)
                      : (lang === 'fr'
                        ? 'Ajoutez une ou plusieurs colonnes supplémentaires pour une jointure composite'
                        : 'Add one or more extra columns for a composite multi-column join')}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={handleAddKeyPair}
                  disabled={!targetDataset || !sourceDataset}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-mono font-semibold border border-amber-500/40 bg-amber-500/10 text-amber-700 dark:text-amber-300 hover:bg-amber-500/20 disabled:opacity-40 transition-colors"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>{lang === 'fr' ? 'Ajouter une clé' : 'Add key column'}</span>
                </button>
              </div>

              <div className="space-y-2">
                {keyPairs.map((pair, idx) => (
                  <div
                    key={idx}
                    className={`grid grid-cols-1 sm:grid-cols-[1fr_auto_1fr_auto] gap-2 items-end p-2.5 rounded-lg border ${
                      theme === 'light' ? 'bg-white/80 border-[#D4DFD3]' : 'bg-[#0C1312]/70 border-stone-800/80'
                    }`}
                  >
                    {/* Target Key */}
                    <div>
                      <label className="block text-[10px] font-mono text-stone-500 mb-1 font-semibold">
                        {lang === 'fr'
                          ? `Colonne cible #${idx + 1} :`
                          : `Target Key Field #${idx + 1} :`}
                      </label>
                      <UiSelect
                        compact
                        value={pair.targetField}
                        onChange={(val) => handleUpdateKeyPair(idx, 'targetField', val)}
                        placeholder={lang === 'fr' ? '— Choisir —' : '— Select —'}
                        options={(targetDataset?.fields || []).map((f) => ({
                          value: f.name,
                          label: f.name,
                          sublabel: f.type,
                        }))}
                      />
                    </div>

                    <div className="hidden sm:flex items-center justify-center pb-2 text-[#24b47e] font-mono text-xs font-bold">
                      =
                    </div>

                    {/* Source Key */}
                    <div>
                      <label className="block text-[10px] font-mono text-stone-500 mb-1 font-semibold">
                        {lang === 'fr'
                          ? `Colonne source #${idx + 1} :`
                          : `Join Key Field #${idx + 1} :`}
                      </label>
                      <UiSelect
                        compact
                        value={pair.sourceField}
                        onChange={(val) => handleUpdateKeyPair(idx, 'sourceField', val)}
                        placeholder={lang === 'fr' ? '— Choisir —' : '— Select —'}
                        options={(sourceDataset?.fields || []).map((f) => ({
                          value: f.name,
                          label: f.name,
                          sublabel: f.type,
                        }))}
                      />
                    </div>

                    <button
                      type="button"
                      onClick={() => handleRemoveKeyPair(idx)}
                      disabled={keyPairs.length <= 1}
                      title={lang === 'fr' ? 'Supprimer cette clé' : 'Remove key column'}
                      aria-label={lang === 'fr' ? 'Supprimer cette clé' : 'Remove key column'}
                      className={`h-[30px] w-[30px] flex items-center justify-center rounded-lg border transition-colors disabled:opacity-30 disabled:cursor-not-allowed ${
                        theme === 'light'
                          ? 'border-stone-300 text-stone-500 hover:text-rose-600 hover:border-rose-300 hover:bg-rose-50'
                          : 'border-stone-700 text-stone-400 hover:text-rose-400 hover:border-rose-500/40 hover:bg-rose-950/30'
                      }`}
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ))}
              </div>

              {/* Join Type & Case Sensitivity */}
              <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-stone-200 dark:border-stone-800">
                <div className="flex items-center space-x-3">
                  <span className="text-[11px] font-mono font-semibold text-stone-500">
                    {lang === 'fr' ? 'Type de jointure :' : 'Join Type :'}
                  </span>
                  <label className="flex items-center space-x-1.5 cursor-pointer">
                    <input
                      type="radio"
                      name="attrJoinType"
                      checked={attributeJoinType === 'left'}
                      onChange={() => setAttributeJoinType('left')}
                      className="text-amber-500 focus:ring-amber-500"
                    />
                    <span className="text-xs">Left Outer ({lang === 'fr' ? 'Conserver toutes les entités cibles' : 'Keep all target'})</span>
                  </label>
                  <label className="flex items-center space-x-1.5 cursor-pointer">
                    <input
                      type="radio"
                      name="attrJoinType"
                      checked={attributeJoinType === 'inner'}
                      onChange={() => setAttributeJoinType('inner')}
                      className="text-amber-500 focus:ring-amber-500"
                    />
                    <span className="text-xs">Inner ({lang === 'fr' ? 'Uniquement les correspondances' : 'Matches only'})</span>
                  </label>
                </div>

                <label className="flex items-center space-x-1.5 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={caseSensitive}
                    onChange={(e) => setCaseSensitive(e.target.checked)}
                    className="rounded text-amber-500 focus:ring-amber-500"
                  />
                  <span className="text-[11px] font-mono text-stone-500">
                    {lang === 'fr' ? 'Sensible à la casse' : 'Case sensitive'}
                  </span>
                </label>

                {hasFuzzyEligiblePair && (
                  <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
                    <label className="flex items-center space-x-1.5 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={fuzzyMatching}
                        onChange={(e) => setFuzzyMatching(e.target.checked)}
                        className="rounded text-amber-500 focus:ring-amber-500"
                      />
                      <span className="text-[11px] font-mono text-stone-500">
                        {lang === 'fr' ? 'Correspondance floue (colonnes texte)' : 'Fuzzy text matching (text keys)'}
                      </span>
                    </label>
                    {fuzzyMatching && (
                      <label className="flex items-center gap-2 text-[11px] font-mono text-stone-500">
                        <span>{lang === 'fr' ? 'Seuil minimum' : 'Minimum similarity'}</span>
                        <input
                          type="range"
                          min="0.6"
                          max="1"
                          step="0.01"
                          value={fuzzyThreshold}
                          onChange={(e) => setFuzzyThreshold(Number(e.target.value))}
                          className="w-24 accent-amber-500"
                          aria-label={lang === 'fr' ? 'Seuil de correspondance floue' : 'Fuzzy match threshold'}
                        />
                        <span className="w-9 text-right text-amber-600 dark:text-amber-400">
                          {Math.round(fuzzyThreshold * 100)}%
                        </span>
                      </label>
                    )}
                  </div>
                )}
              </div>
            </div>
          ) : (
            /* Spatial Join Parameters */
            <div className={`p-4 rounded-xl border space-y-3 ${
              theme === 'light' ? 'bg-[#F7FAF5] border-[#D4DFD3]' : 'bg-[#0E1514] border-stone-800'
            }`}>
              <span className="font-display font-bold text-xs text-amber-600 dark:text-amber-400 block uppercase font-mono tracking-wider">
                {lang === 'fr' ? 'Prédicat géographique & relation spatiale :' : 'Spatial Relationship Predicate :'}
              </span>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                {[
                  { id: 'intersects' as SpatialPredicate, label: lang === 'fr' ? 'Se croisent (Intersects)' : 'Intersects', desc: 'Overlap or touch' },
                  { id: 'within' as SpatialPredicate, label: lang === 'fr' ? 'Est contenu dans (Within)' : 'Within', desc: 'Inside boundary' },
                  { id: 'contains' as SpatialPredicate, label: lang === 'fr' ? 'Contient (Contains)' : 'Contains', desc: 'Encloses geometry' },
                ].map(pred => (
                  <button
                    key={pred.id}
                    type="button"
                    onClick={() => setSpatialPredicate(pred.id)}
                    className={`p-2.5 rounded-xl border text-left transition-all ${
                      spatialPredicate === pred.id
                        ? 'bg-amber-500 text-stone-950 font-bold border-amber-600 shadow-xs'
                        : theme === 'light'
                          ? 'bg-white border-stone-300 text-stone-700 hover:bg-stone-100'
                          : 'bg-[#0C1312] border-stone-800 text-stone-300 hover:bg-stone-800'
                    }`}
                  >
                    <div className="text-xs font-semibold">{pred.label}</div>
                    <div className="text-[10px] opacity-75 font-mono">{pred.desc}</div>
                  </button>
                ))}
              </div>

              <div className="flex items-center space-x-3 pt-2 border-t border-stone-200 dark:border-stone-800">
                <span className="text-[11px] font-mono font-semibold text-stone-500">
                  {lang === 'fr' ? 'Type de jointure :' : 'Join Type :'}
                </span>
                <label className="flex items-center space-x-1.5 cursor-pointer">
                  <input
                    type="radio"
                    name="spatJoinType"
                    checked={spatialJoinType === 'left'}
                    onChange={() => setSpatialJoinType('left')}
                    className="text-amber-500 focus:ring-amber-500"
                  />
                  <span className="text-xs">Left Outer ({lang === 'fr' ? 'Conserver toutes les entités cibles' : 'Keep all target'})</span>
                </label>
                <label className="flex items-center space-x-1.5 cursor-pointer">
                  <input
                    type="radio"
                    name="spatJoinType"
                    checked={spatialJoinType === 'inner'}
                    onChange={() => setSpatialJoinType('inner')}
                    className="text-amber-500 focus:ring-amber-500"
                  />
                  <span className="text-xs">Inner ({lang === 'fr' ? 'Uniquement les intersections' : 'Intersections only'})</span>
                </label>
              </div>
            </div>
          )}

          {/* ATTRIBUTE ENRICHMENT & PREFIX CONFIGURATION */}
          {sourceDataset && (
            <div className={`p-4 rounded-xl border space-y-3 ${
              theme === 'light' ? 'bg-[#F7FAF5] border-[#D4DFD3]' : 'bg-[#0E1514] border-stone-800'
            }`}>
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-2 border-b border-stone-200 dark:border-stone-800">
                <div>
                  <span className="font-display font-bold text-xs text-amber-600 dark:text-amber-400 block uppercase font-mono tracking-wider">
                    {lang === 'fr' ? 'Champs de la couche source à ajouter :' : 'Attributes to Transfer :'}
                  </span>
                  <span className="text-[10px] text-stone-500 font-mono">
                    {selectedSourceFields.size}/{sourceDataset.fields.length} {lang === 'fr' ? 'champs sélectionnés' : 'fields selected'}
                  </span>
                </div>

                <div className="flex items-center space-x-2">
                  <button
                    type="button"
                    onClick={selectAllSourceFields}
                    className="px-2 py-0.5 text-[10px] font-mono rounded border hover:bg-stone-500/10"
                  >
                    {lang === 'fr' ? 'Tout cocher' : 'Select All'}
                  </button>
                  <button
                    type="button"
                    onClick={deselectAllSourceFields}
                    className="px-2 py-0.5 text-[10px] font-mono rounded border hover:bg-stone-500/10"
                  >
                    {lang === 'fr' ? 'Tout décocher' : 'Deselect'}
                  </button>
                </div>
              </div>

              {/* Fields checklist */}
              <div className="flex flex-wrap gap-1.5 max-h-28 overflow-y-auto p-1">
                {sourceDataset.fields.map(f => {
                  const isChecked = selectedSourceFields.has(f.name);
                  return (
                    <button
                      key={f.name}
                      type="button"
                      onClick={() => toggleSourceField(f.name)}
                      className={`px-2.5 py-1 rounded-lg text-xs font-mono border transition-all flex items-center space-x-1.5 ${
                        isChecked
                          ? 'bg-amber-500/20 border-amber-500/70 text-amber-700 dark:text-amber-300 font-semibold'
                          : theme === 'light' ? 'bg-white border-stone-300 text-stone-500 opacity-60' : 'bg-stone-900 border-stone-800 text-stone-500 opacity-60'
                      }`}
                    >
                      <span className={`w-3 h-3 rounded-xs border flex items-center justify-center text-[9px] ${
                        isChecked ? 'bg-amber-500 text-stone-950 font-bold' : 'border-stone-400'
                      }`}>
                        {isChecked && <Check className="w-2.5 h-2.5" />}
                      </span>
                      <span>{f.name}</span>
                    </button>
                  );
                })}
              </div>

              {/* Prefix & Layer Name */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-2 border-t border-stone-200 dark:border-stone-800">
                <div>
                  <label className="block text-[11px] font-mono text-stone-500 mb-1 font-semibold">
                    {lang === 'fr' ? 'Préfixe des colonnes (évite les collisions) :' : 'Attribute Column Prefix :'}
                  </label>
                  <input
                    type="text"
                    value={fieldPrefix}
                    onChange={(e) => setFieldPrefix(e.target.value)}
                    placeholder="e.g. join_ or src_"
                    className={`w-full rounded-lg px-2.5 py-1.5 text-xs font-mono border focus:outline-none focus:border-amber-500 ${
                      theme === 'light' ? 'bg-white border-[#C2D2C2]' : 'bg-[#0C1312] border-stone-700'
                    }`}
                  />
                </div>

                <div>
                  <label className="block text-[11px] font-mono text-stone-500 mb-1 font-semibold">
                    {lang === 'fr' ? 'Nom de la nouvelle couche créée :' : 'New Output Layer Name :'}
                  </label>
                  <input
                    type="text"
                    value={outputName}
                    onChange={(e) => setOutputName(e.target.value)}
                    placeholder="e.g. parcels_enriched"
                    className={`w-full rounded-lg px-2.5 py-1.5 text-xs font-mono border focus:outline-none focus:border-amber-500 ${
                      theme === 'light' ? 'bg-white border-[#C2D2C2]' : 'bg-[#0C1312] border-stone-700'
                    }`}
                  />
                </div>
              </div>
            </div>
          )}

          {/* COMPLETED FULL-DATASET RESULT BANNER */}
          {completedSummary && (
            <div className={`p-4 rounded-[8px] border space-y-2 ${
              theme === 'light'
                ? 'bg-[#eefbf5] border-[#3ecf8e] text-[#171717]'
                : 'bg-[#3ecf8e]/12 border-[#3ecf8e]/60 text-white'
            }`}>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 font-display font-semibold text-xs">
                  <CheckCircle2 className="w-4 h-4 text-[#24b47e] shrink-0" />
                  <span>
                    {lang === 'fr'
                      ? `Jointure terminée : ${completedSummary.dataset.name}`
                      : `Join complete: ${completedSummary.dataset.name}`}
                  </span>
                </div>
                <span className="font-mono text-xs font-semibold text-[#146c4d] dark:text-[#3ecf8e]">
                  {completedSummary.matchedCount.toLocaleString()} / {completedSummary.targetCount.toLocaleString()} ({completedSummary.matchPercentage}%)
                </span>
              </div>
              <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] font-mono opacity-85">
                <span>
                  {lang === 'fr' ? 'Exactes' : 'Exact'}: {(completedSummary.exactMatchedCount ?? (completedSummary.matchedCount - completedSummary.fuzzyMatchedCount)).toLocaleString()}
                </span>
                {completedSummary.fuzzyMatchedCount > 0 && (
                  <span>
                    {lang === 'fr' ? 'Floues' : 'Fuzzy'}: {completedSummary.fuzzyMatchedCount.toLocaleString()}
                  </span>
                )}
                <span>
                  {lang === 'fr' ? 'Non appariées' : 'Unmatched'}: {completedSummary.unmatchedCount.toLocaleString()}
                </span>
                <span>
                  {lang === 'fr' ? 'Lignes créées' : 'Output rows'}: {completedSummary.dataset.featureCount.toLocaleString()}
                </span>
              </div>
            </div>
          )}

          {/* LIVE MATCH STATISTICS & PREVIEW */}
          {previewSummary && (
            <div className={`p-4 rounded-[8px] border space-y-3 ${
              theme === 'light' ? 'bg-white border-[#dfdfdf]' : 'bg-[#1c1c1c] border-[#2e2e2e]'
            }`}>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-display font-semibold text-xs flex items-center space-x-1.5">
                  <Sparkles className="w-3.5 h-3.5 text-[#24b47e]" />
                  <span>
                    {previewSummary.isEstimate
                      ? (lang === 'fr' ? 'Estimation (échantillon représentatif) :' : 'Preview Estimate (stratified sample) :')
                      : (lang === 'fr' ? 'Comptage exact sur tout le jeu :' : 'Exact Full-Dataset Match Count :')}
                  </span>
                </span>

                <div className="flex flex-wrap items-center gap-2 text-[11px] font-mono">
                  <span className="text-[#146c4d] dark:text-[#3ecf8e] font-semibold">
                    {previewSummary.isEstimate
                      ? `~${(previewSummary.estimatedMatchedCount ?? previewSummary.matchedCount).toLocaleString()} / ${previewSummary.targetCount.toLocaleString()} (${previewSummary.matchPercentage}%)`
                      : `${previewSummary.matchedCount.toLocaleString()} / ${previewSummary.targetCount.toLocaleString()} (${previewSummary.matchPercentage}%)`}
                  </span>
                  {previewSummary.fuzzyMatchedCount > 0 && (
                    <span className={theme === 'light' ? 'text-[#525252]' : 'text-[#a3a3a3]'}>
                      {previewSummary.fuzzyMatchedCount.toLocaleString()} {lang === 'fr' ? 'floues' : 'fuzzy'}
                      {previewSummary.isEstimate ? (lang === 'fr' ? ' dans l\'échantillon' : ' in sample') : ''}
                    </span>
                  )}
                  <span>·</span>
                  <span className="text-[#707070]">
                    {previewSummary.isEstimate && previewSummary.sampleCount
                      ? (lang === 'fr'
                        ? `échantillon ${previewSummary.matchedCount.toLocaleString()}/${previewSummary.sampleCount.toLocaleString()}`
                        : `sample ${previewSummary.matchedCount.toLocaleString()}/${previewSummary.sampleCount.toLocaleString()}`)
                      : `${previewSummary.unmatchedCount.toLocaleString()} ${lang === 'fr' ? 'non appariées' : 'unmatched'}`}
                  </span>
                  <span>·</span>
                  <span className="text-[#707070]">
                    {(previewSummary.estimatedOutputCount ?? previewSummary.dataset.featureCount).toLocaleString()} {lang === 'fr' ? 'entités en sortie' : 'output rows'}
                  </span>
                </div>
              </div>

              {/* Match Diagnostics when unmatched keys exist or duplicate keys exist */}
              {((previewSummary.unmatchedTargetKeySamples && previewSummary.unmatchedTargetKeySamples.length > 0 && previewSummary.matchPercentage < 100) ||
                (previewSummary.duplicateSourceKeyCount ?? 0) > 0) && (
                <div className={`px-3 py-2 rounded-[6px] border text-[11px] font-mono space-y-1 ${
                  theme === 'light'
                    ? 'bg-[#fafafa] border-[#ededed] text-[#525252]'
                    : 'bg-[#202020] border-[#2e2e2e] text-[#a3a3a3]'
                }`}>
                  {previewSummary.unmatchedTargetKeySamples && previewSummary.unmatchedTargetKeySamples.length > 0 && previewSummary.matchPercentage < 100 && (
                    <div className="flex flex-wrap gap-x-4 gap-y-1">
                      <span>
                        <strong className="font-semibold">{lang === 'fr' ? 'Ex. clés cibles non appariées :' : 'Unmatched target keys:'}</strong>{' '}
                        {previewSummary.unmatchedTargetKeySamples.join(', ')}
                      </span>
                      {previewSummary.sourceKeySamples && previewSummary.sourceKeySamples.length > 0 && (
                        <span>
                          <strong className="font-semibold">{lang === 'fr' ? 'Ex. clés source :' : 'Sample source keys:'}</strong>{' '}
                          {previewSummary.sourceKeySamples.join(', ')}
                        </span>
                      )}
                    </div>
                  )}
                  {(previewSummary.duplicateSourceKeyCount ?? 0) > 0 && (
                    <div>
                      <strong className="font-semibold">{lang === 'fr' ? 'Clés source en doublon :' : 'Duplicate source keys:'}</strong>{' '}
                      {(previewSummary.duplicateSourceKeyCount ?? 0).toLocaleString()} (first match used per key)
                    </div>
                  )}
                </div>
              )}

              {/* Sample Table */}
              <div className={`rounded-[6px] border overflow-x-auto ${
                theme === 'light' ? 'border-[#dfdfdf]' : 'border-[#2e2e2e]'
              }`}>
                <table className="w-full text-left text-[11px] font-mono border-collapse">
                  <thead className={theme === 'light' ? 'bg-[#fafafa]' : 'bg-[#202020]'}>
                    <tr>
                      <th className="p-2 text-[#707070] font-medium border-b border-[#ededed] dark:border-[#2e2e2e]">#</th>
                      {previewSummary.dataset.fields.slice(0, 5).map(f => (
                        <th key={f.name} className="p-2 text-[#171717] dark:text-[#e5e5e5] font-semibold border-b border-[#ededed] dark:border-[#2e2e2e] truncate max-w-[120px]">
                          {f.name}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#ededed] dark:divide-[#2e2e2e]">
                    {previewSummary.sampleRows.slice(0, 4).map((row, idx) => (
                      <tr key={idx} className={theme === 'light' ? 'hover:bg-[#fafafa]' : 'hover:bg-[#2a2a2a]/60'}>
                        <td className="p-2 text-[#707070]">{idx + 1}</td>
                        {previewSummary.dataset.fields.slice(0, 5).map(f => (
                          <td key={f.name} className="p-2 text-[#171717] dark:text-[#e5e5e5] truncate max-w-[120px]">
                            {String(row[f.name] ?? '—')}
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {errorMsg && (
            <div className="p-3 rounded-[6px] bg-rose-950/40 border border-rose-800/60 text-rose-300 text-xs flex items-center space-x-2">
              <AlertCircle className="w-4 h-4 shrink-0 text-rose-400" />
              <span>{errorMsg}</span>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className={`p-4 border-t flex items-center justify-between ${
          theme === 'light' ? 'bg-[#F3F8F1] border-[#D4DFD3]' : 'bg-[#0C1412] border-stone-800'
        }`}>
          <div className="text-xs font-mono text-[#707070]">
            {completedSummary ? (
              <span>
                {lang === 'fr'
                  ? `+${selectedSourceFields.size} attributs ajoutés sur ${completedSummary.dataset.featureCount.toLocaleString()} entités`
                  : `+${selectedSourceFields.size} fields added to ${completedSummary.dataset.featureCount.toLocaleString()} features`}
              </span>
            ) : previewSummary ? (
              <span>
                {lang === 'fr'
                  ? `+${selectedSourceFields.size} attributs sur ${(previewSummary.estimatedOutputCount ?? previewSummary.dataset.featureCount).toLocaleString()} entités`
                  : `+${selectedSourceFields.size} fields on ${(previewSummary.estimatedOutputCount ?? previewSummary.dataset.featureCount).toLocaleString()} features`}
              </span>
            ) : null}
          </div>

          <div className="flex items-center space-x-2">
            <button
              type="button"
              onClick={onClose}
              className={`px-4 py-2 rounded-[6px] text-xs font-medium border transition-colors ${
                theme === 'light' ? 'bg-white border-[#dfdfdf] hover:bg-[#fafafa] text-[#171717]' : 'bg-[#1c1c1c] border-[#363636] hover:bg-[#2a2a2a] text-[#e5e5e5]'
              }`}
            >
              {completedSummary ? (lang === 'fr' ? 'Fermer' : 'Done') : (lang === 'fr' ? 'Annuler' : 'Cancel')}
            </button>

            <button
              type="button"
              onClick={handleExecute}
              disabled={isProcessing || !targetDataset || !sourceDataset}
              className="flex items-center space-x-2 px-5 py-2 rounded-[6px] text-xs font-medium bg-[#3ecf8e] hover:bg-[#24b47e] text-[#171717] disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
            >
              <GitMerge className="w-3.5 h-3.5" />
              <span>
                {isProcessing
                  ? (lang === 'fr' ? 'Jointure en cours...' : 'Joining...')
                  : completedSummary
                    ? (lang === 'fr' ? 'Relancer la jointure' : 'Run Join Again')
                    : (lang === 'fr' ? 'Exécuter la jointure' : 'Execute Join')}
              </span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
