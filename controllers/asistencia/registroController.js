// Pasar lista: registrar, consultar, corregir y finalizar.
const { supabase } = require('../../config/supabase');
const { ErrorHttp } = require('../../middleware/errores');
const { fechaHondurasHoy, horaHondurasAhora, hace, primerDiaDelMes, esFecha } = require('../../utils/fechas');
const { CEDULA_RE, HORA_RE, UUID_RE } = require('../../utils/validacion');
const { traerTodo } = require('../../utils/paginacion');
const { exigirMateria, resolverProfesorId, idsMateriasDe, esAdmin } = require('../../services/accesoService');
const {
  institucionEsRural, mismoGrupo, estudiantesDeClase, estudiantesDelProfesor, resumenAsistencia,
} = require('../../services/asistenciaService');
const servicioFinalizar = require('../../services/finalizacionService');

const DUPLICADO = '23505';
const MAX_LOTE = 500;
const DIAS_MAX_OFFLINE = 7; // antigüedad máxima de un registro hecho sin internet

// ========== REGISTRAR UN ALUMNO ==========
const registrarAsistencia = async (req, res) => {
  const { cedula, materiaId } = req.body;
  if (!CEDULA_RE.test(cedula || '')) throw new ErrorHttp(400, 'Cédula inválida');
  const institucion_id = req.user.institucion_id;
  const materia = await exigirMateria(req, materiaId);

  const { data: est, error } = await supabase.from('estudiantes')
    .select('cedula, nombre, apellido, grado, seccion, carrera, foto_url, archivado')
    .eq('cedula', cedula).eq('institucion_id', institucion_id).maybeSingle();
  if (error) throw error;
  if (!est) throw new ErrorHttp(404, 'Estudiante no encontrado');
  if (est.archivado) throw new ErrorHttp(400, 'Este estudiante está archivado (egresado o retirado).');
  if (!(await institucionEsRural(institucion_id)) && !mismoGrupo(est, materia)) {
    throw new ErrorHttp(400, `Este estudiante no pertenece a esta clase. Solo se permite para grado ${materia.grado} - ${materia.carrera}.`);
  }

  const { archivado, ...estudiante } = est;
  const hora = horaHondurasAhora();
  const { error: errIns } = await supabase.from('asistencia')
    .insert([{ cedula, fecha: fechaHondurasHoy(), hora, materia_id: materia.id, institucion_id, estado: 'presente' }]);
  if (errIns?.code === DUPLICADO) {
    throw new ErrorHttp(400, 'Este estudiante ya registró asistencia en esta clase hoy', { estudiante });
  }
  if (errIns) throw errIns;

  res.json({
    message: 'Asistencia registrada exitosamente',
    estudiante: { ...estudiante, carrera: est.carrera || 'No especificada' },
    hora,
  });
};

// ========== LISTA RÁPIDA: marcar a varios alumnos de una sola vez ==========
// El profesor desmarca a los ausentes y guarda: un envío en lugar de 40 escaneos.
// Solo AGREGA presentes; para quitar a alguien se usa DELETE /:id.
const registrarLista = async (req, res) => {
  const { materiaId, presentes } = req.body;
  if (!Array.isArray(presentes) || !presentes.length) throw new ErrorHttp(400, 'Marca al menos un alumno presente');
  if (presentes.length > MAX_LOTE) throw new ErrorHttp(400, `Máximo ${MAX_LOTE} alumnos por envío`);

  const institucion_id = req.user.institucion_id;
  const materia = await exigirMateria(req, materiaId);
  const fecha = fechaHondurasHoy();
  const [roster, { data: ya, error }] = await Promise.all([
    estudiantesDeClase(materia, institucion_id, 'cedula, grado, carrera'),
    supabase.from('asistencia').select('cedula').eq('materia_id', materia.id).eq('fecha', fecha),
  ]);
  if (error) throw error;

  const deLaClase = new Set(roster.map((e) => e.cedula));
  const registrados = new Set((ya || []).map((a) => a.cedula));
  const pedidas = [...new Set(presentes.map(String))];
  const ajenas = pedidas.filter((c) => !deLaClase.has(c));
  const nuevas = pedidas.filter((c) => deLaClase.has(c) && !registrados.has(c));

  const hora = horaHondurasAhora();
  const filas = nuevas.map((cedula) => ({ cedula, fecha, hora, materia_id: materia.id, institucion_id, estado: 'presente' }));
  let guardados = 0;
  if (filas.length) {
    const { error: errLote } = await supabase.from('asistencia').insert(filas);
    if (!errLote) guardados = filas.length;
    else if (errLote.code !== DUPLICADO) throw errLote;
    else {
      // Alguien se registró por QR al mismo tiempo: se reintenta uno por uno
      for (const fila of filas) {
        const { error: e } = await supabase.from('asistencia').insert([fila]);
        if (!e) guardados++;
        else if (e.code !== DUPLICADO) throw e;
      }
    }
  }

  req.app.locals.cache?.del('panel:');
  res.json({ success: true, guardados, yaEstaban: pedidas.length - ajenas.length - guardados, rechazados: ajenas.length, total: deLaClase.size });
};

// ========== SINCRONIZAR REGISTROS HECHOS SIN INTERNET ==========
const sincronizarAsistenciaBatch = async (req, res) => {
  const { registros } = req.body;
  const exitosos = [], duplicados = [], fallidos = [];
  if (!Array.isArray(registros) || !registros.length) return res.json({ success: true, exitosos, duplicados, fallidos });
  if (registros.length > MAX_LOTE) throw new ErrorHttp(400, `Máximo ${MAX_LOTE} registros por envío`);

  const institucion_id = req.user.institucion_id;
  const hoy = fechaHondurasHoy();
  const desde = hace(DIAS_MAX_OFFLINE);
  const clases = new Map(); // materiaId -> { cedulas } | { error } (una sola consulta por clase)

  for (const r of registros) {
    const fallar = (error) => fallidos.push({ id: r?.id, error, definitivo: true });
    if (!r?.id || !CEDULA_RE.test(r.cedula || '') || !UUID_RE.test(r.materiaId || '') || !HORA_RE.test(r.hora || '')) {
      fallar('Registro incompleto o inválido'); continue;
    }
    if (!esFecha(r.fecha) || r.fecha > hoy || r.fecha < desde) { fallar(`Fecha fuera del rango permitido (${DIAS_MAX_OFFLINE} días)`); continue; }

    if (!clases.has(r.materiaId)) {
      try {
        const materia = await exigirMateria(req, r.materiaId);
        const roster = await estudiantesDeClase(materia, institucion_id, 'cedula, grado, carrera');
        clases.set(r.materiaId, { cedulas: new Set(roster.map((e) => e.cedula)) });
      } catch (e) {
        if (!(e instanceof ErrorHttp)) throw e;
        clases.set(r.materiaId, { error: e.message });
      }
    }
    const clase = clases.get(r.materiaId);
    if (clase.error) { fallar(clase.error); continue; }
    if (!clase.cedulas.has(r.cedula)) { fallar('El estudiante no pertenece a esta clase'); continue; }

    const { error } = await supabase.from('asistencia').insert([{
      cedula: r.cedula, materia_id: r.materiaId, fecha: r.fecha, hora: r.hora, institucion_id, estado: 'presente',
    }]);
    if (!error) exitosos.push(r.id);
    else if (error.code === DUPLICADO) duplicados.push(r.id);
    else {
      console.error('❌ sync-batch:', error.message);
      fallidos.push({ id: r.id, error: 'No se pudo guardar', definitivo: false }); // la app lo reintenta
    }
  }
  req.app.locals.cache?.del('panel:');
  res.json({ success: true, exitosos, duplicados, fallidos });
};

// ========== CONSULTAS ==========
const COLUMNAS_LISTA = 'id, fecha, hora, estado, estudiantes (cedula, nombre, apellido, grado, seccion, carrera, foto_url)';

const getAsistenciaHoy = async (req, res) => {
  const institucion_id = req.user.institucion_id;
  const fecha = fechaHondurasHoy();
  // Aquí un admin sin correo indicado ve sus propias clases
  const profesorId = (await resolverProfesorId(req, req.query.profesorEmail)) || req.user.id;
  let ids = await idsMateriasDe(institucion_id, profesorId);
  if (req.query.materiaId) ids = ids.filter((id) => id === req.query.materiaId);
  if (!ids.length) return res.json([]);

  const data = await traerTodo(() => supabase.from('asistencia')
    .select(`${COLUMNAS_LISTA}, materia_id, materias (nombre)`)
    .eq('fecha', fecha).eq('institucion_id', institucion_id).in('materia_id', ids).order('id'));
  if (!data.length) return res.json([]);

  // Faltas del mes de todos los alumnos con un solo cálculo (antes: una consulta por alumno)
  const { porAlumno } = await resumenAsistencia({
    institucionId: institucion_id, profesorId, inicio: primerDiaDelMes(), fin: fecha,
    estudiantes: [...new Map(data.filter((d) => d.estudiantes).map((d) => [d.estudiantes.cedula, d.estudiantes])).values()],
  });

  res.json(data.map((d) => ({
    id: d.id, fecha: d.fecha, hora: d.hora, estado: d.estado || 'presente', materia_id: d.materia_id,
    estudiante: d.estudiantes,
    materia_nombre: d.materias?.nombre || 'Sin materia',
    faltasEnMes: porAlumno.get(d.estudiantes?.cedula)?.faltas || 0,
  })));
};

// Admin: todo el colegio. Profesor: solo sus clases.
async function asistenciaDelDia(req, fecha) {
  const institucion_id = req.user.institucion_id;
  const ids = esAdmin(req) ? null : await idsMateriasDe(institucion_id, req.user.id);
  if (ids && !ids.length) return [];
  return traerTodo(() => {
    let q = supabase.from('asistencia').select(COLUMNAS_LISTA).eq('fecha', fecha).eq('institucion_id', institucion_id).order('id');
    if (ids) q = q.in('materia_id', ids);
    return q;
  });
}

const getAsistenciaByFecha = async (req, res) => {
  if (!esFecha(req.params.fecha)) throw new ErrorHttp(400, 'Fecha inválida');
  res.json(await asistenciaDelDia(req, req.params.fecha));
};

const getAsistenciaPorGrado = async (req, res) => {
  const { grado, seccion, fecha } = req.query;
  if (fecha && !esFecha(fecha)) throw new ErrorHttp(400, 'Fecha inválida');
  const data = await asistenciaDelDia(req, fecha || fechaHondurasHoy());
  res.json(data.filter((a) =>
    (!grado || String(a.estudiantes?.grado) === String(grado)) && (!seccion || a.estudiantes?.seccion === seccion)));
};

const getRosterPorMateria = async (req, res) => {
  const materia = await exigirMateria(req, req.params.materiaId);
  res.json(await estudiantesDeClase(materia, req.user.institucion_id));
};

// ========== QUITAR REGISTROS ==========
// Solo borra las clases de quien lo pide. Antes un profesor vaciaba la lista de TODO el colegio.
const limpiarAsistenciaHoy = async (req, res) => {
  const { materiaId } = req.query;
  const ids = materiaId
    ? [(await exigirMateria(req, materiaId)).id]
    : await idsMateriasDe(req.user.institucion_id, req.user.id);
  if (ids.length) {
    const { error } = await supabase.from('asistencia').delete()
      .eq('fecha', fechaHondurasHoy()).in('materia_id', ids).neq('estado', 'excusado');
    if (error) throw error;
  }
  req.app.locals.cache?.del('panel:');
  res.json({ message: 'Asistencia del día limpiada (excusados conservados)' });
};

const eliminarAsistencia = async (req, res) => {
  const { id } = req.params;
  const { data: reg } = await supabase.from('asistencia')
    .select('id, fecha, estado, institucion_id, materias (profesor_id)').eq('id', id).maybeSingle();
  if (!reg || reg.institucion_id !== req.user.institucion_id) throw new ErrorHttp(404, 'El registro no existe o ya fue eliminado');
  if (reg.estado === 'excusado') throw new ErrorHttp(400, 'Este registro viene de una excusa aprobada y no se puede quitar desde aquí');
  if (!esAdmin(req)) {
    if (reg.materias?.profesor_id !== req.user.id) throw new ErrorHttp(403, 'Solo puedes quitar asistencia de tus propias clases');
    if (reg.fecha !== fechaHondurasHoy()) throw new ErrorHttp(403, 'Solo se pueden quitar registros de hoy');
  }
  const { error } = await supabase.from('asistencia').delete().eq('id', id);
  if (error) throw error;
  console.log(`🗑️ Asistencia ${id} quitada por el usuario ${req.user.id}`);
  req.app.locals.cache?.del('panel:');
  res.json({ success: true });
};

// ========== FINALIZAR CLASE ==========
const finalizarClase = async (req, res) => {
  const institucionId = req.user.institucion_id;
  const fecha = fechaHondurasHoy();
  const materia = await exigirMateria(req, req.body.materiaId);

  if (await servicioFinalizar.evidenciaPendiente(materia.id, institucionId, fecha)) {
    throw new ErrorHttp(400, 'Tu institución requiere una foto de evidencia de la clase antes de finalizar. Tómala desde la app y vuelve a intentar.', { codigo: 'EVIDENCIA_REQUERIDA' });
  }
  const { avisos, ...r } = await servicioFinalizar.finalizarClase({ materia, institucionId, fecha });
  avisos.catch((e) => console.error('❌ avisos de clase:', e.message)); // se envían en segundo plano

  if (r.yaFinalizada) {
    return res.json({ success: true, yaFinalizada: true, mensaje: 'Esta clase ya había sido finalizada hoy. No se enviaron notificaciones nuevamente.' });
  }
  res.json({ success: true, ...r });
};

// ========== PENDIENTES DEL PROFESOR ==========
// Qué le falta por hacer hoy, para no depender de la memoria.
const getPendientes = async (req, res) => {
  const institucion_id = req.user.institucion_id;
  const fecha = fechaHondurasHoy();
  const { data: materias, error } = await supabase.from('materias').select('id, nombre, grado, seccion')
    .eq('institucion_id', institucion_id).eq('profesor_id', req.user.id);
  if (error) throw error;
  const ids = (materias || []).map((m) => m.id);
  if (!ids.length) return res.json({ fecha, sinLista: [], sinFinalizar: [], sinEvidencia: [], excusasPendientes: 0 });

  const alumnos = await estudiantesDelProfesor(institucion_id, req.user.id);
  const [registros, fin, evid, { data: cfg }, excusas] = await Promise.all([
    traerTodo(() => supabase.from('asistencia').select('id, materia_id').in('materia_id', ids).eq('fecha', fecha).neq('estado', 'excusado').order('id')),
    supabase.from('clases_finalizadas').select('materia_id').in('materia_id', ids).eq('fecha', fecha),
    supabase.from('evidencias_clase').select('materia_id').in('materia_id', ids).eq('fecha', fecha),
    supabase.from('instituciones').select('requiere_evidencia').eq('id', institucion_id).maybeSingle(),
    traerTodo(() => supabase.from('excusas_medicas').select('id, estudiante_cedula').eq('estado', 'pendiente').order('id')),
  ]);
  const conLista = new Set(registros.map((r) => r.materia_id));
  const finalizadas = new Set((fin.data || []).map((f) => f.materia_id));
  const conEvidencia = new Set((evid.data || []).map((e) => e.materia_id));
  const mios = new Set(alumnos.map((e) => e.cedula));

  res.json({
    fecha,
    sinLista: materias.filter((m) => !conLista.has(m.id)),
    sinFinalizar: materias.filter((m) => conLista.has(m.id) && !finalizadas.has(m.id)),
    sinEvidencia: cfg?.requiere_evidencia ? materias.filter((m) => conLista.has(m.id) && !conEvidencia.has(m.id)) : [],
    excusasPendientes: excusas.filter((e) => mios.has(e.estudiante_cedula)).length,
  });
};

module.exports = {
  registrarAsistencia, registrarLista, sincronizarAsistenciaBatch, getAsistenciaHoy, getAsistenciaByFecha,
  getAsistenciaPorGrado, getRosterPorMateria, limpiarAsistenciaHoy, eliminarAsistencia, finalizarClase, getPendientes,
};
