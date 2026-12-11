const MESSAGE_ID_HEADER = /^message-id:[ \t]*(?:\r?\n[ \t]+)?(<[^>\r\n]+>)/im;

// Reads Message-ID from the header block only, so quoted mail in the body cannot spoof it.
export const extractMessageId = (source: Buffer): string | undefined => {
  const text = source.subarray(0, 64 * 1024).toString('latin1');
  const headerEnd = text.search(/\r?\n\r?\n/);
  const headers = headerEnd === -1 ? text : text.slice(0, headerEnd);

  return MESSAGE_ID_HEADER.exec(headers)?.[1]?.toLowerCase();
};
