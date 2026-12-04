// Avisos por WhatsApp con la API oficial de Meta (WhatsApp Cloud API).
//
// Meta solo permite que la empresa escriba primero usando una PLANTILLA aprobada, y exige que
// el padre haya aceptado recibir mensajes (lo hace desde la app). Cada mensaje tiene costo,
// por eso solo se envían los eventos de WHATSAPP_EVENTOS y hay un tope diario por padre.
//
// Variables:
//   WHATSAPP_TOKEN        token permanente de un usuario del sistema (Meta Business)
//   WHATSAPP_PHONE_ID     "Phone number ID" del número que envía
//   WHATSAPP_PLANTILLA    nombre de la plantilla (por defecto aviso_asistencia)
//   WHATSAPP_IDIOMA       idioma de la plantilla (por defecto es)
//   WHATSAPP_EVENTOS      qué se envía (por defecto falta_dia,muchas_ausencias)
//   WHATSAPP_MAX_DIA      mensajes máximos por padre al día (por defecto 2)
const config = () => ({
  token: process.env.WHATSAPP_TOKEN,
  phoneId: process.env.WHATSAPP_PHONE_ID,
  plantilla: process.env.WHATSAPP_PLANTILLA || 'aviso_asistencia',
  idioma: process.env.WHATSAPP_IDIOMA || 'es',
  version: process.env.WHATSAPP_API_VERSION || 'v23.0',
  url: process.env.WHATSAPP_API_URL || 'https://graph.facebook.com',
  eventos: new Set((process.env.WHATSAPP_EVENTOS || 'falta_dia,muchas_ausencias').split(',').map((e) => e.trim())),
  maxDia: Number(process.env.WHATSAPP_MAX_DIA) || 2,
});

const whatsappActivo = () => !!(config().token && config().phoneId);
const eventoPermitido = (evento) => config().eventos.has(evento);
const maximoDiario = () => config().maxDia;

// Honduras: 8 dígitos que empiezan en 2, 3, 7, 8 o 9 → se antepone 504.
// Otros países: escribir el número completo con +código.
function normalizarTelefono(valor) {
  const texto = String(valor || '').trim();
  const digitos = texto.replace(/\D/g, '');
  if (/^[23789]\d{7}$/.test(digitos)) return `504${digitos}`;
  if (/^504[23789]\d{7}$/.test(digitos)) return digitos;
  if (texto.startsWith('+') && /^[1-9]\d{9,14}$/.test(digitos)) return digitos;
  return null;
}

// Meta rechaza parámetros con saltos de línea o muchos espacios seguidos
const limpiarParametro = (s) => String(s ?? '')
  .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&amp;/g, '&')
  .replace(/\s+/g, ' ').trim().slice(0, 900) || '-';

// Plantilla esperada (categoría UTILIDAD), con 2 variables:
//   "Kairos Assist: aviso sobre {{1}}. {{2}}"
async function enviarWhatsapp(telefono, nombreEstudiante, mensaje) {
  const c = config();
  const para = normalizarTelefono(telefono);
  if (!whatsappActivo() || !para) return false;
  try {
    const r = await fetch(`${c.url}/${c.version}/${c.phoneId}/messages`, {
      method: 'POST',
      signal: AbortSignal.timeout(15000),
      headers: { Authorization: `Bearer ${c.token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        messaging_product: 'whatsapp',
        to: para,
        type: 'template',
        template: {
          name: c.plantilla,
          language: { code: c.idioma },
          components: [{
            type: 'body',
            parameters: [limpiarParametro(nombreEstudiante), limpiarParametro(mensaje)].map((text) => ({ type: 'text', text })),
          }],
        },
      }),
    });
    if (!r.ok) {
      const e = await r.json().catch(() => ({}));
      console.error(`❌ WhatsApp rechazado [${r.status}]:`, e?.error?.message || '');
    }
    return r.ok;
  } catch (e) {
    console.error('❌ Error de WhatsApp:', e.message);
    return false;
  }
}

module.exports = { whatsappActivo, eventoPermitido, maximoDiario, normalizarTelefono, limpiarParametro, enviarWhatsapp };
