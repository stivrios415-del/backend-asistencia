-- ════════════════════════════════════════════════════════════════
-- EJECUTAR EN SUPABASE → SQL Editor.
--
-- Al 2026-12-01 estas tablas se podían leer SIN iniciar sesión usando la clave
-- anónima (que es pública porque viaja dentro de la app y la web):
--   excusas_medicas (datos de salud de menores), clases_finalizadas,
--   red_coordinadores y redes.
--
-- El backend usa service_role, que se salta RLS: sigue funcionando igual.
-- Ni la app ni la web leen estas cuatro tablas directamente.
-- ════════════════════════════════════════════════════════════════
begin;

alter table public.excusas_medicas    enable row level security;
alter table public.clases_finalizadas enable row level security;
alter table public.red_coordinadores  enable row level security;
alter table public.redes              enable row level security;

revoke all on public.excusas_medicas, public.clases_finalizadas,
              public.red_coordinadores, public.redes from anon, authenticated;

commit;

-- Buckets con datos de menores: privados. El backend entrega enlaces que vencen en 1 hora.
-- ⚠️ Ejecutar DESPUÉS de publicar esta versión del backend (la anterior usaba URL públicas).
-- update storage.buckets set public = false where id in ('excusas', 'reportes');

-- ── REVISIÓN: tablas sin RLS y políticas abiertas (no cambia nada) ──
select tablename as tabla_sin_rls from pg_tables where schemaname = 'public' and not rowsecurity;
select tablename, policyname, roles, cmd, qual, with_check from pg_policies
 where schemaname = 'public' and (qual = 'true' or with_check = 'true');
select id as bucket, public from storage.buckets;
