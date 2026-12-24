import { translator } from './i18n.js';

export function mountWnfsSharing(controls, sync, task, enabled, refresh) {
  if (!enabled) return () => {};
  const translate = (key, values) => translator(document.documentElement.lang || 'en').t(key, values);
  const details = document.createElement('details');
  const heading = document.createElement('summary');
  heading.dataset.i18n = 'share.heading';
  heading.textContent = translate('share.heading');
  const input = document.createElement('textarea');
  input.maxLength = 16384;
  input.dataset.i18nAria = 'share.input';
  input.setAttribute('aria-label', translate('share.input'));
  const output = document.createElement('textarea');
  output.readOnly = true;
  output.dataset.i18nAria = 'share.output';
  output.setAttribute('aria-label', translate('share.output'));
  const recipientsLabel = document.createElement('label');
  recipientsLabel.htmlFor = 'wnfs-issued-recipient';
  recipientsLabel.dataset.i18n = 'share.recipients';
  recipientsLabel.textContent = translate('share.recipients');
  const recipients = document.createElement('select');
  recipients.id = recipientsLabel.htmlFor;
  recipients.hidden = recipientsLabel.hidden = true;
  let grants = [];
  const showGrant = () => {
    const selected = grants[Number(recipients.value)];
    output.value = selected ? JSON.stringify(selected, null, 2) : '';
  };
  recipients.onchange = showGrant;
  const advice = document.createElement('p');
  advice.dataset.i18n = 'share.advice';
  advice.textContent = translate('share.advice');
  const sender = document.createElement('input');
  sender.type = 'text';
  sender.maxLength = 132;
  sender.dataset.i18nPlaceholder = 'share.senderPlaceholder';
  sender.dataset.i18nAria = 'share.senderPlaceholder';
  sender.placeholder = translate('share.senderPlaceholder');
  sender.setAttribute('aria-label', sender.placeholder);
  const status = document.createElement('p');
  status.setAttribute('role', 'status');
  details.append(heading, advice, input, sender);
  const actions = document.createElement('div');
  function button(key, callback) {
    const control = document.createElement('button');
    control.type = 'button';
    control.dataset.i18n = key;
    control.textContent = translate(key);
    control.onclick = () => task(async () => {
      const result = await callback();
      status.textContent = result;
    });
    actions.append(control);
  }
  const parse = () => JSON.parse(input.value);
  button('share.showKey', async () => {
    const information = await sync.publicSnapshotRecipient();
    recipients.hidden = recipientsLabel.hidden = true;
    output.value = JSON.stringify(information, null, 2);
    return translate('share.showKeyDone');
  });
  button('share.addRecipient', async () => {
    await sync.grantSnapshotRecipient(parse());
    return translate('share.addRecipientDone');
  });
  button('share.revoke', async () => {
    const value = parse();
    await sync.revokeSnapshotRecipient(value.publicKey?.id ?? value.id);
    return translate('share.revokeDone');
  });
  button('share.restore', async () => {
    const value = parse();
    const grant = Array.isArray(value) && value.length === 1 ? value[0] : value;
    const result = await sync.restoreSharedSnapshot(grant, sender.value.trim());
    await refresh();
    return translate('share.restoredFolder', { folder: result.folder });
  });
  details.append(actions, recipientsLabel, recipients, output, status);
  controls.after(details);
  return snapshot => {
    if (!Array.isArray(snapshot?.grants)) return;
    grants = snapshot.grants;
    recipients.replaceChildren(...grants.map(({ recipient, grant }, index) => {
      const option = document.createElement('option');
      option.value = String(index);
      option.textContent = `${recipient} · ${grant.recipient}`;
      return option;
    }));
    recipients.hidden = recipientsLabel.hidden = grants.length === 0;
    showGrant();
    const needsProof = snapshot.unverifiedRecipients ?? [];
    const pending = snapshot.unpublishedRecipients ?? [];
    const warnings = [];
    if (needsProof.length) {
      warnings.push(translate('share.renewProof', { recipients: needsProof.join(', ') }));
    }
    if (pending.length) {
      warnings.push(translate('share.approvalIncomplete', { recipients: pending.join(', ') }));
    }
    status.textContent = warnings.join(' / ');
    if (warnings.length) details.open = true;
  };
}
