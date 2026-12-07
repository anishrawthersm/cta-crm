import { parseArgs } from 'node:util';

// Creates a read-only role and an API key for Claude or other agents to read CTA CRM over
// Twenty's MCP server (INSTRUCTIONS.md §3, M6). Run once by an admin; the token is printed once
// and never written to disk. Guide: docs/cta/guides/read-only-agent-access.md.
const USAGE = 'Usage: TWENTY_API_URL=... TWENTY_API_KEY=<admin key> yarn setup:read-only-agent --name "Claude read-only" --expires 2027-06-30';

const { values } = parseArgs({ options: { name: { type: 'string' }, expires: { type: 'string' } } });
const apiUrl = process.env.TWENTY_API_URL?.replace(/\/+$/, '');
const adminKey = process.env.TWENTY_API_KEY;

if (!apiUrl || !adminKey || !values.name || !values.expires || Number.isNaN(Date.parse(values.expires))) {
  console.error(USAGE);
  process.exit(2);
}

export const ROLE_LABEL = 'AI agent (read-only)';

const metadata = async <TData>(query: string, variables: Record<string, unknown> = {}) => {
  const response = await fetch(`${apiUrl}/metadata`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${adminKey}` },
    body: JSON.stringify({ query, variables }),
  });
  const body = (await response.json()) as { data?: TData; errors?: { message: string }[] };

  if (body.errors?.length) {
    throw new Error(body.errors.map((error) => error.message).join('; '));
  }

  return body.data as TData;
};

const listToolNames = async (token: string) => {
  const response = await fetch(`${apiUrl}/mcp?mode=direct`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', authorization: `Bearer ${token}` },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} }),
  });

  return [...new Set([...(await response.text()).matchAll(/"name":"([a-z_]+)"/g)].map((match) => match[1] as string))];
};

const main = async () => {
  const { getRoles } = await metadata<{ getRoles: { id: string; label: string }[] }>('query { getRoles { id label } }');
  const roleId =
    getRoles.find((role) => role.label === ROLE_LABEL)?.id ??
    (
      await metadata<{ createOneRole: { id: string } }>('mutation ($input: CreateRoleInput!) { createOneRole(createRoleInput: $input) { id } }', {
        input: {
          label: ROLE_LABEL,
          description: 'Reads every CRM record; cannot create, change or delete anything, change settings or use tools.',
          icon: 'IconEye',
          canReadAllObjectRecords: true,
          canUpdateAllObjectRecords: false,
          canSoftDeleteAllObjectRecords: false,
          canDestroyAllObjectRecords: false,
          canUpdateAllSettings: false,
          canAccessAllTools: false,
          canBeAssignedToApiKeys: true,
          canBeAssignedToUsers: false,
          canBeAssignedToAgents: true,
        },
      })
    ).createOneRole.id;
  const expiresAt = new Date(`${values.expires}T23:59:59Z`).toISOString();
  const { createApiKey } = await metadata<{ createApiKey: { id: string } }>(
    'mutation ($input: CreateApiKeyInput!) { createApiKey(input: $input) { id } }',
    { input: { name: values.name, expiresAt, roleId } },
  );
  const { generateApiKeyToken } = await metadata<{ generateApiKeyToken: { token: string } }>(
    'mutation ($apiKeyId: UUID!, $expiresAt: String!) { generateApiKeyToken(apiKeyId: $apiKeyId, expiresAt: $expiresAt) { token } }',
    { apiKeyId: createApiKey.id, expiresAt },
  );
  const recordWriteTool = /^(create|update|delete|destroy|restore|merge|upsert)_(one|many)_(.+)$/;
  const tools = await listToolNames(generateApiKeyToken.token);
  const layoutTools = tools.filter((name) => /^(create|update|delete|upsert)_.*(view|navigation_menu_item)/.test(name));
  const advertisedWrites = tools.filter((name) => recordWriteTool.test(name) && !layoutTools.includes(name));
  const objectsWithWrites = new Set(advertisedWrites.map((name) => recordWriteTool.exec(name)?.[3] as string));
  const { objects } = await metadata<{ objects: { edges: { node: { nameSingular: string; namePlural: string } }[] } }>(
    'query { objects(paging: { first: 500 }) { edges { node { nameSingular namePlural } } } }',
  );
  const snake = (name: string) => name.replace(/[A-Z]/g, (letter) => `_${letter.toLowerCase()}`);
  const probeTargets = objects.edges
    .map((edge) => edge.node)
    .filter((object) => objectsWithWrites.has(snake(object.nameSingular)) || objectsWithWrites.has(snake(object.namePlural)));

  // Twenty's MCP tool list can advertise writes the API then refuses (seen for attachments and
  // *_targets). Trust only a refused write: probe each object with the new key before releasing it.
  const probes = await Promise.all(
    probeTargets.map(async (object) => {
      const mutation = `delete${object.nameSingular.charAt(0).toUpperCase()}${object.nameSingular.slice(1)}`;
      const response = await fetch(`${apiUrl}/graphql`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${generateApiKeyToken.token}` },
        body: JSON.stringify({ query: `mutation { ${mutation}(id: "00000000-0000-4000-8000-000000000000") { id } }` }),
      });
      const body = (await response.json()) as { errors?: { extensions?: { code?: string } }[] };

      return { object: object.nameSingular, refused: body.errors?.some((error) => error.extensions?.code === 'FORBIDDEN') ?? false };
    }),
  );
  const unrefused = probes.filter((probe) => !probe.refused).map((probe) => probe.object);
  const unprobed = [...objectsWithWrites].filter((name) => !probeTargets.some((object) => snake(object.nameSingular) === name || snake(object.namePlural) === name));

  console.log(
    JSON.stringify(
      { roleId, apiKeyId: createApiKey.id, expiresAt, readTools: tools.length - advertisedWrites.length - layoutTools.length, layoutTools: layoutTools.length, advertisedButRefused: probes.filter((probe) => probe.refused).map((probe) => probe.object), unrefused, unprobed },
      null,
      2,
    ),
  );

  if (unrefused.length > 0 || unprobed.length > 0) {
    await metadata('mutation ($input: RevokeApiKeyInput!) { revokeApiKey(input: $input) { id } }', { input: { id: createApiKey.id } });
    console.error('The key could write (or could not be checked) on the objects above, so it was revoked and not issued.');
    process.exitCode = 1;
    return;
  }

  console.log('\nAdd this to the MCP client configuration (keep it secret; it is shown only once):');
  console.log(JSON.stringify({ mcpServers: { 'cta-crm': { url: `${apiUrl}/mcp`, headers: { Authorization: `Bearer ${generateApiKeyToken.token}` } } } }, null, 2));
};

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
