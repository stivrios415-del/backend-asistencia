// Prueba la API completa contra una base de datos FALSA en memoria que imita PostgREST.
// Nunca se conecta a Supabase.
const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { randomUUID } = require('node:crypto');

const [COL_C, COORD, COL_A, COL_B, PROF_A, PROF_A2, ADMIN_A, PROF_B, PADRE, INDEP, INDEP_VENCIDO, MAT_A, MAT_A2, MAT_B, CLASE_1, CLASE_2] =
  Array.from({ length: 16 }, () => randomUUID());
const HOY = new Date().toLocaleDateString('en-CA', { timeZone: 'America/Tegucigalpa' });

const base = () => ({
  // COL_A y COL_C forman una red rural con un coordinador; COL_B no es de la red
  instituciones: [{ id: COL_A, es_rural: false, requiere_evidencia: false, nombre: 'A', red_id: 'R1' }, { id: COL_B, nombre: 'B' }, { id: COL_C, nombre: 'C', es_rural: true, red_id: 'R1' }],
  profesores: [
    { id: PROF_A, rol: 'profesor', institucion_id: COL_A, activo: true, email: 'a@x.hn', nombre: 'A' },
    { id: PROF_A2, rol: 'profesor', institucion_id: COL_A, activo: true, email: 'a2@x.hn', nombre: 'A2' },
    { id: ADMIN_A, rol: 'admin', institucion_id: COL_A, activo: true, email: 'ad@x.hn', nombre: 'Ad' },
    { id: PROF_B, rol: 'profesor', institucion_id: COL_B, activo: true, email: 'b@x.hn', nombre: 'B' }],
  usuarios: [{ id: PADRE, rol: 'padre', institucion_id: COL_A, activo: true }],
  padres: [{ id: 'p1', user_id: PADRE }],
  padre_estudiante: [{ padre_id: 'p1', estudiante_cedula: '080100001' }],
  red_coordinadores: [{ usuario_id: COORD, red_id: 'R1', activo: true }],
  profesores_independientes: [{ id: INDEP, activo: true, fecha_vencimiento: '2999-01-01' }, { id: INDEP_VENCIDO, activo: true, fecha_vencimiento: '2020-01-01' }],
  clases_independientes: [{ id: CLASE_1, profesor_id: INDEP, nombre: '1' }, { id: CLASE_2, profesor_id: 'otro', nombre: '2' }],
  materias_independientes: [{ id: 'mi1', clase_id: CLASE_1 }, { id: 'mi2', clase_id: CLASE_2 }],
  estudiantes_independientes: [{ cedula: '1', clase_id: CLASE_1 }, { cedula: '2', clase_id: CLASE_2 }],
  materias: [
    { id: MAT_A, nombre: 'Mate', grado: '10', carrera: 'Info', profesor_id: PROF_A, institucion_id: COL_A },
    { id: MAT_A2, nombre: 'Esp', grado: '10', carrera: 'Info', profesor_id: PROF_A2, institucion_id: COL_A },
    { id: MAT_B, nombre: 'B', grado: '10', carrera: 'Info', profesor_id: PROF_B, institucion_id: COL_B }],
  estudiantes: [
    { cedula: '080100001', nombre: 'Ana', apellido: 'P', grado: '10', carrera: 'Info', institucion_id: COL_A, archivado: false },
    { cedula: '080100002', nombre: 'Leo', apellido: 'P', grado: '10', carrera: 'Info', institucion_id: COL_A, archivado: false },
    { cedula: '080100009', nombre: 'Zoe', apellido: 'B', grado: '10', carrera: 'Info', institucion_id: COL_B, archivado: false }],
  asistencia: [{ id: 'as1', cedula: '080100001', materia_id: MAT_A2, fecha: HOY, hora: '07:00:00', institucion_id: COL_A, estado: 'presente' }],
  excusas_medicas: [
    { id: 'ex1', estudiante_cedula: '080100001', fecha_ausencia: HOY, estado: 'pendiente', created_at: '1', foto_url: null },
    { id: 'exB', estudiante_cedula: '080100009', fecha_ausencia: HOY, estado: 'pendiente', created_at: '2', foto_url: null }],
  clases_finalizadas: [], evidencias_clase: [], notificaciones_padres: [], alertas_padres: [],
});
let bd = base();

// ── Imitación mínima de PostgREST + Auth ──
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
    if (u.pathname === '/auth/v1/admin/users' && req.method === 'POST') {
      const { email } = JSON.parse(cuerpo);
      if (bd.profesores.some((p) => p.email === email)) return dar(422, { msg: 'A user with this email address has already been registered', code: 'email_exists' });
      return dar(200, { id: randomUUID(), email, aud: 'authenticated' });
    }
    if (u.pathname.startsWith('/auth/v1/admin/users/')) return dar(200, {});
    if (u.pathname === '/auth/v1/user') {
      const id = (req.headers.authorization || '').split('.')[1];
      return dar(200, { id, email: 'x@x.hn', aud: 'authenticated' });
    }
    if (u.pathname.startsWith('/storage/v1/object/logos/') && req.method === 'POST') return dar(200, { Key: u.pathname });
    if (u.pathname.startsWith('/storage/v1/object/sign/')) return dar(200, { signedURL: '/object/sign/reportes/x?token=t' });
    if (u.pathname.startsWith('/storage/')) return dar(200, { Id: '1', Key: u.pathname });
    const tabla = u.pathname.replace('/rest/v1/', '');
    bd[tabla] ||= [];
    const pasa = (f) => [...u.searchParams].every(([k, v]) => {
      if (['select', 'order', 'limit', 'offset', 'columns', 'on_conflict'].includes(k)) return true;
      const i = v.indexOf('.');
      return filtros[v.slice(0, i)](f[k], v.slice(i + 1));
    });
    if (req.method === 'POST') {
      const filas = [].concat(JSON.parse(cuerpo)).map((f) => ({ id: randomUUID(), ...f }));
      if (tabla === 'asistencia' && filas.some((f) => bd.asistencia.some((a) => a.cedula === f.cedula && a.materia_id === f.materia_id && a.fecha === f.fecha))) {
        return dar(409, { code: '23505', message: 'duplicado' });
      }
      bd[tabla].push(...filas);
      return dar(201, (req.headers.accept || '').includes('vnd.pgrst.object') ? filas[0] : filas);
    }
    let sel = bd[tabla].filter(pasa);
    if (req.method === 'DELETE') bd[tabla] = bd[tabla].filter((f) => !sel.includes(f));
    if (req.method === 'PATCH') sel.forEach((f) => Object.assign(f, JSON.parse(cuerpo)));
    const total = sel.length;
    const desde = Number(u.searchParams.get('offset') || 0);
    const lim = u.searchParams.get('limit');
    sel = sel.slice(desde, lim ? desde + Number(lim) : undefined);
    if ((req.headers.accept || '').includes('vnd.pgrst.object')) {
      return sel.length === 1 ? dar(200, sel[0]) : dar(406, { code: 'PGRST116', message: 'no rows', details: '0 rows' });
    }
    return dar(200, sel, { 'content-range': `0-${Math.max(0, sel.length - 1)}/${total}` });
  });
});

let url, servidor;
test.before(async () => {
  await new Promise((r) => falsa.listen(0, '127.0.0.1', r));
  Object.assign(process.env, {
    SUPABASE_URL: `http://127.0.0.1:${falsa.address().port}`, SUPABASE_KEY: 'anon', SUPABASE_SERVICE_KEY: 'svc',
    MASTER_ADMIN_CODE: 'SECRETO', NODE_ENV: 'production', BREVO_API_KEY: '',
  });
  const { crearApp } = require('../app');
  await new Promise((r) => { servidor = crearApp().listen(0, '127.0.0.1', r); });
  url = `http://127.0.0.1:${servidor.address().port}/api`;
});
test.after(() => { servidor.close(); falsa.close(); servidor.closeAllConnections(); falsa.closeAllConnections(); });
test.beforeEach(() => { bd = base(); });

async function pedir(quien, metodo, ruta, body, headers = {}) {
  const r = await fetch(url + ruta, {
    method: metodo,
    headers: { 'content-type': 'application/json', ...(quien ? { authorization: `Bearer aaaaaaaaaa.${quien}.zzzzzzzzzz` } : {}), ...headers },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { s: r.status, d: await r.json().catch(() => null), h: r.headers };
}

test('sin sesión no se entra', async () => {
  for (const r of ['/asistencia/hoy', '/excusas', '/padres/hijos', '/materias', '/admin/profesores', '/reportes-pdf/rango']) {
    assert.equal((await pedir(null, 'GET', r)).s, 401, r);
  }
});

test('un padre solo ve a sus hijos', async () => {
  for (const r of ['asistencia', 'estadisticas', 'alertas', 'reporte', 'horarios']) {
    assert.equal((await pedir(PADRE, 'GET', `/padres/${r}/080100002`)).s, 403, r);
  }
  const ok = await pedir(PADRE, 'GET', '/padres/asistencia/080100001');
  assert.equal(ok.s, 200);
  assert.equal(ok.d.resumen.faltas, 0);
});

test('un padre no descarga reportes del colegio', async () => {
  assert.equal((await pedir(PADRE, 'GET', `/reportes-pdf/diario?fecha=${HOY}`)).s, 403);
});

test('un padre no marca alertas ajenas', async () => {
  bd.notificaciones_padres = [{ id: 'n1', padre_id: 'OTRO', leida: false }];
  await pedir(PADRE, 'PUT', '/padres/notificaciones/n1/leer');
  assert.equal(bd.notificaciones_padres[0].leida, false);
});

test('las excusas no cruzan colegios', async () => {
  const r = await pedir(PROF_A, 'GET', '/excusas');
  assert.deepEqual(r.d.map((e) => e.id), ['ex1']);
  assert.equal((await pedir(PROF_A, 'PUT', '/excusas/exB/estado', { estado: 'aprobada' })).s, 404);
});

test('aprobar una excusa solo afecta las clases del profesor', async () => {
  assert.equal((await pedir(PROF_A, 'PUT', '/excusas/ex1/estado', { estado: 'aprobada' })).s, 200);
  assert.deepEqual(bd.asistencia.filter((a) => a.estado === 'excusado').map((a) => a.materia_id), [MAT_A]);
});

test('limpiar la lista no borra la de otros profesores', async () => {
  assert.equal((await pedir(PROF_A, 'DELETE', '/asistencia/hoy')).s, 200);
  assert.equal(bd.asistencia.length, 1);
});

test('no se registra en clases ajenas ni de otro colegio', async () => {
  for (const materiaId of [MAT_A2, MAT_B]) {
    assert.equal((await pedir(PROF_A, 'POST', '/asistencia', { cedula: '080100001', materiaId })).s, 403);
    assert.equal((await pedir(PROF_A, 'POST', '/asistencia/finalizar-clase', { materiaId })).s, 403);
  }
  assert.equal((await pedir(PROF_A, 'POST', '/asistencia', { cedula: '080100009', materiaId: MAT_A })).s, 404);
  assert.equal((await pedir(PROF_A, 'POST', '/asistencia', { cedula: '080100001', materiaId: MAT_A })).s, 200);
});

test('la lista rápida guarda en lote e ignora alumnos ajenos', async () => {
  const cuerpo = { materiaId: MAT_A, presentes: ['080100001', '080100002', '080100009'] };
  const r = await pedir(PROF_A, 'POST', '/asistencia/lista', cuerpo);
  assert.deepEqual([r.s, r.d.guardados, r.d.rechazados], [200, 2, 1]);
  const otra = await pedir(PROF_A, 'POST', '/asistencia/lista', cuerpo);
  assert.deepEqual([otra.d.guardados, otra.d.yaEstaban], [0, 2]);
});

test('la sincronización valida cada registro', async () => {
  const b = { cedula: '080100001', materiaId: MAT_A, fecha: HOY, hora: '08:00:00' };
  const r = await pedir(PROF_A, 'POST', '/asistencia/sync-batch', { registros: [
    { id: 'ok', ...b }, { id: 'dup', ...b }, { id: 'viejo', ...b, fecha: '2020-01-01' },
    { id: 'ajena', ...b, materiaId: MAT_B }, { id: 'otro', ...b, cedula: '080100009' }] });
  assert.deepEqual([r.d.exitosos, r.d.duplicados, r.d.fallidos.map((f) => f.id)], [['ok'], ['dup'], ['viejo', 'ajena', 'otro']]);
});

test('pendientes, finalizar y estadísticas', async () => {
  let p = await pedir(PROF_A, 'GET', '/asistencia/pendientes');
  assert.deepEqual([p.s, p.d.sinLista.length, p.d.excusasPendientes], [200, 1, 1]);
  await pedir(PROF_A, 'POST', '/asistencia/lista', { materiaId: MAT_A, presentes: ['080100001'] });
  const e = await pedir(PROF_A, 'GET', '/asistencia/estadisticas');
  assert.deepEqual([e.s, e.d.totalDias, e.d.masFaltas[0].cedula, e.d.masFaltas[0].faltas], [200, 1, '080100002', 1]);
  const f = await pedir(PROF_A, 'POST', '/asistencia/finalizar-clase', { materiaId: MAT_A });
  assert.deepEqual([f.s, f.d.presentes, f.d.ausentes], [200, 1, 1]);
  p = await pedir(PROF_A, 'GET', '/asistencia/panel');
  assert.equal(p.s, 200);
});

test('Excel y PDF se generan con enlace temporal', async () => {
  const materias = { ...bd.materias[1], profesores: { nombre: 'A2' } };
  Object.assign(bd.asistencia[0], { estudiantes: bd.estudiantes[0], materias });
  for (const r of [`/asistencia/reporte-completo-excel?fecha=${HOY}`, `/asistencia/exportar-excel?fechaInicio=${HOY}&fechaFin=${HOY}`,
    '/asistencia/estadisticas/excel', `/reportes-pdf/diario?fecha=${HOY}`, `/reportes-pdf/rango?fechaInicio=${HOY}&fechaFin=${HOY}`]) {
    const x = await pedir(ADMIN_A, 'GET', r);
    assert.equal(x.s, 200, r);
    assert.match(x.d.url, /object\/sign\/reportes/, r);
  }
  assert.equal((await pedir(ADMIN_A, 'GET', '/reportes-pdf/diario?fecha=ayer')).s, 400);
});

test('un profesor no consulta datos de otro con su correo', async () => {
  const r = await pedir(PROF_A, 'GET', '/asistencia/reportes?profesorEmail=a2@x.hn');
  assert.deepEqual([r.s, r.d], [200, []]);
  assert.equal((await pedir(ADMIN_A, 'GET', '/asistencia/reportes?profesorEmail=a2@x.hn')).d.length, 1);
});

test('no se puede cambiar el colegio de una clase', async () => {
  await pedir(PROF_A, 'PUT', `/materias/${MAT_A}`, { nombre: 'Nueva', institucion_id: COL_B, profesor_id: PROF_B });
  const m = bd.materias.find((x) => x.id === MAT_A);
  assert.deepEqual([m.nombre, m.institucion_id, m.profesor_id], ['Nueva', COL_A, PROF_A]);
});

test('al desactivar un profesor su sesión deja de servir', async () => {
  assert.equal((await pedir(PROF_A2, 'GET', '/materias')).s, 200);
  assert.equal((await pedir(ADMIN_A, 'PUT', `/admin/profesores/${PROF_A2}/toggle`, { activo: false })).s, 200);
  assert.equal((await pedir(PROF_A2, 'GET', '/materias')).s, 403);
  assert.equal((await pedir(ADMIN_A, 'PUT', `/admin/profesores/${PROF_B}/toggle`, { activo: false })).s, 404);
});

test('coordinador rural: registra profesores en cualquier colegio de su red', async () => {
  const comoCoord = (metodo, ruta, body) => pedir(COORD, metodo, ruta, body, { 'x-institucion-id': COL_A });
  const nuevo = { email: 'rural@x.hn', nombre: 'Rural', password: 'clave1234' };

  const r = await comoCoord('POST', '/admin/profesores', { ...nuevo, institucion_id: COL_C });
  assert.equal(r.s, 200);
  assert.equal(bd.profesores.find((p) => p.email === 'rural@x.hn').institucion_id, COL_C);
  // Sin elegir, queda en el colegio en el que entró
  await comoCoord('POST', '/admin/profesores', { ...nuevo, email: 'r2@x.hn' });
  assert.equal(bd.profesores.find((p) => p.email === 'r2@x.hn').institucion_id, COL_A);
  // Nunca en un colegio fuera de su red, ni con correo repetido
  assert.equal((await comoCoord('POST', '/admin/profesores', { ...nuevo, email: 'r3@x.hn', institucion_id: COL_B })).s, 403);
  assert.equal((await comoCoord('POST', '/admin/profesores', nuevo)).d.error, 'Ya existe una cuenta con ese correo');

  // Lista de toda la red, con el nombre del colegio; nada de COL_B
  const lista = (await comoCoord('GET', '/admin/profesores?red=1')).d;
  assert.ok(lista.some((p) => p.email === 'rural@x.hn' && p.institucion_nombre === 'C'));
  assert.ok(lista.every((p) => p.institucion_id !== COL_B));
  // Sin ?red=1, solo el colegio activo
  assert.ok((await comoCoord('GET', '/admin/profesores')).d.every((p) => p.institucion_id === COL_A));

  // Activa o desactiva en cualquier colegio de su red, pero no fuera
  const rural = bd.profesores.find((p) => p.email === 'rural@x.hn');
  assert.equal((await comoCoord('PUT', `/admin/profesores/${rural.id}/toggle`, { activo: false })).s, 200);
  assert.equal((await comoCoord('PUT', `/admin/profesores/${PROF_B}/toggle`, { activo: false })).s, 404);
});

test('coordinador: agrega colegios (máximo 5) y sube el logo', async () => {
  const coord = (metodo, ruta, body) => pedir(COORD, metodo, ruta, body);
  // Ya tiene 2 (A y C)
  const r = await coord('POST', '/red/colegios', { nombre: 'Escuela Rural El Pino', requiere_evidencia: false, red_id: 'OTRA', codigo: 'HACK' });
  assert.equal(r.s, 201, JSON.stringify(r.d));
  const nuevo = bd.instituciones.find((i) => i.id === r.d.id);
  assert.deepEqual([nuevo.red_id, nuevo.es_rural, nuevo.requiere_evidencia, nuevo.activa], ['R1', true, false, true]);
  assert.match(nuevo.codigo, /^ESCUEL[A-Z0-9]{3}$/);
  assert.equal((await coord('POST', '/red/colegios', { nombre: 'X' })).s, 400); // nombre muy corto
  await coord('POST', '/red/colegios', { nombre: 'Cuarto' });
  await coord('POST', '/red/colegios', { nombre: 'Quinto' });
  const sexto = await coord('POST', '/red/colegios', { nombre: 'Sexto' });
  assert.deepEqual([sexto.s, sexto.d.error], [400, 'Tu red ya tiene el máximo de 5 colegios']);

  // Logo: solo imágenes reales y solo de su red
  const subir = async (colegio, contenido, tipo = 'image/png') => {
    const fd = new FormData();
    fd.append('logo', new Blob([contenido], { type: tipo }), 'logo.png');
    const x = await fetch(`${url}/red/colegios/${colegio}/logo`, { method: 'POST', body: fd, headers: { authorization: `Bearer aaaaaaaaaa.${COORD}.zzzzzzzzzz` } });
    return { s: x.status, d: await x.json() };
  };
  const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(40)]);
  const ok = await subir(r.d.id, png);
  assert.equal(ok.s, 200);
  assert.match(nuevo.logo_url, /\/logos\//);
  assert.equal((await subir(r.d.id, Buffer.from('<svg onload=alert(1)>'), 'image/svg+xml')).s, 400);
  assert.equal((await subir(COL_B, png)).s, 404);

  // Editar: nombre sí; colegio de otra red no
  assert.equal((await coord('PUT', `/red/colegios/${r.d.id}`, { nombre: 'Escuela El Pino' })).s, 200);
  assert.equal(nuevo.nombre, 'Escuela El Pino');
  assert.equal((await coord('PUT', `/red/colegios/${COL_B}`, { nombre: 'Robado' })).s, 404);
  // Un admin normal no puede crear colegios
  assert.equal((await pedir(ADMIN_A, 'POST', '/red/colegios', { nombre: 'Nuevo colegio' })).s, 403);
});

test('coordinador: eliminar un colegio exige el nombre exacto y no borra datos', async () => {
  const coord = (metodo, ruta, body, h) => pedir(COORD, metodo, ruta, body, h);
  bd.instituciones.find((i) => i.id === COL_A).nombre = 'Centro  Básico Las Flores';
  const asistenciaAntes = bd.asistencia.length;

  assert.equal((await coord('DELETE', `/red/colegios/${COL_A}`, {})).s, 400);
  assert.equal((await coord('DELETE', `/red/colegios/${COL_A}`, { confirmacion: 'Centro Basico Las Flores' })).s, 400); // sin tilde no
  assert.equal((await coord('DELETE', `/red/colegios/${COL_B}`, { confirmacion: 'B' })).s, 404); // otra red

  assert.equal((await pedir(PROF_A, 'GET', '/materias')).s, 200);
  const r = await coord('DELETE', `/red/colegios/${COL_A}`, { confirmacion: '  centro básico las flores ' });
  assert.deepEqual([r.s, r.d.profesoresDesactivados], [200, 3]);
  const col = bd.instituciones.find((i) => i.id === COL_A);
  assert.deepEqual([col.activa, col.red_id], [false, null]);
  assert.equal(bd.asistencia.length, asistenciaAntes); // nada se borró
  assert.equal((await pedir(PROF_A, 'GET', '/materias')).s, 403); // sesión cortada
  // Ya no aparece ni se puede administrar desde la red
  assert.equal((await coord('GET', '/admin/profesores', null, { 'x-institucion-id': COL_A })).s, 403);
  assert.equal((await pedir(ADMIN_A, 'DELETE', `/red/colegios/${COL_C}`, { confirmacion: 'C' })).s, 403); // un admin no puede
});

test('un admin normal no registra profesores en otro colegio', async () => {
  const nuevo = { email: 'x9@x.hn', nombre: 'X', password: 'clave1234' };
  assert.equal((await pedir(ADMIN_A, 'POST', '/admin/profesores', { ...nuevo, institucion_id: COL_C })).s, 403);
  assert.equal((await pedir(ADMIN_A, 'POST', '/admin/profesores', nuevo)).s, 200);
  assert.equal(bd.profesores.find((p) => p.email === 'x9@x.hn').institucion_id, COL_A);
  assert.ok((await pedir(ADMIN_A, 'GET', '/admin/profesores?red=1')).d.every((p) => p.institucion_id === COL_A));
});

test('profesor independiente: solo lo suyo y con suscripción', async () => {
  const P = '/profesor-independiente';
  assert.equal((await pedir(INDEP, 'DELETE', `${P}/materias/mi2`)).s, 403);
  assert.equal((await pedir(INDEP, 'GET', `${P}/materias/mi2/reporte`)).s, 403);
  assert.equal((await pedir(INDEP, 'GET', `${P}/clases/${CLASE_2}/reporte-completo`)).s, 403);
  await pedir(INDEP, 'DELETE', `${P}/estudiantes/2`);
  assert.equal(bd.estudiantes_independientes.length, 2);
  assert.equal((await pedir(INDEP, 'GET', `${P}/clases`)).s, 200);
  assert.equal((await pedir(INDEP_VENCIDO, 'GET', `${P}/clases`)).s, 402);
  assert.equal((await pedir(INDEP_VENCIDO, 'GET', `${P}/mi-estado`)).s, 200);
});

test('textos normales ya no se bloquean como "inyección SQL"', async () => {
  const r = await pedir(PROF_A, 'POST', '/materias', { nombre: 'Select; drop -- taller', grado: '10' });
  assert.equal(r.s, 200);
});

test('código maestro: se bloquea tras varios fallos', async () => {
  assert.equal((await pedir(null, 'POST', '/master-admin/verificar', { codigo: 'SECRETO' })).s, 200);
  let ultimo;
  for (let i = 0; i < 10; i++) ultimo = await pedir(null, 'POST', '/master-admin/verificar', { codigo: `X${i}` });
  assert.equal(ultimo.s, 429);
});

test('recorrer cédulas en la ruta pública se frena', async () => {
  let frenado = false;
  for (let i = 0; i < 70 && !frenado; i++) frenado = (await pedir(null, 'GET', `/estudiantes/publico/0801${10000 + i}`)).s === 429;
  assert.ok(frenado);
});

test('CORS, página de contraseña y errores', async () => {
  assert.equal((await pedir(null, 'GET', '/health', null, { origin: 'https://kairos-six-omega.vercel.app.malo.com' })).s, 403);
  const pagina = await fetch(url.replace('/api', '/'));
  assert.match(pagina.headers.get('content-security-policy'), /script-src 'self'; .*connect-src http/);
  const malo = await fetch(`${url}/materias`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{mal' });
  assert.equal(malo.status, 400);
});
