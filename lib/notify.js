/**
 * Server-side RSVP email notification helper.
 * Recipient address stays strictly in server environment variables (RSVP_NOTIFY_EMAIL),
 * and RSVP persistence never fails or blocks if email delivery is not yet configured.
 */

function getNotifyRecipient() {
  return (process.env.RSVP_NOTIFY_EMAIL || '').trim();
}

function getEmailProviderConfig() {
  const apiKey = (process.env.RESEND_API_KEY || '').trim();
  const from = (process.env.RESEND_FROM || '').trim();
  return { apiKey, from };
}

function isEmailAlertsEnabled() {
  return String(process.env.RSVP_EMAIL_ENABLED || '').trim().toLowerCase() === 'true';
}

function getEmailConfigStatus() {
  const recipient = getNotifyRecipient();
  const { apiKey, from } = getEmailProviderConfig();
  const enabled = isEmailAlertsEnabled();
  return {
    enabled,
    recipientConfigured: Boolean(recipient),
    provider: 'resend',
    apiKeyConfigured: Boolean(apiKey),
    fromConfigured: Boolean(from),
    configured: Boolean(enabled && recipient && apiKey && from)
  };
}

function escapeHtml(s) {
  return String(s || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

async function sendRsvpEmailNotification({ rsvp, isEdit }) {
  if (!isEmailAlertsEnabled()) {
    return { attempted: false, sent: false, configured: false, reason: 'Live email alerts disabled (RSVP_EMAIL_ENABLED=false)' };
  }
  const recipient = getNotifyRecipient();
  const { apiKey, from } = getEmailProviderConfig();

  if (!recipient) {
    return { attempted: false, sent: false, configured: false, reason: 'RSVP_NOTIFY_EMAIL missing' };
  }
  if (!apiKey || !from) {
    const missing = [];
    if (!apiKey) missing.push('RESEND_API_KEY');
    if (!from) missing.push('RESEND_FROM');
    return {
      attempted: false,
      sent: false,
      configured: false,
      reason: `Missing email provider credentials: ${missing.join(', ')}`
    };
  }

  const actionLabel = isEdit ? 'Updated RSVP' : 'New RSVP';
  const statusLabel = rsvp.attending ? 'Attending' : 'Declined';
  const eventsText =
    rsvp.attending && Array.isArray(rsvp.events) && rsvp.events.length
      ? rsvp.events.map((e) => `${e} (${(rsvp.eventsDetail && rsvp.eventsDetail[e]) || rsvp.members || 1})`).join(', ')
      : 'None';

  const subject = `${actionLabel}: ${rsvp.name} (${statusLabel}) — Nahida Bava & Tariq Rahim Nikkah`;
  const html = `
    <div style="font-family:Georgia,serif;background:#F8F2E8;color:#382821;padding:24px;border:1px solid #B38A4D">
      <h2 style="color:#681F30;margin-top:0">${escapeHtml(actionLabel)} Received</h2>
      <p><strong>Guest:</strong> ${escapeHtml(rsvp.name)}</p>
      <p><strong>Status:</strong> ${escapeHtml(statusLabel)}</p>
      <p><strong>Ceremony &amp; Guests:</strong> ${escapeHtml(eventsText)}</p>
      <p><strong>Note:</strong> ${escapeHtml(rsvp.message || '—')}</p>
      <p style="font-size:13px;color:#6A5349"><strong>Timestamp:</strong> ${escapeHtml(rsvp.time || '')}</p>
    </div>
  `;

  try {
    const resp = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        from,
        to: [recipient],
        subject,
        html
      })
    });
    if (!resp.ok) {
      const errText = await resp.text().catch(() => '');
      return {
        attempted: true,
        sent: false,
        configured: true,
        status: resp.status,
        reason: errText.slice(0, 200) || `Provider returned HTTP ${resp.status}`
      };
    }
    return { attempted: true, sent: true, configured: true };
  } catch (err) {
    return {
      attempted: true,
      sent: false,
      configured: true,
      reason: err && err.message ? err.message : 'Email request failed'
    };
  }
}

module.exports = {
  getEmailConfigStatus,
  sendRsvpEmailNotification
};
