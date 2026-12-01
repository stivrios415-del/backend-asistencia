require('dotenv').config();
process.env.TZ = 'America/Tegucigalpa';

// Si falta una clave crítica, mejor no arrancar que funcionar a medias.
const faltantes = ['SUPABASE_URL', 'SUPABASE_KEY', 'SUPABASE_SERVICE_KEY'].filter((k) => !process.env[k]);
if (faltantes.length) {
  console.error(`❌ Faltan variables de entorno: ${faltantes.join(', ')}`);
  process.exit(1);
}

const { crearApp } = require('./app');
const { iniciarJobFaltas } = require('./jobs/notificarFaltasDiarias');
const { iniciarCierreAutomatico } = require('./jobs/cierreAutomatico');
const { iniciarResumenSemanal } = require('./jobs/resumenSemanal');

const PORT = process.env.PORT || 3000;
const servidor = crearApp().listen(PORT, () => console.log(`🚀 Kairos Assist en el puerto ${PORT}`));

iniciarJobFaltas();
iniciarCierreAutomatico();
iniciarResumenSemanal();

process.on('unhandledRejection', (e) => console.error('❌ Promesa sin manejar:', e?.message || e));

// Render avisa con SIGTERM antes de reiniciar: se terminan las peticiones en curso
process.on('SIGTERM', () => {
  servidor.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 10000).unref();
});
