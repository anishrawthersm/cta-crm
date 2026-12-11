import { runTwenty } from './run-twenty';

export const setup = async () => {
  const apiUrl = process.env.TWENTY_API_URL;

  if (!apiUrl || !process.env.TWENTY_API_KEY) {
    throw new Error('TWENTY_API_URL and TWENTY_API_KEY must be set');
  }

  const health = await fetch(`${apiUrl}/healthz`).catch(() => undefined);

  if (health?.ok !== true) {
    throw new Error(`Twenty server is not reachable at ${apiUrl}`);
  }

  const result = await runTwenty(['app', 'apply', '--create']);

  if (!result.ok) {
    throw new Error(`App apply failed: ${result.error.code} ${result.error.message}`);
  }
};

export const teardown = async () => {
  await runTwenty(['app', 'uninstall', '--yes']);
};
