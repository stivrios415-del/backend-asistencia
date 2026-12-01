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

## Endpoints para automatizar al profesor

- `POST /api/asistencia/lista` `{ materiaId, presentes: [cedula] }`: marca a varios a la vez.
- `GET /api/asistencia/pendientes`: clases sin lista, sin finalizar, sin evidencia y excusas por revisar.
- `POST /api/asistencia/sync-batch` `{ registros }`: registros hechos sin internet (hasta 7 días).
