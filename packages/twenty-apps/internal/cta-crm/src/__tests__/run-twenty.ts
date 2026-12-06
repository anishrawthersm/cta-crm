import { spawn } from 'node:child_process';
import { delimiter, join } from 'node:path';

export type TwentyCliResult =
  | { ok: true; data: unknown }
  | { ok: false; error: { code: string; message: string } };

const withoutProjectBinaries = (pathValue: string) =>
  pathValue
    .split(delimiter)
    .filter((entry) => entry !== process.env.BERRY_BIN_FOLDER && !entry.endsWith(join('node_modules', '.bin')))
    .join(delimiter);

export const runTwenty = (cliArguments: string[]): Promise<TwentyCliResult> => {
  const executable = process.env.TWENTY_CLI ?? 'twenty';

  return new Promise((resolve, reject) => {
    const child = spawn(executable, [...cliArguments, '--json'], {
      env: { ...process.env, PATH: withoutProjectBinaries(process.env.PATH ?? '') },
      stdio: ['ignore', 'pipe', 'inherit'],
    });
    let stdout = '';

    child.stdout.setEncoding('utf8');
    child.stdout.on('data', (chunk: string) => {
      stdout += chunk;
    });
    child.on('error', reject);
    child.on('close', (exitCode) => {
      try {
        resolve(JSON.parse(stdout.slice(stdout.indexOf('{'))));
      } catch {
        reject(new Error(`${executable} ${cliArguments.join(' ')} exited with ${exitCode} without JSON output`));
      }
    });
  });
};
