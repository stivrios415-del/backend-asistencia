const { supabase } = require('../../config/supabase');
const { fechaHondurasHoy, formatearFechaHonduras } = require('../../utils/fechas');
const { traerTodo } = require('../../utils/paginacion');
const { UUID_RE } = require('../../utils/validacion');
const { materiaAccesible } = require('../../services/accesoService');

const MAX_EVIDENCIAS = 3;
const BUCKET_EVIDENCIAS = 'evidencias';

const numeroONull = (v, min, max) => {
  const n = parseFloat(v);
  return Number.isFinite(n) && n >= min && n <= max ? n : null;
};

const subirEvidencia = async (req, res) => {
  try {
    const { materiaId } = req.body;
    if (!UUID_RE.test(materiaId || '')) return res.status(400).json({ error: 'Clase inválida' });
    const f = req.file;
    if (!f) return res.status(400).json({ error: 'Falta la foto' });
    const esJpeg = f.buffer?.length > 3 && f.buffer[0] === 0xFF && f.buffer[1] === 0xD8 && f.buffer[2] === 0xFF;
    if (!esJpeg) return res.status(400).json({ error: 'La evidencia debe ser una foto JPEG' });

    const acceso = await materiaAccesible(req, materiaId);
    if (acceso.status) return res.status(acceso.status).json({ error: acceso.mensaje });

    const clienteId = String(req.body.clienteId || '').replace(/[^A-Za-z0-9_-]/g, '').slice(0, 100) || null;
    if (clienteId) {
      const { data: ya } = await supabase.from('evidencias_clase').select('id').eq('cliente_id', clienteId).maybeSingle();
      if (ya) return res.json({ success: true, duplicada: true });
    }

    const hoy = fechaHondurasHoy();
    const hace7 = formatearFechaHonduras(new Date(Date.now() - 7 * 86400000));
    const pedida = String(req.body.fecha || '');
    const fecha = /^\d{4}-\d{2}-\d{2}$/.test(pedida) && pedida <= hoy && pedida >= hace7 ? pedida : hoy;

    const { count } = await supabase.from('evidencias_clase')
      .select('id', { count: 'exact', head: true }).eq('materia_id', materiaId).eq('fecha', fecha);
    if ((count || 0) >= MAX_EVIDENCIAS) {
      return res.status(400).json({ error: `Máximo ${MAX_EVIDENCIAS} fotos de evidencia por clase y día` });
    }

    const path = `${req.user.institucion_id || 'sin-institucion'}/${materiaId}/${fecha}/${clienteId || Date.now()}.jpg`;
    const { error: errUp } = await supabase.storage.from(BUCKET_EVIDENCIAS)
      .upload(path, f.buffer, { contentType: 'image/jpeg', upsert: true });
    if (errUp) return res.status(500).json({ error: 'No se pudo guardar la foto: ' + errUp.message });

    const cap = new Date(req.body.capturadoEn);
    const { error: errIns } = await supabase.from('evidencias_clase').insert([{
      cliente_id: clienteId,
      materia_id: materiaId,
      institucion_id: req.user.institucion_id,
      profesor_id: req.user.id,
      fecha,
      foto_path: path,
      capturado_en: isNaN(cap) ? null : cap.toISOString(),
      latitud: numeroONull(req.body.latitud, -90, 90),
      longitud: numeroONull(req.body.longitud, -180, 180),
      precision_m: numeroONull(req.body.precision, 0, 100000),
    }]);
    if (errIns) {
      if (errIns.code === '23505') return res.json({ success: true, duplicada: true });
      await supabase.storage.from(BUCKET_EVIDENCIAS).remove([path]);
      return res.status(500).json({ error: 'No se pudo registrar la evidencia: ' + errIns.message });
    }
    res.json({ success: true });
  } catch (e) {
    console.error('❌ subirEvidencia:', e.message);
    res.status(500).json({ error: e.message });
  }
};

const listarEvidencias = async (req, res) => {
  try {
    const { materiaId } = req.params;
    if (!UUID_RE.test(materiaId || '')) return res.status(400).json({ error: 'Clase inválida' });
    const acceso = await materiaAccesible(req, materiaId);
    if (acceso.status) return res.status(acceso.status).json({ error: acceso.mensaje });

    const fecha = /^\d{4}-\d{2}-\d{2}$/.test(req.query.fecha || '') ? req.query.fecha : fechaHondurasHoy();
    const { data, error } = await supabase.from('evidencias_clase')
      .select('id, foto_path, capturado_en, subido_en, latitud, longitud, precision_m')
      .eq('materia_id', materiaId).eq('fecha', fecha).order('subido_en', { ascending: true });
    if (error) throw error;

    if (req.query.soloTotal === '1') return res.json({ total: data.length });

    let firmadas = [];
    if (data.length) {
      const r = await supabase.storage.from(BUCKET_EVIDENCIAS).createSignedUrls(data.map((d) => d.foto_path), 3600);
      firmadas = r.data || [];
    }
    res.json({
      total: data.length,
      fotos: data.map((d, i) => ({
        id: d.id, url: firmadas[i]?.signedUrl || null,
        capturado_en: d.capturado_en, subido_en: d.subido_en,
        latitud: d.latitud, longitud: d.longitud, precision_m: d.precision_m,
      })),
    });
  } catch (e) {
    console.error('❌ listarEvidencias:', e.message);
    res.status(500).json({ error: e.message });
  }
};

// ========== EVIDENCIAS DE UN PERÍODO (panel de colegios rurales) ==========
// Solo admin (el coordinador de red actúa como admin del colegio elegido).
const listarEvidenciasRango = async (req, res) => {
  try {
    if (req.user.rol !== 'admin') {
      return res.status(403).json({ error: 'Solo el administrador o el coordinador puede ver las evidencias' });
    }
    const institucion_id = req.user.institucion_id;
    if (!institucion_id) return res.status(400).json({ error: 'Sin institución asociada' });

    const esFecha = (f) => /^\d{4}-\d{2}-\d{2}$/.test(f || '');
    const hoy = fechaHondurasHoy();
    const fin = esFecha(req.query.fechaFin) ? req.query.fechaFin : hoy;
    const inicio = esFecha(req.query.fechaInicio)
      ? req.query.fechaInicio
      : formatearFechaHonduras(new Date(Date.now() - 29 * 86400000));
    const LIMITE = 150;

    const { data: materias, error: errM } = await supabase.from('materias')
      .select('id, nombre, profesor_id').eq('institucion_id', institucion_id);
    if (errM) throw errM;
    const ids = (materias || []).map((m) => m.id);
    if (!ids.length) {
      return res.json({ desde: inicio, hasta: fin, total: 0, truncado: false, totalAlumnos: 0, evidencias: [], sinEvidencia: [] });
    }

    const [todas, asist, { count: totalAlumnos }] = await Promise.all([
      traerTodo(() => supabase.from('evidencias_clase')
        .select('id, materia_id, profesor_id, fecha, foto_path, capturado_en, subido_en, latitud, longitud, precision_m')
        .eq('institucion_id', institucion_id).gte('fecha', inicio).lte('fecha', fin).order('id')),
      traerTodo(() => supabase.from('asistencia')
        .select('id, materia_id, cedula, fecha')
        .in('materia_id', ids).gte('fecha', inicio).lte('fecha', fin).neq('estado', 'excusado').order('id')),
      supabase.from('estudiantes').select('cedula', { count: 'exact', head: true })
        .eq('institucion_id', institucion_id).eq('archivado', false),
    ]);

    const nombreClase = new Map(materias.map((m) => [m.id, m.nombre]));
    const profDeClase = new Map(materias.map((m) => [m.id, m.profesor_id]));
    const profIds = [...new Set([...todas.map((e) => e.profesor_id), ...materias.map((m) => m.profesor_id)].filter(Boolean))];
    const { data: profs } = profIds.length
      ? await supabase.from('profesores').select('id, nombre').in('id', profIds)
      : { data: [] };
    const nombreProf = new Map((profs || []).map((p) => [p.id, p.nombre]));

    // Presentes por clase y día
    const presentes = new Map();
    for (const a of asist) {
      const k = `${a.fecha}|${a.materia_id}`;
      if (!presentes.has(k)) presentes.set(k, new Set());
      presentes.get(k).add(a.cedula);
    }

    // Más recientes primero, con enlaces temporales (1 hora) a las fotos
    todas.sort((a, b) => b.fecha.localeCompare(a.fecha) || String(b.subido_en).localeCompare(String(a.subido_en)));
    const evidencias = todas.slice(0, LIMITE);
    let urls = [];
    if (evidencias.length) {
      const r = await supabase.storage.from(BUCKET_EVIDENCIAS).createSignedUrls(evidencias.map((e) => e.foto_path), 3600);
      urls = r.data || [];
    }

    // Días con lista pero sin evidencia (hoy se excluye: todavía puede enviarla)
    const conEvidencia = new Set(todas.map((e) => `${e.fecha}|${e.materia_id}`));
    const sinEvidencia = [];
    for (const [k, set] of presentes) {
      const [fecha, materiaId] = k.split('|');
      if (fecha >= hoy || conEvidencia.has(k)) continue;
      sinEvidencia.push({
        fecha, clase: nombreClase.get(materiaId) || '',
        profesor: nombreProf.get(profDeClase.get(materiaId)) || '', presentes: set.size,
      });
    }
    sinEvidencia.sort((a, b) => b.fecha.localeCompare(a.fecha));

    res.json({
      desde: inicio, hasta: fin, total: todas.length, truncado: todas.length > LIMITE,
      totalAlumnos: totalAlumnos || 0,
      evidencias: evidencias.map((e, i) => ({
        id: e.id, fecha: e.fecha,
        clase: nombreClase.get(e.materia_id) || '',
        profesor: nombreProf.get(e.profesor_id) || '',
        presentes: presentes.get(`${e.fecha}|${e.materia_id}`)?.size || 0,
        capturado_en: e.capturado_en, subido_en: e.subido_en,
        latitud: e.latitud, longitud: e.longitud, precision_m: e.precision_m,
        url: urls[i]?.signedUrl || null,
      })),
      sinEvidencia: sinEvidencia.slice(0, 60),
    });
  } catch (e) {
    console.error('❌ listarEvidenciasRango:', e.message);
    res.status(500).json({ error: e.message });
  }
};

module.exports = { subirEvidencia, listarEvidencias, listarEvidenciasRango };
