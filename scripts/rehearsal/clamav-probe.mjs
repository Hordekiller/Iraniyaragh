// Only the isolated staging runner supplies the compiled API INSTREAM adapter.
// Fixed internal destination, no uploads, filenames, object storage or disk fixtures.
import { createHash } from 'node:crypto';

export async function checkScanner(scanClamd) {
  const target = { host: 'malware-scanner', port: 3310, timeoutMs: 15000 };
  const clean = Buffer.from('Synthetic isolated scanner control.\n');
  // Standard 68-byte EICAR anti-malware test file, assembled in memory only.
  const control = Buffer.from('X5O!P%@AP[4\\PZX54(P^)7CC)7}$' + 'EICAR-STANDARD-ANTIVIRUS-TEST-FILE!$H+H*');
  if (createHash('sha256').update(control).digest('hex') !==
      '275a021bbfb6489e54d471899f7db9d1663fc695ec2fe2a2c4538aabf651fd0f') {
    throw new Error('Invalid EICAR control');
  }
  if (await scanClamd(clean, target) !== 'CLEAN') throw new Error('Clean control failed');
  if (await scanClamd(control, target) !== 'INFECTED') throw new Error('EICAR control failed');
  if (await scanClamd(clean, target) !== 'CLEAN') throw new Error('Post-detection control failed');
}
