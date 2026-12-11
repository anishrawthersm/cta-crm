export const whatsappPayload = (overrides: { messages?: unknown[]; statuses?: unknown[] } = {}) =>
  Buffer.from(
    JSON.stringify({
      object: 'whatsapp_business_account',
      entry: [
        {
          id: 'waba-1',
          changes: [
            {
              field: 'messages',
              value: {
                messaging_product: 'whatsapp',
                metadata: { display_phone_number: '910000000000', phone_number_id: 'pn-1' },
                contacts: [{ wa_id: '4915100000000', profile: { name: 'Lena' } }],
                messages: overrides.messages ?? [
                  { id: 'wamid.1', from: '4915100000000', timestamp: '1796540400', type: 'text', text: { body: 'Need 500 kg Bacopa extract CIF Hamburg' } },
                ],
                ...(overrides.statuses === undefined ? {} : { statuses: overrides.statuses }),
              },
            },
          ],
        },
      ],
    }),
  );
