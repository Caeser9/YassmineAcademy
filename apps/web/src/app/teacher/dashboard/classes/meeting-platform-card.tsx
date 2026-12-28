import { t } from '@/lib/i18n';

export function MeetingPlatformCard() {
  return <section className="google-card google-card-connected" aria-labelledby="meeting-platform-title">
    <div className="google-card-icon" aria-hidden="true">📹</div>
    <div className="google-card-text">
      <p className="dashboard-card-label">{t('Video lessons')}</p>
      <h2 id="meeting-platform-title">{t('Jitsi Meet is ready')}</h2>
      <p>{t('A private room is generated for each session. Students receive the link five minutes before it starts.')}{' '}{t('Sign in to Jitsi with the teacher account the first time; students join as guests.')}</p>
    </div>
  </section>;
}
