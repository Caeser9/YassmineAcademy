import type { Metadata } from 'next';
import { site } from '@/lib/site';
import { Fill, LegalPage } from '../components/site-shell';

export const metadata: Metadata = { title: `Protection des données | ${site.name}`, alternates: { canonical: '/privacy' }, ...(site.legalDraft ? { robots: { index: false } } : {}) };

/** Must be kept in step with what the platform really stores and sends. */
export default function PrivacyPage() {
  return <LegalPage title="Protection des données" intro={`Cette page explique quelles informations ${site.name} garde sur vous ou votre enfant, pourquoi, et comment les faire corriger ou supprimer.`}>
    <h2>1. Responsable</h2>
    <p><Fill value={site.owner} what="nom du responsable" />, <Fill value={site.address} what="adresse" />. Contact : <Fill value={site.email} what="e-mail de contact" />. Déclaration auprès de l'Instance nationale de protection des données à caractère personnel (INPDP) : <Fill value={site.inpdp} what="référence de la déclaration" />.</p>

    <h2>2. Les informations gardées</h2>
    <div className="legal-table"><table>
      <thead><tr><th scope="col">Informations</th><th scope="col">Pourquoi</th></tr></thead>
      <tbody>
        <tr><td>E-mail, mot de passe (chiffré, illisible), nom, date de naissance, langue et fuseau horaire</td><td>Créer et protéger le compte, afficher les bons horaires, envoyer les confirmations et les rappels de séance et de devoirs</td></tr>
        <tr><td>Nom et téléphone d'un parent, pour un élève mineur</td><td>Contacter la famille</td></tr>
        <tr><td>Photo de profil, si vous en ajoutez une</td><td>Reconnaître l'élève</td></tr>
        <tr><td>Niveau scolaire ou service choisi, test de niveau, objectif, besoins particuliers indiqués, heures libres</td><td>Proposer la bonne classe</td></tr>
        <tr><td>Classes, présences, absences et leur motif, devoirs, vocabulaire, notes de l'enseignante</td><td>Suivre les cours et les progrès</td></tr>
        <tr><td>Paiements déclarés, références, justificatifs envoyés et reçus</td><td>Confirmer les paiements et tenir le compte des séances</td></tr>
        <tr><td>Connexions au compte : date, adresse IP et navigateur</td><td>Repérer un accès anormal</td></tr>
      </tbody>
    </table></div>
    <p>N'écrivez pas d'information de santé ou très personnelle dans les champs libres si ce n'est pas nécessaire aux cours.</p>

    <h2>3. Qui peut les voir ?</h2>
    <ul>
      <li><strong>L'enseignante</strong> voit les informations de ses élèves. Elle seule voit ses notes privées.</li>
      <li><strong>Les autres élèves</strong> ne voient ni le nom ni le profil d'un élève sur la plateforme. Pendant un cours en groupe, les participants se voient dans la salle de réunion vidéo.</li>
      <li><strong>Nous ne vendons aucune information</strong> et il n'y a pas de publicité.</li>
    </ul>

    <h2>4. Services utilisés</h2>
    <ul>
      <li><strong>Jitsi Meet</strong>, hébergé sur le serveur de Yassmine Academy, pour les réunions vidéo. Google (Gmail) envoie les e-mails et peut traiter ces données hors de Tunisie.</li>
      <li><strong>Have I Been Pwned</strong>, pour refuser un mot de passe déjà volé ailleurs : seul un petit morceau de son empreinte est envoyé, jamais le mot de passe ni l'e-mail.</li>
      <li><strong>Hébergement</strong> : <Fill value={site.host} what="hébergeur et pays" />.</li>
    </ul>

    <h2>5. Enfants et adolescents</h2>
    <p>Pour un élève de moins de 18 ans, l'accord du parent ou du tuteur est demandé à l'inscription et sa date est conservée. Le parent peut retirer cet accord à tout moment en nous écrivant.</p>

    <h2>6. Combien de temps ?</h2>
    <p>Les informations sont gardées tant que le compte est utilisé. Après le départ d'un élève : <Fill value={site.retention} what="durée de conservation" />.</p>

    <h2>7. Vos droits</h2>
    <p>Vous pouvez demander à voir les informations gardées, en recevoir une copie, les faire corriger ou supprimer, ou vous opposer à leur utilisation. Écrivez à <Fill value={site.email} what="e-mail de contact" /> : nous répondons en un mois au maximum. En cas de désaccord, vous pouvez saisir l'INPDP.</p>

    <h2>8. Cookies</h2>
    <p>Le site utilise seulement les cookies nécessaires pour rester connecté et pour retenir la langue choisie. Il n'y a pas de cookie publicitaire ni de mesure d'audience.</p>

    <h2>9. Sécurité</h2>
    <p>Les mots de passe sont chiffrés de façon irréversible, les documents privés ne sont accessibles qu'aux personnes concernées et le compte de l'enseignante est protégé par un double code.</p>
  </LegalPage>;
}
