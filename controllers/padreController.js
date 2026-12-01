const { supabase } = require('../config/supabase');
const { fechaHondurasHoy, hace, esFecha, ultimoDiaDelMes } = require('../utils/fechas');
const { ErrorHttp } = require('../middleware/errores');
const { exigirPadre, exigirHijo } = require('../services/accesoService');
const { resumenDeAlumno } = require('../services/asistenciaService');

// Se ejecuta en toda ruta con :estudianteId. Antes cualquier padre podía consultar a
// cualquier alumno escribiendo su cédula.
const soloMisHijos = async (req, res, next) => {
  req.padre = await exigirPadre(req.user.id);
  await exigirHijo(req.padre.id, req.params.estudianteId);
  next();
};

const porcentajeDe = (r) => (r.diasConClase ? ((r.diasAsistidos / r.diasConClase) * 100).toFixed(1) : '0.0');

// ============================================
// OBTENER HIJOS DEL PADRE
// ============================================
const getHijos = async (req, res) => {
  try {
    const userId = req.user.id;

    // 1. Obtener el id del padre en tabla padres (diferente al user_id)
    const { data: padreRow, error: padreErr } = await supabase
      .from('padres')
      .select('id')
      .eq('user_id', userId)
      .maybeSingle();

    if (padreErr) {
      console.error('Error buscando padre:', padreErr.message);
      return res.status(500).json({ error: 'Error buscando perfil de padre' });
    }

    if (!padreRow) {
      return res.json([]);
    }


    // 2. Buscar hijos vinculados usando el id de padres
    const { data, error } = await supabase
      .from('padre_estudiante')
      .select(`
        estudiante_cedula,
        estudiantes:estudiante_cedula (
          cedula, nombre, apellido, grado, seccion, carrera, foto_url
        )
      `)
      .eq('padre_id', padreRow.id);

    if (error) throw error;

    const hijos = (data || []).map(item => ({
      id: item.estudiante_cedula,
      cedula: item.estudiantes?.cedula,
      nombre: item.estudiantes?.nombre,
      apellido: item.estudiantes?.apellido,
      grado: item.estudiantes?.grado,
      seccion: item.estudiantes?.seccion,
      carrera: item.estudiantes?.carrera || 'General',
      foto_url: item.estudiantes?.foto_url
    }));

    res.json(hijos);
  } catch (error) {
    console.error('Error en getHijos:', error);
    res.status(500).json({ error: error.message });
  }
};

// ============================================
// VER ASISTENCIA DE UN ESTUDIANTE
// ============================================
const getAsistenciaEstudiante = async (req, res) => {
  const { estudianteId } = req.params;
  const { fechaInicio, fechaFin, mes } = req.query;
  const anio = req.query['año'];

  let inicio = hace(30), fin = fechaHondurasHoy();
  if (esFecha(fechaInicio) && esFecha(fechaFin)) { inicio = fechaInicio; fin = fechaFin; }
  else if (/^\d{1,2}$/.test(mes || '') && mes >= 1 && mes <= 12 && /^\d{4}$/.test(anio || '')) {
    inicio = `${anio}-${String(mes).padStart(2, '0')}-01`;
    fin = ultimoDiaDelMes(Number(anio), Number(mes));
  }

  const [{ data, error }, r] = await Promise.all([
    supabase.from('asistencia')
      .select('id, fecha, hora, estado, materias (id, nombre, grado, seccion, carrera)')
      .eq('cedula', estudianteId).gte('fecha', inicio).lte('fecha', fin).order('fecha', { ascending: false }),
    resumenDeAlumno(estudianteId, inicio, fin),
  ]);
  if (error) throw error;

  const por_mes = {};
  for (const a of data) por_mes[a.fecha.slice(0, 7)] = (por_mes[a.fecha.slice(0, 7)] || 0) + 1;

  res.json({
    estudiante_id: estudianteId,
    periodo: { inicio, fin },
    resumen: { totalDias: r.diasConClase, asistencias: r.diasAsistidos, faltas: r.diasFaltados, porcentaje: porcentajeDe(r) },
    asistencias: data,
    por_mes,
  });
};

// ============================================
// OBTENER ESTADÍSTICAS DEL ESTUDIANTE
// ============================================
const getEstadisticasEstudiante = async (req, res) => {
  const { estudianteId } = req.params;
  const pedido = Number(req.query['año']);
  const anio = Number.isInteger(pedido) && pedido > 2000 && pedido < 2100 ? pedido : Number(fechaHondurasHoy().slice(0, 4));

  const [por_mes, { data, error }] = await Promise.all([
    Promise.all(Array.from({ length: 12 }, async (_, i) => {
      const mes = i + 1;
      const r = await resumenDeAlumno(estudianteId, `${anio}-${String(mes).padStart(2, '0')}-01`, ultimoDiaDelMes(anio, mes));
      return {
        mes, nombre: new Date(anio, i, 15).toLocaleString('es', { month: 'long' }),
        asistencias: r.diasAsistidos, total_dias: r.diasConClase, porcentaje: porcentajeDe(r),
      };
    })),
    supabase.from('asistencia').select('materias (id, nombre)').eq('cedula', estudianteId)
      .gte('fecha', `${anio}-01-01`).lte('fecha', `${anio}-12-31`).neq('estado', 'excusado'),
  ]);
  if (error) throw error;

  const conteo = {};
  for (const a of data) { const n = a.materias?.nombre || 'Sin materia'; conteo[n] = (conteo[n] || 0) + 1; }
  res.json({
    año: anio,
    por_mes,
    materias_destacadas: Object.entries(conteo).map(([nombre, asistencias]) => ({ nombre, asistencias }))
      .sort((a, b) => b.asistencias - a.asistencias).slice(0, 5),
    total_asistencias_año: data.length,
  });
};

// ============================================
// OBTENER HORARIOS DEL ESTUDIANTE
// ============================================
const getHorariosEstudiante = async (req, res) => {
  try {
    const { estudianteId } = req.params;
    const institucion_id = req.user.institucion_id;

    const { data: estudiante, error: errEst } = await supabase
      .from('estudiantes')
      .select('grado, carrera, seccion')
      .eq('cedula', estudianteId)
      .single();

    if (errEst || !estudiante) {
      return res.status(404).json({ error: 'Estudiante no encontrado' });
    }

    let query = supabase
      .from('horarios')
      .select('*')
      .eq('grado', estudiante.grado)
      .eq('carrera', estudiante.carrera);

    if (estudiante.seccion) query = query.eq('seccion', estudiante.seccion);
    if (institucion_id) query = query.eq('institucion_id', institucion_id);

    const { data: horarios, error } = await query.order('dia_semana', { ascending: true });
    if (error) throw error;

    const diasSemana = ['Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes', 'Sábado'];
    const horariosPorDia = diasSemana.map(dia => ({
      dia,
      materias: (horarios || []).filter(h => h.dia_semana === dia)
    }));

    res.json({
      grado: estudiante.grado,
      carrera: estudiante.carrera,
      seccion: estudiante.seccion,
      horarios: horariosPorDia
    });
  } catch (error) {
    console.error('Error en getHorariosEstudiante:', error);
    res.json({ horarios: [], mensaje: 'No hay horarios configurados' });
  }
};

// ============================================
// OBTENER ALERTAS DEL ESTUDIANTE
// ============================================
const getAlertasEstudiante = async (req, res) => {
  const { estudianteId } = req.params;
  const r = await resumenDeAlumno(estudianteId, hace(30), fechaHondurasHoy());
  const alertas = [];
  if (r.diasFaltados >= 3) {
    const grave = r.diasFaltados >= 5;
    alertas.push({
      id: `falta_${fechaHondurasHoy()}`,
      tipo: grave ? 'danger' : 'warning',
      titulo: grave ? '🔴 Alerta de asistencia' : '⚠️ Faltas recientes',
      mensaje: `Su hijo(a) tiene ${r.diasFaltados} faltas en los últimos 30 días.${grave ? ' Por favor, comuníquese con la coordinación académica.' : ''}`,
      fecha_creacion: new Date().toISOString(),
      leida: false,
    });
  }
  const { data } = await supabase.from('alertas_padres').select('*')
    .eq('estudiante_cedula', estudianteId).eq('padre_id', req.padre.id);
  alertas.push(...(data || []));
  res.json(alertas.sort((a, b) => new Date(b.fecha_creacion) - new Date(a.fecha_creacion)));
};

// ============================================
// MARCAR ALERTA COMO LEÍDA (solo las propias)
// ============================================
const marcarAlertaLeida = async (req, res) => {
  const padre = await exigirPadre(req.user.id);
  const { error } = await supabase.from('alertas_padres')
    .update({ leida: true, fecha_leida: new Date().toISOString() })
    .eq('id', req.params.alertaId).eq('padre_id', padre.id);
  if (error) throw new ErrorHttp(400, 'No se pudo marcar la alerta');
  res.json({ success: true });
};

// ============================================
// GENERAR REPORTE DEL ESTUDIANTE
// ============================================
const generarReporteEstudiante = async (req, res) => {
  const { estudianteId } = req.params;
  const inicio = esFecha(req.query.fechaInicio) ? req.query.fechaInicio : `${fechaHondurasHoy().slice(0, 4)}-01-01`;
  const fin = esFecha(req.query.fechaFin) ? req.query.fechaFin : fechaHondurasHoy();

  const [{ data: est }, { data, error }, r] = await Promise.all([
    supabase.from('estudiantes').select('cedula, nombre, apellido, grado, seccion, carrera').eq('cedula', estudianteId).maybeSingle(),
    supabase.from('asistencia').select('fecha, hora, estado, materias (nombre)')
      .eq('cedula', estudianteId).gte('fecha', inicio).lte('fecha', fin).order('fecha', { ascending: true }),
    resumenDeAlumno(estudianteId, inicio, fin),
  ]);
  if (error) throw error;
  if (!est) throw new ErrorHttp(404, 'Estudiante no encontrado');

  res.json({
    estudiante: {
      nombre: `${est.nombre} ${est.apellido}`, cedula: est.cedula,
      grado: est.grado, seccion: est.seccion, carrera: est.carrera || 'General',
    },
    periodo: { inicio, fin },
    estadisticas: {
      total_dias: r.diasConClase, asistencias: r.diasAsistidos,
      faltas: r.diasFaltados, porcentaje_asistencia: porcentajeDe(r),
    },
    detalle_asistencias: data.map((a) => ({
      fecha: a.fecha, hora: a.hora, estado: a.estado || 'presente', materia: a.materias?.nombre || 'General',
    })),
  });
};

module.exports = {
  soloMisHijos,
  getHijos,
  getAsistenciaEstudiante,
  getEstadisticasEstudiante,
  getHorariosEstudiante,
  getAlertasEstudiante,
  marcarAlertaLeida,
  generarReporteEstudiante
};
