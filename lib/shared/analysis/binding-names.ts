import { ts } from '../../performance/engine/compiler.js';
import type { BindingName } from 'typescript';

function bindingNames(name: BindingName, names = new Set<string>()): Set<string> {
  if (ts.isIdentifier(name)) names.add(name.text);
  else {
    // Native array patterns can represent a hole as an element with no binding name.
    for (const element of name.elements)
      if (!ts.isOmittedExpression(element) && element.name) bindingNames(element.name, names);
  }
  return names;
}

export { bindingNames };
