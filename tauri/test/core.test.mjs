import test from'node:test';import assert from'node:assert/strict';import fs from'node:fs';import vm from'node:vm';
const ctx=vm.createContext({window:{},crypto:globalThis.crypto,TextEncoder,TextDecoder,Uint8Array,DataView,atob,btoa});vm.runInContext(fs.readFileSync(new URL('../generated/core.js',import.meta.url),'utf8'),ctx);const c=ctx.window.AwaiDriveCore;
test('compiled shared CLJC rejects unsafe paths and reserved transient names',()=>{for(const x of ['hello.txt','資料','xray.txt'])assert.equal(c.validName(x),true);for(const x of ['..','.','../x','a/b','a\\b','bad\0name','bad\nname','.pending-evil',''])assert.equal(c.validName(x),false);assert.equal(c.validPath(''),true);assert.equal(c.validPath('資料/hello.txt'),true);for(const x of ['/absolute','a//b','a/../b',Array(18).fill('a').join('/')])assert.equal(c.validPath(x),false);});
test('Android document projection stays read-only without broad storage/install permissions',()=>{const manifest=fs.readFileSync(new URL('../src-tauri/gen/android/app/src/main/AndroidManifest.xml',import.meta.url),'utf8');assert.doesNotMatch(manifest,/MANAGE_EXTERNAL_STORAGE|REQUEST_INSTALL_PACKAGES/);assert.match(manifest,/android.permission.MANAGE_DOCUMENTS/);const provider=fs.readFileSync(new URL('../src-tauri/gen/android/app/src/main/java/network/awai/hozon/DriveDocuments.java',import.meta.url),'utf8');assert.match(provider,/read-only-projection/);});
test('browser descriptor uses admitted memory view and bounded each-operation declarations',async()=>{const {clientRuntimeProblems}=await import('../vendor/platform/kotoba-client-runtime.js');const d=JSON.parse(fs.readFileSync(new URL('../dist/descriptor.json',import.meta.url),'utf8'));assert.deepEqual(clientRuntimeProblems(d,[...new Set(d.operations.map(op=>op.capability))],'http://tauri.localhost'),[]);assert.ok(d.operations.every(o=>o.consent==='each-operation'));});
test('Japanese and English messages have identical keys and preserve interpolated user values',async()=>{const {messages,translator}=await import('../src/i18n.js');assert.deepEqual(Object.keys(messages.ja).sort(),Object.keys(messages.en).sort());for(const lang of ['ja-JP','en-US']){const t=translator(lang);assert.ok(t.t('file.caption',{size:'<fixture>'}).includes('<fixture>'));}assert.equal(translator('en').t('file.caption',{size:'{count:a|b}'}),'{count:a|b} · Saved on this device');});
test('configured sync origins produce only bounded HTTPS PUT/GET declarations',async()=>{const {runtimeFor}=await import('../src/sync-contract.js');const {clientRuntimeProblems,clientRuntimeConnectSrc}=await import('../vendor/platform/kotoba-client-runtime.js');assert.deepEqual(runtimeFor().operations,[]);for(const origin of ['http://storage.example','https://storage.example/','https://user:pass@storage.example','https://storage.example/?token=x'])assert.throws(()=>runtimeFor(origin));const d=runtimeFor('https://storage.example');assert.deepEqual(clientRuntimeProblems(d,['awai.drive.sync'],'http://tauri.localhost'),[]);assert.equal(clientRuntimeConnectSrc(d,['awai.drive.sync'],[],'http://tauri.localhost'),'connect-src https://storage.example');assert.deepEqual(d.operations.map(o=>o.endpoint.routes[0].method),['PUT','GET']);});
test('Android keeps Drive data out of cloud backup and device transfer',()=>{const read=p=>fs.readFileSync(new URL('../src-tauri/gen/android/app/src/main/'+p,import.meta.url),'utf8');const app=read('AndroidManifest.xml').match(/<application\b[^>]*>/)[0];assert.match(app,/android:allowBackup="false"/);assert.match(app,/android:fullBackupContent="false"/);assert.match(app,/android:dataExtractionRules="@xml\/data_extraction_rules"/);const rules=read('res/xml/data_extraction_rules.xml');for(const section of ['cloud-backup','device-transfer']){const body=rules.match(new RegExp(`<${section}>([\\s\\S]*?)</${section}>`))[1];assert.doesNotMatch(body,/<include\b/);for(const domain of ['root','file','database','sharedpref','external'])assert.match(body,new RegExp(`<exclude domain="${domain}" path="\\." />`));}});

function contrastRatio(hexA, hexB) {
  const luminance = hex => {
    const [r, g, b] = hex.slice(1).match(/../g).map(pair => {
      const channel = parseInt(pair, 16) / 255;
      return channel <= 0.03928 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  const l1 = Math.max(luminance(hexA), luminance(hexB));
  const l2 = Math.min(luminance(hexA), luminance(hexB));
  return (l1 + 0.05) / (l2 + 0.05);
}

test('Devices sidebar item uses a devices SVG icon instead of phone.svg with decorative alt', () => {
  const html = fs.readFileSync(new URL('../src/index.html', import.meta.url), 'utf8');
  assert.doesNotMatch(html, /icons\/phone\.svg/);
  const deviceNav = html.match(/<a href="#device-panel">([\s\S]*?)<\/a>/);
  assert.ok(deviceNav, 'Devices nav link must exist');
  assert.match(deviceNav[1], /<img src="icons\/devices\.svg" alt="">/);
  assert.match(deviceNav[1], /data-i18n="nav\.devices"/);
  const svg = fs.readFileSync(new URL('../src/icons/devices.svg', import.meta.url), 'utf8');
  assert.match(svg, /viewBox="0 0 24 24"/);
  assert.match(svg, /width="24" height="24"/);
  assert.match(svg, /fill="#182332"/);
  assert.equal(fs.existsSync(new URL('../src/icons/phone.svg', import.meta.url)), false);
});

test('Save text and confirm modals differentiate primary and secondary buttons with WCAG 2.2 AA contrast', () => {
  const html = fs.readFileSync(new URL('../src/index.html', import.meta.url), 'utf8');
  const css = fs.readFileSync(new URL('../src/style.css', import.meta.url), 'utf8');
  const appJs = fs.readFileSync(new URL('../src/app.js', import.meta.url), 'utf8');
  const tokens = JSON.parse(fs.readFileSync(new URL('../vendor/platform/awai-ui/tokens/figma-android-v2.json', import.meta.url), 'utf8')).colors;

  const editDialog = html.match(/<dialog id="edit">([\s\S]*?)<\/dialog>/);
  assert.ok(editDialog, 'edit dialog must exist');
  const cancelBtn = editDialog[1].match(/<button\b[^>]*id="cancel"[^>]*>/);
  const saveBtn = editDialog[1].match(/<button\b[^>]*id="save"[^>]*>/);
  assert.ok(cancelBtn && saveBtn, 'Save and Cancel buttons must exist inside #edit');
  assert.match(cancelBtn[0], /\btype="button"/);
  assert.match(cancelBtn[0], /\bclass="[^"]*\bsecondary\b[^"]*"/);
  assert.match(saveBtn[0], /\btype="submit"/);
  assert.doesNotMatch(saveBtn[0], /\bclass="[^"]*\b(?:secondary|tonal)\b[^"]*"/);

  const evictDialog = html.match(/<dialog id="evict-confirm"[^>]*>([\s\S]*?)<\/dialog>/);
  assert.ok(evictDialog, 'evict-confirm dialog must exist');
  const evictCancel = evictDialog[1].match(/<button\b[^>]*id="evict-cancel"[^>]*>/);
  const evictAllow = evictDialog[1].match(/<button\b[^>]*id="evict-allow"[^>]*>/);
  assert.ok(evictCancel && evictAllow, 'Cancel and allow buttons must exist inside #evict-confirm');
  assert.match(evictCancel[0], /\bclass="[^"]*\bsecondary\b[^"]*"/);
  assert.doesNotMatch(evictAllow[0], /\bclass="[^"]*\b(?:secondary|tonal)\b[^"]*"/);

  assert.match(appJs, /bind_native\([^)]*tonal:\s*'[^']*\.secondary[^']*'/);
  const minHeightMatch = css.match(/#edit\s+\.dialog-actions button[\s\S]*?min-height:\s*(\d+)px/);
  assert.ok(minHeightMatch && Number(minHeightMatch[1]) >= 44, 'modal buttons must have min-height >= 44px');
  assert.match(css, /#edit button\.secondary:not\(:disabled\)[\s\S]*?background:\s*var\(--awai-background,\s*#ffffff\)[\s\S]*?color:\s*var\(--awai-text,\s*#182332\)[\s\S]*?border:\s*1px solid var\(--awai-muted,\s*#485c74\)/);
  assert.match(css, /#edit button:focus-visible[\s\S]*?outline:\s*3px solid var\(--awai-primary,\s*#1e50a2\)/);

  for (const mode of ['light', 'dark']) {
    const c = name => tokens[name][mode].hex;
    assert.ok(contrastRatio(c('onPrimary'), c('primary')) >= 4.5, `${mode} primary text >= 4.5:1`);
    assert.ok(contrastRatio(c('text'), c('background')) >= 4.5, `${mode} secondary text >= 4.5:1`);
    assert.ok(contrastRatio(c('muted'), c('background')) >= 3.0, `${mode} secondary border vs button bg >= 3:1`);
    assert.ok(contrastRatio(c('muted'), c('surface')) >= 3.0, `${mode} secondary border vs dialog surface >= 3:1`);
    assert.ok(contrastRatio(c('text'), c('container')) >= 4.5, `${mode} secondary hover text >= 4.5:1`);
    assert.ok(contrastRatio(c('muted'), c('container')) >= 3.0, `${mode} secondary hover border >= 3:1`);
    assert.ok(contrastRatio(c('primary'), c('surface')) >= 3.0, `${mode} focus-visible ring vs dialog surface >= 3:1`);
  }
});
