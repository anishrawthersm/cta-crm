import { describe, expect, it } from 'vitest';

import { classifyEnquiryEmail, type ClassifierEmail } from '../enquiry-classifier';

const CATALOGUE = [
  { id: 'p-bacopa', name: 'Bacopa extract 20% bacosides', botanical: 'Bacopa monnieri' },
  { id: 'p-ashwa', name: 'Ashwagandha extract 5% withanolides', botanical: 'Ashwagandha' },
  { id: 'p-ashwa-root', name: 'Ashwagandha root powder', botanical: 'Ashwagandha' },
];

const email = (overrides: Partial<ClassifierEmail>): ClassifierEmail => ({
  fromAddress: 'buyer@example.com',
  fromName: 'Buyer',
  subject: 'Enquiry',
  text: '',
  ...overrides,
});

describe('classifyEnquiryEmail', () => {
  it('reads a direct enquiry: product, spec, quantity in kg and destination', () => {
    const result = classifyEnquiryEmail(
      email({ subject: 'Bacopa extract enquiry', text: 'Please quote 500 kg Bacopa monnieri extract 20% bacosides CIF Hamburg.' }),
      CATALOGUE,
    );

    expect(result).toMatchObject({
      classification: 'ENQUIRY',
      source: 'EMAIL',
      productId: 'p-bacopa',
      productSpec: '20% bacosides',
      quantity: 500,
      quantityUnit: 'KG',
      quantityKg: 500,
      destination: 'Hamburg',
    });
    expect(result.reasons).toContain('Quantity 500 KG = 500 kg');
  });

  it('flags an enquiry without a quantity', () => {
    expect(classifyEnquiryEmail(email({ text: 'Need your best price for Bacopa extract.' }), CATALOGUE)).toMatchObject({
      classification: 'QTY_UNSTATED',
      productId: 'p-bacopa',
    });
  });

  it('matches a product by its trade name as well as its botanical', () => {
    const result = classifyEnquiryEmail(email({ text: 'Need 2 MT curcumin 95% CIF Rotterdam.' }), [{ id: 'curcumin-95', name: 'Curcumin 95%', botanical: 'Curcuma longa' }]);

    expect(result).toMatchObject({ classification: 'ENQUIRY', productId: 'curcumin-95', productKeyword: 'curcumin' });
  });

  it('does not guess when several catalogue products share a keyword', () => {
    const result = classifyEnquiryEmail(email({ text: 'Require 1 MT Ashwagandha' }), CATALOGUE);

    expect(result.productId).toBeUndefined();
    expect(result.productKeyword).toBe('ashwagandha');
    expect(result.quantityKg).toBe(1000);
  });

  it('recognises portal broadcasts and the portal source', () => {
    expect(
      classifyEnquiryEmail(
        email({ fromAddress: 'buyleads@indiamart.com', subject: 'BuyLead: Ashwagandha root powder 2 MT', text: '' }),
        CATALOGUE,
      ),
    ).toMatchObject({ classification: 'PORTAL_BROADCAST', source: 'INDIAMART', quantityKg: 2000 });
  });

  it('recognises contract manufacturing enquiries', () => {
    expect(
      classifyEnquiryEmail(email({ text: 'We are looking for private label ashwagandha capsules, 10,000 units' }), CATALOGUE).classification,
    ).toBe('CM_ENQUIRY');
  });

  it('escalates legal wording and the excluded party ahead of everything else', () => {
    expect(classifyEnquiryEmail(email({ subject: 'Legal notice regarding invoice 22', text: 'quote 500 kg' }))).toMatchObject({
      classification: 'ESCALATE',
      excludedParty: false,
    });
    expect(classifyEnquiryEmail(email({ text: 'Forwarding the SA Rawther Spices statement, need 500 kg pepper' }))).toEqual({
      classification: 'ESCALATE',
      source: 'EMAIL',
      excludedParty: true,
      reasons: ['Mentions an excluded party'],
    });
  });

  it('ignores automated, internal and intent-free mail', () => {
    expect(classifyEnquiryEmail(email({ fromAddress: 'mailer-daemon@example.com', text: 'Delivery failed' })).classification).toBe('NOISE');
    expect(classifyEnquiryEmail(email({ fromAddress: 'sales@centraltradeagency.co.in', text: 'quote 500 kg' })).classification).toBe('NOISE');
    expect(classifyEnquiryEmail(email({ subject: 'Happy Diwali', text: 'Warm wishes to the team' })).classification).toBe('NOISE');
  });

  it('detects website form submissions', () => {
    expect(classifyEnquiryEmail(email({ subject: 'New website enquiry', text: 'Need 50 kg moringa' })).source).toBe('WEBSITE');
  });

  // Shapes taken from the first real-mail review (11 Dec 2026); wording is made up.
  it('treats a seller introducing itself as noise, not an enquiry', () => {
    for (const text of [
      'Greetings from Example Foods. We manufacture and export spray-dried fruit powders. Our product range is attached.',
      'I am writing to introduce you to our company. We are exporters of oils and waxes from Surat.',
      'Following up on Salacia raw material. Could you let me know whether this is relevant to your sourcing needs?',
    ]) {
      expect(classifyEnquiryEmail(email({ subject: 'Supply offer', text }), CATALOGUE)).toMatchObject({ classification: 'NOISE' });
    }
  });

  it('keeps a manufacturer that asks CTA for a quote as an enquiry', () => {
    expect(
      classifyEnquiryEmail(
        email({ text: 'We are a herbal manufacturer in Kerala and request a quotation for 100 kg Ashwagandha extract 5% withanolides.' }),
        CATALOGUE,
      ),
    ).toMatchObject({ classification: 'ENQUIRY', quantityKg: 100 });
    expect(
      classifyEnquiryEmail(email({ text: 'We are looking for natural caffeine 98%. Quantity 1000 kg per month. Please quote.' })),
    ).toMatchObject({ classification: 'ENQUIRY' });
  });

  it('treats vendor bills and repair quotes sent to CTA as noise', () => {
    expect(classifyEnquiryEmail(email({ text: 'Please find attached the quotation for repairing the mechanical seal sent by courier.' }))).toMatchObject({
      classification: 'NOISE',
    });
    expect(classifyEnquiryEmail(email({ text: 'Please find below pending after adjusting. Overdue amount 33040.00 Dr.' }))).toMatchObject({
      classification: 'NOISE',
    });
  });

  it("treats lab and portal notices about CTA's own samples and purchases as noise", () => {
    expect(
      classifyEnquiryEmail(email({ fromAddress: 'noreply_lab@example.com', subject: 'The Samples of the Order 258 have been registered', text: 'Sample weight 35 g' })),
    ).toMatchObject({ classification: 'NOISE' });
    expect(
      classifyEnquiryEmail(email({ fromAddress: 'lab@example.com', subject: 'Update', text: 'The samples of the order 258-2026-1 have been registered. Weight 35 g.' })),
    ).toMatchObject({ classification: 'NOISE' });
    expect(
      classifyEnquiryEmail(email({ fromAddress: 'buyershelp@indiamart.com', subject: 'Confirmed deal', text: 'Hi Anish, Did Indiamart complete your requirement? Screw pumps' })),
    ).toMatchObject({ classification: 'NOISE' });
  });
});
