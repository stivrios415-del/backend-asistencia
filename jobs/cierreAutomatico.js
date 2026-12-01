// CIERRE AUTOMÁTICO (6:00 PM, L-V). Se activa con AUTO_FINALIZAR_CLASES=1.
// Si un profesor pasó lista y olvidó "Finalizar clase", los padres nunca recibían el aviso.
// Las clases que exigen evidencia y no la tienen NO se cierran: se le recuerda al profesor.
const cron = require('node-cron');
const { supabase } = require('../config/supabase');
const { ZONA_HORARIA, fechaHondurasHoy } = require('../utils/fechas');
const { traerTodo, lotes } = require('../utils/paginacion');
const { escaparHtml } = require('../utils/texto');
const { finalizarClase, evidenciaPendiente } = require('../services/finalizacionService');
const { enviarCorreo } = require('../services/correoService');

let corriendo = false;

async function ejecutarCierre() {
  if (corriendo) return;
  corriendo = true;
  const fecha = fechaHondurasHoy();
  let cerradas = 0, recordatorios = 0;
  try {
    const [registros, finalizadas] = await Promise.all([
      traerTodo(() => supabase.from('asistencia').select('id, materia_id').eq('fecha', fecha).neq('estado', 'excusado').order('id')),
      traerTodo(() => supabase.from('clases_finalizadas').select('materia_id').eq('fecha', fecha).order('materia_id')),
    ]);
    const yaCerradas = new Set(finalizadas.map((f) => f.materia_id));
    const pendientes = [...new Set(registros.map((r) => r.materia_id))].filter((id) => id && !yaCerradas.has(id));

    const materias = [];
    for (const grupo of lotes(pendientes, 100)) {
      const { data, error } = await supabase.from('materias')
        .select('id, nombre, grado, seccion, carrera, institucion_id, profesores:profesor_id(nombre, email)').in('id', grupo);
      if (error) throw error;
      materias.push(...data);
    }

    for (const m of materias) {
      try {
        if (await evidenciaPendiente(m.id, m.institucion_id, fecha)) {
          const clase = escaparHtml(m.nombre || m.carrera);
          if (await enviarCorreo({
            para: m.profesores?.email, nombre: m.profesores?.nombre,
            asunto: `Falta la evidencia de ${m.nombre || 'tu clase'}`,
            html: `<p>Hola ${escaparHtml(m.profesores?.nombre)},</p><p>Pasaste lista en <strong>${clase}</strong> (${escaparHtml(m.grado)}°) pero falta la foto de evidencia, así que la clase sigue sin finalizar.</p>`,
          })) recordatorios++;
          continue;
        }
        const r = await finalizarClase({ materia: m, institucionId: m.institucion_id, fecha });
        await r.avisos;
        if (!r.yaFinalizada) cerradas++;
      } catch (e) { console.error(`❌ cierre de la clase ${m.id}:`, e.message); }
    }
    console.log(`🔔 Cierre automático ${fecha}: ${cerradas} clases cerradas, ${recordatorios} recordatorios`);
  } catch (e) {
    console.error('❌ cierre automático:', e.message);
  } finally { corriendo = false; }
}

const iniciarCierreAutomatico = () => {
  if (process.env.AUTO_FINALIZAR_CLASES !== '1') return;
  cron.schedule('0 18 * * 1-5', ejecutarCierre, { timezone: ZONA_HORARIA });
  console.log('⏰ Cierre automático de clases: 6:00 PM L-V');
};

module.exports = { iniciarCierreAutomatico, ejecutarCierre };
