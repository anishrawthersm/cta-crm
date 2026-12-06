export type TwentyGraphqlClient = {
  request<TData>(query: string, variables?: Record<string, unknown>): Promise<TData>;
};

export class TwentyGraphqlError extends Error {
  constructor(readonly messages: string[]) {
    super(messages.join('; '));
    this.name = 'TwentyGraphqlError';
  }
}

export const createTwentyGraphqlClient = ({
  apiUrl,
  apiKey,
  fetchImplementation = fetch,
}: {
  apiUrl: string;
  apiKey: string;
  fetchImplementation?: typeof fetch;
}): TwentyGraphqlClient => ({
  request: async <TData>(query: string, variables: Record<string, unknown> = {}) => {
    const response = await fetchImplementation(`${apiUrl.replace(/\/+$/, '')}/graphql`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${apiKey}` },
      body: JSON.stringify({ query, variables }),
    });
    const body = (await response.json().catch(() => ({}))) as { data?: TData; errors?: { message: string }[] };

    if (!response.ok || (body.errors?.length ?? 0) > 0) {
      throw new TwentyGraphqlError(body.errors?.map((error) => error.message) ?? [`Twenty answered ${response.status}`]);
    }

    return body.data as TData;
  },
});
