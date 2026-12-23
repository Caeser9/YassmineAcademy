'use client';

import { Fragment, useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { lazyText, t } from '@/lib/i18n';

/*
 * Formatted text for homework and vocabulary, stored as plain text with a few marks:
 *   **bold**   *italic*   __underlined__
 *   "- " at the start of a line: bulleted list; "1. ": numbered list.
 * It is shown with React elements only, never as HTML, so a text can never inject a tag.
 * Older texts without marks are shown as they are.
 */

// ---------- Display ----------

const INLINE = /(\*\*[^\n]+?\*\*|__[^\n]+?__|\*[^*\n]+?\*)/;

function inline(text: string, key = ''): ReactNode[] {
  return text.split(INLINE).filter(Boolean).map((part, index) => {
    const k = `${key}${index}`;
    if (part.length > 4 && part.startsWith('**') && part.endsWith('**')) return <strong key={k}>{inline(part.slice(2, -2), `${k}-`)}</strong>;
    if (part.length > 4 && part.startsWith('__') && part.endsWith('__')) return <u key={k}>{inline(part.slice(2, -2), `${k}-`)}</u>;
    if (part.length > 2 && part.startsWith('*') && part.endsWith('*')) return <em key={k}>{inline(part.slice(1, -1), `${k}-`)}</em>;
    return <Fragment key={k}>{part}</Fragment>;
  });
}

const BULLET = /^\s*[-•]\s+/;
const NUMBER = /^\s*\d+[.)]\s+/;

/** Shows a formatted text. */
export function RichText({ text, className }: Readonly<{ text: string; className?: string }>) {
  const blocks: ReactNode[] = [];
  const lines = text.replace(/\r\n/g, '\n').split('\n');
  for (let i = 0; i < lines.length;) {
    const line = lines[i]!;
    const list = BULLET.test(line) ? BULLET : NUMBER.test(line) ? NUMBER : null;
    if (list) {
      const items: string[] = [];
      while (i < lines.length && list.test(lines[i]!)) items.push(lines[i++]!.replace(list, ''));
      const List = list === BULLET ? 'ul' : 'ol';
      blocks.push(<List key={i}>{items.map((item, n) => <li key={n}>{inline(item, `${i}-${n}-`)}</li>)}</List>);
      continue;
    }
    if (line.trim()) blocks.push(<p key={i}>{inline(line, `${i}-`)}</p>);
    i += 1;
  }
  return <div className={`rich-text${className ? ` ${className}` : ''}`}>{blocks}</div>;
}

/** The text without its marks, for searching and for counting what the reader sees. */
export function richTextPlain(text: string) {
  return text.replace(/\*\*|__|\*/g, '').replace(/^\s*([-•]|\d+[.)])\s+/gm, '');
}

// ---------- Editing ----------

type Mark = 'bold' | 'italic' | 'underline';
const markOf: Record<string, Mark> = { B: 'bold', STRONG: 'bold', I: 'italic', EM: 'italic', U: 'underline' };
const wrap: Record<Mark, string> = { bold: '**', italic: '*', underline: '__' };

/** Turns the editor's content into the stored text. */
function serialize(root: HTMLElement) {
  const lines: string[] = [];
  let current = '';
  const flush = () => { lines.push(current); current = ''; };

  const inlineText = (node: Node, marks: Mark[] = []): string => {
    if (node.nodeType === Node.TEXT_NODE) return (node.textContent ?? '').replace(/ /g, ' ').replace(/\n/g, ' ');
    if (!(node instanceof HTMLElement)) return '';
    if (node.tagName === 'BR') return '\n';
    let mark = markOf[node.tagName];
    // Formatting applied as a style (some browsers) counts too.
    if (!mark && node.style.fontWeight && (node.style.fontWeight === 'bold' || Number(node.style.fontWeight) >= 600)) mark = 'bold';
    if (!mark && node.style.fontStyle === 'italic') mark = 'italic';
    if (!mark && node.style.textDecoration.includes('underline')) mark = 'underline';
    const inner = [...node.childNodes].map((child) => inlineText(child, mark && !marks.includes(mark) ? [...marks, mark] : marks)).join('');
    if (!mark || marks.includes(mark) || !inner.trim()) return inner;
    // Spaces stay outside the marks, otherwise "** word**" would not be read as bold.
    const [, before, core, after] = inner.match(/^(\s*)([\s\S]*?)(\s*)$/)!;
    return core.split('\n').map((part) => part.trim() ? `${before}${wrap[mark!]}${part}${wrap[mark!]}${after}` : part).join('\n');
  };

  const block = (node: Node) => {
    if (node instanceof HTMLElement && (node.tagName === 'UL' || node.tagName === 'OL')) {
      if (current) flush();
      // Empty items (a last Enter in the list) are left out.
      [...node.children].map((li) => inlineText(li).replace(/\n/g, ' ').trim()).filter((item) => item.replace(/\*|_/g, '').trim())
        .forEach((item, index) => { lines.push(`${node.tagName === 'UL' ? '- ' : `${index + 1}. `}${item}`); });
      return;
    }
    if (node instanceof HTMLElement && /^(DIV|P|H[1-6]|BLOCKQUOTE)$/.test(node.tagName)) {
      if (current) flush();
      if ([...node.childNodes].some((child) => child instanceof HTMLElement && /^(UL|OL|DIV|P)$/.test(child.tagName))) node.childNodes.forEach(block);
      else { current = inlineText(node).replace(/\n$/, ''); for (const part of current.split('\n')) lines.push(part); current = ''; }
      return;
    }
    const text = inlineText(node);
    const parts = text.split('\n');
    current += parts[0];
    for (const part of parts.slice(1)) { flush(); current = part; }
  };

  root.childNodes.forEach(block);
  if (current) flush();
  // No empty lines at the start or the end, at most one in a row.
  return lines.map((line) => line.replace(/\s+$/, '')).join('\n').replace(/\n{3,}/g, '\n\n').trim();
}

const tools: { command: string; label: string; icon: ReactNode; shortcut?: string }[] = lazyText([
  { command: 'bold', label: 'Bold', shortcut: 'Ctrl+B', icon: <strong>B</strong> },
  { command: 'italic', label: 'Italic', shortcut: 'Ctrl+I', icon: <em>I</em> },
  { command: 'underline', label: 'Underline', shortcut: 'Ctrl+U', icon: <u>U</u> },
  { command: 'insertUnorderedList', label: 'Bulleted list', icon: <svg viewBox="0 0 20 20" width="18" height="18" fill="currentColor" aria-hidden="true"><circle cx="4" cy="5" r="1.6" /><circle cx="4" cy="10" r="1.6" /><circle cx="4" cy="15" r="1.6" /><rect x="8" y="4.2" width="10" height="1.6" rx=".8" /><rect x="8" y="9.2" width="10" height="1.6" rx=".8" /><rect x="8" y="14.2" width="10" height="1.6" rx=".8" /></svg> },
  { command: 'insertOrderedList', label: 'Numbered list', icon: <svg viewBox="0 0 20 20" width="18" height="18" fill="currentColor" aria-hidden="true"><text x="1.5" y="7" fontSize="6" fontWeight="700" fontFamily="Arial">1</text><text x="1.5" y="16.5" fontSize="6" fontWeight="700" fontFamily="Arial">2</text><rect x="8" y="4.2" width="10" height="1.6" rx=".8" /><rect x="8" y="13.7" width="10" height="1.6" rx=".8" /></svg> },
]);

/**
 * A small text editor: bold, italic, underline and lists, with a counter.
 * `value` is the stored text; giving an empty value clears the editor (after sending).
 */
export function RichTextEditor({ label, value, onChange, maxLength, required = false, placeholder, rows = 5, disabled = false }: Readonly<{
  label: string; value: string; onChange: (value: string) => void; maxLength: number; required?: boolean; placeholder?: string; rows?: number; disabled?: boolean;
}>) {
  const editor = useRef<HTMLDivElement>(null);
  const id = useId();
  const [active, setActive] = useState<Record<string, boolean>>({});

  useEffect(() => { if (!value && editor.current && editor.current.textContent) editor.current.innerHTML = ''; }, [value]);

  const refresh = () => {
    const state: Record<string, boolean> = {};
    for (const tool of tools) { try { state[tool.command] = document.queryCommandState(tool.command); } catch { state[tool.command] = false; } }
    setActive(state);
  };
  const changed = () => { if (editor.current) onChange(serialize(editor.current)); refresh(); };
  const apply = (command: string) => {
    if (disabled) return;
    editor.current?.focus();
    document.execCommand(command);
    changed();
  };

  // Pasted text arrives without its colours, fonts or images.
  const paste = (event: React.ClipboardEvent) => {
    event.preventDefault();
    document.execCommand('insertText', false, event.clipboardData.getData('text/plain'));
  };

  const over = value.length > maxLength;

  return (
    <div className={`rich-editor${disabled ? ' is-disabled' : ''}${over ? ' is-over' : ''}`}>
      <span className="rich-editor-label" id={`${id}-label`}>{label}{required ? null : <span className="rich-editor-optional">{t('optional')}</span>}</span>
      <div className="rich-editor-box">
        <div className="rich-editor-toolbar" role="toolbar" aria-label={t('{label} formatting', { label })}>
          {tools.map((tool, index) => <Fragment key={tool.command}>
            {index === 3 ? <span className="rich-editor-separator" aria-hidden="true" /> : null}
            <button type="button" className="rich-editor-tool" aria-label={tool.label} title={tool.shortcut ? `${tool.label} (${tool.shortcut})` : tool.label} aria-pressed={Boolean(active[tool.command])} disabled={disabled}
              onMouseDown={(event) => event.preventDefault()} onClick={() => apply(tool.command)}>{tool.icon}</button>
          </Fragment>)}
        </div>
        <div ref={editor} className="rich-editor-area" contentEditable={!disabled} suppressContentEditableWarning role="textbox" aria-multiline="true"
          aria-labelledby={`${id}-label`} aria-describedby={`${id}-count`} aria-required={required} aria-invalid={over || undefined} data-placeholder={placeholder}
          style={{ minHeight: `${rows * 1.6 + 1.5}rem` }} onInput={changed} onKeyUp={refresh} onMouseUp={refresh} onFocus={refresh} onPaste={paste} />
      </div>
      <small id={`${id}-count`} className="rich-editor-count" aria-live="polite">{over ? t('Too long: shorten it by {v0} characters.', { v0: value.length - maxLength }) : `${value.length} / ${maxLength}`}</small>
    </div>
  );
}
