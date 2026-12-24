import type { CrmRecord } from 'src/domain/crm-gateway.type';

import { fingerprint } from './fingerprint';
import { addDays, dateOf, numberOf, textOf } from './record-values';

export const RENEWAL_REVIEW_DAYS = 45;

export const agreementHash = (agreement: Record<string, unknown>) =>
  fingerprint({
    vendorId: agreement.vendorId ?? null,
    startsOn: dateOf(agreement.startsOn) ?? null,
    endsOn: dateOf(agreement.endsOn) ?? null,
    noticeDays: numberOf(agreement.noticeDays) ?? null,
    renewalType: agreement.renewalType ?? null,
    paymentDays: numberOf(agreement.paymentDays) ?? null,
    ceilingInr: numberOf(agreement.ceilingInr) ?? null,
  });

export const noticeDeadline = (endsOn: string, noticeDays: number) => addDays(endsOn, -noticeDays);

export type AgreementAlert = { kind: 'REVIEW' | 'DECISION_LATE' | 'NOTICE_DUE' | 'NOTICE_LATE' | 'EXPIRED'; deadline: string; message: string };

export const agreementAlert = (agreement: CrmRecord, today: string): AgreementAlert | undefined => {
  const endsOn = dateOf(agreement.endsOn);
  if (agreement.status !== 'EXECUTED' || endsOn === undefined) return undefined;
  const deadline = noticeDeadline(endsOn, numberOf(agreement.noticeDays) ?? 0);
  const outcome = agreement.renewalType === 'AUTOMATIC' ? 'it renews by itself' : 'it ends';
  const isLeaving = agreement.renewalDecision === 'EXIT' || agreement.renewalDecision === 'RENEGOTIATE';

  if (endsOn < today) return { kind: 'EXPIRED', deadline: endsOn, message: `Its term ended on ${endsOn}. Record what happened` };
  if (isLeaving) return today > deadline ? { kind: 'NOTICE_LATE', deadline, message: `Notice was due by ${deadline} and no proof is recorded` } : { kind: 'NOTICE_DUE', deadline, message: `Give notice by ${deadline} and record the proof` };
  if (agreement.renewalDecision === 'RENEW') return undefined;
  if (today > deadline) return { kind: 'DECISION_LATE', deadline, message: `The notice date ${deadline} has passed with no decision, so ${outcome} on ${endsOn}` };
  return today >= addDays(deadline, -RENEWAL_REVIEW_DAYS) ? { kind: 'REVIEW', deadline, message: `Decide by ${deadline}, or ${outcome} on ${endsOn}` } : undefined;
};

export const agreementProblem = (agreement: CrmRecord, vendorId: unknown, day: string): string | undefined => {
  if (agreement.vendorId !== vendorId) return 'The agreement is with another vendor';
  if (agreement.status !== 'EXECUTED' && agreement.status !== 'NOTICE_GIVEN') return 'The agreement is not signed and in force';
  if (textOf(agreement.signedHash) !== agreementHash(agreement)) return 'The agreement was edited after signing';
  if ((dateOf(agreement.startsOn) ?? '9999-12-31') > day || (dateOf(agreement.endsOn) ?? '0000-01-01') < day) return 'The agreement is not in force today';
  return undefined;
};
