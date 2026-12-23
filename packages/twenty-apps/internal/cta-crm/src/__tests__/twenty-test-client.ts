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

export const metadata = <TData>(query: string, variables?: Record<string, unknown>) =>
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
