const { supabase } = require('../config/supabase');
const { primerDiaDelMes } = require('../utils/fechas');
const { escaparHtml } = require('../utils/texto');
const { resumenDeAlumno } = require('./asistenciaService');
const { enviarCorreo } = require('./correoService');
const { fechaHondurasHoy } = require('../utils/fechas');
const whatsapp = require('./whatsappService');

const EXPO_PUSH_URL = 'https://exp.host/--/api/v2/push/send';

// ============================================
// EMAIL VIA BREVO — API HTTP (NO SMTP)
//
// FIX (2026-08-10): Render bloquea el trafico saliente por los
// puertos SMTP (25, 465, 587) en el plan gratuito desde septiembre
// de 2025 — por eso nodemailer siempre daba "Connection timeout",
// sin importar que las credenciales estuvieran bien. La API HTTP
// de Brevo usa el puerto 443 (HTTPS normal), que NO esta bloqueado,
// asi que evita el problema por completo sin necesidad de pagar
// un plan superior en Render.
//
// Variables de entorno necesarias en Render:
//   BREVO_API_KEY -> API key generada en Brevo (SMTP & API -> API Keys,
//                    NO la pestaña de SMTP)
//   EMAIL_FROM    -> el correo remitente YA VERIFICADO en Brevo
//                    (Senders, Domains & Dedicated IPs -> Senders)
// ============================================
// ============================================
// PUSH NOTIFICATION VIA EXPO
// ============================================
const enviarPush = async (expoPushToken, titulo, mensaje, data = {}) => {
  if (!expoPushToken || !expoPushToken.startsWith('ExponentPushToken')) return false;
  try {
    const response = await fetch(EXPO_PUSH_URL, {
      method: 'POST',
      headers: { 'Accept': 'application/json', 'Content-Type': 'application/json' },
      body: JSON.stringify({
        to: expoPushToken,
        sound: 'default',
        title: titulo,
        body: mensaje,
        data,
        priority: 'high',
        channelId: 'asistencia',
      })
    });
    const result = await response.json();
    const ok = result?.data?.status === 'ok';
    if (!ok) console.warn('📱 Push no entregado:', result?.data?.details?.error || '');
    return ok;
  } catch (error) {
    console.error('❌ Error push:', error.message);
    return false;
  }
};

// ============================================
// EMAIL VIA BREVO (API HTTP — no SMTP)
// ============================================
const enviarEmail = async (emailDestino, nombrePadre, nombreEstudiante, tipo, mensajeHtml) => {
  if (!emailDestino) {
    console.warn('⚠️ Email NO enviado — el padre no tiene correo registrado.');
    return false;
  }
  try {
    const emojis  = { falta: '⚠️', tardanza: '🕐', muchas_ausencias: '🔴', asistencia: '✅' };
    const colores = { falta: '#F59E0B', tardanza: '#3B82F6', muchas_ausencias: '#EF4444', asistencia: '#10B981' };
    const emoji   = emojis[tipo]  || '📢';
    const color   = colores[tipo] || '#143C65';

    const htmlContent = `
        <!DOCTYPE html><html>
        <body style="margin:0;padding:0;background:#f4f4f4;font-family:Arial,sans-serif;">
          <table width="100%" cellpadding="0" cellspacing="0">
            <tr><td align="center" style="padding:30px 15px;">
              <table width="600" cellpadding="0" cellspacing="0"
                style="background:white;border-radius:12px;overflow:hidden;box-shadow:0 2px 8px rgba(0,0,0,0.1);">
                <tr>
                  <td style="background:#143C65;padding:24px;text-align:center;">
                    <h1 style="color:white;margin:0;font-size:20px;">🏫 Sistema de Asistencia Escolar</h1>
                  </td>
                </tr>
                <tr>
                  <td style="background:${color};padding:12px 24px;">
                    <p style="color:white;margin:0;font-size:15px;font-weight:bold;">${emoji} Notificación de asistencia</p>
                  </td>
                </tr>
                <tr>
                  <td style="padding:28px 24px;">
                    <p style="font-size:16px;color:#333;margin-top:0;">
                      Estimado/a <strong>${escaparHtml(nombrePadre)}</strong>,
                    </p>
                    <div style="background:#FFF8E1;border-left:4px solid ${color};padding:16px;border-radius:6px;margin:16px 0;">
                      <p style="margin:0;font-size:15px;color:#333;line-height:1.6;">${mensajeHtml}</p>
                    </div>
                    <p style="color:#666;font-size:13px;line-height:1.6;">
                      Puedes ver más detalles en la aplicación de padres.<br/>
                      Si tienes preguntas, comunícate con el centro educativo.
                    </p>
                  </td>
                </tr>
                <tr>
                  <td style="background:#f9f9f9;padding:16px 24px;border-top:1px solid #eee;text-align:center;">
                    <p style="color:#999;font-size:11px;margin:0;">Mensaje automático — Sistema de Control de Asistencia</p>
                  </td>
                </tr>
              </table>
            </td></tr>
          </table>
        </body></html>
      `;

    return enviarCorreo({
      para: emailDestino, nombre: nombrePadre,
      asunto: `${emoji} Notificación de asistencia — ${nombreEstudiante}`,
      html: htmlContent,
    });
  } catch (error) {
    console.error('❌ Error email (Brevo API):', error.message);
    return false;
  }
};

// Las columnas de WhatsApp solo existen después de ejecutar sql/02_whatsapp.sql.
// Si faltan, se sigue notificando por push y correo.
async function usuariosDePadres(userIds) {
  const base = 'id, email, nombre, apellido';
  if (whatsapp.whatsappActivo()) {
    const { data, error } = await supabase.from('usuarios').select(`${base}, telefono, whatsapp_autorizado`).in('id', userIds);
    if (!error) return data;
    console.error('❌ WhatsApp: faltan columnas, ejecuta sql/02_whatsapp.sql');
  }
  const { data } = await supabase.from('usuarios').select(base).in('id', userIds);
  return data || [];
}

// Tope de mensajes de WhatsApp por padre al día (cada mensaje cuesta)
async function bajoTopeDiario(padreId) {
  const { count, error } = await supabase.from('notificaciones_padres')
    .select('id', { count: 'exact', head: true })
    .eq('padre_id', padreId).eq('enviado_whatsapp', true)
    .gte('created_at', `${fechaHondurasHoy()}T00:00:00-06:00`);
  return !error && (count || 0) < whatsapp.maximoDiario();
}

// ============================================
// CORE: NOTIFICAR A TODOS LOS PADRES DE UN ESTUDIANTE
// ============================================
const notificarPadresDeEstudiante = async (cedula, tipo, titulo, mensajePush, mensajeEmailHtml, extra = {}) => {
  try {
    const { data: vinculaciones } = await supabase
      .from('padre_estudiante').select('padre_id').eq('estudiante_cedula', cedula);
    if (!vinculaciones || vinculaciones.length === 0) return;

    const padreIds = vinculaciones.map(v => v.padre_id);
    const { data: padres } = await supabase
      .from('padres').select('id, user_id, expo_push_token').in('id', padreIds);
    if (!padres || padres.length === 0) return;

    const userIds = padres.map(p => p.user_id);
    const usuarios = await usuariosDePadres(userIds);
    const conWhatsapp = whatsapp.whatsappActivo() && whatsapp.eventoPermitido(extra.evento);

    for (const padre of padres) {
      const usuario = usuarios?.find(u => u.id === padre.user_id);
      if (!usuario) continue;
      const nombrePadre = `${usuario.nombre} ${usuario.apellido}`;

      const pushOk = padre.expo_push_token
        ? await enviarPush(padre.expo_push_token, titulo, mensajePush, { tipo, cedula, ...extra })
        : false;

      const emailOk = usuario.email
        ? await enviarEmail(usuario.email, nombrePadre, extra.nombreEstudiante || cedula, tipo, mensajeEmailHtml)
        : false;

      const whatsappOk = conWhatsapp && usuario.whatsapp_autorizado && usuario.telefono && await bajoTopeDiario(padre.id)
        ? await whatsapp.enviarWhatsapp(usuario.telefono, extra.nombreEstudiante || cedula, mensajePush)
        : false;

      await supabase.from('notificaciones_padres').insert({
        padre_id: padre.id,
        estudiante_cedula: cedula,
        tipo, titulo,
        mensaje: mensajePush,
        enviado_email: emailOk,
        enviado_push: pushOk,
        ...(whatsapp.whatsappActivo() ? { enviado_whatsapp: whatsappOk } : {}),
      });

    }
  } catch (error) {
    console.error('❌ notificarPadresDeEstudiante:', error.message);
  }
};

// ============================================
// NOTIFICAR FALTA
// ============================================
const notificarFalta = async (cedula, fecha, institucion_id) => {
  try {
    const { data: est } = await supabase
      .from('estudiantes').select('nombre, apellido, grado, seccion')
      .eq('cedula', cedula).maybeSingle();
    if (!est) return;

    // Días en que hubo clase y el alumno no apareció en ninguna
    const { diasFaltados: faltas } = await resumenDeAlumno(cedula, primerDiaDelMes(), fecha);
    const nombreEst = escaparHtml(`${est.nombre} ${est.apellido}`);
    const grado     = `${est.grado}° ${est.seccion}`;

    let tipo, titulo, push, email;
    if (faltas >= 5) {
      tipo = 'muchas_ausencias'; titulo = '🔴 Alerta crítica de ausencias';
      push  = `${nombreEst} acumula ${faltas} faltas este mes. Comuníquese con el colegio urgentemente.`;
      email = `Su hijo/a <strong>${nombreEst}</strong> (${grado}) acumula <strong>${faltas} faltas</strong> este mes. Le pedimos comunicarse con la coordinación académica a la brevedad.`;
    } else if (faltas >= 3) {
      tipo = 'muchas_ausencias'; titulo = '⚠️ Ausencias repetidas';
      push  = `${nombreEst} tiene ${faltas} faltas este mes.`;
      email = `Su hijo/a <strong>${nombreEst}</strong> (${grado}) registra <strong>${faltas} faltas</strong> este mes. Le recomendamos estar pendiente de su asistencia.`;
    } else {
      tipo = 'falta'; titulo = '📋 Ausencia registrada';
      push  = `${nombreEst} no asistió hoy (${fecha}).`;
      email = `Su hijo/a <strong>${nombreEst}</strong> (${grado}) <strong>no asistió</strong> el día <strong>${fecha}</strong>.`;
    }

    await notificarPadresDeEstudiante(cedula, tipo, titulo, push, email, {
      nombreEstudiante: nombreEst, fecha, faltas, evento: faltas >= 3 ? 'muchas_ausencias' : 'falta_dia',
    });
  } catch (error) {
    console.error('❌ notificarFalta:', error.message);
  }
};

// ============================================
// NOTIFICAR TARDANZA
// ============================================
const notificarTardanza = async (cedula, fecha, hora, horaLimite = '07:30') => {
  try {
    const { data: est } = await supabase
      .from('estudiantes').select('nombre, apellido, grado, seccion')
      .eq('cedula', cedula).maybeSingle();
    if (!est) return;

    const nombreEst = escaparHtml(`${est.nombre} ${est.apellido}`);
    const grado     = `${est.grado}° ${est.seccion}`;
    const push      = `${nombreEst} llegó tarde hoy (${hora}).`;
    const email     = `Su hijo/a <strong>${nombreEst}</strong> (${grado}) llegó tarde el <strong>${fecha}</strong> a las <strong>${hora}</strong>. La hora de entrada es ${horaLimite}.`;

    await notificarPadresDeEstudiante(cedula, 'tardanza', '🕐 Llegada tarde', push, email, {
      nombreEstudiante: nombreEst, fecha, hora, evento: 'tardanza',
    });
  } catch (error) {
    console.error('❌ notificarTardanza:', error.message);
  }
};

// ============================================
// ACTUALIZAR PUSH TOKEN
// ============================================
const actualizarPushToken = async (req, res) => {
  try {
    const { expo_push_token } = req.body;
    const userId = req.user.id;
    if (!expo_push_token) return res.status(400).json({ error: 'Token requerido' });
    const { data: padreRow } = await supabase
      .from('padres').select('id').eq('user_id', userId).maybeSingle();
    if (!padreRow) return res.status(404).json({ error: 'Perfil de padre no encontrado' });
    await supabase.from('padres').update({ expo_push_token }).eq('id', padreRow.id);
    console.log(`📱 Push token actualizado — padre ${padreRow.id}`);
    return res.json({ success: true });
  } catch (error) {
    return res.status(500).json({ error: 'Error interno' });
  }
};

// ============================================
// OBTENER NOTIFICACIONES DEL PADRE
// ============================================
const getMisNotificaciones = async (req, res) => {
  try {
    const userId = req.user.id;
    const { data: padreRow } = await supabase
      .from('padres').select('id').eq('user_id', userId).maybeSingle();
    if (!padreRow) return res.json([]);
    const { data, error } = await supabase
      .from('notificaciones_padres').select('*')
      .eq('padre_id', padreRow.id)
      .order('created_at', { ascending: false }).limit(50);
    if (error) throw error;
    return res.json(data || []);
  } catch (error) {
    return res.status(500).json({ error: 'Error interno' });
  }
};

// ============================================
// MARCAR NOTIFICACIÓN LEÍDA
// ============================================
const marcarNotificacionLeida = async (req, res) => {
  try {
    const { id } = req.params;
    const { data: padre } = await supabase.from('padres').select('id').eq('user_id', req.user.id).maybeSingle();
    if (!padre) return res.status(404).json({ error: 'Perfil de padre no encontrado' });
    await supabase.from('notificaciones_padres').update({ leida: true }).eq('id', id).eq('padre_id', padre.id); // solo las propias
    return res.json({ success: true });
  } catch (error) {
    return res.status(500).json({ error: 'Error interno' });
  }
};


// ============================================
// NOTIFICAR ASISTENCIA REGISTRADA
// Se llama cada vez que el profesor pasa lista
// ============================================
const notificarAsistencia = async (cedula, fecha, hora, nombreProfesor, nombreMateria) => {
  try {
    const { data: est } = await supabase
      .from('estudiantes').select('nombre, apellido, grado, seccion')
      .eq('cedula', cedula).maybeSingle();
    if (!est) return;

    const nombreEst = escaparHtml(`${est.nombre} ${est.apellido}`);
    const grado     = `${est.grado}° ${est.seccion}`;
    const titulo    = '✅ Asistencia registrada';
    const push      = `${nombreEst} asistió a ${nombreMateria || 'clase'} con ${nombreProfesor || 'el profesor'}. Hora: ${hora}.`;
    const email     = `Su hijo/a <strong>${nombreEst}</strong> (${grado}) <strong>registró asistencia</strong> el día <strong>${fecha}</strong> a las <strong>${hora}</strong> en la clase de <strong>${escaparHtml(nombreMateria || 'clase')}</strong> con el profesor/a <strong>${escaparHtml(nombreProfesor || '—')}</strong>.`;

    await notificarPadresDeEstudiante(cedula, 'asistencia', titulo, push, email, {
      nombreEstudiante: nombreEst, fecha, hora, nombreProfesor, nombreMateria, evento: 'asistencia',
    });
  } catch (error) {
    console.error('❌ notificarAsistencia:', error.message);
  }
};


// ============================================
// NOTIFICAR FALTA EN CLASE ESPECÍFICA
// Se llama al finalizar clase para ausentes
// ============================================
const notificarFaltaClase = async (cedula, fecha, nombreProfesor, nombreMateria, institucion_id) => {
  try {
    const { data: est } = await supabase
      .from('estudiantes').select('nombre, apellido, grado, seccion')
      .eq('cedula', cedula).maybeSingle();
    if (!est) return;

    const nombreEst = escaparHtml(`${est.nombre} ${est.apellido}`);
    const grado     = `${est.grado}° ${est.seccion}`;
    const titulo    = '❌ Ausencia en clase';
    const push      = `${nombreEst} no asistió a ${nombreMateria} con ${nombreProfesor}.`;
    const email     = `Su hijo/a <strong>${nombreEst}</strong> (${grado}) <strong>no asistió</strong> a la clase de <strong>${escaparHtml(nombreMateria)}</strong> con el profesor/a <strong>${escaparHtml(nombreProfesor)}</strong> el día <strong>${fecha}</strong>.`;

    await notificarPadresDeEstudiante(cedula, 'falta', titulo, push, email, {
      nombreEstudiante: nombreEst, fecha, nombreProfesor, nombreMateria, evento: 'falta_clase',
    });
  } catch (error) {
    console.error('❌ notificarFaltaClase:', error.message);
  }
};

module.exports = {
  notificarFalta, notificarTardanza, notificarAsistencia, notificarFaltaClase,
  actualizarPushToken, getMisNotificaciones, marcarNotificacionLeida
};
