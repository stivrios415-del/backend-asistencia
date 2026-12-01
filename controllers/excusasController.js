// Excusas médicas. Son datos de salud de menores: se filtran siempre por colegio y alumno,
// y las fotos se entregan con enlaces que vencen en una hora.
const { supabase } = require('../config/supabase');
const { ErrorHttp } = require('../middleware/errores');
const { esFecha, hace } = require('../utils/fechas');
const { CEDULA_RE, tipoDeImagen } = require('../utils/validacion');
const { traerTodo, lotes } = require('../utils/paginacion');
const { exigirPadre, exigirHijo, obtenerPadre, esAdmin } = require('../services/accesoService');
const { estudiantesActivos, estudiantesDelProfesor, materiasDe, institucionEsRural, mismoGrupo } = require('../services/asistenciaService');
const { subirPrivado, firmarUrl } = require('../services/almacenamiento');

const BUCKET = 'excusas';
const MAX_FOTO = 5 * 1024 * 1024;
const DIAS_ATRAS = 60, DIAS_ADELANTE = -30; // una cita médica puede avisarse con anticipación

const conFotoFirmada = (excusas) =>
  Promise.all(excusas.map(async (e) => ({ ...e, foto_url: await firmarUrl(BUCKET, e.foto_url) })));

// ========== PADRES ==========
const subirExcusa = async (req, res) => {
  const { estudiante_cedula, fecha_ausencia, descripcion, foto_base64 } = req.body;
  if (!CEDULA_RE.test(estudiante_cedula || '') || !foto_base64) throw new ErrorHttp(400, 'Cédula, fecha y foto son requeridos');
  if (!esFecha(fecha_ausencia) || fecha_ausencia < hace(DIAS_ATRAS) || fecha_ausencia > hace(DIAS_ADELANTE)) {
    throw new ErrorHttp(400, 'La fecha de ausencia no es válida');
  }
  const padre = await exigirPadre(req.user.id);
  await exigirHijo(padre.id, estudiante_cedula);

  const { data: dup } = await supabase.from('excusas_medicas').select('id')
    .eq('padre_id', padre.id).eq('estudiante_cedula', estudiante_cedula).eq('fecha_ausencia', fecha_ausencia).limit(1);
  if (dup?.length) throw new ErrorHttp(400, 'Ya existe una excusa para esta fecha y estudiante');

  const buffer = Buffer.from(String(foto_base64).replace(/^data:[^,]+,/, ''), 'base64');
  if (buffer.length > MAX_FOTO) throw new ErrorHttp(400, 'La foto pesa demasiado (máx. 5 MB)');
  const tipo = tipoDeImagen(buffer);
  if (!tipo) throw new ErrorHttp(400, 'El archivo debe ser una imagen JPG, PNG, WEBP o HEIC');

  const { url, referencia, ruta } = await subirPrivado(
    BUCKET, `excusas/${padre.id}/${estudiante_cedula}_${fecha_ausencia}.${tipo.ext}`, buffer, tipo.mime);
  const { data: excusa, error } = await supabase.from('excusas_medicas').insert({
    padre_id: padre.id, estudiante_cedula, fecha_ausencia,
    descripcion: descripcion || null, foto_url: referencia, estado: 'pendiente',
  }).select().single();
  if (error) {
    await supabase.storage.from(BUCKET).remove([ruta]);
    throw error;
  }
  res.status(201).json({ success: true, excusa: { ...excusa, foto_url: url } });
};

const getMisExcusas = async (req, res) => {
  const padre = await obtenerPadre(req.user.id);
  if (!padre) return res.json([]);
  let q = supabase.from('excusas_medicas').select('*').eq('padre_id', padre.id).order('fecha_ausencia', { ascending: false });
  if (req.query.estudiante_cedula) q = q.eq('estudiante_cedula', req.query.estudiante_cedula);
  const { data, error } = await q;
  if (error) throw error;
  res.json(await conFotoFirmada(data || []));
};

// ========== COLEGIO ==========
// Admin: alumnos de su colegio. Profesor: solo alumnos de sus clases.
const alumnosVisibles = (req) => (esAdmin(req)
  ? estudiantesActivos(req.user.institucion_id)
  : estudiantesDelProfesor(req.user.institucion_id, req.user.id));

const getExcusasAdmin = async (req, res) => {
  const { estado, estudiante_cedula } = req.query;
  const alumnos = new Map((await alumnosVisibles(req)).map((e) => [e.cedula, e]));
  const cedulas = [...alumnos.keys()].filter((c) => !estudiante_cedula || c === estudiante_cedula);

  const partes = await Promise.all(lotes(cedulas, 150).map((grupo) => traerTodo(() => {
    let q = supabase.from('excusas_medicas')
      .select('*, padres(user_id, usuarios:user_id(nombre, apellido, email))')
      .in('estudiante_cedula', grupo).order('created_at', { ascending: false }).order('id');
    if (estado) q = q.eq('estado', estado);
    return q;
  })));
  const excusas = partes.flat().sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)));
  const firmadas = await conFotoFirmada(excusas);
  res.json(firmadas.map((e) => {
    const al = alumnos.get(e.estudiante_cedula);
    return { ...e, estudiante: al ? { nombre: al.nombre, apellido: al.apellido, grado: al.grado, seccion: al.seccion } : null };
  }));
};

const actualizarEstadoExcusa = async (req, res) => {
  const { estado, observacion_admin } = req.body;
  if (!['aprobada', 'rechazada', 'pendiente'].includes(estado)) throw new ErrorHttp(400, 'Estado inválido');

  const { data: excusa } = await supabase.from('excusas_medicas').select('*').eq('id', req.params.id).maybeSingle();
  const est = excusa && (await alumnosVisibles(req)).find((e) => e.cedula === excusa.estudiante_cedula);
  if (!est) throw new ErrorHttp(404, 'Excusa no encontrada'); // tampoco revela si existe en otro colegio

  const { data: actualizada, error } = await supabase.from('excusas_medicas')
    .update({ estado, observacion_admin: observacion_admin || null }).eq('id', excusa.id).select().single();
  if (error) throw error;

  // Clases afectadas: el profesor solo las suyas; el admin, todas las del alumno
  const institucion_id = req.user.institucion_id;
  const rural = await institucionEsRural(institucion_id);
  const materias = (await materiasDe(institucion_id, esAdmin(req) ? null : req.user.id))
    .filter((m) => rural || mismoGrupo(est, m));
  const ids = materias.map((m) => m.id);

  if (ids.length && estado === 'aprobada') {
    const { data: existentes, error: e1 } = await supabase.from('asistencia').select('id, materia_id, estado')
      .eq('cedula', est.cedula).eq('fecha', excusa.fecha_ausencia).in('materia_id', ids);
    if (e1) throw e1;
    // Si el alumno SÍ estuvo presente en una clase, se respeta ese registro
    const ya = new Set((existentes || []).map((a) => a.materia_id));
    const filas = ids.filter((id) => !ya.has(id)).map((materia_id) => ({
      cedula: est.cedula, fecha: excusa.fecha_ausencia, hora: '00:00:00', materia_id, institucion_id, estado: 'excusado',
    }));
    if (filas.length) {
      const { error: e2 } = await supabase.from('asistencia').insert(filas);
      if (e2 && e2.code !== '23505') throw e2;
    }
  } else if (ids.length) {
    // Rechazada, o devuelta a pendiente: se retiran los excusados que generó
    const { error: e3 } = await supabase.from('asistencia').delete()
      .eq('cedula', est.cedula).eq('fecha', excusa.fecha_ausencia).eq('estado', 'excusado').in('materia_id', ids);
    if (e3) throw e3;
  }
  req.app.locals.cache?.del('panel:');
  res.json({ success: true, excusa: actualizada });
};

module.exports = { subirExcusa, getMisExcusas, getExcusasAdmin, actualizarEstadoExcusa };
