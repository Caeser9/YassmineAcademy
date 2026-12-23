import { t } from '@/lib/i18n';

/**
 * The page loader: the logo, transparent at first, fills up step by step from left to right.
 * `fullScreen` covers the whole window (a dashboard opening); otherwise it fills the page area.
 * The label is read by screen readers only.
 */
export function PageLoader({ label = t('Loading…'), fullScreen = false }: Readonly<{ label?: string; fullScreen?: boolean }>) {
  return (
    <div className={`page-loader${fullScreen ? ' page-loader-full' : ''}`} role="status" aria-live="polite">
      <div className="page-loader-logo" aria-hidden="true">
        <span className="page-loader-ghost" />
        <span className="page-loader-fill" />
      </div>
      <span className="visually-hidden">{label}</span>
    </div>
  );
}

/** While the text says "Loading…", in the language of the site, the loader; afterwards the text (an error to show). */
export function LoadingState({ message, fullScreen = false }: Readonly<{ message: string; fullScreen?: boolean }>) {
  if (message.startsWith(t('Loading'))) return <PageLoader label={message} fullScreen={fullScreen} />;
  return <p className="signup-feedback form-error" role="status">{message}</p>;
}
