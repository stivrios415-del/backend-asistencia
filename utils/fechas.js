// Todas las fechas del sistema se calculan en hora de Honduras.
// No usar toISOString() para "hoy": da la fecha UTC y, después de las 6 PM, ya es "mañana".
const ZONA_HORARIA = 'America/Tegucigalpa';
const FECHA_RE = /^\d{4}-\d{2}-\d{2}$/;

const formatearFechaHonduras = (date) => date.toLocaleDateString('en-CA', { timeZone: ZONA_HORARIA });
const fechaHondurasHoy = () => formatearFechaHonduras(new Date());
const horaHondurasAhora = () => new Date().toLocaleTimeString('en-GB', { hour12: false, timeZone: ZONA_HORARIA });
const hace = (dias) => formatearFechaHonduras(new Date(Date.now() - dias * 86400000));
const primerDiaDelMes = () => `${fechaHondurasHoy().slice(0, 7)}-01`;

// Último día de un mes (mes de 1 a 12) sin depender de la zona horaria del servidor
const ultimoDiaDelMes = (anio, mes) =>
  `${anio}-${String(mes).padStart(2, '0')}-${String(new Date(Date.UTC(anio, mes, 0)).getUTCDate()).padStart(2, '0')}`;

// Valida también que el día exista (2026-02-31 no pasa)
function esFecha(valor) {
  if (!FECHA_RE.test(valor || '')) return false;
  const d = new Date(`${valor}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().startsWith(valor);
}

const aMinutos = (hora) => {
  const [h, m] = String(hora || '').split(':').map(Number);
  return Number.isInteger(h) && Number.isInteger(m) ? h * 60 + m : null;
};

module.exports = {
  ZONA_HORARIA, formatearFechaHonduras, fechaHondurasHoy, horaHondurasAhora,
  hace, primerDiaDelMes, ultimoDiaDelMes, esFecha, aMinutos,
};
