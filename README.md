# Backend de Kairos Assist

API en Express 5 + Supabase. La usan la app móvil y la web.

```bash
npm install
cp .env.example .env   # y completa los valores
npm run dev            # servidor con recarga
npm test               # pruebas (no tocan la base de datos real)
```

## Estructura

| Carpeta | Qué contiene |
|---|---|
| `server.js` | Arranque: variables, puerto y jobs |
| `app.js` | Middlewares y lista de rutas, en orden |
| `routes/` | URL → middlewares → controlador |
| `controllers/` | Una función por endpoint. `asistencia/` está dividido por tema |
| `services/` | Lógica compartida |
| `middleware/` | Sesión, límites, cabeceras y errores |
| `jobs/` | Tareas programadas |
| `utils/` | Funciones puras: fechas, texto, validación |
| `sql/` | Cambios que se ejecutan a mano en Supabase |

## Reglas

1. **Permisos.** El backend usa `service_role`, que se salta RLS. Todo acceso a una clase, alumno o hijo pasa por `services/accesoService.js`.
2. **Colegio obligatorio.** Nunca `if (institucion_id)` para filtrar: sin colegio no hay datos.
3. **Fechas.** Usa `utils/fechas.js`. `toISOString()` da la fecha UTC: después de las 6 PM ya es mañana.
4. **Errores.** Lanza `new ErrorHttp(400, 'mensaje')`; no hace falta `try/catch`. Los 5xx se ocultan en producción.
5. **Archivos con datos de menores.** `services/almacenamiento.js`, siempre con enlaces temporales.
6. **Faltas.** Solo cuentan las clases donde se pasó lista (`calcularResumen`).

## Roles

| Rol | Alcance |
|---|---|
| `profesor` | Sus clases y sus alumnos |
| `admin` | Su colegio |
| `coordinador` | Admin del colegio de su red enviado en `X-Institucion-Id` |
| `padre` | Los alumnos vinculados |
| independiente | Sus clases, con suscripción vigente |
| master admin | Código secreto `x-master-admin-code` |

## Automatizaciones

| Tarea | Cuándo | Variable |
|---|---|---|
| Aviso de faltas a padres | L-V 3:00 PM | siempre activa |
| Cerrar clases olvidadas | L-V 6:00 PM | `AUTO_FINALIZAR_CLASES=1` |
| Resumen semanal al profesor | Viernes 4:30 PM | `RESUMEN_SEMANAL_PROFESORES=1` |

El plan gratuito de Render duerme el servicio: si está dormido a esa hora, la tarea no corre.

## Avisos por WhatsApp

1. Ejecuta `sql/02_whatsapp.sql` en Supabase.
2. En Meta Business: crea una app de WhatsApp, verifica el número y crea un token permanente.
3. Crea la plantilla `aviso_asistencia` (categoría **Utilidad**, idioma Español) con este texto:
   `Kairos Assist: aviso sobre {{1}}. {{2}}`
4. Cuando Meta la apruebe, pon `WHATSAPP_TOKEN` y `WHATSAPP_PHONE_ID` en Render.
5. Prueba: `node scripts/probarWhatsapp.js 99998888`.

Solo reciben mensajes los padres que activan WhatsApp en la app. Por defecto se envía únicamente
el aviso diario de faltas (`WHATSAPP_EVENTOS`), con un máximo de 2 mensajes por padre al día.

## Recuperar un colegio eliminado

Eliminar un colegio (coordinador de red) no borra datos: lo saca de la red, lo desactiva y
desactiva a sus profesores. Para recuperarlo, en Supabase → SQL Editor:

```sql
-- 1. Busca el colegio y el id de la red
select id, nombre, codigo from instituciones where activa = false and red_id is null;
select id, nombre from redes;
-- 2. Devuélvelo a su red y reactívalo
update instituciones set activa = true, red_id = '<id de la red>' where codigo = '<CÓDIGO>';
-- 3. Reactiva a sus profesores
update profesores set activo = true where institucion_id = (select id from instituciones where codigo = '<CÓDIGO>');
```

## Reporte para la reunión de padres

`GET /api/reportes-pdf/reunion?materiaId=…&fechaInicio=…&fechaFin=…`. El admin también puede usar `?grado=10&seccion=A`.
PDF con el resumen de la clase y una hoja por alumno. El admin ve todas las clases; el profesor, las suyas.

## Endpoints para automatizar al profesor

- `POST /api/asistencia/lista` `{ materiaId, presentes: [cedula] }`: marca a varios a la vez.
- `GET /api/asistencia/pendientes`: clases sin lista, sin finalizar, sin evidencia y excusas por revisar.
- `POST /api/asistencia/sync-batch` `{ registros }`: registros hechos sin internet (hasta 7 días).
