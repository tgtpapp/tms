import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { classifyPaths } from './classify-module-scope.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const manifest = JSON.parse(fs.readFileSync(path.resolve(here, '../module-ownership.json'), 'utf8'));

function has(result, scope) { assert.ok(result.scopes.includes(scope), `expected scope ${scope}, got ${result.scopes}`); }
function lacks(result, scope) { assert.ok(!result.scopes.includes(scope), `unexpected scope ${scope}, got ${result.scopes}`); }

const m01 = classifyPaths(['web/src/screens/Staff.tsx'], manifest);
has(m01, 'M01'); lacks(m01, 'M02'); lacks(m01, 'SA01');
assert.deepEqual(m01.apps, ['tms-tenant']);
assert.equal(m01.unknown, false);

const cross = classifyPaths(['web/src/screens/Driver.tsx'], manifest);
has(cross, 'M01'); has(cross, 'M03');
assert.equal(cross.unknown, false);

const saTenant = classifyPaths(['web/src/screens/SuperAdminTenants.tsx'], manifest);
has(saTenant, 'SA01'); has(saTenant, 'SA02'); lacks(saTenant, 'M07');
assert.deepEqual(saTenant.apps, ['super-admin']);

const saHeal = classifyPaths(['web/src/screens/SuperAdminSelfHealing.tsx'], manifest);
has(saHeal, 'SA05'); lacks(saHeal, 'M09');

const sharedApp = classifyPaths(['web/src/App.tsx'], manifest);
has(sharedApp, 'shared-core');
assert.deepEqual(sharedApp.apps, ['super-admin', 'tms-tenant']);

const db = classifyPaths(['supabase/migrations/20261224090000_fix_m04_idempotency_and_parcel_refunds.sql'], manifest);
has(db, 'shared-database');
assert.equal(db.unknown, false);

const ci = classifyPaths(['.github/workflows/ci.yml'], manifest);
has(ci, 'shared-ci');
lacks(ci, 'M01');

const vexere = classifyPaths(['extension/vexere-tab-reader/src/reader.js'], manifest);
has(vexere, 'M10'); lacks(vexere, 'M03');

const unknown = classifyPaths(['web/src/components/NewUnmappedFeature.tsx'], manifest);
has(unknown, 'unknown');
assert.equal(unknown.unknown, true);
assert.deepEqual(unknown.unmatched, ['web/src/components/NewUnmappedFeature.tsx']);
assert.equal(unknown.safe_to_skip_unmatched, false);

console.log('module ownership classifier: 9 cases passed');
