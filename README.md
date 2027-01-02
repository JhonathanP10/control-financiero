# Control Financiero (Wallet)

App privada de gastos, ingresos, créditos y metas. Vite + Tailwind + Supabase, publicada en Vercel.

## Uso local
```
npm install
npm run dev
```
`npm run build` genera la carpeta `dist`.

## Configuración
Variables opcionales (ver `.env.example`): `VITE_SUPABASE_URL` y `VITE_SUPABASE_ANON_KEY`.
Nunca guardar la clave `service_role` en el repositorio.

## Base de datos
Los cambios de Supabase se guardan en `supabase/migrations`. Todas las tablas usan RLS.
