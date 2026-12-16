import { existsSync } from 'node:fs';
import { join } from 'node:path';
import PDFDocument from 'pdfkit';
import { formatDinars } from '@yassmine/shared';

export type ReceiptData = {
  number: string;
  cancelled: boolean;
  confirmedOn: string;
  paidOn: string;
  studentName: string;
  parentName: string | null;
  teacherName: string;
  subject: string;
  sessions: number;
  amountMillimes: number;
  method: string;
  reference: string | null;
};

const navy = '#103087';
const muted = '#5e6068';
const logo = join(__dirname, '../../assets/logo.png');

/** With explicit features pdfkit shapes the whole line at once, which keeps the spaces of Arabic names. */
const wholeLine: PDFKit.Mixins.OpenTypeFeatures[] = ['kern'];

/** A one-page A4 receipt, in French. It is not an invoice: the academy has no tax registration yet. */
export function receiptPdf(data: ReceiptData): Promise<Buffer> {
  const document = new PDFDocument({ size: 'A4', margin: 56, info: { Title: `Reçu ${data.number}`, Author: 'Yassmine Academy' } });
  // DejaVu covers Arabic names, which the built-in PDF fonts do not.
  document.registerFont('regular', require.resolve('dejavu-fonts-ttf/ttf/DejaVuSans.ttf'));
  document.registerFont('bold', require.resolve('dejavu-fonts-ttf/ttf/DejaVuSans-Bold.ttf'));
  const chunks: Buffer[] = [];
  const finished = new Promise<Buffer>((resolve, reject) => {
    document.on('data', (chunk: Buffer) => chunks.push(chunk));
    document.on('end', () => resolve(Buffer.concat(chunks)));
    document.on('error', reject);
  });

  const left = 56;
  const width = document.page.width - left * 2;
  // The logo is white, made for a navy background.
  document.rect(0, 0, document.page.width, 92).fill(navy);
  if (existsSync(logo)) document.image(logo, left, 28, { width: 190 });
  else document.font('bold').fontSize(18).fillColor('#ffffff').text('Yassmine Academy', left, 34);
  document.font('bold').fontSize(20).fillColor(navy).text('Reçu de paiement', left, 120);
  document.font('regular').fontSize(10).fillColor(muted).text(`N° ${data.number} · confirmé le ${data.confirmedOn}`, left, 150);
  if (data.cancelled) document.font('bold').fontSize(13).fillColor('#b3141b').text('ANNULÉ : ce reçu n’est plus valable', left, 172);

  const rows: [string, string][] = [
    ['Élève', data.studentName],
    ...(data.parentName ? [['Parent', data.parentName] as [string, string]] : []),
    ['Cours', data.subject],
    ['Nombre de séances', String(data.sessions)],
    ['Moyen de paiement', data.method],
    ...(data.reference ? [['Référence', data.reference] as [string, string]] : []),
    ['Date du paiement', data.paidOn],
  ];
  let y = 206;
  for (const [label, value] of rows) {
    document.font('regular').fontSize(10).fillColor(muted).text(label, left, y, { width: 150 });
    document.font('regular').fontSize(11).fillColor('#111111').text(value, left + 160, y - 1, { width: width - 160, features: wholeLine });
    y = Math.max(y + 18, document.y) + 8;
    document.moveTo(left, y - 5).lineTo(left + width, y - 5).lineWidth(0.5).strokeColor('#e6eaf2').stroke();
    y += 4;
  }
  y += 10;
  document.rect(left, y, width, 46).fill('#eef3fd');
  document.font('bold').fontSize(13).fillColor(navy).text('Montant reçu', left + 16, y + 15, { width: 200 });
  document.text(formatDinars(data.amountMillimes), left + 216, y + 15, { width: width - 232, align: 'right' });

  document.font('regular').fontSize(10).fillColor('#111111').text(`Reçu par ${data.teacherName}, Yassmine Academy.`, left, y + 76, { width });
  document.fontSize(9).fillColor(muted).text('Ce document confirme un paiement. Ce n’est pas une facture.', left, y + 98, { width });
  document.end();
  return finished;
}
