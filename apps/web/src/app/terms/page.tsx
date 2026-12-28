import type { Metadata } from 'next';
import { site } from '@/lib/site';
import { Fill, LegalPage } from '../components/site-shell';

export const metadata: Metadata = { title: `Conditions d'utilisation | ${site.name}`, alternates: { canonical: '/terms' }, ...(site.legalDraft ? { robots: { index: false } } : {}) };

export default function TermsPage() {
  return <LegalPage title="Conditions d'utilisation" intro={`Ces conditions expliquent comment fonctionnent les cours et la plateforme ${site.name}. En créant un compte, vous les acceptez.`}>
    <h2>1. Qui sommes-nous ?</h2>
    <p>{site.name} propose des cours d'anglais et du soutien scolaire en ligne. Responsable : <Fill value={site.owner} what="nom du responsable" />, <Fill value={site.address} what="adresse" />. Contact : <Fill value={site.email} what="e-mail de contact" />{site.phone ? `, ${site.phone}` : ''}.</p>

    <h2>2. Votre compte</h2>
    <ul>
      <li>Les informations données à l'inscription doivent être exactes et à jour.</li>
      <li>Le mot de passe est personnel. Ne le partagez pas en dehors de la famille.</li>
      <li>Un compte correspond à un seul élève.</li>
    </ul>

    <h2>3. Élèves de moins de 18 ans</h2>
    <p>Le compte d'un mineur est créé par son parent ou son tuteur légal, ou avec son accord. Le parent donne son nom et son téléphone, accepte ces conditions pour l'enfant et reste responsable de l'utilisation du compte et des paiements.</p>

    <h2>4. Les cours</h2>
    <ul>
      <li>Les cours ont lieu en direct dans la salle de réunion vidéo de Yassmine Academy, aux jours et heures de la classe.</li>
      <li>Les cours d'anglais se font en petit groupe ou en individuel. Le soutien scolaire se fait en groupe.</li>
      <li>Une demande pour rejoindre un groupe est acceptée ou refusée par l'enseignante, selon le niveau et les places.</li>
      <li>L'enseignante peut modifier un horaire ou annuler une séance. Une séance annulée par l'enseignante n'est pas comptée.</li>
    </ul>

    <h2>5. Prix et paiement</h2>
    <ul>
      <li>Les prix sont indiqués en dinars tunisiens, par élève et par séance. Le prix appliqué est celui affiché au moment où vous déclarez le paiement.</li>
      <li>Les séances se paient à l'avance, avec l'un des moyens indiqués dans votre compte. Elles sont ajoutées quand l'enseignante a confirmé la réception de l'argent.</li>
      <li>Un reçu est disponible pour chaque paiement confirmé.</li>
      <li>Sans séance d'avance, l'élève ne peut pas rejoindre le cours, sauf accord de l'enseignante. Une séance suivie avec cet accord reste à payer.</li>
      <li>Les séances payées n'ont pas de date limite pour le moment.</li>
      <li>Remboursement des séances payées et non utilisées : <Fill value={site.refund} what="règle de remboursement" />.</li>
    </ul>

    <h2>6. Absences</h2>
    <p>Une absence annoncée dans le compte au moins 12 heures avant le début de la séance est gratuite. Annoncée plus tard, ou pas du tout, la séance est comptée. L'enseignante peut faire une exception.</p>

    <h2>7. Règles de respect</h2>
    <ul>
      <li>Respecter l'enseignante et les autres élèves.</li>
      <li>Ne pas partager le lien d'une réunion avec une autre personne.</li>
      <li>Ne pas enregistrer, photographier ni diffuser un cours, car d'autres élèves, souvent mineurs, y participent.</li>
    </ul>
    <p>En cas de comportement grave ou répété, l'accès aux cours peut être suspendu, après en avoir parlé avec l'élève ou son parent.</p>

    <h2>8. Documents de cours</h2>
    <p>Les supports de cours sont réservés à l'usage personnel de l'élève. Ils ne peuvent être ni vendus ni publiés sans accord.</p>

    <h2>9. Fonctionnement du site</h2>
    <p>Nous faisons de notre mieux pour que la plateforme fonctionne bien, mais une panne ou un problème de connexion reste possible. Si une séance ne peut pas avoir lieu de notre fait, elle n'est pas comptée.</p>

    <h2>10. Données personnelles</h2>
    <p>La page <a href="/privacy">Protection des données</a> explique quelles informations sont gardées et quels sont vos droits.</p>

    <h2>11. Changements et droit applicable</h2>
    <p>Si ces conditions changent de façon importante, les familles sont prévenues avant. Le droit tunisien s'applique. En cas de désaccord, contactez-nous d'abord pour chercher une solution.</p>
  </LegalPage>;
}
