/** A labelled progress bar (seats taken, sessions done, units open). */
export function Meter({ value, max, label }: { value: number; max: number; label: string }) {
  const percent = max ? Math.min(100, Math.round((value / max) * 100)) : 0;
  return <div className="class-meter">
    <div className="class-meter-label"><span>{label}</span><strong>{value}/{max}</strong></div>
    <div className="class-meter-track" role="progressbar" aria-label={label} aria-valuemin={0} aria-valuemax={max} aria-valuenow={value}><span style={{ width: `${percent}%` }} /></div>
  </div>;
}
