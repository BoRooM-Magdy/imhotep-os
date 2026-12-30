import { useState } from "react";

type SettingItem = {
  id: string;
  label: string;
  description: string;
  type: 'boolean' | 'number' | 'select' | 'string' | 'button';
  value?: any; buttonLabel?: string; onClick?: () => void;
  options?: { label: string; value: any }[];
  min?: number;
  max?: number;
  onChange?: (v: any) => void;
};

type SettingGroup = {
  title: string;
  icon: string;
  items: SettingItem[];
};

function SettingRow({ item }: { item: SettingItem }) {
  const controlId = `setting-${item.id}`;
  const labelId = `${controlId}-label`;
  return (
    <div className="flex items-center justify-between gap-4 py-4 border-b" style={{ borderColor: "rgba(255,255,255,0.05)" }}>
      <div className="flex flex-col flex-1 pr-2 min-w-0">
        {item.type === 'boolean' || item.type === 'button' ? (
          <span id={labelId} className="text-[13px] text-[var(--brand-text)] font-medium">{item.label}</span>
        ) : (
          <label htmlFor={controlId} className="text-[13px] text-[var(--brand-text)] font-medium cursor-pointer">{item.label}</label>
        )}
        <span className="text-[12px] text-[var(--brand-text-muted)] mt-1 leading-relaxed">{item.description}</span>
      </div>
      <div className="shrink-0 flex items-center">
        {item.type === 'boolean' && (
          <button
            type="button"
            role="switch"
            aria-checked={!!item.value}
            aria-labelledby={labelId}
            aria-label={item.label}
            onClick={() => item.onChange?.(!item.value)}
            className="w-11 h-6 rounded-full relative transition-colors duration-200 shrink-0"
            style={{ background: item.value ? "var(--brand-gold)" : "var(--brand-surface-3)", border: "1px solid rgba(212,175,55,0.25)" }}
          >
            <span
              aria-hidden="true"
              className="w-[18px] h-[18px] rounded-full absolute top-1/2 -translate-y-1/2 transition-all duration-200"
              style={{ background: item.value ? "var(--brand-ink-deep)" : "var(--brand-text-muted)", left: item.value ? "calc(100% - 20px)" : 2 }}
            />
          </button>
        )}
        {item.type === 'number' && (
          <input
            id={controlId}
            type="number"
            value={item.value}
            min={item.min}
            max={item.max}
            onChange={e => {
              const val = e.target.value;
              if (val === '') return;
              item.onChange?.(Number(val));
            }}
            onBlur={e => {
              let val = Number(e.target.value);
              if (isNaN(val) || (item.min !== undefined && val < item.min)) val = item.min || 0;
              if (item.max !== undefined && val > item.max) val = item.max;
              item.onChange?.(val);
            }}
            className="w-20 rounded px-2 py-1.5 text-[12px] outline-none text-center"
            style={{ background: "var(--brand-surface-3)", border: "1px solid rgba(212,175,55,0.2)", color: "var(--brand-text)" }}
          />
        )}
        {item.type === 'select' && (
          <select
            id={controlId}
            aria-label={item.label}
            value={item.value}
            onChange={e => item.onChange?.(e.target.value)}
            className="rounded px-2 py-1.5 text-[12px] outline-none"
            style={{ background: "var(--brand-surface-3)", border: "1px solid rgba(212,175,55,0.2)", color: "var(--brand-text)" }}
          >
            {item.options?.map(opt => (
              <option key={opt.value} value={opt.value} style={{ background: "var(--brand-surface-2)", color: "var(--brand-text)" }}>{opt.label}</option>
            ))}
          </select>
        )}
        {item.type === 'string' && (
          <input
            id={controlId}
            type="text"
            value={item.value}
            onChange={e => item.onChange?.(e.target.value)}
            className="w-44 rounded px-2 py-1.5 text-[12px] outline-none"
            style={{ background: "var(--brand-surface-3)", border: "1px solid rgba(212,175,55,0.2)", color: "var(--brand-text)" }}
          />
        )}
        {item.type === 'button' && (
          <button
            type="button"
            onClick={item.onClick}
            className="rounded px-3 py-1.5 min-h-[28px] text-[12px] transition-colors hover:bg-white/10"
            style={{ background: "var(--brand-surface-3)", border: "1px solid rgba(212,175,55,0.25)", color: "var(--brand-gold)" }}
          >
            {item.buttonLabel}
          </button>
        )}
      </div>
    </div>
  );
}

export type EditorSettings = {
  fontSize: number;
  fontFamily: string;
  tabSize: number;
  wordWrap: 'on' | 'off' | 'wordWrapColumn';
  minimap: boolean;
  lineNumbers: 'on' | 'off' | 'relative';
  stickyScroll: boolean;
  bracketPairColorization: boolean;
  renderWhitespace: 'none' | 'boundary' | 'all';
  cursorBlinking: 'blink' | 'smooth' | 'phase' | 'solid';
  formatOnSave: boolean;
  autoSave: boolean;
};

type Props = {
  open: boolean;
  onClose: () => void;
  settings: EditorSettings;
  onChange: (key: keyof EditorSettings, value: any) => void;
  onLogout: () => void;
};

export default function SettingsPanel({ open, onClose, settings, onChange, onLogout }: Props) {
  const [activeGroup, setActiveGroup] = useState("Text Editor");
  const [search, setSearch] = useState("");

  if (!open) return null;

  const groups: SettingGroup[] = [
    {
      title: "Text Editor",
      icon: "T",
      items: [
        { id: "fontSize", label: "Font Size", description: "Controls the font size in pixels.", type: "number", value: settings.fontSize, min: 8, max: 32, onChange: v => onChange('fontSize', v) },
        { id: "fontFamily", label: "Font Family", description: "Controls the font family. e.g. 'JetBrains Mono, monospace'", type: "string", value: settings.fontFamily, onChange: v => onChange('fontFamily', v) },
        { id: "tabSize", label: "Tab Size", description: "The number of spaces a tab is equal to.", type: "number", value: settings.tabSize, min: 1, max: 8, onChange: v => onChange('tabSize', v) },
        { id: "wordWrap", label: "Word Wrap", description: "Controls how lines should wrap.", type: "select", value: settings.wordWrap, options: [{label: 'Off', value: 'off'}, {label: 'On', value: 'on'}, {label: 'Word Wrap Column', value: 'wordWrapColumn'}], onChange: v => onChange('wordWrap', v) },
        { id: "lineNumbers", label: "Line Numbers", description: "Controls the display of line numbers.", type: "select", value: settings.lineNumbers, options: [{label: 'On', value: 'on'}, {label: 'Off', value: 'off'}, {label: 'Relative', value: 'relative'}], onChange: v => onChange('lineNumbers', v) },
        { id: "cursorBlinking", label: "Cursor Blinking", description: "Control the cursor animation style.", type: "select", value: settings.cursorBlinking, options: [{label: 'Blink', value: 'blink'}, {label: 'Smooth', value: 'smooth'}, {label: 'Phase', value: 'phase'}, {label: 'Solid', value: 'solid'}], onChange: v => onChange('cursorBlinking', v) },
        { id: "bracketPairColorization", label: "Bracket Pair Colorization", description: "Enables bracket pair colorization.", type: "boolean", value: settings.bracketPairColorization, onChange: v => onChange('bracketPairColorization', v) },
        { id: "renderWhitespace", label: "Render Whitespace", description: "Controls how whitespace characters are rendered.", type: "select", value: settings.renderWhitespace, options: [{label: 'None', value: 'none'}, {label: 'Boundary', value: 'boundary'}, {label: 'Selection', value: 'selection'}, {label: 'Trailing', value: 'trailing'}, {label: 'All', value: 'all'}], onChange: v => onChange('renderWhitespace', v) },
      ]
    },
    {
      title: "UI & View",
      icon: "U",
      items: [
        { id: "minimap", label: "Minimap", description: "Controls whether the minimap is shown.", type: "boolean", value: settings.minimap, onChange: v => onChange('minimap', v) },
        { id: "stickyScroll", label: "Sticky Scroll", description: "Shows the current scope at the top of the editor.", type: "boolean", value: settings.stickyScroll, onChange: v => onChange('stickyScroll', v) },
      ]
    },
    {
      title: "Files",
      icon: "F",
      items: [
        { id: "formatOnSave", label: "Format On Save", description: "Format a file on save.", type: "boolean", value: settings.formatOnSave, onChange: v => onChange('formatOnSave', v) },
        { id: "autoSave", label: "Auto Save", description: "Controls auto save of editors that have unsaved changes.", type: "boolean", value: settings.autoSave, onChange: v => onChange('autoSave', v) },
      ]
    },
    {
      title: "Account",
      icon: "A",
      items: [
        { id: "account_status", label: "Profile", description: "Signed in locally on this device. Log out to switch profile.", type: "button", buttonLabel: "Log Out", onClick: onLogout }
      ]
    }
  ];

  const allItems = groups.flatMap(g => g.items);
  const filteredItems = search.trim()
    ? allItems.filter(i => i.label.toLowerCase().includes(search.toLowerCase()) || i.description.toLowerCase().includes(search.toLowerCase()))
    : null;

  const displayGroup = groups.find(g => g.title === activeGroup);
  const displayItems = filteredItems || displayGroup?.items || [];

  return (
    <div className="fixed inset-0 z-[9998] flex" style={{ background: "rgba(0,0,0,0.55)", fontFamily: "Outfit, sans-serif" }} onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div role="dialog" aria-modal="true" aria-labelledby="settings-title"
        className="flex flex-1 overflow-hidden w-full"
        style={{ margin: "auto", maxWidth: 900, height: "80vh", background: "var(--brand-surface)", borderRadius: 8, border: "1px solid rgba(212,175,55,0.2)", boxShadow: "0 20px 60px rgba(0,0,0,0.8)" }}>
        {/* Left sidebar — groups */}
        <nav aria-label="Settings sections" className="flex flex-col w-56 border-r shrink-0 overflow-y-auto"
          style={{ background: "var(--brand-surface-2)", borderColor: "rgba(212,175,55,0.12)", scrollbarWidth: "thin", scrollbarColor: "rgba(212,175,55,0.28) transparent" }}>
          <div id="settings-title" className="px-5 py-4 text-[13px] text-[var(--brand-gold)] font-semibold tracking-widest uppercase border-b" style={{ borderColor: "rgba(212,175,55,0.12)" }}>Settings</div>
          <div className="p-2 flex flex-col gap-1">
            {groups.map(g => {
              const active = activeGroup === g.title;
              return (
                <button key={g.title} type="button"
                  aria-current={active ? "page" : undefined}
                  onClick={() => { setActiveGroup(g.title); setSearch(""); }}
                  className="text-left px-3 py-2 min-h-[34px] text-[13px] transition-colors rounded w-full"
                  style={{
                    color: active ? "var(--brand-gold)" : "var(--brand-text-muted)",
                    background: active ? "rgba(212,175,55,0.12)" : "transparent",
                    borderLeft: active ? "2px solid var(--brand-gold)" : "2px solid transparent",
                  }}>
                  {g.title}
                </button>
              );
            })}
          </div>
        </nav>

        {/* Main content */}
        <div className="flex flex-col flex-1 overflow-hidden">
          {/* Top search + close */}
          <div className="flex items-center gap-2 px-4 py-2 border-b shrink-0" style={{ borderColor: "rgba(212,175,55,0.12)" }}>
            <svg aria-hidden="true" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="var(--brand-text-muted)" strokeWidth="2" className="shrink-0"><circle cx="11" cy="11" r="8"></circle><line x1="21" y1="21" x2="16.65" y2="16.65"></line></svg>
            <input
              type="text"
              aria-label="Search settings"
              placeholder="Search settings"
              value={search}
              onChange={e => setSearch(e.target.value)}
              className="flex-1 bg-transparent outline-none text-[12px] py-1.5 text-[var(--brand-text)] placeholder:text-[var(--brand-text-muted)]"
            />
            <button type="button" onClick={onClose} aria-label="Close settings" title="Close settings"
              className="w-8 h-8 flex items-center justify-center rounded hover:bg-[var(--brand-surface-3)] text-[var(--brand-text-muted)] hover:text-[var(--brand-text)]">
              <svg aria-hidden="true" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>
            </button>
          </div>

          {/* Settings list */}
          <div className="flex-1 overflow-y-auto px-6" style={{ scrollbarWidth: "thin", scrollbarColor: "rgba(212,175,55,0.28) transparent" }}>
            {displayItems.map(item => <SettingRow key={item.id} item={item} />)}
          </div>
        </div>
      </div>
    </div>
  );
}
