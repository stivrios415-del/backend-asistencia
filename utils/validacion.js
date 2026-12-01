const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const CEDULA_RE = /^\d{5,20}$/;
const HORA_RE = /^([01]\d|2[0-3]):[0-5]\d(:[0-5]\d)?$/;
const CLAVE_MINIMA = 8;

// Detecta el tipo REAL de la imagen por sus primeros bytes (la extensión la puede falsear el cliente)
function tipoDeImagen(buffer) {
  if (!buffer || buffer.length < 12) return null;
  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) return { ext: 'jpg', mime: 'image/jpeg' };
  if (buffer.subarray(0, 4).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47]))) return { ext: 'png', mime: 'image/png' };
  if (buffer.toString('latin1', 0, 4) === 'RIFF' && buffer.toString('latin1', 8, 12) === 'WEBP') return { ext: 'webp', mime: 'image/webp' };
  if (buffer.toString('latin1', 4, 8) === 'ftyp' && /^(heic|heix|mif1|msf1)/.test(buffer.toString('latin1', 8, 12))) {
    return { ext: 'heic', mime: 'image/heic' }; // fotos de iPhone
  }
  return null;
}

module.exports = { UUID_RE, CEDULA_RE, HORA_RE, CLAVE_MINIMA, tipoDeImagen };
