import { describe, expect, it } from 'vitest';

import { readCommandInput } from '../read-command-input';

describe('readCommandInput', () => {
  it('unwraps an HTTP route payload', () => {
    expect(readCommandInput({ body: { enquiryId: 'e1' }, headers: {}, queryStringParameters: {} })).toEqual({ enquiryId: 'e1' });
  });

  it('passes a direct execution payload through, even one with a body field', () => {
    expect(readCommandInput({ enquiryId: 'e1' })).toEqual({ enquiryId: 'e1' });
    expect(readCommandInput({ body: 'quotation text' })).toEqual({ body: 'quotation text' });
  });
});
