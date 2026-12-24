// WebView asks content-autofill.googleapis.com about a page with an input field. The shared rule of awai-os stops that
// (AWAI-4687); it works only when it is set before the WebView exists.
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readdirSync, readFileSync} from 'node:fs';
import {join} from 'node:path';
import {test} from 'node:test';

const app = join(import.meta.dirname, '..');
const vendor = join(app, 'vendor/awai-webview-privacy');
const android = join(app, 'src-tauri/gen/android/app');

test('the shared source is the recorded copy', () => {
  const {revision, sourceFiles} = JSON.parse(readFileSync(join(vendor, 'provenance.json'), 'utf8')) as {revision: string; sourceFiles: Record<string, string>};
  assert.match(revision, /^[0-9a-f]{40}$/);
  const here = readdirSync(join(vendor, 'android'), {recursive: true, encoding: 'utf8'}).filter((f) => f.endsWith('.java')).sort();
  assert.deepEqual(here, Object.keys(sourceFiles).sort());
  for (const [file, digest] of Object.entries(sourceFiles)) {
    assert.equal(createHash('sha256').update(readFileSync(join(vendor, 'android', file))).digest('hex'), digest, file);
  }
});

test('the app sets the rule before the WebView exists', () => {
  const main = readFileSync(join(android, 'src/main/java/network/awai/hozon/MainActivity.kt'), 'utf8');
  const [rule, webView] = [main.indexOf('FormServiceOff.apply()'), main.indexOf('super.onCreate(')];
  assert.ok(rule > 0 && rule < webView, 'FormServiceOff.apply() comes before super.onCreate()');
  const gradle = readFileSync(join(android, 'build.gradle.kts'), 'utf8');
  assert.match(gradle, /java\.srcDir\("\.\.\/\.\.\/\.\.\/\.\.\/vendor\/awai-webview-privacy\/android"\)/);
  assert.match(gradle, /implementation\("androidx\.webkit:webkit:/);
});
