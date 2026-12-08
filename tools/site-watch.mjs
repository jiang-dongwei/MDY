import fs from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { pathToFileURL } from 'node:url';

const origin = 'https://plan.fpgabbs.cn';
const assets = [
  'app.js', 'editor.js', 'cloud.js', 'progress.js', 'collaboration.js',
  'assignees-ui.js', 'records-ui.js', 'workspace.html', 'workspace-ui-indexed.js',
];
const signatureAlgorithm = 'sha256-utf8-text';
const scope = 'Anonymous public static assets only. Does not verify MCP, login, APIs, or write/readback compatibility.';
const exitCodes = { unchanged: 0, monitor_error: 1, review_required: 2, fetch_failed: 3 };
const jsTypes = new Set(['application/javascript', 'text/javascript', 'application/x-javascript',
  'application/ecmascript', 'text/ecmascript']);

function validateBaseline(baseline) {
  if (!baseline || typeof baseline !== 'object' || Array.isArray(baseline)
    || !Object.keys(baseline).length || Object.entries(baseline).some(([name, hash]) =>
      !assets.includes(name) || typeof hash !== 'string' || !/^[a-f0-9]{64}$/.test(hash))) {
    throw new Error('Invalid site baseline');
  }
}

async function checkAsset(name, baseline, fetchAsset) {
  const expectedSignature = baseline[name] ?? null;
  const base = { name, expectedSignature };
  const failed = (kind, httpStatus = null) => ({ ...base, status: 'fetch_failed', error: { kind, httpStatus } });
  const signal = AbortSignal.timeout(25_000);
  const requestFailure = () => signal.aborted ? 'timeout' : 'network';
  let response;
  try {
    response = await fetchAsset(`${origin}/${name}`, { method: 'GET', signal,
      redirect: 'manual', credentials: 'omit', cache: 'no-store' });
  } catch {
    return failed(requestFailure());
  }

  if (response.status !== 200) {
    return failed(response.status >= 300 && response.status < 400 ? 'redirect' : 'http', response.status);
  }
  const type = response.headers.get('content-type')?.split(';', 1)[0].trim().toLowerCase();
  const isHtml = name.endsWith('.html');
  if (isHtml ? type !== 'text/html' : !jsTypes.has(type)) {
    return failed('unexpected_content_type', response.status);
  }

  let text;
  try {
    text = await response.text();
  } catch {
    return failed(signal.aborted ? 'timeout' : 'body_read', response.status);
  }
  if (!text.trim() || (!isHtml && /^\s*</.test(text))) {
    return failed('unexpected_body', response.status);
  }

  // Retain the legacy digest (UTF-8-decoded text, not raw wire bytes).
  const signature = createHash('sha256').update(text).digest('hex');
  const status = expectedSignature === null ? 'unbaselined'
    : expectedSignature === signature ? 'unchanged' : 'changed';
  return { ...base, signature, status };
}

function makeReport(resources, monitorError = null) {
  const namesWithStatus = status => resources.filter(resource => resource.status === status).map(({ name }) => name);
  const changed = namesWithStatus('changed');
  const unbaselined = namesWithStatus('unbaselined');
  const failed = namesWithStatus('fetch_failed');
  const reviewRequired = changed.length > 0 || unbaselined.length > 0;
  const status = monitorError ? 'monitor_error' : failed.length ? 'fetch_failed'
    : reviewRequired ? 'review_required' : 'unchanged';
  return {
    schemaVersion: 2, checkedAt: new Date().toISOString(), scope, origin, signatureAlgorithm, status,
    complete: !monitorError && failed.length === 0, reviewRequired, changed, unbaselined, failed, monitorError,
    signatures: Object.fromEntries(resources.filter(resource => resource.signature).map(({ name, signature }) => [name, signature])),
    resources,
  };
}

export async function checkSite(baseline, fetchAsset = fetch) {
  validateBaseline(baseline);
  return makeReport(await Promise.all(assets.map(name => checkAsset(name, baseline, fetchAsset))));
}

function formatSummary(report) {
  const failures = report.resources.filter(({ status }) => status === 'fetch_failed')
    .map(({ name, error }) => `${name} (${error.kind}${error.httpStatus === null ? '' : `, HTTP ${error.httpStatus}`})`);
  const list = values => values.map(value => `\`${value}\``).join(', ') || 'none observed';
  return [
    '## Public static asset watch', '', `**Result: ${report.status}**`, '', scope, '',
    `- Collection complete: ${report.complete ? 'yes' : 'no'}`,
    `- Changed against baseline: ${list(report.changed)}`,
    `- No reviewed baseline: ${list(report.unbaselined)}`,
    `- Failed to collect: ${list(failures)}`,
    ...(report.monitorError ? [`- Monitor error: ${report.monitorError}`] : []), '',
    'See `compatibility-report.json` for signatures and per-resource results. Review observed differences even when collection is incomplete.', '',
  ].join('\n');
}

function actionAnnotations(report) {
  const messages = [];
  if (report.reviewRequired) {
    messages.push('::warning title=Public static asset review required::Published static content differs from the reviewed baseline or has no baseline. This is not a compatibility verdict.');
  }
  if (!report.complete && !report.monitorError) {
    messages.push('::error title=Public static asset collection incomplete::Some public assets could not be collected or validated. See the summary for individual failures and any independently observed changes.');
  }
  if (report.monitorError) {
    messages.push('::error title=Public static asset monitor configuration error::Check that the reviewed baseline exists and has valid asset signatures.');
  }
  return messages;
}

export async function runSiteWatch({
  baselineFile = new URL('../site-baseline.json', import.meta.url),
  reportFile = 'compatibility-report.json', summaryFile = process.env.GITHUB_STEP_SUMMARY,
  fetchAsset = fetch,
} = {}) {
  let baseline;
  let report;
  try {
    baseline = JSON.parse(await fs.readFile(baselineFile, 'utf8'));
    validateBaseline(baseline);
  } catch {
    report = makeReport([], 'missing_or_invalid_baseline');
  }
  report ??= await checkSite(baseline, fetchAsset);

  await fs.writeFile(reportFile, `${JSON.stringify(report, null, 2)}\n`);
  const summary = formatSummary(report);
  if (summaryFile) {
    await fs.appendFile(summaryFile, summary, 'utf8');
    for (const message of actionAnnotations(report)) console.log(message);
  }
  console.log(summary);
  return exitCodes[report.status];
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (process.argv.length !== 2) {
    console.error('Usage: node tools/site-watch.mjs (read-only; baseline updates require manual review).');
    process.exitCode = 1;
  } else {
    process.exitCode = await runSiteWatch();
  }
}