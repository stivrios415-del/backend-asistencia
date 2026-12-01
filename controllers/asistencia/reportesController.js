const ExcelJS = require('exceljs');
const { supabase } = require('../../config/supabase');
const { ErrorHttp } = require('../../middleware/errores');
const { ZONA_HORARIA, fechaHondurasHoy, primerDiaDelMes, esFecha } = require('../../utils/fechas');
const { traerTodo } = require('../../utils/paginacion');
const { generarChartBarrasXml, generarChartPieXml, inyectarGraficasEnXlsx } = require('../../utils/graficasExcel');
const {
  obtenerInstitucion, hexToArgb, estudiantesDeClase, estudiantesDelProfesor, resumenAsistencia,
} = require('../../services/asistenciaService');
const { resolverProfesorId, idsMateriasDe, esAdmin } = require('../../services/accesoService');
const { subirPrivado, firmarUrl, MIME_XLSX } = require('../../services/almacenamiento');

// Filas de asistencia de un rango que el usuario puede ver (profesor: solo sus clases)
async function filasDelRango(req, columnas, fechaInicio, fechaFin) {
  const { institucion_id } = req.user;
  const profesorId = await resolverProfesorId(req, req.query.profesorEmail);
  const ids = profesorId ? await idsMateriasDe(institucion_id, profesorId) : null;
  if (ids && !ids.length) return [];
  return traerTodo(() => {
    let q = supabase.from('asistencia').select(columnas).eq('institucion_id', institucion_id)
      .order('fecha', { ascending: false }).order('id');
    if (fechaInicio) q = q.gte('fecha', fechaInicio);
    if (fechaFin) q = q.lte('fecha', fechaFin);
    if (ids) q = q.in('materia_id', ids);
    return q;
  });
}

function exigirFechas(...fechas) {
  for (const f of fechas) if (f && !esFecha(f)) throw new ErrorHttp(400, 'Fecha inválida (usa AAAA-MM-DD)');
}

// Rango pedido, o el mes actual hasta hoy
function rangoDe(req) {
  const { fechaInicio, fechaFin } = req.query;
  exigirFechas(fechaInicio, fechaFin);
  return fechaInicio && fechaFin
    ? { inicio: fechaInicio, fin: fechaFin }
    : { inicio: primerDiaDelMes(), fin: fechaHondurasHoy() };
}

const getReporteAsistencia = async (req, res) => {
  const { fechaInicio, fechaFin } = req.query;
  exigirFechas(fechaInicio, fechaFin);
  const data = await filasDelRango(req,
    'id, fecha, hora, materia_id, estado, estudiantes (cedula, nombre, apellido, grado, seccion, carrera, foto_url), materias (nombre, grado, seccion, carrera, profesor_id)',
    fechaInicio, fechaFin);
  res.json(data.map((item) => ({
    ...item,
    materia_nombre: item.materias?.nombre || 'Sin materia',
    estado: item.estado || 'presente',
  })));
};

// ========== EXPORTAR EXCEL SIMPLE ==========
const exportarReporteExcel = async (req, res) => {
  const { fechaInicio, fechaFin, usuario } = req.query; const institucion_id = req.user.institucion_id;
  if (!fechaInicio || !fechaFin) return res.status(400).json({ error: 'Debe proporcionar fechaInicio y fechaFin' });
  exigirFechas(fechaInicio, fechaFin);
  const data = await filasDelRango(req, 'id, fecha, hora, estado, estudiantes (cedula, nombre, apellido, grado, seccion)', fechaInicio, fechaFin);
  const institucion = await obtenerInstitucion(institucion_id);
  const colorPrimario = hexToArgb(institucion.color_primario);
  const workbook = new ExcelJS.Workbook();
  const ws = workbook.addWorksheet('Reporte Asistencia');
  ws.mergeCells('A1:H1'); ws.getCell('A1').value = institucion.nombre.toUpperCase();
  ws.getCell('A1').font = { bold: true, size: 14, color: { argb: 'FFFFFFFF' } };
  ws.getCell('A1').fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: colorPrimario } };
  ws.getCell('A1').alignment = { horizontal: 'center', vertical: 'middle' }; ws.getRow(1).height = 30;
  ws.mergeCells('A2:H2'); ws.getCell('A2').value = `Reporte de Asistencia — ${fechaInicio} al ${fechaFin}`;
  ws.getCell('A2').font = { italic: true, size: 11, color: { argb: 'FF555555' } };
  ws.getCell('A2').alignment = { horizontal: 'center' }; ws.addRow([]);
  const headerRow = ws.getRow(4);
  headerRow.values = ['Fecha', 'Hora', 'Cédula', 'Nombre', 'Apellido', 'Grado', 'Sección', 'Estado'];
  headerRow.eachCell(cell => {
    cell.font = { bold: true, color: { argb: 'FFFFFFFF' } };
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: colorPrimario } };
    cell.alignment = { horizontal: 'center' };
  });
  ws.columns = [
    { key: 'fecha', width: 12 }, { key: 'hora', width: 10 }, { key: 'cedula', width: 15 },
    { key: 'nombre', width: 20 }, { key: 'apellido', width: 20 }, { key: 'grado', width: 8 },
    { key: 'seccion', width: 8 }, { key: 'estado', width: 12 }
  ];
  data.forEach((item, idx) => {
    const esExcusado = item.estado === 'excusado';
    const row = ws.addRow({
      fecha: item.fecha, hora: esExcusado ? '—' : item.hora,
      cedula: item.estudiantes?.cedula || '', nombre: item.estudiantes?.nombre || '',
      apellido: item.estudiantes?.apellido || '', grado: item.estudiantes?.grado || '',
      seccion: item.estudiantes?.seccion || '', estado: esExcusado ? '🔵 Excusado' : '✅ Presente'
    });
    if (esExcusado) {
      row.eachCell(cell => { cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFE0F2FE' } }; });
      row.getCell(8).font = { bold: true, color: { argb: 'FF0EA5E9' } };
    } else if (idx % 2 !== 0) {
      row.eachCell(cell => { cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF7FAFC' } }; });
    }
  });
  const buffer = await workbook.xlsx.writeBuffer();
  const { url, referencia } = await subirPrivado('reportes', `reporte_${fechaInicio}_a_${fechaFin}.xlsx`, buffer, MIME_XLSX);
  await supabase.from('reportes_generados').insert([{ fecha_inicio: fechaInicio, fecha_fin: fechaFin, archivo_url: referencia, usuario: usuario || 'profesor', institucion_id }]);
  res.json({ success: true, url });
};

// ========== EXPORTAR REPORTE COMPLETO POR CLASE (CON EXCUSADOS) ==========
const exportarReporteCompletoExcel = async (req, res) => {
  const { fecha, usuario, nombreProfesor, grado, seccion, profesorEmail } = req.query;
  exigirFechas(fecha);
  const institucion_id = req.user.institucion_id;
  if (!fecha) return res.status(400).json({ error: 'Debe proporcionar una fecha (YYYY-MM-DD)' });
  const institucion = await obtenerInstitucion(institucion_id);
  const colorPrimario = hexToArgb(institucion.color_primario);
  const colorSecundario = hexToArgb(institucion.color_secundario);
  const nombreInstitucion = institucion.nombre;
  const subirExcelVacio = async (mensaje) => {
    const wb = new ExcelJS.Workbook(); wb.addWorksheet(`Asistencia_${fecha}`).addRow([mensaje]);
    const buf = await wb.xlsx.writeBuffer();
    return (await subirPrivado('reportes', `reporte_vacio_${fecha}.xlsx`, buf, MIME_XLSX)).url;
  };
  try {
    let queryAsistencias = supabase.from('asistencia').select(`
      cedula, hora, materia_id, estado,
      estudiantes (cedula, nombre, apellido, grado, seccion, carrera),
      materias (id, grado, seccion, carrera, nombre, profesor_id, profesores:profesor_id (nombre))
    `).eq('fecha', fecha);
    if (institucion_id) queryAsistencias = queryAsistencias.eq('institucion_id', institucion_id);
    const profesorId = await resolverProfesorId(req, profesorEmail);
    if (profesorId) {
      const idsMaterias = await idsMateriasDe(institucion_id, profesorId);
      if (!idsMaterias || idsMaterias.length === 0) { const url = await subirExcelVacio('No hay asistencias para este profesor en esta fecha.'); return res.json({ success: true, url }); }
      queryAsistencias = queryAsistencias.in('materia_id', idsMaterias);
    }
    if (grado) queryAsistencias = queryAsistencias.filter('materias.grado', 'eq', grado);
    if (seccion) queryAsistencias = queryAsistencias.filter('materias.seccion', 'eq', seccion);
    const { data: asistencias, error: errAsistencias } = await queryAsistencias;
    if (errAsistencias) throw errAsistencias;

    const grupos = new Map();
    asistencias.forEach(asis => {
      const materia = asis.materias; if (!materia) return;
      if (!grupos.has(materia.id)) grupos.set(materia.id, { materia, asistencias: [] });
      grupos.get(materia.id).asistencias.push({ estudiante: asis.estudiantes, hora: asis.hora, estado: asis.estado || 'presente' });
    });

    // Ausentes de cada clase (colegio rural = todo el colegio; sin archivados)
    for (const [materiaId, grupo] of grupos) {
      const mat = grupo.materia;
      const todosEst = await estudiantesDeClase(mat, institucion_id, 'cedula, nombre, apellido, grado, seccion, carrera');
      const cedulasPresentes = new Set(grupo.asistencias.map(a => a.estudiante?.cedula));
      const ausentes = todosEst.filter(e => !cedulasPresentes.has(e.cedula));

      ausentes.forEach(est => {
        grupo.asistencias.push({ estudiante: est, hora: null, estado: 'ausente' });
      });
      grupo.asistencias.sort((a, b) => {
        const orden = { presente: 0, excusado: 1, ausente: 2 };
        return (orden[a.estado] || 0) - (orden[b.estado] || 0);
      });
    }

    const workbook = new ExcelJS.Workbook();
    const worksheet = workbook.addWorksheet(`Asistencia_${fecha}`);
    const headerStyle = { font: { bold: true, color: { argb: 'FFFFFFFF' } }, fill: { type: 'pattern', pattern: 'solid', fgColor: { argb: colorPrimario } }, alignment: { horizontal: 'center' } };
    const subHeaderStyle = { font: { bold: true }, fill: { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFEBF8FF' } } };
    let currentRow = 1;

    worksheet.mergeCells(`A${currentRow}:I${currentRow}`);
    worksheet.getCell(`A${currentRow}`).value = nombreInstitucion.toUpperCase();
    worksheet.getCell(`A${currentRow}`).font = { bold: true, size: 16, color: { argb: 'FFFFFFFF' } };
    worksheet.getCell(`A${currentRow}`).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: colorPrimario } };
    worksheet.getCell(`A${currentRow}`).alignment = { horizontal: 'center', vertical: 'middle' };
    worksheet.getRow(currentRow).height = 35; currentRow++;

    const fechaLegible = new Date(fecha + 'T12:00:00').toLocaleDateString('es-ES', { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric', timeZone: ZONA_HORARIA });
    worksheet.mergeCells(`A${currentRow}:I${currentRow}`);
    worksheet.getCell(`A${currentRow}`).value = `Reporte de Asistencia — ${fechaLegible}`;
    worksheet.getCell(`A${currentRow}`).font = { bold: true, size: 12, color: { argb: 'FFFFFFFF' } };
    worksheet.getCell(`A${currentRow}`).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: colorSecundario } };
    worksheet.getCell(`A${currentRow}`).alignment = { horizontal: 'center', vertical: 'middle' };
    worksheet.getRow(currentRow).height = 25; currentRow++;

    if (nombreProfesor) {
      worksheet.mergeCells(`A${currentRow}:I${currentRow}`);
      worksheet.getCell(`A${currentRow}`).value = `Generado por: ${nombreProfesor}`;
      worksheet.getCell(`A${currentRow}`).font = { italic: true, size: 10, color: { argb: 'FF555555' } };
      worksheet.getCell(`A${currentRow}`).alignment = { horizontal: 'center' }; currentRow++;
    }
    worksheet.addRow([]); currentRow++;

    if (grupos.size === 0) {
      worksheet.addRow(['No se registraron asistencias en esta fecha.']);
    } else {
      worksheet.mergeCells(`A${currentRow}:I${currentRow}`);
      worksheet.getCell(`A${currentRow}`).value = 'RESUMEN DE CLASES';
      worksheet.getCell(`A${currentRow}`).font = { bold: true, size: 12, color: { argb: 'FFFFFFFF' } };
      worksheet.getCell(`A${currentRow}`).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: colorPrimario } };
      worksheet.getCell(`A${currentRow}`).alignment = { horizontal: 'center' };
      worksheet.getRow(currentRow).height = 22; currentRow++;

      const resumenHeaders = worksheet.addRow(['Clase', 'Grado', 'Sección', 'Profesor', 'Presentes', 'Excusados', 'Ausentes', 'Total']);
      resumenHeaders.eachCell(cell => { cell.style = subHeaderStyle; }); currentRow++;

      const gruposOrdenadosResumen = Array.from(grupos.values()).sort((a, b) => {
        if (a.materia.grado !== b.materia.grado) return String(a.materia.grado).localeCompare(String(b.materia.grado));
        return String(a.materia.seccion).localeCompare(String(b.materia.seccion));
      });

      gruposOrdenadosResumen.forEach((grupo, idx) => {
        const mat = grupo.materia;
        const presentes = grupo.asistencias.filter(a => a.estado === 'presente').length;
        const excusados = grupo.asistencias.filter(a => a.estado === 'excusado').length;
        const ausentes  = grupo.asistencias.filter(a => a.estado === 'ausente').length;
        const row = worksheet.addRow([mat.nombre || mat.carrera || 'Clase', `${mat.grado}°`, mat.seccion, mat.profesores?.nombre || 'Sin profesor', presentes, excusados, ausentes, presentes + excusados + ausentes]);
        row.getCell(5).font = { bold: true, color: { argb: colorSecundario } };
        if (excusados > 0) row.getCell(6).font = { bold: true, color: { argb: 'FF0EA5E9' } };
        if (ausentes > 0) row.getCell(7).font = { bold: true, color: { argb: 'FFEF4444' } };
        if (idx % 2 !== 0) row.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF7FAFC' } };
        currentRow++;
      });

      const totPresentes = Array.from(grupos.values()).reduce((s, g) => s + g.asistencias.filter(a => a.estado === 'presente').length, 0);
      const totExcusados = Array.from(grupos.values()).reduce((s, g) => s + g.asistencias.filter(a => a.estado === 'excusado').length, 0);
      const totAusentes  = Array.from(grupos.values()).reduce((s, g) => s + g.asistencias.filter(a => a.estado === 'ausente').length, 0);
      const totalRow = worksheet.addRow(['', '', '', 'TOTALES:', totPresentes, totExcusados, totAusentes, totPresentes + totExcusados + totAusentes]);
      totalRow.getCell(4).font = { bold: true };
      totalRow.getCell(5).font = { bold: true, color: { argb: colorPrimario } };
      if (totExcusados > 0) totalRow.getCell(6).font = { bold: true, color: { argb: 'FF0EA5E9' } };
      if (totAusentes > 0) totalRow.getCell(7).font = { bold: true, color: { argb: 'FFEF4444' } };
      currentRow++;
      worksheet.addRow([]); currentRow++; worksheet.addRow([]); currentRow++;

      const gruposOrdenados = Array.from(grupos.values()).sort((a, b) => {
        if (a.materia.grado !== b.materia.grado) return String(a.materia.grado).localeCompare(String(b.materia.grado));
        return String(a.materia.seccion).localeCompare(String(b.materia.seccion));
      });

      for (const grupo of gruposOrdenados) {
        const mat = grupo.materia;
        const nombreProf = mat.profesores?.nombre || 'Sin profesor';
        const presentesClase = grupo.asistencias.filter(a => a.estado === 'presente').length;
        const excusadosClase = grupo.asistencias.filter(a => a.estado === 'excusado').length;

        worksheet.mergeCells(`A${currentRow}:I${currentRow}`);
        worksheet.getCell(`A${currentRow}`).value = `${mat.nombre || mat.carrera || 'Clase'} — Grado ${mat.grado}° Sección ${mat.seccion}`;
        worksheet.getCell(`A${currentRow}`).font = { bold: true, size: 12, color: { argb: 'FFFFFFFF' } };
        worksheet.getCell(`A${currentRow}`).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: colorSecundario } };
        worksheet.getCell(`A${currentRow}`).alignment = { horizontal: 'left', indent: 1 };
        worksheet.getRow(currentRow).height = 22; currentRow++;

        worksheet.mergeCells(`A${currentRow}:I${currentRow}`);
        const ausentesClase = grupo.asistencias.filter(a => a.estado === 'ausente').length;
        worksheet.getCell(`A${currentRow}`).value = `👤 Profesor: ${nombreProf}   |   ✅ Presentes: ${presentesClase}   |   🔵 Excusados: ${excusadosClase}   |   ❌ Ausentes: ${ausentesClase}`;
        worksheet.getCell(`A${currentRow}`).font = { italic: true, size: 10, color: { argb: 'FF555555' } };
        currentRow++;

        const colHeaders = worksheet.addRow(['Cédula', 'Nombre', 'Apellido', 'Grado', 'Sección', 'Carrera', 'Hora', 'Estado']);
        colHeaders.eachCell(cell => { cell.style = subHeaderStyle; }); currentRow++;

        for (const item of grupo.asistencias) {
          const est = item.estudiante;
          const esExcusado = item.estado === 'excusado';
          const dataRow = worksheet.addRow([
            est?.cedula || '', est?.nombre || '', est?.apellido || '',
            est?.grado || '', est?.seccion || '', est?.carrera || '',
            (esExcusado || item.estado === 'ausente') ? '—' : (item.hora || ''),
            esExcusado ? '🔵 Excusado' : item.estado === 'ausente' ? '❌ Ausente' : '✅ Presente'
          ]);
          if (esExcusado) {
            dataRow.eachCell(cell => { cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFE0F2FE' } }; cell.border = { bottom: { style: 'hair', color: { argb: 'FFB3E5FC' } } }; });
            dataRow.getCell(8).font = { bold: true, color: { argb: 'FF0EA5E9' } };
          } else if (item.estado === 'ausente') {
            dataRow.eachCell(cell => { cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFEE2E2' } }; cell.border = { bottom: { style: 'hair', color: { argb: 'FFFECACA' } } }; });
            dataRow.getCell(8).font = { bold: true, color: { argb: 'FFEF4444' } };
          } else {
            dataRow.eachCell(cell => { cell.border = { bottom: { style: 'hair', color: { argb: 'FFE2E8F0' } } }; });
          }
          currentRow++;
        }
        worksheet.addRow([]); currentRow++;
      }
    }

    [15, 20, 20, 10, 10, 18, 10, 14].forEach((w, i) => { if (worksheet.columns[i]) worksheet.columns[i].width = w; });

    const buffer = await workbook.xlsx.writeBuffer();
    const { url, referencia } = await subirPrivado('reportes', `reporte_completo_${fecha}.xlsx`, buffer, MIME_XLSX);
    try { await supabase.from('reportes_generados').insert([{ fecha_inicio: fecha, fecha_fin: fecha, archivo_url: referencia, usuario: usuario || 'profesor', grado: grado || null, seccion: seccion || null, institucion_id }]); } catch (e) { console.warn('⚠️ Metadata no guardada:', e.message); }
    res.json({ success: true, url });
  } catch (error) {
    if (error instanceof ErrorHttp) throw error;
    console.error('❌ Error en reporte completo:', error);
    res.status(500).json({ error: error.message });
  }
};

const getReportesGenerados = async (req, res) => {
  if (!esAdmin(req)) throw new ErrorHttp(403, 'Solo el administrador puede ver los reportes generados');
  const { data, error } = await supabase.from('reportes_generados').select('*')
    .eq('institucion_id', req.user.institucion_id).order('fecha_generacion', { ascending: false }).limit(100);
  if (error) throw error;
  res.json(await Promise.all(data.map(async (r) => ({ ...r, archivo_url: await firmarUrl('reportes', r.archivo_url) }))));
};

// ========== ESTADÍSTICAS ==========
async function calcularEstadisticas(req) {
  const { institucion_id } = req.user;
  const { inicio, fin } = rangoDe(req);
  const profesorId = await resolverProfesorId(req, req.query.profesorEmail);
  const estudiantes = await estudiantesDelProfesor(institucion_id, profesorId);
  const r = await resumenAsistencia({ institucionId: institucion_id, profesorId, estudiantes, inicio, fin });
  // "totalDias" = clases en las que SÍ se pasó lista (antes: días del calendario, con fines de semana)
  const estadisticasArr = estudiantes.map((e) => {
    const s = r.porAlumno.get(e.cedula);
    return { ...e, asistencias: s.asistencias, excusas: s.excusas, faltas: s.faltas, totalDias: s.sesiones };
  });
  return { inicio, fin, estudiantes, registros: r.registros, totalDias: r.diasConLista, estadisticasArr };
}

const destacados = (arr) => ({
  masFaltas: arr.filter((e) => e.faltas > 0).sort((a, b) => b.faltas - a.faltas).slice(0, 10),
  mejorRecord: arr.filter((e) => e.asistencias > 0).sort((a, b) => b.asistencias - a.asistencias).slice(0, 10),
});

const getEstadisticas = async (req, res) => {
  const { totalDias, estadisticasArr } = await calcularEstadisticas(req);
  const grupos = new Map();
  for (const e of estadisticasArr) {
    const clave = [e.grado, e.seccion || '', e.carrera || 'Sin carrera'].join('|');
    if (!grupos.has(clave)) {
      grupos.set(clave, { grado: e.grado, seccion: e.seccion || '', carrera: e.carrera || 'Sin carrera', totalAsistencias: 0, totalEstudiantes: 0 });
    }
    const g = grupos.get(clave);
    g.totalAsistencias += e.asistencias;
    g.totalEstudiantes++;
  }
  const resumenGradoCarrera = [...grupos.values()]
    .map((g) => ({ ...g, promedioAsistencias: (g.totalAsistencias / g.totalEstudiantes).toFixed(1) }))
    .sort((a, b) => String(a.grado).localeCompare(String(b.grado), 'es', { numeric: true })
      || String(a.seccion).localeCompare(String(b.seccion)) || a.carrera.localeCompare(b.carrera));
  res.json({ ...destacados(estadisticasArr), totalDias, resumenGradoCarrera });
};

// ========== EXPORTAR ESTADÍSTICAS A EXCEL ==========
const exportarEstadisticasExcel = async (req, res) => {
  try {
    const { profesorEmail } = req.query; const institucion_id = req.user.institucion_id;
    const institucion = await obtenerInstitucion(institucion_id);
    const colorPrimario = hexToArgb(institucion.color_primario); const colorSecundario = hexToArgb(institucion.color_secundario);
    const colorPrimarioHex = institucion.color_primario.replace('#', ''); const colorSecundarioHex = institucion.color_secundario.replace('#', '');
    const nombreInstitucion = institucion.nombre;
    const { inicio, fin, estudiantes, registros: asistencias, totalDias, estadisticasArr } = await calcularEstadisticas(req);
    const { masFaltas, mejorRecord } = destacados(estadisticasArr);
    const resumenMap = {};
    estadisticasArr.forEach(est => {
      const key = `${est.grado}|${est.carrera || 'Sin carrera'}`;
      if (!resumenMap[key]) resumenMap[key] = { grado: est.grado, carrera: est.carrera || 'Sin carrera', totalAsistencias: 0, totalFaltas: 0, totalEstudiantes: 0 };
      resumenMap[key].totalAsistencias += est.asistencias; resumenMap[key].totalFaltas += est.faltas; resumenMap[key].totalEstudiantes++;
    });
    const resumenArray = Object.values(resumenMap).map(item => ({ ...item, promedioAsistencias: item.totalEstudiantes > 0 ? (item.totalAsistencias / item.totalEstudiantes).toFixed(1) : '0' }))
      .sort((a, b) => { if (String(a.grado) !== String(b.grado)) return String(a.grado).localeCompare(String(b.grado)); return a.carrera.localeCompare(b.carrera); });
    const workbook = new ExcelJS.Workbook();
    const headerStyle = { font: { bold: true, color: { argb: 'FFFFFFFF' } }, fill: { type: 'pattern', pattern: 'solid', fgColor: { argb: colorPrimario } }, alignment: { horizontal: 'center', vertical: 'middle' }, border: { top: { style: 'thin' }, bottom: { style: 'thin' }, left: { style: 'thin' }, right: { style: 'thin' } } };
    const dataStyle = { border: { top: { style: 'thin', color: { argb: 'FFE2E8F0' } }, bottom: { style: 'thin', color: { argb: 'FFE2E8F0' } }, left: { style: 'thin', color: { argb: 'FFE2E8F0' } }, right: { style: 'thin', color: { argb: 'FFE2E8F0' } } } };
    const altRowStyle = { fill: { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF7FAFC' } }, border: dataStyle.border };
    const colsEst = [{ header: 'Cédula', key: 'cedula', width: 16 }, { header: 'Nombre', key: 'nombre', width: 22 }, { header: 'Apellido', key: 'apellido', width: 22 }, { header: 'Grado', key: 'grado', width: 8 }, { header: 'Sección', key: 'seccion', width: 10 }, { header: 'Carrera', key: 'carrera', width: 20 }, { header: 'Asistencias', key: 'asistencias', width: 13 }, { header: 'Faltas', key: 'faltas', width: 10 }, { header: 'Clases dadas', key: 'totalDias', width: 12 }];
    const wsDash = workbook.addWorksheet('Dashboard');
    wsDash.mergeCells('A1:E1'); wsDash.getCell('A1').value = nombreInstitucion.toUpperCase(); wsDash.getCell('A1').font = { bold: true, size: 16, color: { argb: 'FFFFFFFF' } }; wsDash.getCell('A1').fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: colorPrimario } }; wsDash.getCell('A1').alignment = { horizontal: 'center', vertical: 'middle' }; wsDash.getRow(1).height = 35;
    wsDash.mergeCells('A2:E2'); wsDash.getCell('A2').value = `ESTADÍSTICAS DE ASISTENCIA — ${inicio} al ${fin}`; wsDash.getCell('A2').font = { bold: true, size: 13, color: { argb: 'FFFFFFFF' } }; wsDash.getCell('A2').fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: colorSecundario } }; wsDash.getCell('A2').alignment = { horizontal: 'center', vertical: 'middle' }; wsDash.getRow(2).height = 25;
    wsDash.mergeCells('A3:E3'); wsDash.getCell('A3').value = `Estudiantes: ${estudiantes.length}  |  Días con clase: ${totalDias}  |  Asistencias totales: ${asistencias.length}`; wsDash.getCell('A3').font = { size: 10, italic: true, color: { argb: 'FF555555' } }; wsDash.getCell('A3').alignment = { horizontal: 'center' };
    wsDash.addRow([]); wsDash.getRow(5).values = ['Grado / Carrera', 'Total Asistencias', 'Total Faltas', 'Promedio', 'Estudiantes']; wsDash.getRow(5).eachCell(cell => { cell.style = headerStyle; });
    resumenArray.forEach((item, idx) => { const r = wsDash.addRow([`${item.grado}° ${item.carrera}`, item.totalAsistencias, item.totalFaltas, parseFloat(item.promedioAsistencias), item.totalEstudiantes]); r.eachCell(cell => { cell.style = idx % 2 === 0 ? dataStyle : altRowStyle; }); r.getCell(2).font = { bold: true, color: { argb: colorSecundario } }; r.getCell(3).font = { bold: true, color: { argb: 'FFE53E3E' } }; });
    const wsFaltas = workbook.addWorksheet('Mas faltas'); wsFaltas.mergeCells('A1:I1'); wsFaltas.getCell('A1').value = `${nombreInstitucion} — TOP 10: ALUMNOS CON MÁS FALTAS`; wsFaltas.getCell('A1').font = { bold: true, size: 14, color: { argb: 'FFFFFFFF' } }; wsFaltas.getCell('A1').fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFE53E3E' } }; wsFaltas.getCell('A1').alignment = { horizontal: 'center' }; wsFaltas.addRow([]); wsFaltas.columns = colsEst; wsFaltas.getRow(3).values = colsEst.map(c => c.header); wsFaltas.getRow(3).eachCell(cell => { cell.style = headerStyle; });
    masFaltas.forEach((est, idx) => { const r = wsFaltas.addRow([est.cedula, est.nombre, est.apellido, est.grado, est.seccion, est.carrera, est.asistencias, est.faltas, est.totalDias]); r.eachCell(cell => { cell.style = idx % 2 === 0 ? dataStyle : altRowStyle; }); if (est.faltas >= 3) r.getCell(8).font = { bold: true, color: { argb: 'FFCC0000' } }; });
    const wsRecord = workbook.addWorksheet('Mejor record'); wsRecord.mergeCells('A1:I1'); wsRecord.getCell('A1').value = `${nombreInstitucion} — TOP 10: MEJOR RÉCORD DE ASISTENCIA`; wsRecord.getCell('A1').font = { bold: true, size: 14, color: { argb: 'FFFFFFFF' } }; wsRecord.getCell('A1').fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: colorSecundario } }; wsRecord.getCell('A1').alignment = { horizontal: 'center' }; wsRecord.addRow([]); wsRecord.columns = colsEst; wsRecord.getRow(3).values = colsEst.map(c => c.header); wsRecord.getRow(3).eachCell(cell => { cell.style = headerStyle; });
    mejorRecord.forEach((est, idx) => { const r = wsRecord.addRow([est.cedula, est.nombre, est.apellido, est.grado, est.seccion, est.carrera, est.asistencias, est.faltas, est.totalDias]); r.eachCell(cell => { cell.style = idx % 2 === 0 ? dataStyle : altRowStyle; }); r.getCell(7).font = { bold: true, color: { argb: colorSecundario } }; });
    const wsResumen = workbook.addWorksheet('Resumen'); wsResumen.mergeCells('A1:F1'); wsResumen.getCell('A1').value = `${nombreInstitucion} — RESUMEN POR GRADO Y CARRERA`; wsResumen.getCell('A1').font = { bold: true, size: 14, color: { argb: 'FFFFFFFF' } }; wsResumen.getCell('A1').fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: colorPrimario } }; wsResumen.getCell('A1').alignment = { horizontal: 'center' }; wsResumen.addRow([]);
    wsResumen.columns = [{ header: 'Grado', key: 'grado', width: 10 }, { header: 'Carrera', key: 'carrera', width: 22 }, { header: 'Total asistencias', key: 'totalAsistencias', width: 20 }, { header: 'Total faltas', key: 'totalFaltas', width: 15 }, { header: 'Total estudiantes', key: 'totalEstudiantes', width: 20 }, { header: 'Promedio asistencias', key: 'promedioAsistencias', width: 22 }];
    wsResumen.getRow(3).values = ['Grado', 'Carrera', 'Total asistencias', 'Total faltas', 'Total estudiantes', 'Promedio asistencias']; wsResumen.getRow(3).eachCell(cell => { cell.style = headerStyle; });
    resumenArray.forEach((item, idx) => { const r = wsResumen.addRow([item.grado, item.carrera, item.totalAsistencias, item.totalFaltas, item.totalEstudiantes, parseFloat(item.promedioAsistencias)]); r.eachCell(cell => { cell.style = idx % 2 === 0 ? dataStyle : altRowStyle; }); });
    const bufferBase = await workbook.xlsx.writeBuffer(); const graficas = [];
    if (resumenArray.length > 0) { const cats = resumenArray.map(r => `${r.grado}° ${r.carrera}`); graficas.push({ nombre: 'Graf. Asistencias', chartXml: generarChartBarrasXml([{ nombre: 'Asistencias', categorias: cats, valores: resumenArray.map(r => r.totalAsistencias) }, { nombre: 'Faltas', categorias: cats, valores: resumenArray.map(r => r.totalFaltas) }], `${nombreInstitucion} — Asistencias vs Faltas`, colorPrimarioHex, colorSecundarioHex) }); graficas.push({ nombre: 'Graf. Distribucion', chartXml: generarChartPieXml(cats, resumenArray.map(r => r.totalAsistencias), `${nombreInstitucion} — Distribución de Asistencias`) }); }
    if (masFaltas.length > 0) { const names = masFaltas.map(e => `${e.nombre} ${e.apellido}`); graficas.push({ nombre: 'Graf. Mas Faltas', chartXml: generarChartBarrasXml([{ nombre: 'Faltas', categorias: names, valores: masFaltas.map(e => e.faltas) }, { nombre: 'Asistencias', categorias: names, valores: masFaltas.map(e => e.asistencias) }], `${nombreInstitucion} — Top 10 Más Faltas`, colorPrimarioHex, colorSecundarioHex) }); }
    if (mejorRecord.length > 0) { const names = mejorRecord.map(e => `${e.nombre} ${e.apellido}`); graficas.push({ nombre: 'Graf. Mejor Record', chartXml: generarChartBarrasXml([{ nombre: 'Asistencias', categorias: names, valores: mejorRecord.map(e => e.asistencias) }], `${nombreInstitucion} — Top 10 Mejor Récord`, colorPrimarioHex, colorSecundarioHex) }); }
    const finalBuffer = graficas.length > 0 ? await inyectarGraficasEnXlsx(bufferBase, graficas) : bufferBase;
    const { url, referencia } = await subirPrivado('reportes', `estadisticas_${inicio}_a_${fin}.xlsx`, finalBuffer, MIME_XLSX);
    try { await supabase.from('estadisticas_generadas').insert([{ fecha_inicio: inicio, fecha_fin: fin, archivo_url: referencia, usuario: profesorEmail ? 'profesor' : 'admin', creado_por: profesorEmail || 'admin', fecha_generacion: new Date().toISOString(), institucion_id }]); } catch (metaErr) { console.warn('⚠️ Metadata no guardada:', metaErr.message); }
    res.json({ success: true, url });
  } catch (error) { if (error instanceof ErrorHttp) throw error; console.error('❌ Error exportando estadísticas:', error); res.status(500).json({ error: error.message }); }
};

module.exports = {
  getReporteAsistencia, exportarReporteExcel, exportarReporteCompletoExcel,
  getReportesGenerados, getEstadisticas, exportarEstadisticasExcel,
};
