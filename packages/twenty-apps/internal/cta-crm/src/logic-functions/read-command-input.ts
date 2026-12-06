// HTTP routes wrap the request ({ body, headers, ... }); direct execution passes the input as-is.
export const readCommandInput = <TInput>(payload: unknown): TInput => {
  if (payload !== null && typeof payload === 'object' && 'body' in payload && ('headers' in payload || 'queryStringParameters' in payload)) {
    return (payload as { body: TInput }).body;
  }

  return payload as TInput;
};
