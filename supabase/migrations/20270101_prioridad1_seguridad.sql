-- Migración aplicada en Supabase (Prioridad 1: Seguridad y Realtime)
-- Proyecto: mvsepnwkkcibzskuapsz

BEGIN;

-- 1. Centralizar lista de correos autorizados en una función STABLE
--    (cacheada como initPlan por las políticas RLS usando SELECT public.es_pareja())
CREATE OR REPLACE FUNCTION public.es_pareja()
RETURNS boolean
LANGUAGE sql
STABLE
SET search_path = ''
AS $$
  SELECT COALESCE(
    lower(auth.jwt() ->> 'email') = ANY (
      ARRAY['perniajhonathan@gmail.com', 'sindyrami27@gmail.com']
    ),
    false
  );
$$;

REVOKE ALL ON FUNCTION public.es_pareja() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.es_pareja() TO authenticated;

-- 2. Reemplazar políticas solo_pareja en las 7 tablas activas
DO $$
DECLARE
  tbl text;
BEGIN
  FOREACH tbl IN ARRAY ARRAY[
    'bbva_credito',
    'bcp_credito',
    'configuracion',
    'gastos',
    'ingresos',
    'metas',
    'tarjetas_credito'
  ]
  LOOP
    EXECUTE format('DROP POLICY IF EXISTS solo_pareja ON public.%I;', tbl);
    EXECUTE format(
      'CREATE POLICY solo_pareja ON public.%I FOR ALL TO authenticated USING ((SELECT public.es_pareja())) WITH CHECK ((SELECT public.es_pareja()));',
      tbl
    );
  END LOOP;
END;
$$;

-- 3. Habilitar Realtime en las 7 tablas activas
ALTER PUBLICATION supabase_realtime ADD TABLE
  public.bbva_credito,
  public.bcp_credito,
  public.configuracion,
  public.gastos,
  public.ingresos,
  public.metas,
  public.tarjetas_credito;

-- 4. Eliminar tabla heredada usuarios (claves sin bcrypt; auth real usa auth.users)
DROP TABLE IF EXISTS public.usuarios;

COMMIT;
