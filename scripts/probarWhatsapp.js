// Envía un mensaje de prueba con la plantilla configurada.
// Uso: node scripts/probarWhatsapp.js 99998888
require('dotenv').config();
const { whatsappActivo, normalizarTelefono, enviarWhatsapp } = require('../services/whatsappService');

(async () => {
  const numero = process.argv[2];
  if (!whatsappActivo()) return console.error('Faltan WHATSAPP_TOKEN y WHATSAPP_PHONE_ID en el .env');
  if (!normalizarTelefono(numero)) return console.error('Número inválido. Ej: 99998888 o +50499998888');
  const ok = await enviarWhatsapp(numero, 'Estudiante de prueba', 'Este es un mensaje de prueba de Kairos Assist.');
  console.log(ok ? '✅ Enviado. Revisa el WhatsApp.' : '❌ No se envió; mira el error de arriba.');
})();
