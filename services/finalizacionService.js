// Cierre de una clase: candado del día + avisos a los padres.
// Lo usan el botón "Finalizar clase" y el cierre automático (jobs/cierreAutomatico.js).
const { supabase } = require('../config/supabase');
const { aMinutos } = require('../utils/fechas');
const { estudiantesDeClase } = require('./asistenciaService');
const { notificarTardanza, notificarAsistencia, notificarFaltaClase } = require('./notificacionService');

const HORA_LIMITE_TARDANZA = process.env.HORA_LIMITE_TARDANZA || '07:30';
const TOLERANCIA_MIN = Number(process.env.TARDANZA_TOLERANCIA_MIN) || 15;

// Hora a partir de la cual se llega tarde a ESTA clase. Antes se usaba 07:30 para todas, y en
// una clase de las 10:00 todos los padres recibían "llegó tarde". Ahora es lo que ocurra más
// tarde: las 07:30, o 15 minutos después del primer alumno registrado en la clase.
function limiteDeTardanza(horas, horaLimite = HORA_LIMITE_TARDANZA, tolerancia = TOLERANCIA_MIN) {
  const minutos = horas.map(aMinutos).filter((m) => m !== null);
  const base = aMinutos(horaLimite) ?? 450;
  return minutos.length ? Math.max(base, Math.min(...minutos) + tolerancia) : base;
}

const enTexto = (min) => `${String(Math.floor(min / 60)).padStart(2, '0')}:${String(min % 60).padStart(2, '0')}`;

// Clasifica a cada alumno. Función pura.
function clasificar(estudiantes, registros) {
  const porCedula = new Map(registros.map((r) => [r.cedula, r]));
  const limite = limiteDeTardanza(registros.filter((r) => r.estado !== 'excusado').map((r) => r.hora));
  const r = { puntuales: [], tarde: [], excusados: [], ausentes: [], limite: enTexto(limite) };
  for (const e of estudiantes) {
    const reg = porCedula.get(e.cedula);
    if (!reg) r.ausentes.push(e);
    else if (reg.estado === 'excusado') r.excusados.push(e);
    else if (aMinutos(reg.hora) > limite) r.tarde.push({ ...e, hora: reg.hora });
    else r.puntuales.push({ ...e, hora: reg.hora });
  }
  return r;
}

async function evidenciaPendiente(materiaId, institucionId, fecha) {
  const { data: cfg } = await supabase.from('instituciones').select('requiere_evidencia').eq('id', institucionId).maybeSingle();
  if (!cfg?.requiere_evidencia) return false;
  const { count, error } = await supabase.from('evidencias_clase')
    .select('id', { count: 'exact', head: true }).eq('materia_id', materiaId).eq('fecha', fecha);
  if (error) throw error;
  return !count;
}

// Envía de 5 en 5 para no saturar el servicio de correo
async function enviarAvisos(grupos, { fecha, nombreProfesor, nombreClase, institucionId }) {
  const tareas = [
    ...grupos.puntuales.map((e) => () => notificarAsistencia(e.cedula, fecha, e.hora, nombreProfesor, nombreClase)),
    ...grupos.tarde.map((e) => () => notificarTardanza(e.cedula, fecha, e.hora, grupos.limite)),
    ...grupos.ausentes.map((e) => () => notificarFaltaClase(e.cedula, fecha, nombreProfesor, nombreClase, institucionId)),
    // A los excusados no se les avisa: el colegio ya aprobó su ausencia
  ];
  for (let i = 0; i < tareas.length; i += 5) {
    const r = await Promise.allSettled(tareas.slice(i, i + 5).map((t) => t()));
    r.filter((x) => x.status === 'rejected').forEach((x) => console.error('❌ aviso:', x.reason?.message));
  }
}

// Devuelve el resumen y una promesa "avisos" (el llamador decide si la espera)
async function finalizarClase({ materia, institucionId, fecha }) {
  const nombreClase = materia.nombre || materia.carrera || 'clase';
  const nombreProfesor = materia.profesores?.nombre || 'El profesor';

  const [estudiantes, { data: registros, error }] = await Promise.all([
    estudiantesDeClase(materia, institucionId, 'cedula, nombre, apellido, grado, carrera'),
    supabase.from('asistencia').select('cedula, hora, estado').eq('fecha', fecha).eq('materia_id', materia.id),
  ]);
  if (error) throw error;

  // El índice único (materia, fecha) evita notificar dos veces
  const { error: errCandado } = await supabase.from('clases_finalizadas')
    .insert([{ materia_id: materia.id, fecha, institucion_id: institucionId }]);
  if (errCandado?.code === '23505') return { yaFinalizada: true, avisos: Promise.resolve() };
  if (errCandado) throw errCandado;

  const g = clasificar(estudiantes, registros || []);
  return {
    yaFinalizada: false,
    presentes: g.puntuales.length + g.tarde.length,
    tarde: g.tarde.length,
    excusados: g.excusados.length,
    ausentes: g.ausentes.length,
    avisos: enviarAvisos(g, { fecha, nombreProfesor, nombreClase, institucionId }),
  };
}

module.exports = { finalizarClase, evidenciaPendiente, clasificar, limiteDeTardanza };
