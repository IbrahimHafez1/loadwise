import assert from 'node:assert/strict';
import path from 'node:path';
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

test(
  'Java DES review keeps qualified package and imported type bindings distinct from shadows',
  nativeOnly,
  async (context) => {
    const root = tempProject(context, {
      'Qualified.java': [
        'class Qualified {',
        '  void parameter(Services javax) { javax.crypto.Cipher.getInstance("DES"); }',
        '  void local() { Services javax = services(); javax.crypto.Cipher.getInstance("DES"); }',
        '  void real() throws Exception { javax.crypto.Cipher.getInstance("DES"); }',
        '}',
        'class FieldShadow {',
        '  Services javax;',
        '  void field() { javax.crypto.Cipher.getInstance("DES"); }',
        '}',
      ].join('\n'),
      'EnumShadow.java': [
        'import javax.crypto.Cipher;',
        'class EnumShadow {',
        '  enum Cipher { SAMPLE; static void getInstance(String name) {} }',
        '  void use() { Cipher.getInstance("DES"); }',
        '}',
      ].join('\n'),
      'RecordShadow.java': [
        'import javax.crypto.Cipher;',
        'class RecordShadow {',
        '  record Cipher(String spec) { static void getInstance(String name) {} }',
        '  void use() { Cipher.getInstance("DES"); }',
        '}',
      ].join('\n'),
      'ModeShadow.java': [
        'import javax.crypto.Cipher;',
        'class ModeShadow {',
        '  void use(Services javax) throws Exception {',
        '    Cipher selected = Cipher.getInstance("DES");',
        '    selected.init(javax.crypto.Cipher.ENCRYPT_MODE, key);',
        '  }',
        '}',
      ].join('\n'),
      'RecordModeShadow.java': [
        'import javax.crypto.Cipher;',
        'class RecordModeShadow {',
        '  record Cipher(String spec) { static final int ENCRYPT_MODE = 7; }',
        '  void use() throws Exception {',
        '    javax.crypto.Cipher selected = javax.crypto.Cipher.getInstance("DES");',
        '    selected.init(Cipher.ENCRYPT_MODE, key);',
        '  }',
        '}',
      ].join('\n'),
      'Varargs.java': [
        '@java.lang.annotation.Target(java.lang.annotation.ElementType.TYPE_USE) @interface Nullable {}',
        'class Varargs {',
        '  void use(String @Nullable ... values) throws Exception {',
        '    javax.crypto.Cipher.getInstance("DES");',
        '  }',
        '}',
      ].join('\n'),
    });
    const report = await checkSecurityPolyglot([root]);
    assert.deepEqual(report.findings.map(({ file, line, ruleId }) => [path.basename(file), line, ruleId]).sort(), [
      ['ModeShadow.java', 4, 'java-des-cipher'],
      ['Qualified.java', 4, 'java-des-cipher'],
      ['RecordModeShadow.java', 5, 'java-des-cipher'],
      ['Varargs.java', 4, 'java-des-cipher'],
    ]);
    assert.ok(report.findings.every(({ contextualReason }) => contextualReason?.includes('not visible')));
  },
);
