-- ════════════════════════════════════════════════════════════════
-- AVISOS POR WHATSAPP. Ejecutar en Supabase → SQL Editor ANTES de
-- poner WHATSAPP_TOKEN y WHATSAPP_PHONE_ID en Render.
-- ════════════════════════════════════════════════════════════════
begin;

-- Consentimiento del padre (Meta exige que acepte recibir mensajes)
alter table public.usuarios add column if not exists whatsapp_autorizado boolean not null default false;
alter table public.usuarios add column if not exists whatsapp_autorizado_en timestamptz;

-- Para el tope diario de mensajes y para saber qué se envió
alter table public.notificaciones_padres add column if not exists enviado_whatsapp boolean not null default false;
create index if not exists notificaciones_padres_whatsapp_idx
  on public.notificaciones_padres (padre_id, created_at) where enviado_whatsapp;

commit;
