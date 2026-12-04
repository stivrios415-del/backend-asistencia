// REPORTE PARA LA REUNIÓN DE PADRES (PDF)
// Una página con el resumen de la clase y una hoja por alumno: asistencia por materia,
// tardanzas, fechas de ausencia, excusas, espacio para observaciones y firmas.
//   Admin (director): cuenta todas las clases del alumno.
//   Profesor: solo sus clases.
const PDFDocument = require('pdfkit');
const { supabase } = require('../config/supabase');
const { ErrorHttp } = require('../middleware/errores');
const { esFecha, fechaHondurasHoy, aMinutos } = require('../utils/fechas');
const { lotes, traerTodo } = require('../utils/paginacion');
const { nombreArchivoSeguro } = require('../utils/texto');
const { exigirMateria, esAdmin } = require('../services/accesoService');
const {
  obtenerInstitucion, estudiantesDeClase, estudiantesActivos, resumenAsistencia, institucionEsRural, mismoGrupo,
} = require('../services/asistenciaService');
const { limiteDeTardanza } = require('../services/finalizacionService');
const { subirPrivado } = require('../services/almacenamiento');
const { hexToRgb, descargarImagen, encabezado, headerTabla } = require('./reportesPdfController');

const DIAS_MAX = 366;
const UMBRAL_BAJO = 80; // % de asistencia por debajo del cual se resalta en rojo
const MAX_FECHAS = 24;
const M = 30; // margen
const fechaCorta = (f) => `${f.slice(8, 10)}/${f.slice(5, 7)}`;
const fechaLarga = (f) => `${fechaCorta(f)}/${f.slice(0, 4)}`;
const pct = (a, total) => (total ? Math.round((a / total) * 100) : null);

// ── Datos ──
async function alumnosDelReporte(req) {
  const { institucion_id } = req.user;
  if (req.query.materiaId) {
    const materia = await exigirMateria(req, req.query.materiaId);
    const alumnos = await estudiantesDeClase(materia, institucion_id, 'cedula, nombre, apellido, grado, seccion, carrera');
    return { alumnos, titulo: `${materia.nombre || materia.carrera} · ${materia.grado}° ${materia.seccion || ''}`.trim() };
  }
  if (!esAdmin(req)) throw new ErrorHttp(400, 'Elige una clase');
  const { grado, seccion } = req.query;
  if (!grado) throw new ErrorHttp(400, 'Elige una clase o un grado');
  const alumnos = (await estudiantesActivos(institucion_id))
    .filter((e) => String(e.grado) === String(grado) && (!seccion || e.seccion === seccion));
  return { alumnos, titulo: `${grado}°${seccion ? ` ${seccion}` : ''}` };
}

// Función pura: arma el detalle de cada alumno a partir de los registros
function detallar({ alumnos, materias, registros, porAlumno, excusas, rural }) {
  const sesiones = new Map();   // materia -> Set(fechas)
  const horas = new Map();      // "materia|fecha" -> [horas]
  const marca = new Map();      // "cedula|materia|fecha" -> registro
  for (const r of registros) {
    marca.set(`${r.cedula}|${r.materia_id}|${r.fecha}`, r);
    if (r.estado === 'excusado') continue;
    if (!sesiones.has(r.materia_id)) sesiones.set(r.materia_id, new Set());
    sesiones.get(r.materia_id).add(r.fecha);
    const k = `${r.materia_id}|${r.fecha}`;
    if (!horas.has(k)) horas.set(k, []);
    horas.get(k).push(r.hora);
  }
  const limites = new Map([...horas].map(([k, h]) => [k, limiteDeTardanza(h)]));

  return alumnos.map((e) => {
    const porMateria = [];
    const ausencias = [];
    let tardanzas = 0;
    for (const m of materias) {
      if (!rural && !mismoGrupo(e, m)) continue;
      const fechas = [...(sesiones.get(m.id) || [])].sort();
      if (!fechas.length) continue;
      let presentes = 0, excusas = 0, tarde = 0;
      for (const f of fechas) {
        const r = marca.get(`${e.cedula}|${m.id}|${f}`);
        if (!r) ausencias.push({ fecha: f, clase: m.nombre });
        else if (r.estado === 'excusado') excusas++;
        else {
          presentes++;
          if (aMinutos(r.hora) > limites.get(`${m.id}|${f}`)) tarde++;
        }
      }
      tardanzas += tarde;
      porMateria.push({ clase: m.nombre || m.carrera, sesiones: fechas.length, presentes, excusas, tarde, faltas: fechas.length - presentes - excusas });
    }
    const s = porAlumno.get(e.cedula);
    return {
      ...e, ...s, tardanzas, porMateria,
      ausencias: ausencias.sort((a, b) => a.fecha.localeCompare(b.fecha)),
      excusasMedicas: excusas.filter((x) => x.estudiante_cedula === e.cedula),
      pctAsistencia: pct(s.asistencias + s.excusas, s.sesiones),
    };
  });
}

// ── Dibujo ──
function cajas(doc, y, datos) {
  const W = doc.page.width;
  const ancho = (W - M * 2 - (datos.length - 1) * 8) / datos.length;
  datos.forEach((c, i) => {
    const x = M + i * (ancho + 8);
    doc.roundedRect(x, y, ancho, 44, 6).fill(c.color);
    doc.fillColor('#FFF').font('Helvetica-Bold').fontSize(18).text(String(c.valor), x, y + 6, { width: ancho, align: 'center' });
    doc.font('Helvetica').fontSize(7.5).text(c.etiqueta, x, y + 29, { width: ancho, align: 'center' });
  });
  return y + 56;
}

function filaTabla(doc, cols, valores, y, i, color) {
  doc.rect(M, y, doc.page.width - M * 2, 14).fill(i % 2 ? '#FFFFFF' : '#F5F8FC');
  let x = M + 4;
  valores.forEach((v, c) => {
    doc.font(c === 0 ? 'Helvetica-Bold' : 'Helvetica').fontSize(8).fillColor(v?.color || color || '#1E1E1E')
      .text(String(v?.texto ?? v ?? ''), x, y + 3, { width: cols[c].w - 4, lineBreak: false, ellipsis: true });
    x += cols[c].w;
  });
  return y + 14;
}

function titulo(doc, texto, y, color) {
  doc.font('Helvetica-Bold').fontSize(10.5).fillColor(color).text(texto, M, y);
  return y + 15;
}

function hojaResumen(doc, ctx, alumnos) {
  let y = encabezado(doc, ctx.inst, ctx.logo, ctx.generadoPor, ctx.subtitulo);
  const conDatos = alumnos.filter((a) => a.sesiones);
  const promedio = conDatos.length ? Math.round(conDatos.reduce((t, a) => t + a.pctAsistencia, 0) / conDatos.length) : 0;
  y = cajas(doc, y, [
    { etiqueta: 'Alumnos', valor: alumnos.length, color: ctx.primario },
    { etiqueta: 'Asistencia promedio', valor: `${promedio}%`, color: ctx.secundario },
    { etiqueta: `Bajo ${UMBRAL_BAJO}%`, valor: conDatos.filter((a) => a.pctAsistencia < UMBRAL_BAJO).length, color: [220, 38, 38] },
    { etiqueta: 'Días con clase', valor: ctx.diasConLista, color: [100, 100, 100] },
  ]);
  y = titulo(doc, 'RESUMEN DE LA CLASE', y, ctx.primario);
  const cols = [{ label: 'Alumno', w: 215 }, { label: 'Asistencia', w: 70 }, { label: 'Faltas', w: 60 }, { label: 'Tardanzas', w: 70 }, { label: 'Excusas', w: 60 }];
  y = headerTabla(doc, cols, y, ctx.primario);
  alumnos.forEach((a, i) => {
    if (y > doc.page.height - 60) { doc.addPage(); y = headerTabla(doc, cols, M, ctx.primario); }
    const bajo = a.sesiones && a.pctAsistencia < UMBRAL_BAJO;
    y = filaTabla(doc, cols, [
      `${a.apellido} ${a.nombre}`,
      { texto: a.sesiones ? `${a.pctAsistencia}%` : '—', color: bajo ? '#DC2626' : null },
      a.faltas, a.tardanzas, a.excusas,
    ], y, i);
  });
}

function hojaAlumno(doc, ctx, a) {
  doc.addPage();
  let y = encabezado(doc, ctx.inst, ctx.logo, ctx.generadoPor, ctx.subtitulo);
  doc.font('Helvetica-Bold').fontSize(15).fillColor('#1E1E1E').text(`${a.nombre} ${a.apellido}`, M, y);
  doc.font('Helvetica').fontSize(9).fillColor('#555')
    .text(`Cédula ${a.cedula}  ·  ${a.grado}° ${a.seccion || ''}  ·  ${a.carrera || ''}`, M, y + 19);
  y += 38;

  const bajo = a.sesiones && a.pctAsistencia < UMBRAL_BAJO;
  y = cajas(doc, y, [
    { etiqueta: 'Asistencia', valor: a.sesiones ? `${a.pctAsistencia}%` : '—', color: bajo ? [220, 38, 38] : ctx.secundario },
    { etiqueta: 'Días que faltó completo', valor: a.diasFaltados, color: ctx.primario },
    { etiqueta: 'Clases perdidas', valor: a.faltas, color: [100, 100, 100] },
    { etiqueta: 'Tardanzas', valor: a.tardanzas, color: [217, 119, 6] },
    { etiqueta: 'Excusadas', valor: a.excusas, color: [14, 165, 233] },
  ]);

  if (a.porMateria.length) {
    y = titulo(doc, 'ASISTENCIA POR CLASE', y, ctx.primario);
    const cols = [{ label: 'Clase', w: 175 }, { label: 'Clases dadas', w: 70 }, { label: 'Presente', w: 60 }, { label: 'Faltas', w: 55 }, { label: 'Tarde', w: 55 }, { label: 'Excusas', w: 55 }];
    y = headerTabla(doc, cols, y, ctx.primario);
    a.porMateria.slice(0, 14).forEach((m, i) => {
      y = filaTabla(doc, cols, [m.clase, m.sesiones, m.presentes, { texto: m.faltas, color: m.faltas ? '#DC2626' : null }, m.tarde, m.excusas], y, i);
    });
    y += 10;
  } else {
    doc.font('Helvetica').fontSize(9).fillColor('#555').text('No hubo clases con lista en este período.', M, y);
    y += 20;
  }

  y = titulo(doc, 'FECHAS DE AUSENCIA', y, ctx.primario);
  doc.font('Helvetica').fontSize(8.5).fillColor('#333');
  if (!a.ausencias.length) {
    doc.text('Sin ausencias en el período. ¡Felicitaciones!', M, y); y += 16;
  } else {
    const texto = a.ausencias.slice(0, MAX_FECHAS).map((x) => `${fechaCorta(x.fecha)} ${x.clase}`).join('   ·   ');
    const extra = a.ausencias.length > MAX_FECHAS ? `   ·   y ${a.ausencias.length - MAX_FECHAS} más` : '';
    doc.text(texto + extra, M, y, { width: doc.page.width - M * 2 });
    y = doc.y + 10;
  }

  if (a.excusasMedicas.length) {
    y = titulo(doc, 'EXCUSAS PRESENTADAS', y, ctx.primario);
    doc.font('Helvetica').fontSize(8.5).fillColor('#333');
    a.excusasMedicas.slice(0, 6).forEach((x) => {
      doc.text(`${fechaCorta(x.fecha_ausencia)} — ${x.estado}${x.descripcion ? `: ${x.descripcion}` : ''}`, M, y, { width: doc.page.width - M * 2, lineBreak: false, ellipsis: true });
      y += 12;
    });
    y += 6;
  }

  // Observaciones y firmas, siempre al pie de la hoja
  const H = doc.page.height;
  const yObs = Math.max(y, H - 230);
  titulo(doc, 'OBSERVACIONES', yObs, ctx.primario);
  for (let i = 0; i < 4; i++) doc.rect(M, yObs + 34 + i * 22, doc.page.width - M * 2, 0.5).fill('#BBBBBB');
  const yFirma = H - 70;
  const W = doc.page.width;
  [['Firma del docente', M], ['Firma del padre, madre o encargado', W / 2 + 10]].forEach(([t, x]) => {
    doc.rect(x, yFirma, W / 2 - M - 10, 0.6).fill('#888');
    doc.font('Helvetica').fontSize(8).fillColor('#555').text(t, x, yFirma + 5);
  });
  doc.font('Helvetica').fontSize(7.5).fillColor('#888').text(`${ctx.inst.nombre} · Kairos Assist`, M, H - 28, { width: W - M * 2, align: 'center' });
}

// ── Endpoint ──
const reporteReunionPadres = async (req, res) => {
  const { institucion_id } = req.user;
  const fin = esFecha(req.query.fechaFin) ? req.query.fechaFin : fechaHondurasHoy();
  const inicio = esFecha(req.query.fechaInicio) ? req.query.fechaInicio : `${fin.slice(0, 4)}-01-01`;
  if (inicio > fin) throw new ErrorHttp(400, 'La fecha de inicio es posterior a la final');
  if ((new Date(fin) - new Date(inicio)) / 86400000 > DIAS_MAX) throw new ErrorHttp(400, 'El período máximo es de un año');

  const { alumnos: lista, titulo: nombreGrupo } = await alumnosDelReporte(req);
  if (!lista.length) throw new ErrorHttp(404, 'Esta clase no tiene alumnos');
  lista.sort((a, b) => `${a.apellido} ${a.nombre}`.localeCompare(`${b.apellido} ${b.nombre}`, 'es'));

  const profesorId = esAdmin(req) ? null : req.user.id;
  const [r, rural, excusas, inst] = await Promise.all([
    resumenAsistencia({ institucionId: institucion_id, profesorId, estudiantes: lista, inicio, fin }),
    institucionEsRural(institucion_id),
    Promise.all(lotes(lista.map((e) => e.cedula), 150).map((grupo) => traerTodo(() => supabase.from('excusas_medicas')
      .select('id, estudiante_cedula, fecha_ausencia, estado, descripcion')
      .in('estudiante_cedula', grupo).gte('fecha_ausencia', inicio).lte('fecha_ausencia', fin).order('id')))).then((p) => p.flat()),
    obtenerInstitucion(institucion_id),
  ]);
  const alumnos = detallar({ alumnos: lista, materias: r.materias, registros: r.registros, porAlumno: r.porAlumno, excusas, rural });

  const ctx = {
    inst, logo: await descargarImagen(inst.logo_url),
    primario: hexToRgb(inst.color_primario), secundario: hexToRgb(inst.color_secundario),
    generadoPor: req.query.nombreProfesor || (esAdmin(req) ? 'Dirección' : ''),
    subtitulo: `Reunión de padres · ${nombreGrupo} · ${fechaLarga(inicio)} al ${fechaLarga(fin)}${esAdmin(req) ? '' : ' (clases del docente)'}`,
    diasConLista: r.diasConLista,
  };
  const doc = new PDFDocument({ size: 'A4', margin: 0, info: { Title: `Reunión de padres ${nombreGrupo}` } });
  const partes = [];
  doc.on('data', (c) => partes.push(c));
  const terminado = new Promise((ok) => doc.on('end', ok));
  hojaResumen(doc, ctx, alumnos);
  alumnos.forEach((a) => hojaAlumno(doc, ctx, a));
  doc.end();
  await terminado;

  const { url } = await subirPrivado('reportes', `reportes_pdf/reunion_${nombreArchivoSeguro(nombreGrupo)}_${fin}.pdf`, Buffer.concat(partes), 'application/pdf');
  res.json({ success: true, url, alumnos: alumnos.length });
};

module.exports = { reporteReunionPadres, detallar };
