// routes/reportesPdf.js
const express = require('express');
const router = express.Router();

const {
  exportarReportePDF,
  exportarReportePDFRango
} = require('../controllers/reportesPdfController');

// Antes bastaba verificarToken: un PADRE podía descargar el reporte de todo el colegio.
const { verificarProfesor } = require('../middleware/auth');
const { reporteReunionPadres } = require('../controllers/reunionPadresController');

// GET /api/reportes-pdf/diario?fecha=YYYY-MM-DD&profesorEmail=...&nombreProfesor=...
router.get('/diario', verificarProfesor, exportarReportePDF);

// GET /api/reportes-pdf/rango?fechaInicio=...&fechaFin=...&profesorEmail=...
router.get('/rango', verificarProfesor, exportarReportePDFRango);

// GET /api/reportes-pdf/reunion?materiaId=...&fechaInicio=...&fechaFin=...  (admin también: ?grado=&seccion=)
router.get('/reunion', verificarProfesor, reporteReunionPadres);

module.exports = router;