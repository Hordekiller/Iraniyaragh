import assert from 'node:assert/strict'
import { generateKeyPairSync, sign } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { test } from 'node:test'

const workflow = readFileSync('.github/workflows/production-approval-probe.yml', 'utf8')
const script = workflow.split("<<'NODE'\n")[1].split('\n          NODE')[0]
const { publicKey, privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 })
const key = { ...publicKey.export({ format: 'jwk' }), kid: 'fixture', use: 'sig' }
const encode = data => Buffer.from(JSON.stringify(data)).toString('base64url')
const issuer = 'https://token.actions.githubusercontent.com'
const aud = 'urn:iraniyaragh:production-approval-probe-only:v1'
function probe(overrides, invalid = false) {
  const iat = Math.floor(Date.now() / 1000)
  const claims = {
    iat, nbf: iat - 300, exp: iat + 300, jti: 'private-marker',
    iss: issuer, aud, repository: 'Hordekiller/Iraniyaragh',
    ref: 'refs/heads/main', sha: 'head', workflow_sha: 'head',
    workflow_ref: 'Hordekiller/Iraniyaragh/.github/workflows/production-approval-probe.yml@refs/heads/main',
    event_name: 'workflow_dispatch', runner_environment: 'github-hosted', environment: 'production',
    repository_id: '1', repository_owner_id: '2', run_id: '3', run_attempt: '1', ...overrides,
  }
  const data = encode({ alg: 'RS256', kid: key.kid }) + '.' + encode(claims)
  const value = data + '.' + sign('RSA-SHA256', Buffer.from(invalid ? 'invalid' : data), privateKey).toString('base64url')
  const fake = `
    globalThis.fetch = async (target, options) => {
      if (options.redirect !== 'error') throw Error()
      if (String(target) === 'https://fixture.invalid/?audience=${encodeURIComponent(aud)}' && options.headers.Authorization === 'Bearer private-marker')
        return { status: 200, json: () => ({value: '${value}'}) }
      if (target === '${issuer}/.well-known/jwks' && !options.headers.Authorization)
        return { status: 200, json: () => ({keys: [${JSON.stringify(key)}]}) }
      throw Error()
    }
  `
  const result = spawnSync(process.execPath, ['--input-type=module'], {
    encoding: 'utf8', input: fake + script, env: {
      ACTIONS_ID_TOKEN_REQUEST_URL: 'https://fixture.invalid', ACTIONS_ID_TOKEN_REQUEST_TOKEN: 'private-marker',
      GITHUB_REPOSITORY_ID: '1', GITHUB_REPOSITORY_OWNER_ID: '2', GITHUB_RUN_ID: '3',
      GITHUB_RUN_ATTEMPT: '1', GITHUB_SHA: 'head',
    },
  })
  assert(![value, 'private-marker'].some(marker => (result.stdout + result.stderr).includes(marker)))
  return result
}

test('manual main-only production review without checkout, secrets or deployment', () => {
  assert.match(workflow, /on:\n  workflow_dispatch:\npermissions: \{\}/)
  assert.match(workflow, /if: github.repository == 'Hordekiller\/Iraniyaragh' && github.ref == 'refs\/heads\/main'/)
  assert.match(workflow, /environment: production/)
  assert.doesNotMatch(workflow, /uses:|secrets\.|ssh |docker /)
  const result = probe({})
  assert.equal(result.status, 0)
  assert.match(result.stdout, /VERIFIED_NO_DEPLOY/)
})

test('bad signature, stale or foreign claims fail with fixed output', () => {
  for (const change of [null, { exp: 1 }, { environment: 'testing' }, { aud: 'other' },
    { ref: 'refs/heads/other' }, { workflow_sha: 'old' }, { run_attempt: '2' }]) {
    const result = probe(change, change === null)
    assert.equal(result.status, 1)
    assert.equal(result.stdout, '')
    assert.equal(result.stderr, 'Identity verification failed\n')
  }
})
