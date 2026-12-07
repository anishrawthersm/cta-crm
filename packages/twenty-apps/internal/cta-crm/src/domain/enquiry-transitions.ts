import type { TransitionPolicy } from './transition-policy';

// CONVERTED is reachable only through convertEnquiry, which links the buyer and opportunity.
export const ENQUIRY_TRANSITION_POLICY: TransitionPolicy = {
  objectName: 'enquiry',
  stageField: 'status',
  versionField: 'stageVersion',
  rulesVersion: 'enquiry-2026-12-06',
  rules: [
    { from: ['NEW'], to: 'QUALIFIED' },
    { from: ['NEW', 'QUALIFIED'], to: 'QUOTED' },
    {
      from: ['NEW', 'QUALIFIED', 'QUOTED'],
      to: 'DISQUALIFIED',
      missingFields: (_record, input) => (input.reason?.trim() ? [] : ['reason']),
    },
    {
      from: ['NEW'],
      to: 'DUPLICATE',
      missingFields: (_record, input) => (input.reason?.trim() ? [] : ['reason']),
    },
    { from: ['DISQUALIFIED'], to: 'NEW' },
  ],
};

export const CONVERTIBLE_ENQUIRY_STATUSES: readonly string[] = ['NEW', 'QUALIFIED', 'QUOTED'];
