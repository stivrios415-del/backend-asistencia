// Archivos con datos de menores (reportes, excusas): se entregan con enlaces que VENCEN,
// nunca con URL pública. Funciona igual si el bucket es público o privado.
const crypto = require('crypto');
const { supabase } = require('../config/supabase');

const MIME_XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
const UNA_HORA = 3600;

// Añade un identificador aleatorio antes de la extensión: el nombre no se puede adivinar
const conAleatorio = (ruta) => ruta.replace(/(\.[a-z0-9]+)$/i, `_${crypto.randomUUID()}$1`);

// Obtiene la ruta dentro del bucket a partir de una URL guardada (pública o firmada)
function rutaDesdeUrl(bucket, url) {
  const m = String(url || '').match(new RegExp(`/object/(?:public|sign)/${bucket}/([^?]+)`));
  if (!m) return null;
  try { return decodeURIComponent(m[1]); } catch { return null; }
}

async function subirPrivado(bucket, ruta, buffer, contentType) {
  const destino = conAleatorio(ruta);
  const { error } = await supabase.storage.from(bucket).upload(destino, buffer, { contentType, upsert: false });
  if (error) throw error;
  const { data, error: errFirma } = await supabase.storage.from(bucket).createSignedUrl(destino, UNA_HORA);
  if (errFirma) throw errFirma;
  // "referencia" es lo que se guarda en la BD; "url" es lo que se entrega al usuario
  const { data: pub } = supabase.storage.from(bucket).getPublicUrl(destino);
  return { url: data.signedUrl, referencia: pub.publicUrl, ruta: destino };
}

// Cambia una URL guardada por un enlace temporal. Si no es de nuestro bucket, no la toca.
async function firmarUrl(bucket, url) {
  const ruta = rutaDesdeUrl(bucket, url);
  if (!ruta) return url || null;
  const { data } = await supabase.storage.from(bucket).createSignedUrl(ruta, UNA_HORA);
  return data?.signedUrl || null;
}

module.exports = { subirPrivado, firmarUrl, rutaDesdeUrl, conAleatorio, MIME_XLSX };
