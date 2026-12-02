import assert from 'node:assert/strict';
import test from 'node:test';
import { checkSecurityPolyglot } from '../../lib/security/polyglot.js';
import { resolveAstGrepBinary } from '../../lib/performance/polyglot.js';
import { tempProject } from '../shared/temp-project.js';

const nativeOnly = { skip: !(await resolveAstGrepBinary()) && 'optional ast-grep binary is absent' };

test(
  'Java DES review requires a JCA Cipher factory and distinguishes a known encryption mode',
  nativeOnly,
  async (context) => {
    const root = tempProject(context, {
      'CipherUse.java': [
        'import javax.crypto.Cipher;',
        'import java.util.zip.CRC32;',
        'class CipherUse {',
        '  void migrate() throws Exception {',
        '    Cipher old = (Cipher.getInstance("DES/CBC/PKCS5Padding"));',
        '    old.init(Cipher.DECRYPT_MODE, key);',
        '    Cipher next = javax.crypto.Cipher.getInstance("DES");',
        '    next.init(Cipher.ENCRYPT_MODE, key);',
        '    Cipher strong = Cipher.getInstance("AES/GCM/NoPadding");',
        '    CRC32 checksum = new CRC32();',
        '    String label = "DES";',
        '    Cipher selected = select(Cipher.getInstance("DES"));',
        '    selected.init(Cipher.DECRYPT_MODE, key);',
        '  }',
        '  Cipher select(Cipher ignored) throws Exception { return Cipher.getInstance("AES/GCM/NoPadding"); }',
        '}',
      ].join('\n'),
      'Lookalike.java':
        'class Cipher { static void getInstance(String spec) {} void use() { Cipher.getInstance("DES"); } }',
    });
    const result = await checkSecurityPolyglot([root]);
    const selected = result.findings.filter(({ ruleId }) => ruleId === 'java-des-cipher');
    assert.deepEqual(
      selected.map(({ line, contextualReason }) => [line, Boolean(contextualReason)]),
      [
        [5, true],
        [7, false],
        [12, true],
      ],
    );
    assert.match(selected[0]?.contextualReason ?? '', /initializes this cipher for decryption/i);
    assert.doesNotMatch(selected[2]?.contextualReason ?? '', /initializes this cipher for/i);
  },
);
