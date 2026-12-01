const express = require('express');
const router = express.Router();
const { limiteRegistro, limiteVincular } = require('../middleware/limites');
const { verificarToken, verificarPadre } = require('../middleware/auth');
const {
  registrarPadre,
  vincularEstudiante,
  buscarEstudianteParaVincular,
  misEstudiantesVinculados
} = require('../controllers/authPadreController');

// Ruta pública
router.post('/registro', limiteRegistro, registrarPadre);

// Rutas protegidas
router.use(verificarToken);
router.use(verificarPadre);
// Frena a quien intente adivinar cédulas

router.post('/vincular-estudiante', limiteVincular, vincularEstudiante);
router.get('/buscar-estudiante', limiteVincular, buscarEstudianteParaVincular);
router.get('/mis-estudiantes', misEstudiantesVinculados);

module.exports = router;
