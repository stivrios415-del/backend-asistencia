// Compara textos sin importar mayúsculas, tildes ni espacios ("Décimo " === "decimo").
const normalizarTexto = (valor) =>
  String(valor ?? '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').trim();

const escaparHtml = (valor) =>
  String(valor ?? '')
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');

// Para nombres de archivo en el storage
const nombreArchivoSeguro = (valor) =>
  normalizarTexto(valor).replace(/[^a-z0-9_-]+/g, '_').slice(0, 60) || 'archivo';

module.exports = { normalizarTexto, escaparHtml, nombreArchivoSeguro };
