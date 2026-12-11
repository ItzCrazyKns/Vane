import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const entrypoint = fileURLToPath(new URL('../entrypoint.sh', import.meta.url));
const contactUrl = 'https://example.com/contact?vane=1&engine=searxng';
const stubCd = `
  cd() {
    case "$1" in
      /home/vane|/usr/local/searxng/searxng-src) command cd "$VANE_TEST_DIR" ;;
      *) command cd "$@" ;;
    esac
  }
`;

function runEntrypoint(t, contactEnv) {
  const directory = mkdtempSync(join(tmpdir(), 'vane-entrypoint-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));

  writeFileSync(
    join(directory, 'searxng.bash'),
    `
      ${stubCd}
      function /usr/local/searxng/searx-pyenv/bin/python {
        printf 'searxng contact: %s\\n' "\${SEARXNG_CONTACT_URL-<unset>}"
      }
    `,
  );

  const binaries = {
    sudo: `
      if [ "$1" = "--preserve-env=SEARXNG_CONTACT_URL" ]; then
        shift
      else
        unset SEARXNG_CONTACT_URL
      fi
      [ "$1" = "-H" ] && [ "$2" = "-u" ] && [ "$3" = "searxng" ] || exit 1
      shift 3
      BASH_ENV="$VANE_TEST_DIR/searxng.bash" exec "$@"
    `,
    curl: 'exit 0',
    sleep: 'exit 0',
    node: 'printf "vane args: %s\\n" "$*"',
  };

  for (const [name, script] of Object.entries(binaries)) {
    writeFileSync(join(directory, name), '#!/bin/sh\n' + script, {
      mode: 0o755,
    });
  }

  const result = spawnSync(
    'sh',
    ['-c', stubCd + '\n. "$1"', 'entrypoint-test', entrypoint],
    {
      cwd: directory,
      env: {
        PATH: directory + delimiter + process.env.PATH,
        VANE_TEST_DIR: directory,
        ...contactEnv,
      },
      encoding: 'utf8',
      timeout: 5000,
    },
  );
  assert.ifError(result.error);
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stderr, '');
  assert.match(result.stdout, /^vane args: server\.js$/m);
  return result.stdout.match(/^searxng contact: (.*)$/m)?.[1];
}

test('entrypoint forwards SEARXNG_CONTACT_URL to SearXNG through sudo', (t) => {
  assert.equal(
    runEntrypoint(t, { SEARXNG_CONTACT_URL: contactUrl }),
    contactUrl,
  );
});

test('entrypoint starts SearXNG and Vane without a contact URL', (t) => {
  assert.equal(runEntrypoint(t, {}), '<unset>');
});
