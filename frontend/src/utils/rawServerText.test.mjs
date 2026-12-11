// A server error may only reach the screen through friendlyError / responseError, which replace technical text.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import ts from 'typescript';

const SAFE_CALLS = ['friendlyError', 'responseError', 'console.error'];
const ALLOWED = { // sentences the server writes for exactly this place
  'ScheduleEditor.tsx': 2, // 409: the schedule was changed somewhere else; upcoming appointments would be affected
  'authFetch.ts': 1,       // 401 with the code ACCOUNT_DISABLED
};

// Lines that read `data.error` (a reply) or `error.message` (a caught error) outside those calls.
function rawUses(name, source) {
  const file = ts.createSourceFile(name, source, ts.ScriptTarget.Latest, true, name.endsWith('x') ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  const found = [];
  const visit = (node, safe) => {
    if (ts.isCallExpression(node) && SAFE_CALLS.includes(node.expression.getText(file))) safe = true;
    if (!safe && ts.isPropertyAccessExpression(node) && /^(data|d|body|json)\??\.error$|^(error|err|e)\??\.message$/.test(node.getText(file))) {
      found.push(file.getLineAndCharacterOfPosition(node.getStart(file)).line + 1);
    }
    ts.forEachChild(node, (child) => visit(child, safe));
  };
  visit(file, false);
  return found;
}

test('the check finds raw server text and passes the safe calls', () => {
  assert.deepEqual(rawUses('a.tsx', "toast({ title: data.error });\ntoast({ description: error.message || 'x' });"), [1, 2]);
  assert.deepEqual(rawUses('a.tsx', "toast({ description: friendlyError(responseError(res, data.error), 'x') });"), []);
});

test('no screen shows raw server text', () => {
  const problems = ['components', 'context'].flatMap((dir) => {
    const folder = new URL(`../${dir}/`, import.meta.url);
    return readdirSync(folder).filter((f) => /\.tsx?$/.test(f)).flatMap((f) => {
      const lines = rawUses(f, readFileSync(new URL(f, folder), 'utf8'));
      return lines.length === (ALLOWED[f] || 0) ? [] : [`${dir}/${f}: lines ${lines.join(', ') || 'none'} (${ALLOWED[f] || 0} allowed)`];
    });
  });
  assert.deepEqual(problems, []);
});
