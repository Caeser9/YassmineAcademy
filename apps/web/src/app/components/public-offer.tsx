'use client';

import { useEffect, useState } from 'react';
import type { PublicOfferResponse } from '@yassmine/shared';
import { formatLabels } from './track-fields';
import { t } from '@/lib/i18n';

/** The active services kept by the teacher, so the home page is never out of date. Prices are only shown with an account. */
export function PublicOffer() {
  const [offer, setOffer] = useState<PublicOfferResponse | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    void fetch(`${process.env.NEXT_PUBLIC_API_URL ?? '/api'}/v1/public/offer`, { credentials: 'omit' })
      .then(async (response) => { if (!response.ok) throw new Error(); setOffer(await response.json() as PublicOfferResponse); })
      .catch(() => setFailed(true));
  }, []);
  if (failed) return <p className="offer-note">{t('The services cannot be shown right now. You will find them when you create your account.')}</p>;
  if (!offer) return <p className="offer-note" role="status">{t('Loading the services…')}</p>;
  return <ul className="offer-grid">{offer.services.map((service) => <li key={service.id} className="offer-card">
    <h3>{service.name}</h3>
    {service.description ? <ul className="offer-topics">{service.description.split('\n').filter((line) => line.trim()).map((line) => <li key={line}>{line}</li>)}</ul> : null}
    <p className="offer-formats">{service.formats.map((format, index) => index ? formatLabels[format].toLowerCase() : formatLabels[format]).join(` ${t('or')} `)}</p>
  </li>)}</ul>;
}
