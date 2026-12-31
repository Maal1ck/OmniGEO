/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useEffect, useId, useMemo, useRef, useState } from 'react';
import { Check, ChevronDown } from 'lucide-react';
import { useTheme } from '../core/theme';

export interface UiSelectOption {
  value: string;
  label: string;
  sublabel?: string;
  disabled?: boolean;
  swatches?: string[];
}

interface UiSelectProps {
  value: string;
  onChange: (value: string) => void;
  options: UiSelectOption[];
  placeholder?: string;
  ariaLabel?: string;
  className?: string;
  menuClassName?: string;
  disabled?: boolean;
  id?: string;
  compact?: boolean;
}

/**
 * Custom accessible dropdown matching OmniGeo's monochrome + emerald (#3ecf8e) UI/UX.
 */
export const UiSelect: React.FC<UiSelectProps> = ({
  value,
  onChange,
  options,
  placeholder = 'Select…',
  ariaLabel,
  className = '',
  menuClassName = '',
  disabled = false,
  id,
  compact = false,
}) => {
  const { theme } = useTheme();
  const isLight = theme === 'light';
  const generatedId = useId();
  const triggerId = id || generatedId;
  const [open, setOpen] = useState(false);
  const [openUp, setOpenUp] = useState(false);
  const [activeIndex, setActiveIndex] = useState(-1);
  const rootRef = useRef<HTMLDivElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);

  const selectedOption = useMemo(
    () => options.find((opt) => opt.value === value) || null,
    [options, value],
  );

  useEffect(() => {
    if (!open) return;
    const handlePointer = (e: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const handleEscape = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', handlePointer);
    document.addEventListener('keydown', handleEscape);
    return () => {
      document.removeEventListener('mousedown', handlePointer);
      document.removeEventListener('keydown', handleEscape);
    };
  }, [open]);

  const toggleOpen = () => {
    if (disabled) return;
    if (!open && rootRef.current) {
      const rect = rootRef.current.getBoundingClientRect();
      const spaceBelow = window.innerHeight - rect.bottom;
      setOpenUp(spaceBelow < 240 && rect.top > spaceBelow);
      const currentIdx = options.findIndex((o) => o.value === value);
      setActiveIndex(currentIdx >= 0 ? currentIdx : 0);
    }
    setOpen((prev) => !prev);
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLButtonElement>) => {
    if (disabled) return;
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (!open) {
        toggleOpen();
        return;
      }
      setActiveIndex((prev) => {
        for (let i = prev + 1; i < options.length; i++) {
          if (!options[i].disabled) return i;
        }
        return prev;
      });
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      if (!open) {
        toggleOpen();
        return;
      }
      setActiveIndex((prev) => {
        for (let i = prev - 1; i >= 0; i--) {
          if (!options[i].disabled) return i;
        }
        return prev;
      });
    } else if (e.key === 'Enter' || e.key === ' ') {
      if (open && activeIndex >= 0 && options[activeIndex] && !options[activeIndex].disabled) {
        e.preventDefault();
        onChange(options[activeIndex].value);
        setOpen(false);
      }
    }
  };

  return (
    <div ref={rootRef} className={`relative min-w-0 ${className}`}>
      <button
        id={triggerId}
        type="button"
        role="combobox"
        aria-expanded={open}
        aria-haspopup="listbox"
        aria-label={ariaLabel}
        disabled={disabled}
        onClick={toggleOpen}
        onKeyDown={handleKeyDown}
        className={`w-full flex items-center justify-between gap-2 rounded-[6px] border text-left transition-colors disabled:opacity-45 disabled:cursor-not-allowed ${
          compact ? 'h-8 px-2.5 text-xs' : 'h-9 px-3 text-xs'
        } ${
          open
            ? isLight
              ? 'border-[#3ecf8e] bg-white text-[#171717] ring-2 ring-[#3ecf8e]/20'
              : 'border-[#3ecf8e] bg-[#1c1c1c] text-white ring-2 ring-[#3ecf8e]/20'
            : isLight
              ? 'border-[#dfdfdf] bg-white text-[#171717] hover:border-[#c7c7c7]'
              : 'border-[#363636] bg-[#1c1c1c] text-white hover:border-[#4d4d4d]'
        }`}
      >
        <span className="flex items-center gap-2 min-w-0 flex-1 truncate">
          {selectedOption?.swatches && selectedOption.swatches.length > 0 && (
            <span className="inline-flex items-center gap-0.5 shrink-0">
              {selectedOption.swatches.slice(0, 4).map((color, idx) => (
                <span
                  key={`${color}-${idx}`}
                  className="w-2.5 h-2.5 rounded-[2px]"
                  style={{ backgroundColor: color }}
                />
              ))}
            </span>
          )}
          <span className={`truncate ${selectedOption ? '' : isLight ? 'text-[#9a9a9a]' : 'text-[#707070]'}`}>
            {selectedOption ? selectedOption.label : placeholder}
          </span>
        </span>
        <ChevronDown
          className={`w-3.5 h-3.5 shrink-0 transition-transform duration-150 ${
            isLight ? 'text-[#707070]' : 'text-[#9a9a9a]'
          } ${open ? 'rotate-180' : ''}`}
        />
      </button>

      {open && (
        <div
          ref={menuRef}
          role="listbox"
          className={`absolute z-[180] min-w-full w-max max-w-[320px] max-h-64 overflow-y-auto overscroll-contain rounded-[8px] border p-1 ${
            openUp ? 'bottom-full mb-1' : 'top-full mt-1'
          } start-0 ${
            isLight
              ? 'bg-white border-[#dfdfdf] text-[#171717] shadow-[0_8px_24px_rgba(0,0,0,0.08)]'
              : 'bg-[#202020] border-[#363636] text-white shadow-[0_8px_24px_rgba(0,0,0,0.45)]'
          } ${menuClassName}`}
        >
          {options.length === 0 ? (
            <div className={`px-2.5 py-2 text-xs ${isLight ? 'text-[#9a9a9a]' : 'text-[#707070]'}`}>
              No options
            </div>
          ) : (
            options.map((opt, idx) => {
              const isSelected = opt.value === value;
              const isHighlighted = idx === activeIndex;
              return (
                <button
                  key={`${opt.value}-${idx}`}
                  type="button"
                  role="option"
                  aria-selected={isSelected}
                  disabled={opt.disabled}
                  onMouseEnter={() => setActiveIndex(idx)}
                  onClick={() => {
                    if (opt.disabled) return;
                    onChange(opt.value);
                    setOpen(false);
                  }}
                  className={`w-full flex items-center justify-between gap-2.5 px-2.5 py-1.5 rounded-[5px] text-xs text-left transition-colors disabled:opacity-40 disabled:cursor-not-allowed ${
                    isSelected
                      ? isLight
                        ? 'bg-[#eefbf5] text-[#146c4d] font-medium'
                        : 'bg-[#3ecf8e]/15 text-[#3ecf8e] font-medium'
                      : isHighlighted
                        ? isLight
                          ? 'bg-[#fafafa] text-[#171717]'
                          : 'bg-[#2a2a2a] text-white'
                        : isLight
                          ? 'text-[#171717] hover:bg-[#fafafa]'
                          : 'text-[#d4d4d4] hover:bg-[#2a2a2a]'
                  }`}
                >
                  <span className="flex items-center gap-2 min-w-0 flex-1">
                    {opt.swatches && opt.swatches.length > 0 && (
                      <span className="inline-flex items-center gap-0.5 shrink-0">
                        {opt.swatches.slice(0, 5).map((color, sIdx) => (
                          <span
                            key={`${color}-${sIdx}`}
                            className="w-2.5 h-2.5 rounded-[2px]"
                            style={{ backgroundColor: color }}
                          />
                        ))}
                      </span>
                    )}
                    <span className="min-w-0 flex-1">
                      <span className="block truncate">{opt.label}</span>
                      {opt.sublabel && (
                        <span className={`block truncate text-[10.5px] font-mono ${isLight ? 'text-[#707070]' : 'text-[#9a9a9a]'}`}>
                          {opt.sublabel}
                        </span>
                      )}
                    </span>
                  </span>
                  {isSelected && <Check className="w-3.5 h-3.5 shrink-0 text-[#24b47e]" />}
                </button>
              );
            })
          )}
        </div>
      )}
    </div>
  );
};
