import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkSite, runSiteWatch } from '../tools/site-watch.mjs';

const names = ['app.js', 'editor.js', 'cloud.js', 'progress.js', 'collaboration.js',
  'assignees-ui.js', 'records-ui.js', 'workspace.html', 'workspace-ui-indexed.js'];
const textFor = name => name.endsWith('.html') ? '<!doctype html><title>Synthetic</title>' : `// ${name} 测试\r\n`;
const digest = text => createHash('sha256').update(text).digest('hex');
const completeBaseline = Object.fromEntries(names.map(name => [name, digest(textFor(name))]));
const oldCoverage = Object.fromEntries(names.slice(0, 7).map(name => [name, completeBaseline[name]]));
const privateMarker = 'Do not store this mock response or exception';

function fixture(overrides = {}, requests = []) {
  return async (url, options) => {
    const parsed = new URL(url);
    assert.equal(parsed.origin, 'https://plan.fpgabbs.cn');
    assert.equal(parsed.search, '');
    assert.equal(options.method, 'GET');
    assert.equal(options.credentials, 'omit');
    assert.equal(options.redirect, 'manual');
    assert.ok(options.signal instanceof AbortSignal);
    const name = parsed.pathname.slice(1);
    requests.push(name);
    if (Object.hasOwn(overrides, name)) return overrides[name](options);
    return new Response('\uFEFF' + textFor(name), { headers: { 'Content-Type': name.endsWith('.html')
      ? 'text/html; charset=UTF-8' : 'Application/JavaScript; charset=UTF-8' } });
  };
}

test('complete matches preserve the old Response.text SHA-256 and request only the public allowlist', async () => {
  const requests = [];
  const report = await checkSite(completeBaseline, fixture({}, requests));
  assert.deepEqual(requests, names);
  assert.equal(report.schemaVersion, 2);
  assert.equal(report.signatureAlgorithm, 'sha256-utf8-text');
  assert.equal(report.status, 'unchanged');
  assert.equal(report.complete, true);
  assert.equal(report.reviewRequired, false);
  assert.deepEqual(report.signatures, completeBaseline);
  assert.ok(report.resources.every(resource => resource.status === 'unchanged'));
});

test('changed and unbaselined assets have distinct results and expected signatures', async () => {
  const report = await checkSite(oldCoverage, fixture({
    'editor.js': () => new Response('// edited', { headers: { 'Content-Type': 'text/javascript' } }),
  }));
  assert.equal(report.status, 'review_required');
  assert.equal(report.complete, true);
  assert.equal(report.reviewRequired, true);
  assert.deepEqual(report.changed, ['editor.js']);
  assert.deepEqual(report.unbaselined, names.slice(7));
  assert.deepEqual(report.failed, []);
  assert.deepEqual(report.resources[1], { name: 'editor.js', status: 'changed',
    expectedSignature: oldCoverage['editor.js'], signature: digest('// edited') });
  assert.equal(report.resources.at(-1).expectedSignature, null);
});

test('partial collection preserves verified drift and records failures without storing bodies, locations or exceptions', async () => {
  const report = await checkSite(oldCoverage, fixture({
    'app.js': () => { throw new TypeError(privateMarker); },
    'editor.js': () => new Response('// edited', { headers: { 'Content-Type': 'text/javascript' } }),
    'cloud.js': () => new Response(privateMarker, { status: 503 }),
    'progress.js': () => Response.redirect(`https://example.test/${encodeURIComponent(privateMarker)}`),
    'collaboration.js': () => new Response(privateMarker, { headers: { 'Content-Type': 'text/html' } }),
    'assignees-ui.js': () => new Response(`<html>${privateMarker}</html>`, { headers: { 'Content-Type': 'text/javascript' } }),
    'records-ui.js': () => new Response(new ReadableStream({ start: stream => stream.error(new Error(privateMarker)) }),
      { headers: { 'Content-Type': 'text/javascript' } }),
  }));
  assert.equal(report.status, 'fetch_failed');
  assert.equal(report.complete, false);
  assert.equal(report.reviewRequired, true);
  assert.deepEqual(report.changed, ['editor.js']);
  assert.deepEqual(report.unbaselined, names.slice(7));
  assert.deepEqual(report.failed, names.slice(0, 7).filter(name => name !== 'editor.js'));
  assert.deepEqual(report.resources.filter(resource => resource.error).map(resource => resource.error), [
    { kind: 'network', httpStatus: null }, { kind: 'http', httpStatus: 503 },
    { kind: 'redirect', httpStatus: 302 }, { kind: 'unexpected_content_type', httpStatus: 200 },
    { kind: 'unexpected_body', httpStatus: 200 }, { kind: 'body_read', httpStatus: 200 },
  ]);
  assert.deepEqual(Object.keys(report.signatures), ['editor.js', ...names.slice(7)]);
  const json = JSON.stringify(report);
  assert.ok(!json.includes(privateMarker) && !json.includes('example.test') && !json.includes('// edited'));
});

test('expired request is a collection failure, not evidence of drift', async t => {
  t.mock.method(AbortSignal, 'timeout', () => AbortSignal.abort());
  const report = await checkSite(completeBaseline, fixture({
    'app.js': ({ signal }) => signal.throwIfAborted(),
  }));
  assert.equal(report.status, 'fetch_failed');
  assert.equal(report.reviewRequired, false);
  assert.deepEqual(report.changed, []);
  assert.deepEqual(report.resources[0].error, { kind: 'timeout', httpStatus: null });
});

test('runner writes JSON and CI summary with the correct non-green exit code and never rewrites the baseline', async t => {
  const dir = await fs.mkdtemp(join(tmpdir(), 'site-watch-test-'));
  t.after(() => fs.rm(dir, { recursive: true }));
  const baselineFile = join(dir, 'baseline.json');
  const reportFile = join(dir, 'compatibility-report.json');
  const summaryFile = join(dir, 'summary.md');
  const log = t.mock.method(console, 'log', () => {});
  const annotations = () => log.mock.calls.map(call => call.arguments[0]).filter(line => line.startsWith('::'));
  const run = fetchAsset => runSiteWatch({ baselineFile, reportFile, summaryFile, fetchAsset });
  const readReport = async () => JSON.parse(await fs.readFile(reportFile, 'utf8'));
  for (const invalidBaseline of [null, '{invalid', '{}', '{"app.js":"invalid"}', JSON.stringify({ 'other.js': 'a'.repeat(64) })]) {
    if (invalidBaseline !== null) await fs.writeFile(baselineFile, invalidBaseline);
    let requested = false;
    assert.equal(await run(() => { requested = true; }), 1);
    assert.equal(requested, false);
    const report = await readReport();
    assert.equal(report.status, 'monitor_error');
    assert.equal(report.monitorError, 'missing_or_invalid_baseline');
    assert.equal(report.complete, false);
  }
  assert.ok(annotations().every(line => line.startsWith('::error title=Public static asset monitor configuration error::')));
  assert.equal(annotations().length, 5);
  const source = JSON.stringify(oldCoverage);
  await fs.writeFile(baselineFile, source);
  log.mock.resetCalls();
  assert.equal(await run(fixture()), 2);
  assert.deepEqual(annotations().map(line => line.split('::')[1]), ['warning title=Public static asset review required']);
  assert.equal(await fs.readFile(baselineFile, 'utf8'), source);
  assert.deepEqual((await readReport()).unbaselined, names.slice(7));
  log.mock.resetCalls();
  assert.equal(await run(fixture({ 'app.js': () => new Response('unavailable', { status: 503 }) })), 3);
  assert.deepEqual(annotations().map(line => line.split('::')[1]), ['warning title=Public static asset review required', 'error title=Public static asset collection incomplete']);
  assert.equal(await fs.readFile(baselineFile, 'utf8'), source);
  assert.equal((await readReport()).status, 'fetch_failed');
  assert.match(await fs.readFile(summaryFile, 'utf8'), /app\.js \(http, HTTP 503\)/);
  await fs.writeFile(baselineFile, JSON.stringify(completeBaseline));
  log.mock.resetCalls();
  assert.equal(await run(fixture({ 'app.js': () => new Response(privateMarker, { status: 503 }) })), 3);
  assert.deepEqual(annotations().map(line => line.split('::')[1]), ['error title=Public static asset collection incomplete']);
  assert.ok(!annotations()[0].includes(privateMarker));
  log.mock.resetCalls();
  assert.equal(await run(fixture()), 0);
  assert.deepEqual(annotations(), []);
});

test('CLI refuses the old baseline update flag before contacting the site', () => {
  const tool = fileURLToPath(new URL('../tools/site-watch.mjs', import.meta.url));
  const result = spawnSync(process.execPath, [tool, '--baseline'], { encoding: 'utf8', timeout: 5000 });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /baseline updates require manual review/);
});