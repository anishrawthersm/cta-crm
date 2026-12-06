const crlf = (lines: string[]) => Buffer.from(lines.join('\r\n'));

export const plainEnquiryEmail = crlf([
  'From: "Lena Kraus" <Lena@Example.com>',
  'To: mail@cta.example',
  'Subject: Enquiry: Bacopa extract 20% - 500 kg CIF Hamburg',
  'Message-ID: <Enquiry-001@example.com>',
  'Date: Sun, 06 Dec 2026 09:30:00 +0530',
  'MIME-Version: 1.0',
  'Content-Type: text/plain; charset=utf-8',
  '',
  'Hello, please quote 500 kg Bacopa monnieri extract 20% bacosides, CIF Hamburg.',
  'Regards, Lena',
  '',
]);

export const htmlOnlyEmail = crlf([
  'From: IndiaMART <buyleads@example.com>',
  'To: mail@cta.example',
  'Subject: Buy lead: Ashwagandha root powder',
  'Message-ID: <lead-778@example.com>',
  'References: <thread-root@example.com>',
  'Date: Sun, 06 Dec 2026 10:00:00 +0530',
  'MIME-Version: 1.0',
  'Content-Type: text/html; charset=utf-8',
  '',
  '<html><body><p>Requirement: <b>2 MT</b> Ashwagandha root powder</p><img src="https://tracker.example.com/p.gif"></body></html>',
  '',
]);

export const emailWithoutMessageId = crlf([
  'From: website@example.com',
  'To: mail@cta.example',
  'Subject: Website form',
  'Date: Sun, 06 Dec 2026 11:00:00 +0530',
  '',
  'Message-ID: <spoofed-in-body@example.com>',
  '',
]);
