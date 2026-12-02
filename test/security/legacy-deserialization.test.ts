import assert from 'node:assert/strict';
import test from 'node:test';
import { checkSecurityPolyglot } from '../../lib/security/polyglot.js';
import { resolveAstGrepBinary } from '../../lib/performance/polyglot.js';
import { tempProject } from '../shared/temp-project.js';

const nativeOnly = { skip: !(await resolveAstGrepBinary()) && 'optional ast-grep binary is absent' };

test('legacy deserializers are identified only at explicit server request stream uses', nativeOnly, async (context) => {
  const root = tempProject(context, {
    'RequestHandler.java': [
      'import java.io.ObjectInputFilter;',
      'import java.io.ObjectInputStream;',
      'import jakarta.servlet.http.HttpServletRequest;',
      'class RequestHandler {',
      '  Object handle(HttpServletRequest request) throws Exception {',
      '    ObjectInputStream reader = new ObjectInputStream(request.getInputStream());',
      '    return reader.readObject();',
      '  }',
      '  Object filtered(HttpServletRequest request) throws Exception {',
      '    ObjectInputStream reader = new ObjectInputStream(request.getInputStream());',
      '    reader.setObjectInputFilter(ObjectInputFilter.Config.createFilter("java.lang.String;!*"));',
      '    return reader.readObject();',
      '  }',
      '  Object local(byte[] fixture) throws Exception {',
      '    ObjectInputStream reader = new ObjectInputStream(new java.io.ByteArrayInputStream(fixture));',
      '    return reader.readObject();',
      '  }',
      '}',
    ].join('\n'),
    'RequestHandler.cs': [
      'using Microsoft.AspNetCore.Http;',
      'using System.Runtime.Serialization.Formatters.Binary;',
      'class RequestHandler {',
      '  object Read(HttpRequest request) {',
      '    var formatter = new BinaryFormatter();',
      '    return formatter.Deserialize(request.Body);',
      '  }',
      '  object Local(System.IO.Stream fixture) {',
      '    return new BinaryFormatter().Deserialize(fixture);',
      '  }',
      '}',
    ].join('\n'),
  });
  const report = await checkSecurityPolyglot([root]);
  assert.deepEqual(
    report.findings
      .filter(({ ruleId }) => ruleId.endsWith('request-deserialization'))
      .map(({ ruleId, line }) => [ruleId, line]),
    [
      ['csharp-binaryformatter-request-deserialization', 6],
      ['java-objectinputstream-request-deserialization', 7],
    ],
  );
});

test('CSharp formatter and request imports apply within their own namespace chain', nativeOnly, async (context) => {
  const root = tempProject(context, {
    'ScopedHandlers.cs': `using Microsoft.AspNetCore.Http;
namespace Framework {
  using System.Runtime.Serialization.Formatters.Binary;
  namespace Nested {
    class Handler {
      object Read(HttpRequest request) {
        var formatter = new BinaryFormatter();
        return formatter.Deserialize(request.Body);
      }
    }
  }
}
namespace Local {
  class Handler {
    class BinaryFormatter {
      public object Deserialize(object sample) => sample;
    }
    object Read(HttpRequest request) {
      var formatter = new BinaryFormatter();
      return formatter.Deserialize(request.Body);
    }
  }
}
namespace Independent {
  using Example.Formatters;
  class Handler {
    object Read(HttpRequest request) {
      var formatter = new BinaryFormatter();
      return formatter.Deserialize(request.Body);
    }
  }
}
`,
  });
  const report = await checkSecurityPolyglot([root]);
  assert.deepEqual(
    report.findings
      .filter(({ ruleId }) => ruleId === 'csharp-binaryformatter-request-deserialization')
      .map(({ line }) => line),
    [8],
  );
});
