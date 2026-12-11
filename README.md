# ConfiApp

Plataforma de **intermediación segura** (encuentro físico + control digital): un Agente media la entrega; en la app se contrata ese servicio. El precio del producto se paga por fuera (resguardo del producto en la app = roadmap).

## Stack

| Capa | Tecnología |
|------|------------|
| Monorepo | pnpm + Turborepo |
| API | Node · Express · MongoDB · Mongoose · Socket.io |
| Web | React · Vite · TypeScript · Bootstrap 5 · TanStack Query · Socket.io-client |
| Arquitectura | Clean Architecture (ver [`docs/ARCHITECTURE.md`](./docs/ARCHITECTURE.md)) |

## Qué hace el producto hoy

- **Operaciones** con invite, checklist de entrega y flujo de estados hasta contratación del Agente / progreso / cierre.
- **Tres roles en cada op:** Comprador, Vendedor y Agente — flujos detallados con diagramas en [`docs/OPERATION_FLOWS.md`](./docs/OPERATION_FLOWS.md).
- **Pagos (modo vigente):** solo la **contratación del Agente** (UYU $490, `AGENT_FEE_ONLY`) vía **Mercado Pago** (Checkout Pro; MOCK si no hay token). El **precio del producto** se acuerda y se paga **fuera** de ConfiApp. Wallet de comisiones del Agente (hold 14 días + liquidación admin 1–10).
- **Agentes intermediarios:** onboarding, búsqueda, trabajos abiertos, ofertas de asignación; **suspender / cerrar agencia** y **solicitar salida** de una operación (la contratación del Agente no se mueve; se busca reemplazo).
- **Chat** y **notificaciones** in-app en tiempo real.
- **KYC** (review admin por fotos), **reputación** y **auditoría** (admin).
- **Identidad Digital Abitab** para **Agentes**: onboarding + cada aceptación de trabajo (`acr=pin`; roadmap `liveness`). KYC fotos se mantiene sin bloquear el wizard. Detalle: [`docs/ID_DIGITAL_AGENTS.md`](./docs/ID_DIGITAL_AGENTS.md).
- **Eliminación de cuenta** (perfil → Zona de peligro): gracia 30 días, restauración por login, bloqueos por ops/wallet/agente; TyC + Política de Privacidad (Ley 18.331).

Detalle de pantallas: [`docs/WEB_APP.md`](./docs/WEB_APP.md).  
**Flujos de compra / venta / intermediación:** [`docs/OPERATION_FLOWS.md`](./docs/OPERATION_FLOWS.md).  
Finanzas / cobro MVP: [`docs/FINANCE_MVP_NOTES.md`](./docs/FINANCE_MVP_NOTES.md).  
Visión a escala: [`docs/SYSTEM_ARCHITECTURE.md`](./docs/SYSTEM_ARCHITECTURE.md).  
Blindaje anti-bots / costo Railway: [`docs/SECURITY_COST_HARDENING.md`](./docs/SECURITY_COST_HARDENING.md).

### Identidad Digital Abitab (notas de integración)

- **Estado:** implementado en API/web; requiere `ID_DIGITAL_CLIENT_ID` / `SECRET` / `REDIRECT_URI` en el entorno.
- **Redirect URI (prod Railway):** `https://confiappapi-production.up.railway.app/auth/id-digital/callback`
- **Redirect URI (local):** `http://localhost:3000/auth/id-digital/callback` (o túnel HTTPS si Abitab no acepta HTTP).
- **Método actual:** **PIN** (`ID_DIGITAL_ACR_VALUES=pin`). **Roadmap:** `liveness` (reconocimiento facial).
- **Cuándo:** inicio del onboarding de Agente + cada aceptación de trabajo (solo web).
- **Authorize:** `https://login.identificaciondigital.com.uy/v2/authorize` (confirmado con credenciales STG, 2026-11).
- **Token:** `https://auth.identificaciondigital.com.uy/api/v2/openid/token` · **Issuer:** `https://auth.identificaciondigital.com.uy/api/v2/openid`.
- **JWKS:** `…/api/v2/openid/jwks` (`ID_DIGITAL_JWKS_URL`): la API verifica la firma **RS256** del `id_token` por `kid` (rechaza `none`/HS*).
- **Userinfo:** `…/api/v2/openid/userinfo` (`ID_DIGITAL_USERINFO_URL`): de ahí sale la **CI** (`document.document_number`), `registration_level` y `validation_methods`. Si falla, el login no se rompe (queda auditado).
- **Nonce:** ID Digital **no** devuelve `nonce` en el `id_token`; se acepta su ausencia (protege el `state` de un solo uso) y se rechaza si viene distinto. `amr` llega `null`: el método efectivo es `acr` (`pin`).
- **Endpoints:** `GET /auth/id-digital/start|status|callback`.
- Web Railway: `https://confiappweb-production.up.railway.app` · API: `https://confiappapi-production.up.railway.app`.

## Estructura

```text
confiapp/
├── apps/
│   ├── api/       # Backend Express + Socket.io
│   └── web/       # Frontend React + Vite + Bootstrap
├── packages/
│   ├── shared/    # Contratos / fees / constantes
│   ├── database/  # Tipos, seed, helpers Mongo
│   ├── config/    # Tooling ESLint / TS / Prettier
│   └── ui/        # Design system (prep)
├── docs/          # Arquitectura, producto web, design system
└── .cursor/       # Rules + skills para agentes
```

## Arranque

```powershell
pnpm install
docker compose up -d mongo

Copy-Item apps/api/.env.example apps/api/.env
Copy-Item apps/web/.env.example apps/web/.env
Copy-Item packages/database/.env.example packages/database/.env

pnpm --filter @confiapp/api dev
pnpm --filter @confiapp/web dev
```

- API: `http://localhost:3000` · Health: `/health` · OpenAPI: `/docs`
- Web: `http://localhost:3001`

Alternativa: `pnpm demo:tunnel` — ver [`docs/DEMO_PUBLICO.md`](./docs/DEMO_PUBLICO.md).

### Monitoreo de errores (Sentry)

Opcional. Sin DSN no se inicializa nada y la app funciona igual.

| Servicio | Variables |
|----------|-----------|
| API (`apps/api`) | `SENTRY_DSN`, `SENTRY_ENVIRONMENT` (default `NODE_ENV`), `SENTRY_TRACES_SAMPLE_RATE` (default `0`) |
| Web (`apps/web`, en build) | `VITE_SENTRY_DSN`, `VITE_SENTRY_ENVIRONMENT` (default modo de Vite), `VITE_SENTRY_TRACES_SAMPLE_RATE` (default `0`) |

No se envían datos de usuario, cookies ni bodies, y `beforeSend` filtra headers `Authorization`/`Cookie` y campos sensibles (contraseñas, tokens, secretos, cédula/documento). Ver `apps/api/src/instrument.ts` y `apps/web/src/instrument.ts`.

### Content Security Policy (web)

`apps/web/scripts/serve-prod.mjs` agrega el header CSP en runtime. Por defecto va en modo solo reporte (`Content-Security-Policy-Report-Only`): avisa lo que bloquearía pero no bloquea nada.

| Variable (servicio web) | Efecto |
|-------------------------|--------|
| `CSP_MODE` | `enforce` activa `Content-Security-Policy` real. Cualquier otro valor o vacío deja solo reporte. |
| `CSP_STORAGE_ORIGIN` | Origen del bucket (por ejemplo el `AWS_ENDPOINT_URL` de la API). Habilita las subidas con URL prefirmada y la vista previa de PDF. |
| `VITE_API_URL` | Se lee en runtime para permitir HTTP y WebSocket hacia la API. |
| `VITE_SENTRY_DSN` | Se lee en runtime para permitir el ingest de Sentry y mandar los reportes de la CSP a Sentry. |
| `CSP_REPORT` | `false` deja de mandar reportes a Sentry. |

Ver `apps/web/scripts/content-security-policy.mjs`.

### IP real del visitante detrás de Cloudflare (web)

`apps/web/scripts/client-ip.mjs` decide qué IP usa el rate limit de `serve-prod.mjs`:

1. Toma la IP que informa el borde de Railway (`X-Real-IP`, con `X-Forwarded-For` y el socket como respaldo). Railway sobrescribe esos headers, así que un cliente no los puede falsificar.
2. Solo si esa IP está en los rangos publicados de Cloudflare (`apps/web/scripts/cloudflare-ip-ranges.mjs`), usa `CF-Connecting-IP`. En cualquier otro caso lo ignora.

| Variable (servicio web) | Efecto |
|-------------------------|--------|
| `WEB_CLOUDFLARE_ORIGIN_SECRET` | Opcional, mínimo 32 caracteres. Si está definida, `CF-Connecting-IP` solo se acepta cuando el pedido trae el header `X-Cloudflare-Origin-Secret` con ese valor (se agrega con una Transform Rule en Cloudflare). Reemplaza el chequeo por rangos. |

## Documentación

| Doc | Contenido |
|-----|-----------|
| [`docs/OPERATION_FLOWS.md`](./docs/OPERATION_FLOWS.md) | **Flujos compra / venta / intermediación** (diagramas por rol, pagos, plazos) |
| [`docs/WEB_APP.md`](./docs/WEB_APP.md) | Estado del producto web (rutas, UI, estados internos) |
| [`docs/ARCHITECTURE.md`](./docs/ARCHITECTURE.md) | Estructura del monorepo y módulos |
| [`docs/SYSTEM_ARCHITECTURE.md`](./docs/SYSTEM_ARCHITECTURE.md) | Diseño SaaS (pagos, realtime, escala) |
| [`docs/FINANCE_MVP_NOTES.md`](./docs/FINANCE_MVP_NOTES.md) | Cobro Mercado Pago, comisiones, OAuth agentes |
| [`docs/ID_DIGITAL_AGENTS.md`](./docs/ID_DIGITAL_AGENTS.md) | ID Digital Abitab — onboarding agente + aceptar trabajo |
| [`docs/BACKEND_BOOTSTRAP.md`](./docs/BACKEND_BOOTSTRAP.md) | Snapshot histórico del bootstrap Express |
| [`docs/DEMO_PUBLICO.md`](./docs/DEMO_PUBLICO.md) | Demo público con túnel Cloudflare |
| [`docs/design-system/GUIDE.md`](./docs/design-system/GUIDE.md) | Design system / tokens |
| [`packages/database/ARCHITECTURE.md`](./packages/database/ARCHITECTURE.md) | Modelo Mongo (embebido vs ref) |
| [`apps/api/src/CLEAN_ARCHITECTURE.md`](./apps/api/src/CLEAN_ARCHITECTURE.md) | Capas target de la API |
| [`CONTRIBUTING.md`](./CONTRIBUTING.md) | Contribución y convenciones |
| [`TESTING.md`](./TESTING.md) | Vitest / Playwright / cobertura |
| [`.cursor/skills/notifications/`](./.cursor/skills/notifications/) | Cómo emitir notificaciones de dominio |

## Tests

```powershell
pnpm test
pnpm test:coverage
pnpm --filter @confiapp/api test:integration
pnpm test:e2e
```

Detalle en [`TESTING.md`](./TESTING.md).

## Contribución

Ver [`CONTRIBUTING.md`](./CONTRIBUTING.md). No commitear `.env` ni secretos.
