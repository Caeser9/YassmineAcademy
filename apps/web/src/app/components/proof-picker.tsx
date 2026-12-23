'use client';

import { useEffect, useId, useRef, useState, type DragEvent } from 'react';
import { proofTypes } from './payments';
import { t } from '@/lib/i18n';

const sizeText = (bytes: number) => bytes < 1024 * 1024 ? t('{size} KB', { size: Math.max(1, Math.round(bytes / 1024)) }) : t('{size} MB', { size: (bytes / (1024 * 1024)).toFixed(1).replace('.0', '') });

/**
 * Where a family chooses the proof of a payment: a zone to drop the file on or to click,
 * then a card with a preview, the name, the size, and buttons to change or remove it.
 * `onChoose` checks the file and returns false when it is refused (the zone stays empty).
 */
export function ProofPicker({ file, onChoose, onRemove, disabled = false }: Readonly<{ file: File | null; onChoose: (file: File) => boolean; onRemove: () => void; disabled?: boolean }>) {
  const input = useRef<HTMLInputElement>(null);
  const hintId = useId();
  const [dragging, setDragging] = useState(false);
  const [preview, setPreview] = useState<string | null>(null);

  // A preview for images only, freed as soon as the file changes.
  useEffect(() => {
    if (!file || !file.type.startsWith('image/')) { setPreview(null); return; }
    const url = URL.createObjectURL(file);
    setPreview(url);
    return () => URL.revokeObjectURL(url);
  }, [file]);

  // The form empties the proof after sending: the field forgets the old file too.
  useEffect(() => { if (!file && input.current) input.current.value = ''; }, [file]);

  const take = (chosen: File | undefined) => {
    if (!chosen || disabled) return;
    if (!onChoose(chosen) && input.current) input.current.value = '';
  };
  const drop = (event: DragEvent) => { event.preventDefault(); setDragging(false); take(event.dataTransfer.files?.[0]); };
  const over = (event: DragEvent) => { event.preventDefault(); if (!disabled) setDragging(true); };

  return (
    <div className="proof-picker">
      <span className="proof-picker-label">{t('Proof of payment')} <span className="proof-picker-optional">{t('optional')}</span></span>
      <input ref={input} id={`${hintId}-input`} className="visually-hidden" type="file" accept={proofTypes} disabled={disabled} aria-describedby={hintId}
        onChange={(event) => take(event.target.files?.[0])} />
      {file ? (
        <div className="proof-picker-file">
          <div className="proof-picker-thumb" aria-hidden="true">
            {preview ? <img src={preview} alt="" /> : <span className="proof-picker-pdf">{t('PDF')}</span>}
          </div>
          <div className="proof-picker-info">
            <strong title={file.name}>{file.name}</strong>
            <small>{sizeText(file.size)} · <span className="proof-picker-ready">{t('Ready to send')}</span></small>
          </div>
          <div className="proof-picker-actions">
            <button type="button" className="text-button" disabled={disabled} onClick={() => input.current?.click()}>{t('Change')}</button>
            <button type="button" className="text-button proof-picker-remove" disabled={disabled} onClick={onRemove} aria-label={t('Remove {name}', { name: file.name })}>{t('Remove')}</button>
          </div>
        </div>
      ) : (
        <label htmlFor={`${hintId}-input`} className={`proof-picker-zone${dragging ? ' proof-picker-dragging' : ''}`}
          onDragOver={over} onDragEnter={over} onDragLeave={() => setDragging(false)} onDrop={drop}>
          <span className="proof-picker-icon" aria-hidden="true">
            <svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M12 15V4" /><path d="m7 9 5-5 5 5" /><path d="M5 15v3a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-3" /></svg>
          </span>
          <span className="proof-picker-title"><strong>{dragging ? t('Drop the file here') : t('Choose a file')}</strong>{dragging ? null : t(' or drag it here')}</span>
        </label>
      )}
      <small id={hintId} className="proof-picker-hint">{t('A screenshot of the transfer or a photo of the receipt. JPEG, PNG, WebP or PDF, 5 MB at most. Only your teacher sees it.')}</small>
    </div>
  );
}
