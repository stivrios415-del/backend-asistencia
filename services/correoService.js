// Correo por la API HTTP de Brevo (Render bloquea los puertos SMTP en el plan gratuito).
// Variables: BREVO_API_KEY y EMAIL_FROM (remitente verificado en Brevo).
const BREVO_API_URL = 'https://api.brevo.com/v3/smtp/email';

async function enviarCorreo({ para, nombre, asunto, html }) {
  if (!para) return false;
  if (!process.env.BREVO_API_KEY || !process.env.EMAIL_FROM) {
    console.error('❌ Correo NO enviado: faltan BREVO_API_KEY o EMAIL_FROM.');
    return false;
  }
  try {
    const r = await fetch(BREVO_API_URL, {
      method: 'POST',
      signal: AbortSignal.timeout(15000),
      headers: { accept: 'application/json', 'api-key': process.env.BREVO_API_KEY, 'content-type': 'application/json' },
      body: JSON.stringify({
        sender: { name: 'Kairos Assist', email: process.env.EMAIL_FROM },
        to: [{ email: para, name: nombre || para }],
        subject: asunto,
        htmlContent: html,
      }),
    });
    if (!r.ok) console.error(`❌ Correo rechazado por Brevo [${r.status}]`);
    return r.ok;
  } catch (e) {
    console.error('❌ Error de correo:', e.message);
    return false;
  }
}

module.exports = { enviarCorreo };
