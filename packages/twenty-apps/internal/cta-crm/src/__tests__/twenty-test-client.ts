import { APPLICATION_UNIVERSAL_IDENTIFIER } from 'src/constants/universal-identifiers';

type GraphqlResponse<TData> = { data?: TData; errors?: { message: string }[] };

const post = async <TData>(path: string, query: string, variables: Record<string, unknown> = {}) => {
  const response = await fetch(`${process.env.TWENTY_API_URL}${path}`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      authorization: `Bearer ${process.env.TWENTY_API_KEY}`,
    },
    body: JSON.stringify({ query, variables }),
  });
  const body = (await response.json()) as GraphqlResponse<TData>;

  if (body.errors?.length) {
    throw new Error(body.errors.map((error) => error.message).join('; '));
  }

  return body.data as TData;
};

export const graphql = <TData = Record<string, unknown>>(query: string, variables?: Record<string, unknown>) =>
  post<TData>('/graphql', query, variables);

const metadata = <TData>(query: string, variables?: Record<string, unknown>) =>
  post<TData>('/metadata', query, variables);

let functionIds: Map<string, string> | undefined;

const loadFunctionIds = async () => {
  const data = await metadata<{
    findOneApplication: { id: string };
    findManyLogicFunctions: { id: string; name: string; applicationId: string }[];
  }>(
    `query ($id: UUID!) {
      findOneApplication(universalIdentifier: $id) { id }
      findManyLogicFunctions { id name applicationId }
    }`,
    { id: APPLICATION_UNIVERSAL_IDENTIFIER },
  );

  return new Map(
    data.findManyLogicFunctions
      .filter((logicFunction) => logicFunction.applicationId === data.findOneApplication.id)
      .map((logicFunction) => [logicFunction.name, logicFunction.id]),
  );
};

export const runDeployedFunction = async <TResult = Record<string, unknown>>(
  name: string,
  payload: Record<string, unknown>,
): Promise<TResult> => {
  functionIds ??= await loadFunctionIds();
  const id = functionIds.get(name);

  if (id === undefined) {
    throw new Error(`Logic function ${name} is not deployed`);
  }

  const { executeOneLogicFunction } = await metadata<{
    executeOneLogicFunction: { status: string; data: TResult; error: unknown };
  }>(
    `mutation ($input: ExecuteOneLogicFunctionInput!) {
      executeOneLogicFunction(input: $input) { status data error }
    }`,
    { input: { id, payload } },
  );

  if (executeOneLogicFunction.status !== 'SUCCESS') {
    throw new Error(`${name} failed: ${JSON.stringify(executeOneLogicFunction.error)}`);
  }

  return executeOneLogicFunction.data;
};

export const setApplicationVariable = async (key: string, value: string) => {
  const { findOneApplication } = await metadata<{ findOneApplication: { id: string } }>(
    'query ($id: UUID!) { findOneApplication(universalIdentifier: $id) { id } }',
    { id: APPLICATION_UNIVERSAL_IDENTIFIER },
  );

  await metadata('mutation ($key: String!, $value: String!, $applicationId: UUID) { updateOneApplicationVariable(key: $key, value: $value, applicationId: $applicationId) }', {
    key,
    value,
    applicationId: findOneApplication.id,
  });
};

export const uniqueSuffix = () => Math.random().toString(36).slice(2, 8);

// Seeded people of the public twenty-app-dev test image; their password is in Twenty's own repo.
const SEED_PASSWORD = 'tim@apple.dev';
const tokens = new Map<string, string>();

export const signInAs = async (email: string): Promise<string> => {
  const known = tokens.get(email);
  if (known !== undefined) return known;
  const origin = process.env.TWENTY_API_URL as string;
  const login = await metadata<{ getLoginTokenFromCredentials: { loginToken: { token: string } } }>(
    'mutation ($email: String!, $password: String!, $origin: String!) { getLoginTokenFromCredentials(email: $email, password: $password, origin: $origin) { loginToken { token } } }',
    { email, password: SEED_PASSWORD, origin },
  );
  const session = await metadata<{ getAuthTokensFromLoginToken: { tokens: { accessOrWorkspaceAgnosticToken: { token: string } } } }>(
    'mutation ($loginToken: String!, $origin: String!) { getAuthTokensFromLoginToken(loginToken: $loginToken, origin: $origin) { tokens { accessOrWorkspaceAgnosticToken { token } } } }',
    { loginToken: login.getLoginTokenFromCredentials.loginToken.token, origin },
  );
  const token = session.getAuthTokensFromLoginToken.tokens.accessOrWorkspaceAgnosticToken.token;
  tokens.set(email, token);
  return token;
};

export const postRoute = async <TResult = Record<string, unknown>>(path: string, body: Record<string, unknown>, email: string): Promise<TResult> => {
  const response = await fetch(`${process.env.TWENTY_API_URL}/s${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${await signInAs(email)}` },
    body: JSON.stringify(body),
  });
  const text = await response.text();
  if (!response.ok) throw new Error(`${path} answered ${response.status}: ${text.slice(0, 500)}`);
  return JSON.parse(text) as TResult;
};
