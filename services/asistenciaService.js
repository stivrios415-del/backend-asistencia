// Lógica de asistencia compartida por controladores y jobs.
const { supabase } = require('../config/supabase');
const { normalizarTexto } = require('../utils/texto');
const { traerTodo, lotes } = require('../utils/paginacion');

const COLORES_POR_DEFECTO = { color_primario: '#143C65', color_secundario: '#256D5B' };

async function obtenerInstitucion(institucionId) {
  const { data } = institucionId
    ? await supabase.from('instituciones').select('nombre, color_primario, color_secundario, logo_url').eq('id', institucionId).maybeSingle()
    : { data: null };
  return {
    nombre: data?.nombre || 'Sistema de Asistencia',
    color_primario: data?.color_primario || COLORES_POR_DEFECTO.color_primario,
    color_secundario: data?.color_secundario || COLORES_POR_DEFECTO.color_secundario,
    logo_url: data?.logo_url || null,
  };
}

const hexToArgb = (hex) => `FF${hex.replace('#', '').toUpperCase()}`;

// ── Colegios rurales (multigrado): una clase incluye a todo el colegio ──
const cacheRural = new Map();
async function institucionEsRural(institucionId) {
  if (!institucionId) return false;
  const c = cacheRural.get(institucionId);
  if (c && Date.now() < c.expira) return c.valor;
  const { data } = await supabase.from('instituciones').select('es_rural').eq('id', institucionId).maybeSingle();
  const valor = !!data?.es_rural;
  cacheRural.set(institucionId, { valor, expira: Date.now() + 60000 });
  return valor;
}

const mismoGrupo = (estudiante, materia) =>
  normalizarTexto(estudiante.grado) === normalizarTexto(materia.grado) &&
  normalizarTexto(estudiante.carrera) === normalizarTexto(materia.carrera);

// Alumnos activos del colegio (nunca los archivados)
function estudiantesActivos(institucionId, columnas = 'cedula, nombre, apellido, grado, seccion, carrera') {
  return traerTodo(() => supabase.from('estudiantes').select(columnas)
    .eq('institucion_id', institucionId).eq('archivado', false)
    .order('apellido', { ascending: true }).order('cedula'));
}

// Alumnos de una clase: rural = todo el colegio; resto = mismo grado + carrera
async function estudiantesDeClase(materia, institucionId, columnas = 'cedula, nombre, apellido, grado, seccion, carrera, foto_url') {
  const [rural, todos] = await Promise.all([
    institucionEsRural(institucionId), estudiantesActivos(institucionId, columnas),
  ]);
  return rural ? todos : todos.filter((e) => mismoGrupo(e, materia));
}

async function materiasDe(institucionId, profesorId = null) {
  let q = supabase.from('materias').select('id, nombre, grado, seccion, carrera, profesor_id').eq('institucion_id', institucionId);
  if (profesorId) q = q.eq('profesor_id', profesorId);
  const { data, error } = await q;
  if (error) throw error;
  return data || [];
}

// Alumnos que le corresponden a un profesor (según sus clases), o todos si profesorId es null
async function estudiantesDelProfesor(institucionId, profesorId) {
  const [rural, todos, materias] = await Promise.all([
    institucionEsRural(institucionId), estudiantesActivos(institucionId), materiasDe(institucionId, profesorId),
  ]);
  if (!profesorId || (rural && materias.length)) return todos;
  return todos.filter((e) => materias.some((m) => mismoGrupo(e, m)));
}

// ════════════════════════════════════════════════════════════════
// CÁLCULO DE FALTAS
// Una falta es una clase en la que SÍ se pasó lista y el alumno no aparece.
// Antes se restaba contra los días del calendario, así que los fines de semana,
// los feriados y hasta los días futuros del mes contaban como faltas.
// ════════════════════════════════════════════════════════════════

// Función pura (sin base de datos) para poder probarla.
//   registros: [{ cedula, materia_id, fecha, estado }]
// Devuelve Map(cedula -> { asistencias, excusas, faltas, sesiones, diasConClase, diasAsistidos, diasFaltados })
function calcularResumen({ estudiantes, materias, registros, rural = false }) {
  const sesiones = new Map();   // materia -> Set(fechas en que se pasó lista)
  const presencia = new Map();  // cedula -> Map("materia|fecha" -> estado)
  for (const r of registros) {
    if (r.estado !== 'excusado') {
      if (!sesiones.has(r.materia_id)) sesiones.set(r.materia_id, new Set());
      sesiones.get(r.materia_id).add(r.fecha);
    }
    if (!presencia.has(r.cedula)) presencia.set(r.cedula, new Map());
    presencia.get(r.cedula).set(`${r.materia_id}|${r.fecha}`, r.estado || 'presente');
  }

  const resumen = new Map();
  for (const e of estudiantes) {
    const mios = presencia.get(e.cedula) || new Map();
    const s = { asistencias: 0, excusas: 0, faltas: 0, sesiones: 0 };
    const dias = new Map(); // fecha -> ¿apareció (o está excusado) en alguna clase?
    for (const m of materias) {
      if (!rural && !mismoGrupo(e, m)) continue;
      for (const fecha of sesiones.get(m.id) || []) {
        const estado = mios.get(`${m.id}|${fecha}`);
        s.sesiones++;
        if (!estado) s.faltas++;
        else if (estado === 'excusado') s.excusas++;
        else s.asistencias++;
        dias.set(fecha, !!dias.get(fecha) || !!estado);
      }
    }
    s.diasConClase = dias.size;
    s.diasAsistidos = [...dias.values()].filter(Boolean).length;
    s.diasFaltados = s.diasConClase - s.diasAsistidos;
    resumen.set(e.cedula, s);
  }
  return resumen;
}

async function registrosDeMaterias(ids, inicio, fin) {
  const partes = await Promise.all(lotes(ids, 100).map((grupo) => traerTodo(() => supabase.from('asistencia')
    .select('id, cedula, materia_id, fecha, hora, estado')
    .in('materia_id', grupo).gte('fecha', inicio).lte('fecha', fin).order('id'))));
  return partes.flat();
}

async function resumenAsistencia({ institucionId, profesorId = null, estudiantes, inicio, fin }) {
  const [rural, materias] = await Promise.all([institucionEsRural(institucionId), materiasDe(institucionId, profesorId)]);
  const registros = await registrosDeMaterias(materias.map((m) => m.id), inicio, fin);
  const diasConLista = new Set(registros.filter((r) => r.estado !== 'excusado').map((r) => r.fecha)).size;
  return { porAlumno: calcularResumen({ estudiantes, materias, registros, rural }), registros, materias, diasConLista };
}

// Resumen de UN alumno (para padres y avisos de faltas)
const RESUMEN_VACIO = { asistencias: 0, excusas: 0, faltas: 0, sesiones: 0, diasConClase: 0, diasAsistidos: 0, diasFaltados: 0 };
async function resumenDeAlumno(cedula, inicio, fin) {
  const { data: est } = await supabase.from('estudiantes')
    .select('cedula, grado, carrera, institucion_id').eq('cedula', cedula).maybeSingle();
  if (!est?.institucion_id) return { ...RESUMEN_VACIO };
  const [rural, todas] = await Promise.all([institucionEsRural(est.institucion_id), materiasDe(est.institucion_id)]);
  const materias = rural ? todas : todas.filter((m) => mismoGrupo(est, m));
  if (!materias.length) return { ...RESUMEN_VACIO };
  const registros = await registrosDeMaterias(materias.map((m) => m.id), inicio, fin);
  return calcularResumen({ estudiantes: [est], materias, registros, rural }).get(cedula);
}

module.exports = {
  obtenerInstitucion, hexToArgb, institucionEsRural, mismoGrupo, estudiantesActivos, estudiantesDeClase,
  estudiantesDelProfesor, materiasDe, calcularResumen, resumenAsistencia, resumenDeAlumno,
};
