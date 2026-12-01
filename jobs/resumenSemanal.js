// RESUMEN SEMANAL PARA PROFESORES (viernes 4:30 PM). Se activa con RESUMEN_SEMANAL_PROFESORES=1.
// Cada profesor recibe por correo el % de asistencia de su semana y qué alumnos necesitan atención.
const cron = require('node-cron');
const { supabase } = require('../config/supabase');
const { ZONA_HORARIA, fechaHondurasHoy, hace } = require('../utils/fechas');
const { traerTodo } = require('../utils/paginacion');
const { escaparHtml } = require('../utils/texto');
const { estudiantesDelProfesor, resumenAsistencia } = require('../services/asistenciaService');
const { enviarCorreo } = require('../services/correoService');

const FALTAS_PARA_ALERTA = 2;

function armarCorreo({ nombre, inicio, fin, diasConLista, porcentaje, enRiesgo }) {
  const filas = enRiesgo.map((e) =>
    `<tr><td style="padding:6px 10px">${escaparHtml(`${e.nombre} ${e.apellido}`)}</td><td style="padding:6px 10px">${escaparHtml(e.grado)}° ${escaparHtml(e.seccion)}</td><td style="padding:6px 10px;color:#c00"><strong>${e.faltas}</strong> de ${e.sesiones}</td></tr>`).join('');
  return `<div style="font-family:Arial,sans-serif;max-width:600px">
    <h2 style="color:#143C65">Tu semana en Kairos Assist</h2>
    <p>Hola ${escaparHtml(nombre)}, este es el resumen del ${inicio} al ${fin}.</p>
    <p>Días con lista: <strong>${diasConLista}</strong> · Asistencia: <strong>${porcentaje}%</strong></p>
    ${filas
    ? `<h3>Alumnos con ${FALTAS_PARA_ALERTA} o más faltas</h3><table border="1" cellspacing="0" style="border-collapse:collapse;border-color:#e4e7f2"><tr><th>Alumno</th><th>Grado</th><th>Faltas</th></tr>${filas}</table>`
    : '<p>Ningún alumno acumuló faltas preocupantes. ¡Buen trabajo!</p>'}
  </div>`;
}

async function ejecutarResumen() {
  const fin = fechaHondurasHoy();
  const inicio = hace(4); // lunes a viernes
  let enviados = 0;
  try {
    const profesores = await traerTodo(() => supabase.from('profesores')
      .select('id, nombre, email, institucion_id').eq('activo', true).not('institucion_id', 'is', null).order('id'));
    for (const p of profesores) {
      try {
        const estudiantes = await estudiantesDelProfesor(p.institucion_id, p.id);
        const r = await resumenAsistencia({ institucionId: p.institucion_id, profesorId: p.id, estudiantes, inicio, fin });
        if (!r.diasConLista) continue; // no dio clases esta semana
        const datos = estudiantes.map((e) => ({ ...e, ...r.porAlumno.get(e.cedula) }));
        const sesiones = datos.reduce((t, e) => t + e.sesiones, 0);
        const faltas = datos.reduce((t, e) => t + e.faltas, 0);
        const ok = await enviarCorreo({
          para: p.email, nombre: p.nombre, asunto: `Resumen de tu semana (${inicio} al ${fin})`,
          html: armarCorreo({
            nombre: p.nombre, inicio, fin, diasConLista: r.diasConLista,
            porcentaje: sesiones ? Math.round(((sesiones - faltas) / sesiones) * 100) : 0,
            enRiesgo: datos.filter((e) => e.faltas >= FALTAS_PARA_ALERTA).sort((a, b) => b.faltas - a.faltas).slice(0, 15),
          }),
        });
        if (ok) enviados++;
      } catch (e) { console.error(`❌ resumen del profesor ${p.id}:`, e.message); }
    }
    console.log(`📬 Resumen semanal: ${enviados} correos`);
  } catch (e) { console.error('❌ resumen semanal:', e.message); }
}

const iniciarResumenSemanal = () => {
  if (process.env.RESUMEN_SEMANAL_PROFESORES !== '1') return;
  cron.schedule('30 16 * * 5', ejecutarResumen, { timezone: ZONA_HORARIA });
  console.log('⏰ Resumen semanal a profesores: viernes 4:30 PM');
};

module.exports = { iniciarResumenSemanal, ejecutarResumen, armarCorreo };
