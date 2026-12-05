const test = require('node:test');
const assert = require('node:assert/strict');
Object.assign(process.env, { SUPABASE_URL: 'http://127.0.0.1:9', SUPABASE_KEY: 'x', SUPABASE_SERVICE_KEY: 'x' });

const { calcularResumen } = require('../services/asistenciaService');
const { clasificar, limiteDeTardanza } = require('../services/finalizacionService');
const { limpiar, secretoIgual, anonimizarRuta } = require('../middleware/seguridad');
const { rutaDesdeUrl, conAleatorio } = require('../services/almacenamiento');
const { esFecha, ultimoDiaDelMes } = require('../utils/fechas');
const { tipoDeImagen } = require('../utils/validacion');
const { porApellido, nombreCompleto } = require('../utils/texto');

const ana = { cedula: '1', grado: '10', carrera: 'Informática' };
const luis = { cedula: '2', grado: '10', carrera: 'informatica ' };
const otro = { cedula: '3', grado: '11', carrera: 'Informática' };
const mate = { id: 'm1', grado: '10', carrera: 'INFORMATICA' };
const reg = (cedula, fecha, estado = 'presente') => ({ cedula, materia_id: 'm1', fecha, estado });

test('las faltas solo cuentan días en que se pasó lista', () => {
  const r = calcularResumen({
    estudiantes: [ana, luis, otro], materias: [mate],
    registros: [reg('1', '2026-11-02'), reg('1', '2026-11-03'), reg('2', '2026-11-02')],
  });
  assert.equal(r.get('1').faltas, 0);
  assert.equal(r.get('2').faltas, 1);
  assert.equal(r.get('3').sesiones, 0); // de otro grado
});

test('una excusa no es falta y por sí sola no crea una clase', () => {
  const r = calcularResumen({
    estudiantes: [ana, luis], materias: [mate],
    registros: [reg('1', '2026-11-02'), reg('2', '2026-11-02', 'excusado'), reg('2', '2026-11-09', 'excusado')],
  });
  assert.deepEqual([r.get('2').faltas, r.get('2').excusas, r.get('1').sesiones], [0, 1, 1]);
  assert.equal(r.get('2').diasFaltados, 0);
});

test('en un colegio rural la clase incluye a todos', () => {
  const r = calcularResumen({ estudiantes: [otro], materias: [mate], registros: [reg('1', '2026-11-02')], rural: true });
  assert.equal(r.get('3').faltas, 1);
});

test('la tardanza depende de la hora real de la clase', () => {
  assert.equal(limiteDeTardanza(['07:05:00']), 450);          // sigue siendo 07:30
  assert.equal(limiteDeTardanza(['10:00:00', '10:05:00']), 615); // 10:15
});

test('clasifica puntuales, tarde, excusados y ausentes', () => {
  const g = clasificar(
    [{ cedula: 'a' }, { cedula: 'b' }, { cedula: 'c' }, { cedula: 'd' }],
    [{ cedula: 'a', hora: '10:00:00' }, { cedula: 'b', hora: '10:40:00' }, { cedula: 'c', hora: '00:00:00', estado: 'excusado' }],
  );
  assert.deepEqual([g.puntuales.length, g.tarde.length, g.excusados.length, g.ausentes.length], [1, 1, 1, 1]);
});

test('la limpieza no toca contraseñas ni fotos', () => {
  const foto = 'A'.repeat(2000);
  const r = limpiar({ nombre: ' <b>Ana</b> ', password: ' a<b>; DROP ', foto_base64: foto, lista: ['<x>'] });
  assert.deepEqual(r, { nombre: 'bAna/b', password: ' a<b>; DROP ', foto_base64: foto, lista: ['x'] });
});

test('utilidades de seguridad', () => {
  assert.ok(secretoIgual('abc', 'abc'));
  assert.ok(!secretoIgual('abc', 'abd'));
  assert.ok(!secretoIgual('', undefined));
  assert.equal(anonimizarRuta('/api/estudiantes/0801199912345?x=1'), '/api/estudiantes/:num');
  assert.equal(rutaDesdeUrl('excusas', 'https://x.co/storage/v1/object/public/excusas/a/b%20c.jpg'), 'a/b c.jpg');
  assert.equal(rutaDesdeUrl('excusas', 'https://otro.com/x.jpg'), null);
  assert.match(conAleatorio('r/a.pdf'), /^r\/a_[0-9a-f-]{36}\.pdf$/);
  assert.equal(tipoDeImagen(Buffer.from('<svg onload=alert(1)>')), null);
  assert.equal(tipoDeImagen(Buffer.from([0xff, 0xd8, 0xff, 0, 0, 0, 0, 0, 0, 0, 0, 0])).ext, 'jpg');
});

test('orden alfabético de alumnos', () => {
  const alumnos = [
    { cedula: '1', apellido: 'Zelaya', nombre: 'Ana' },
    { cedula: '2', apellido: '  díaz ', nombre: 'Leo' },
    { cedula: '3', apellido: 'Núñez', nombre: 'Eva' },
    { cedula: '4', apellido: 'Díaz', nombre: 'Ana' },
    { cedula: '5', apellido: 'Nuñez', nombre: 'Bea' },
    { cedula: '6', apellido: 'Álvarez', nombre: 'Luis' },
    { cedula: '7', apellido: null, nombre: 'Sin Apellido' },
    { cedula: '8', apellido: 'Nava', nombre: 'Juan' },
  ];
  assert.deepEqual(alumnos.sort(porApellido).map((a) => a.cedula), ['7', '6', '4', '2', '8', '5', '3', '1']);
  assert.equal(nombreCompleto({ apellido: ' Díaz  Paz ', nombre: 'Leo' }), 'Díaz Paz, Leo');
  assert.equal(nombreCompleto({ apellido: null, nombre: 'Leo' }), 'Leo');
});

test('fechas', () => {
  assert.ok(esFecha('2026-02-28'));
  assert.ok(!esFecha('2026-02-31'));
  assert.ok(!esFecha("2026-01-01' or 1=1"));
  assert.equal(ultimoDiaDelMes(2028, 2), '2028-02-29');
});
