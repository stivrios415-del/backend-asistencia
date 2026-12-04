// El padre acepta (o deja de recibir) avisos por WhatsApp desde la app.
const { supabase } = require('../config/supabase');
const { ErrorHttp } = require('../middleware/errores');
const { whatsappActivo, normalizarTelefono } = require('../services/whatsappService');

const getWhatsapp = async (req, res) => {
  if (!whatsappActivo()) return res.json({ disponible: false });
  const { data, error } = await supabase.from('usuarios')
    .select('telefono, whatsapp_autorizado').eq('id', req.user.id).maybeSingle();
  if (error) throw error;
  res.json({ disponible: true, telefono: data?.telefono || '', autorizado: !!data?.whatsapp_autorizado });
};

const actualizarWhatsapp = async (req, res) => {
  if (!whatsappActivo()) throw new ErrorHttp(503, 'Los avisos por WhatsApp aún no están disponibles en tu colegio');
  const autorizado = req.body.autorizado === true;
  const cambios = { whatsapp_autorizado: autorizado, whatsapp_autorizado_en: autorizado ? new Date().toISOString() : null };

  if (autorizado) {
    const telefono = normalizarTelefono(req.body.telefono);
    if (!telefono) throw new ErrorHttp(400, 'Número inválido. Escribe tus 8 dígitos, o el número completo con +código de país.');
    cambios.telefono = telefono;
  }
  const { error } = await supabase.from('usuarios').update(cambios).eq('id', req.user.id);
  if (error) throw error;
  res.json({ success: true, autorizado, telefono: cambios.telefono });
};

module.exports = { getWhatsapp, actualizarWhatsapp };
