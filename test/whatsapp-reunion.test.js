// WhatsApp (contra un Meta simulado) y reporte de reunión de padres. Nunca usa servicios reales.
const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { randomUUID } = require('node:crypto');

const [COL, ADMIN, PROF, PROF2, PADRE, MAT, MAT2] = Array.from({ length: 7 }, () => randomUUID());
const HOY = new Date().toLocaleDateString('en-CA', { timeZone: 'America/Tegucigalpa' });
let bd, mensajes;
const base = () => ({
  instituciones: [{ id: COL, nombre: 'Colegio', es_rural: false }],
  profesores: [
    { id: ADMIN, rol: 'admin', institucion_id: COL, activo: true },
    { id: PROF, rol: 'profesor', institucion_id: COL, activo: true },
    { id: PROF2, rol: 'profesor', institucion_id: COL, activo: true }],
  usuarios: [{ id: PADRE, rol: 'padre', activo: true, nombre: 'Rosa', apellido: 'P', email: null, telefono: '99998888', whatsapp_autorizado: true }],
  padres: [{ id: 'p1', user_id: PADRE }],
  padre_estudiante: [{ padre_id: 'p1', estudiante_cedula: '080100002' }],
  red_coordinadores: [],
  materias: [
    { id: MAT, nombre: 'Mate', grado: '10', seccion: 'A', carrera: 'Info', profesor_id: PROF, institucion_id: COL },
    { id: MAT2, nombre: 'Esp', grado: '10', seccion: 'A', carrera: 'Info', profesor_id: PROF2, institucion_id: COL }],
  estudiantes: [
    { cedula: '080100001', nombre: 'Ana', apellido: 'Paz', grado: '10', seccion: 'A', carrera: 'Info', institucion_id: COL, archivado: false },
    { cedula: '080100002', nombre: 'Leo', apellido: 'Díaz', grado: '10', seccion: 'A', carrera: 'Info', institucion_id: COL, archivado: false }],
  asistencia: [
    { id: 'a1', cedula: '080100001', materia_id: MAT, fecha: HOY, hora: '07:00:00', institucion_id: COL, estado: 'presente' },
    { id: 'a2', cedula: '080100001', materia_id: MAT2, fecha: HOY, hora: '09:40:00', institucion_id: COL, estado: 'presente' },
    { id: 'a3', cedula: '080100002', materia_id: MAT2, fecha: HOY, hora: '09:00:00', institucion_id: COL, estado: 'presente' }],
  excusas_medicas: [], notificaciones_padres: [], clases_finalizadas: [], evidencias_clase: [],
});

const filtros = {
  eq: (v, x) => String(v) === x, neq: (v, x) => String(v) !== x, gte: (v, x) => v >= x, lte: (v, x) => v <= x,
  in: (v, x) => x.slice(1, -1).split(',').map((s) => s.replace(/^"|"$/g, '')).includes(String(v)),
};
const falsa = http.createServer((req, res) => {
  let cuerpo = '';
  req.on('data', (c) => { cuerpo += c; });
  req.on('end', () => {
    const u = new URL(req.url, 'http://x');
    const dar = (s, d, h = {}) => { res.writeHead(s, { 'content-type': 'application/json', ...h }); res.end(req.method === 'HEAD' ? '' : JSON.stringify(d)); };
    if (u.pathname.endsWith('/messages')) { mensajes.push({ ruta: u.pathname, auth: req.headers.authorization, ...JSON.parse(cuerpo) }); return dar(200, { messages: [{ id: 'w1' }] }); }
    if (u.pathname === '/auth/v1/user') return dar(200, { id: (req.headers.authorization || '').split('.')[1], email: 'x@x.hn' });
    if (u.pathname.startsWith('/storage/v1/object/sign/')) return dar(200, { signedURL: '/object/sign/reportes/x?token=t' });
    if (u.pathname.startsWith('/storage/')) return dar(200, { Key: 'k' });
    const tabla = u.pathname.replace('/rest/v1/', '');
    bd[tabla] ||= [];
    const pasa = (f) => [...u.searchParams].every(([k, v]) => {
      if (['select', 'order', 'limit', 'offset', 'columns'].includes(k)) return true;
      const i = v.indexOf('.');
      return filtros[v.slice(0, i)](f[k], v.slice(i + 1));
    });
    if (req.method === 'POST') {
      const filas = [].concat(JSON.parse(cuerpo)).map((f) => ({ id: randomUUID(), created_at: new Date().toISOString(), ...f }));
      bd[tabla].push(...filas);
      return dar(201, filas);
    }
    let sel = bd[tabla].filter(pasa);
    if (req.method === 'PATCH') sel.forEach((f) => Object.assign(f, JSON.parse(cuerpo)));
    const total = sel.length;
    const desde = Number(u.searchParams.get('offset') || 0);
    const lim = u.searchParams.get('limit');
    sel = sel.slice(desde, lim ? desde + Number(lim) : undefined);
    if ((req.headers.accept || '').includes('vnd.pgrst.object')) {
      return sel.length === 1 ? dar(200, sel[0]) : dar(406, { code: 'PGRST116', message: 'no rows' });
    }
    return dar(200, sel, { 'content-range': `0-${Math.max(0, sel.length - 1)}/${total}` });
  });
});

let url, servidor;
test.before(async () => {
  await new Promise((r) => falsa.listen(0, '127.0.0.1', r));
  const local = `http://127.0.0.1:${falsa.address().port}`;
  Object.assign(process.env, {
    SUPABASE_URL: local, SUPABASE_KEY: 'a', SUPABASE_SERVICE_KEY: 's', NODE_ENV: 'production', BREVO_API_KEY: '',
    WHATSAPP_TOKEN: 'tok', WHATSAPP_PHONE_ID: '123', WHATSAPP_API_URL: local, FALTAS_DRY_RUN: '',
  });
  const { crearApp } = require('../app');
  await new Promise((r) => { servidor = crearApp().listen(0, '127.0.0.1', r); });
  url = `http://127.0.0.1:${servidor.address().port}/api`;
});
test.after(() => { servidor.close(); falsa.close(); servidor.closeAllConnections(); falsa.closeAllConnections(); });
test.beforeEach(() => { bd = base(); mensajes = []; });

async function pedir(quien, metodo, ruta, body) {
  const r = await fetch(url + ruta, {
    method: metodo,
    headers: { 'content-type': 'application/json', authorization: `Bearer aaaaaaaaaa.${quien}.zzzzzzzzzz` },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { s: r.status, d: await r.json().catch(() => null) };
}

test('normaliza números de Honduras y extranjeros', () => {
  const { normalizarTelefono } = require('../services/whatsappService');
  assert.equal(normalizarTelefono('9999-8888'), '50499998888');
  assert.equal(normalizarTelefono('+504 3333 4444'), '50433334444');
  assert.equal(normalizarTelefono('+1 (305) 555-1234'), '13055551234');
  assert.equal(normalizarTelefono('12345678'), null);
  assert.equal(normalizarTelefono('3055551234'), null); // extranjero sin +
});

test('el aviso diario de faltas llega por WhatsApp, con tope diario', async () => {
  const { ejecutarNotificacionFaltas } = require('../jobs/notificarFaltasDiarias');
  bd.asistencia = bd.asistencia.filter((a) => a.id !== 'a3'); // Leo falta todo el día
  for (let i = 0; i < 3; i++) await ejecutarNotificacionFaltas();
  assert.equal(mensajes.length, 2); // tope por defecto: 2 al día
  const m = mensajes[0];
  assert.equal(m.to, '50499998888');
  assert.equal(m.auth, 'Bearer tok');
  assert.equal(m.template.name, 'aviso_asistencia');
  assert.deepEqual(m.template.components[0].parameters.map((p) => p.text.slice(0, 8)), ['Leo Díaz', 'Leo Díaz']);
  assert.equal(bd.notificaciones_padres.filter((n) => n.enviado_whatsapp).length, 2);
});

test('sin autorización del padre no se envía WhatsApp', async () => {
  bd.usuarios[0].whatsapp_autorizado = false;
  bd.asistencia = bd.asistencia.filter((a) => a.id !== 'a3');
  await require('../jobs/notificarFaltasDiarias').ejecutarNotificacionFaltas();
  assert.equal(mensajes.length, 0);
  assert.equal(bd.notificaciones_padres.length, 1); // el aviso por push/correo sigue registrándose
});

test('el padre activa y desactiva WhatsApp', async () => {
  assert.equal((await pedir(PADRE, 'PUT', '/padres/whatsapp', { autorizado: true, telefono: '123' })).s, 400);
  const r = await pedir(PADRE, 'PUT', '/padres/whatsapp', { autorizado: true, telefono: '3333-4444' });
  assert.deepEqual([r.s, bd.usuarios[0].telefono], [200, '50433334444']);
  await pedir(PADRE, 'PUT', '/padres/whatsapp', { autorizado: false });
  const g = await pedir(PADRE, 'GET', '/padres/whatsapp');
  assert.deepEqual(g.d, { disponible: true, telefono: '50433334444', autorizado: false });
  assert.equal((await pedir(PROF, 'GET', '/padres/whatsapp')).s, 403);
});

test('reporte de reunión: permisos y PDF', async () => {
  assert.equal((await pedir(PROF, 'GET', `/reportes-pdf/reunion?materiaId=${MAT2}`)).s, 403);
  assert.equal((await pedir(PROF, 'GET', '/reportes-pdf/reunion?grado=10')).s, 400);
  assert.equal((await pedir(PADRE, 'GET', `/reportes-pdf/reunion?materiaId=${MAT}`)).s, 403);
  for (const [quien, q] of [[PROF, `materiaId=${MAT}`], [ADMIN, `materiaId=${MAT2}`], [ADMIN, 'grado=10&seccion=A']]) {
    const r = await pedir(quien, 'GET', `/reportes-pdf/reunion?${q}&fechaInicio=2026-01-01`);
    assert.deepEqual([r.s, r.d.alumnos], [200, 2], q);
    assert.match(r.d.url, /object\/sign\/reportes/);
  }
});

test('detalle por alumno: faltas, tardanzas y vista del profesor', () => {
  const { detallar } = require('../controllers/reunionPadresController');
  const { calcularResumen } = require('../services/asistenciaService');
  const d = base();
  const porAlumno = calcularResumen({ estudiantes: d.estudiantes, materias: d.materias, registros: d.asistencia });
  const [ana, leo] = detallar({ alumnos: d.estudiantes, materias: d.materias, registros: d.asistencia, porAlumno, excusas: [], rural: false });
  assert.deepEqual([ana.tardanzas, ana.faltas, ana.pctAsistencia], [1, 0, 100]); // 09:40 > 09:15
  assert.deepEqual([leo.faltas, leo.ausencias[0].clase, leo.pctAsistencia], [1, 'Mate', 50]);
});
