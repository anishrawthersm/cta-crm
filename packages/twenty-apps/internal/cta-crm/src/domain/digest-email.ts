import { CTA_INTERNAL_DOMAINS } from './enquiry-classifier';

export type DigestEmail = { logicalSendId: string; to: string; subject: string; text: string; purpose: 'transactional' };
export type DigestEmailPlan = { emails: DigestEmail[]; refused: string[] };

const ADDRESS = /^[^\s@]+@([^\s@]+\.[^\s@]+)$/;

// The digest names buyers, prices and escalations, so it only ever goes to CTA mailboxes.
export const parseDigestRecipients = (value: string | undefined): { accepted: string[]; refused: string[] } => {
  const accepted: string[] = [];
  const refused: string[] = [];

  for (const entry of (value ?? '').split(',').map((item) => item.trim().toLowerCase()).filter((item) => item !== '')) {
    const domain = ADDRESS.exec(entry)?.[1];
    if (domain !== undefined && CTA_INTERNAL_DOMAINS.includes(domain)) {
      if (!accepted.includes(entry)) accepted.push(entry);
    } else {
      refused.push(entry);
    }
  }

  return { accepted, refused };
};

// Plain text in the house style: headings become lines, markdown marks are dropped.
export const digestAsPlainText = (markdown: string) =>
  markdown
    .split('\n')
    .map((line) => line.replace(/^#{1,6}\s+/, '').replace(/^_(.*)_$/, '$1'))
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();

// One logical send per recipient per day, so a re-run refreshes nothing and sends nothing twice.
export const planDigestEmails = (
  digest: { title: string; markdown: string },
  recipients: string | undefined,
  now: Date,
  kind: 'digest' | 'weekly-report' = 'digest',
): DigestEmailPlan => {
  const { accepted, refused } = parseDigestRecipients(recipients);
  const date = now.toISOString().slice(0, 10);
  const text = digestAsPlainText(digest.markdown);

  return {
    emails: accepted.map((to) => ({ logicalSendId: `${kind}:${date}:${to}`, to, subject: digest.title, text, purpose: 'transactional' })),
    refused,
  };
};
