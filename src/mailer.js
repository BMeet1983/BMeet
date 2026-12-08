/**
 * Zero-Dependency TLS SMTP Mailer (Gmail / Custom SMTP) for BTalk & BMeet Email OTP
 * Bright Career Technology Private Limited (BCT)
 *
 * Configure in .env or Netlify Environment Variables to enable real inbox OTP delivery:
 *   SMTP_HOST=smtp.zoho.in (or your bctpl.org mail server host)
 *   SMTP_PORT=465
 *   SMTP_USER=support@bctpl.org
 *   SMTP_PASS=<mailbox password or app password>
 *   SMTP_REPLY_TO=contact@bctpl.org
 */

const tls = require('tls');

function getSmtpConfig() {
  const host = String(process.env.SMTP_HOST || 'smtp.hostinger.com').trim();
  const port = Number(process.env.SMTP_PORT || 465);
  const user = String(process.env.SMTP_USER || 'support@bctpl.org').trim();
  const pass = String(process.env.SMTP_PASS || '').trim();
  const from = String(process.env.SMTP_FROM || user || 'support@bctpl.org').trim();
  const replyTo = String(process.env.SMTP_REPLY_TO || 'contact@bctpl.org').trim();
  return { host, port, user, pass, from, replyTo, configured: Boolean(host && user && pass) };
}

function sendSmtpCommand(socket, cmd) {
  return new Promise((resolve, reject) => {
    let buffer = '';
    const onData = (chunk) => {
      buffer += chunk.toString('utf8');
      const lines = buffer.split(/\r?\n/).filter(Boolean);
      const last = lines[lines.length - 1] || '';
      if (/^\d{3}\s/.test(last)) {
        cleanup();
        const code = Number(last.slice(0, 3));
        if (code >= 400) reject(new Error(`SMTP ${code}: ${last}`));
        else resolve({ code, text: buffer });
      }
    };
    const onErr = (err) => { cleanup(); reject(err); };
    const onTimeout = () => { cleanup(); reject(new Error('SMTP timeout')); };
    const cleanup = () => {
      socket.removeListener('data', onData);
      socket.removeListener('error', onErr);
      socket.removeListener('timeout', onTimeout);
    };
    socket.on('data', onData);
    socket.on('error', onErr);
    socket.on('timeout', onTimeout);
    if (cmd !== null) {
      socket.write(cmd + '\r\n');
    }
  });
}

async function sendOtpEmail(toEmail, otpCode) {
  const cfg = getSmtpConfig();
  if (!cfg.configured) {
    return { sent: false, reason: 'SMTP_PASS not configured', from: cfg.from };
  }

  const cleanTo = String(toEmail || '').replace(/[\r\n<>]/g, '').trim();
  const subject = `Your BTalk Login OTP: ${otpCode}`;
  const htmlBody = [
    '<div style="font-family:system-ui,-apple-system,sans-serif;max-width:460px;margin:0 auto;padding:24px;border-radius:16px;background:#0F172A;color:#F8FAFC;">',
    '<h2 style="margin:0 0 8px;color:#818CF8;">BTalk Official Verification</h2>',
    '<p style="margin:0 0 16px;color:#CBD5E1;font-size:14px;">Use the 6-digit OTP code below to sign in securely (valid for 5 minutes):</p>',
    `<div style="font-size:32px;font-weight:900;letter-spacing:8px;text-align:center;padding:16px;border-radius:12px;background:#1E293B;color:#4ADE80;margin-bottom:16px;">${otpCode}</div>`,
    '<p style="margin:0;color:#94A3B8;font-size:12px;">Bright Career Technology Private Limited (bctpl.org) — Do not share this code with anyone.</p>',
    '</div>'
  ].join('');

  const msgId = `<btalk-${Date.now()}-${Math.random().toString(36).slice(2, 10)}@bctpl.org>`;
  const mimeMessage = [
    `Date: ${new Date().toUTCString()}`,
    `Message-ID: ${msgId}`,
    `From: "BTalk — Bright Career Technology" <${cfg.from}>`,
    `Reply-To: <${cfg.replyTo}>`,
    `To: <${cleanTo}>`,
    `Subject: ${subject}`,
    'MIME-Version: 1.0',
    'Content-Type: text/html; charset=UTF-8',
    '',
    htmlBody,
    '.'
  ].join('\r\n');

  const socket = tls.connect({ host: cfg.host, port: cfg.port, servername: cfg.host });
  socket.setTimeout(10000);

  try {
    await new Promise((resolve, reject) => {
      socket.once('secureConnect', resolve);
      socket.once('error', reject);
    });
    await sendSmtpCommand(socket, null); // initial 220 banner
    await sendSmtpCommand(socket, 'EHLO bctpl.org');
    await sendSmtpCommand(socket, 'AUTH LOGIN');
    await sendSmtpCommand(socket, Buffer.from(cfg.user).toString('base64'));
    await sendSmtpCommand(socket, Buffer.from(cfg.pass).toString('base64'));
    await sendSmtpCommand(socket, `MAIL FROM:<${cfg.from}>`);
    await sendSmtpCommand(socket, `RCPT TO:<${cleanTo}>`);
    await sendSmtpCommand(socket, 'DATA');
    await sendSmtpCommand(socket, mimeMessage);
    await sendSmtpCommand(socket, 'QUIT').catch(() => {});
    socket.end();
    return { sent: true, from: cfg.from };
  } catch (err) {
    try { socket.destroy(); } catch (_) {}
    return { sent: false, reason: err.message, from: cfg.from };
  }
}

module.exports = { getSmtpConfig, sendOtpEmail };
