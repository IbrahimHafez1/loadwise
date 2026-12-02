// Keyed by ts.SyntaxKind name; each check is (node, context) => void and reports through
// context.report.
import * as sql from './sql.js';
import * as nosql from './nosql.js';
import * as ldap from './ldap.js';
import * as command from './command.js';
import { checkCode, checkTemplate } from './code.js';
import { checkCall as checkRegex, checkRegexOperator } from './regex.js';
import * as redos from './redos.js';
import { checkEscapeReplace } from './escape-replace.js';
import type { SecurityCheckModule } from '../types/security-check.js';

export const checks: SecurityCheckModule['checks'] = {
  CallExpression: [
    sql.check,
    nosql.check,
    ldap.check,
    command.check,
    command.checkExecutable,
    checkCode,
    checkTemplate,
    checkRegex,
    redos.checkCall,
    checkEscapeReplace,
  ],
  NewExpression: [checkCode, checkRegex],
  PropertyAssignment: [checkRegexOperator],
};
