import { describe, expect, it } from 'vitest';

import { chooseOwner, parseRoutingConfig, routeNewEnquiries, type RoutingConfig } from '../lead-routing';
import { InMemoryCrmGateway } from '../testing/in-memory-crm-gateway';

const RULES = JSON.stringify({
  owners: [{ name: 'Gagana', maxOpen: 2 }, { name: 'Prithvin' }, { name: 'Shaziya', active: false }],
  rules: [
    { id: 'cm', owner: 'Shaziya', classifications: ['CM_ENQUIRY'] },
    { id: 'bacopa', owner: 'Gagana', productKeywords: ['bacopa', 'brahmi'] },
    { id: 'europe-a', owner: 'Prithvin', destinations: ['hamburg', 'rotterdam'], tiers: ['A'] },
  ],
});

const config = parseRoutingConfig(RULES).config as RoutingConfig;
const facts = (overrides: Partial<Parameters<typeof chooseOwner>[0]> = {}) => ({ classification: 'enquiry', source: 'email', destination: '', text: '', tier: '', ...overrides });

describe('enquiry routing', () => {
  it('reads the rules and reports every mistake instead of guessing', () => {
    expect(parseRoutingConfig(undefined)).toEqual({ errors: [] });
    expect(parseRoutingConfig('{nope').errors).toEqual(['CTA_ROUTING_RULES is not valid JSON']);
    expect(parseRoutingConfig(JSON.stringify({ owners: [{ name: 'A', maxOpen: 0 }], rules: [{ owner: 'B', tiers: ['A'] }, { owner: 'A' }] })).errors).toEqual([
      'owners[0].maxOpen must be a whole number above 0',
      'rules[0].owner must be one of the owners',
      'rules[1] needs at least one condition',
    ]);
    expect(config.escalationOwner).toBe('Anish');
  });

  it('applies the first matching rule and says why', () => {
    expect(chooseOwner(facts({ text: 'bacopa extract 20% bacosides' }), config, new Map())).toEqual({ owner: 'Gagana', reason: 'Rule bacopa: product bacopa' });
    expect(chooseOwner(facts({ destination: 'cif rotterdam', tier: 'a' }), config, new Map())).toEqual({ owner: 'Prithvin', reason: 'Rule europe-a: tier a, destination rotterdam' });
  });

  it('skips inactive or full owners and falls back to the least loaded', () => {
    expect(chooseOwner(facts({ classification: 'cm_enquiry' }), config, new Map())).toEqual({ owner: 'Gagana', reason: 'No rule matched; fewest open enquiries (0)' });
    expect(chooseOwner(facts({ text: 'bacopa' }), config, new Map([['Gagana', 2]]))).toEqual({ owner: 'Prithvin', reason: 'No rule matched; fewest open enquiries (0)' });
    expect(chooseOwner(facts(), { ...config, owners: [{ name: 'Gagana', maxOpen: 1 }] }, new Map([['Gagana', 1]])).owner).toBeNull();
  });

  it('sends escalations to Anish whatever the rules say', () => {
    expect(chooseOwner(facts({ classification: 'escalate', text: 'bacopa' }), config, new Map())).toMatchObject({ owner: 'Anish' });
  });

  it('assigns new enquiries oldest first, keeps hand-set owners, and counts load as it goes', async () => {
    const gateway = new InMemoryCrmGateway();
    const product = gateway.seed('product', { name: 'Bacopa extract 20%', botanical: 'Bacopa monnieri' });
    gateway.seed('enquiry', { name: 'Old open', status: 'QUOTED', assignedTo: 'Prithvin' });
    gateway.seed('enquiry', { name: 'Set by hand', status: 'NEW', assignedTo: 'Shaziya', receivedAt: '2026-12-10T01:00:00Z' });
    const first = gateway.seed('enquiry', { name: 'RFQ', status: 'NEW', classification: 'ENQUIRY', productId: product.id, receivedAt: '2026-12-10T02:00:00Z' });
    const second = gateway.seed('enquiry', { name: 'Brahmi powder', status: 'NEW', classification: 'ENQUIRY', receivedAt: '2026-12-10T03:00:00Z' });
    const third = gateway.seed('enquiry', { name: 'Bacopa again', status: 'NEW', classification: 'ENQUIRY', receivedAt: '2026-12-10T04:00:00Z' });
    gateway.seed('enquiry', { name: 'Resent', status: 'DUPLICATE', classification: 'ENQUIRY' });

    const result = await routeNewEnquiries(gateway, config, new Date('2026-12-11T05:00:00Z'));

    expect(result.assigned.map(({ enquiryId, owner }) => [enquiryId, owner])).toEqual([
      [first.id, 'Gagana'],
      [second.id, 'Gagana'],
      [third.id, 'Prithvin'],
    ]);
    expect(await gateway.findRecord('enquiry', first.id)).toMatchObject({ assignedTo: 'Gagana', assignmentReason: 'Rule bacopa: product bacopa', assignedAt: '2026-12-11T05:00:00.000Z' });
    expect((await gateway.listRecordsWhere('enquiry', { assignedTo: { eq: 'Shaziya' } }, 10)).map((enquiry) => enquiry.name)).toEqual(['Set by hand']);

    expect((await routeNewEnquiries(gateway, config)).assigned).toEqual([]);
  });
});
