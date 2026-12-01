// Punto de entrada único; la implementación está separada por tema en ./asistencia
module.exports = {
  ...require('./asistencia/registroController'),
  ...require('./asistencia/reportesController'),
  ...require('./asistencia/evidenciasController'),
  ...require('./asistencia/panelController'),
};
