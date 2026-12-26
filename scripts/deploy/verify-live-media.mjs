/** Read-only compatibility gate for a schema rollback. No media remediation. */
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';

const metadataFields = [
  ['contentType', 'ContentType'],
  ['contentDisposition', 'ContentDisposition'],
  ['cacheControl', 'CacheControl'],
  ['contentEncoding', 'ContentEncoding'],
  ['contentLanguage', 'ContentLanguage'],
];
const isRecord = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const insist = (condition, message) => { if (!condition) throw new Error(message); };
const canonical = value => {
  if (Array.isArray(value)) return value.map(canonical);
  if (isRecord(value)) return Object.fromEntries(Object.keys(value).sort().map(k => [k, canonical(value[k])]));
  return value;
};
const equal = (a, b) => JSON.stringify(canonical(a)) === JSON.stringify(canonical(b));
const policy = text => {
  insist(typeof text === 'string' && text.length > 0, 'A recorded and live policy is required');
  const parsed = JSON.parse(text);
  insist(isRecord(parsed), 'Unexpected bucket policy shape');
  return parsed;
};
const validMetadata = value => isRecord(value) && Object.values(value).every(v => typeof v === 'string');

/**
 * The command classes are explicit so this gate can be tested without storage
 * credentials. The only storage calls are GetBucketPolicy and GetObject. A
 * manifest from v1 cannot establish the HTTP metadata contract and is refused.
 */
export async function verifyLiveMedia({ manifest, expectedBucket, client, GetBucketPolicyCommand, GetObjectCommand, timeoutMs = 60_000 }) {
  insist(Number.isSafeInteger(timeoutMs) && timeoutMs > 0, 'Invalid verification timeout');
  insist(isRecord(manifest) && manifest.version === 2 && Array.isArray(manifest.objects), 'Version 2 media manifest required');
  insist(typeof expectedBucket === 'string' && expectedBucket.length > 0 &&
    manifest.bucket === expectedBucket, 'Backup bucket mismatch');
  const expectedPolicy = policy(manifest.policy);
  const keys = new Set();
  // Validate ALL entries before contacting the store.
  for (const item of manifest.objects) {
    insist(isRecord(item) && typeof item.key === 'string' && item.key.length > 0 &&
      /^[A-Za-z0-9_.-]+(?:\/[A-Za-z0-9_.-]+)*$/.test(item.key) &&
      !item.key.split('/').some(segment => segment === '.' || segment === '..') &&
      !keys.has(item.key), 'Invalid or duplicate manifest key');
    keys.add(item.key);
    insist(Number.isSafeInteger(item.bytes) && item.bytes >= 0 &&
      typeof item.sha256 === 'string' && /^[0-9a-f]{64}$/.test(item.sha256), 'Invalid content evidence');
    for (const [source] of metadataFields) {
      insist(Object.hasOwn(item, source) && (item[source] === null || typeof item[source] === 'string'),
        'Missing recorded object metadata');
    }
    insist(Object.hasOwn(item, 'userMetadata') && validMetadata(item.userMetadata), 'Missing recorded user metadata');
  }
  const request = command => client.send(command, { abortSignal: AbortSignal.timeout(timeoutMs) });
  const verifyPolicy = async () => {
    const current = await request(new GetBucketPolicyCommand({ Bucket: expectedBucket }));
    insist(equal(policy(current.Policy), expectedPolicy), 'Live bucket policy differs from verified backup');
  };
  await verifyPolicy();
  for (const item of manifest.objects) {
    const response = await request(new GetObjectCommand({ Bucket: expectedBucket, Key: item.key }));
    const body = response.Body;
    let timer;
    try {
      insist(response.ContentLength === item.bytes, 'Live object length differs');
      for (const [source, target] of metadataFields) {
        insist((response[target] ?? null) === item[source], 'Live HTTP object metadata differs');
      }
      const actualMetadata = response.Metadata ?? {};
      insist(validMetadata(actualMetadata) && equal(actualMetadata, item.userMetadata), 'Live user metadata differs');
      insist(body && typeof body[Symbol.asyncIterator] === 'function' && typeof body.destroy === 'function', 'Live object body is unavailable');
      timer = setTimeout(() => body.destroy(new Error('Live media read deadline exceeded')), timeoutMs);
      let bytes = 0;
      const digest = createHash('sha256');
      for await (const chunk of body) {
        insist(chunk instanceof Uint8Array, 'Unexpected body chunk');
        bytes += chunk.byteLength;
        insist(bytes <= item.bytes, 'Live body exceeds recorded length');
        digest.update(chunk);
      }
      insist(bytes === item.bytes && digest.digest('hex') === item.sha256, 'Live object bytes differ');
    } catch (error) {
      body?.destroy?.();
      throw error;
    } finally {
      clearTimeout(timer);
    }
  }
  // Writers were stopped; re-read policy to catch control-plane drift too.
  await verifyPolicy();
  return manifest.objects.length;
}

async function run() {
  const env = process.env;
  insist(env.OBJECT_STORAGE_ENDPOINT === 'http://object-store:9000' && env.OBJECT_STORAGE_FORCE_PATH_STYLE !== 'false' &&
    env.OBJECT_STORAGE_ACCESS_KEY && env.OBJECT_STORAGE_SECRET_KEY,
    'Storage configuration unavailable');
  const { S3Client, GetBucketPolicyCommand, GetObjectCommand } = await import('@aws-sdk/client-s3');
  const client = new S3Client({
    endpoint: env.OBJECT_STORAGE_ENDPOINT,
    region: env.OBJECT_STORAGE_REGION ?? 'us-east-1',
    forcePathStyle: env.OBJECT_STORAGE_FORCE_PATH_STYLE !== 'false',
    credentials: {
      accessKeyId: env.OBJECT_STORAGE_ACCESS_KEY,
      secretAccessKey: env.OBJECT_STORAGE_SECRET_KEY,
    },
    maxAttempts: 2,
  });
  try {
    const count = await verifyLiveMedia({
      manifest: JSON.parse(await readFile('/app/verify-live-media-manifest.json', 'utf8')),
      expectedBucket: env.OBJECT_STORAGE_BUCKET ?? 'products',
      client, GetBucketPolicyCommand, GetObjectCommand,
    });
    console.log('Read-only live media compatibility verified for ' + count + ' object(s).');
  } finally {
    client.destroy();
  }
}

// Called by the host using the exact target API image's Node/SDK in /app.
// Never print provider errors, credentials, policy content, object names or data.
if (process.argv.includes('--verify-live-media')) {
  run().catch(() => {
    console.error('Live media compatibility could not be verified. No media modification was attempted.');
    process.exitCode = 1;
  });
}
