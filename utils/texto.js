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

// ── Nombre de alumnos: "Nombre Apellido", en orden alfabético por nombre y luego apellido ──
// Ignora mayúsculas, tildes y espacios de más ("  ana" va junto a "Ana"); la ñ va después de la n.
const limpio = (v) => String(v ?? '').replace(/\s+/g, ' ').trim();
const nombreCompleto = (e) => [limpio(e.nombre), limpio(e.apellido)].filter(Boolean).join(' ');
const comparador = new Intl.Collator('es', { sensitivity: 'base', numeric: true });
const porNombre = (a, b) =>
  comparador.compare(limpio(a.nombre), limpio(b.nombre))
  || comparador.compare(limpio(a.apellido), limpio(b.apellido))
  || String(a.cedula).localeCompare(String(b.cedula));

module.exports = { normalizarTexto, escaparHtml, nombreArchivoSeguro, nombreCompleto, porNombre };
