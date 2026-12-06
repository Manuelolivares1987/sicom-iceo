# Pruebas E2E de la app de terreno

La app de Franke abierta en un **Android simulado** (Pixel 5, Chromium) con un
**Supabase simulado** (`https://e2e.supabase.co`, ver `fake-supabase.ts`). Ninguna
prueba toca la base real ni usa claves de nadie.

## Correr

```bash
cd frontend
npm run e2e:build          # compila con Supabase simulado (no usar el build normal)
npm run e2e                # levanta `next start -p 3100` y corre todo
npx playwright test --ui   # para mirar paso a paso
```

En GitHub corren solas en cada PR (job `e2e-terreno` de `ci.yml`). Si fallan,
el informe con capturas y trazas queda como artefacto `informe-e2e-terreno`.

## Qué cubren

| Archivo | Situación de faena |
|---|---|
| `arranque.spec.ts` | Abrir con señal la 1ª vez; en **modo avión** desde el ícono y las 9 pantallas; sesión vencida sin señal; Chrome con datos bloqueados; `/instalar/` y `/reparar/` |
| `sincronizacion.spec.ts` | Novedad escrita sin señal sube sola; **respuesta perdida** (el servidor guardó, el teléfono no se enteró) → no duplica; servidor caído → espera, no rechaza |
| `entrega.spec.ts` | [F4] Abrir una entrega **nueva** sin señal con la plantilla; periodo sin datos → mensaje claro |
| `flujos.spec.ts` | En modo avión y de punta a punta: **carga del camión** con foto del ticket (y respuesta perdida sin duplicar), **despacho** con foto del medidor, **bodega** con el lector, **pauta** NO OK con foto (sin foto no cierra). Se revisa qué llegó al servidor: una vez y con su foto |
| `otras-apps.spec.ts` | **Romeral, Taller, ENEX, Prevención, Calama y vendedor Franke**: cada una con su tipo de trabajador, abre desde el ícono y en modo avión en todas sus pantallas |
| `otras-apps-flujos.spec.ts` | Romeral: despacho sin señal con foto inicial y final del medidor (sube una vez). Taller: abrir sin señal una OT que nunca se abrió con señal |
| `enex.spec.ts` | **ENEX**: servicio de mantención completo sin señal (actividad OK con fotos de antes y después, firma del técnico y del mandante, cierre «cumplida»), sube una vez; respuesta perdida → el agente reintenta (cada 1 min) sin duplicar ni re-subir fotos/firmas |
| `prevencion.spec.ts` | **Prevención** — inspección APR: se prepara con señal, se llena sin señal con foto, sobrevive a cerrar la app y se envía SOLA al volver la señal, sin apretar «Enviar» (sin señal avisa y no pierde nada); respuesta perdida → «Enviar de nuevo» no duplica ni re-sube la foto |
| `calama.spec.ts` | **Calama** (operador OOCC): las jornadas se bajan SOLAS con señal (nadie aprieta «Descargar jornadas»); sin señal abre su OT y registra la llegada con foto y GPS; sube sola y una vez. La descarga automática no borra una llegada hecha sin señal que todavía no sube |
| `promesas-sin-senal.spec.ts` | Verificación de lo prometido del **panel** sin señal: franja que aparece y se va (A2), nada sensible en IndexedDB tras abrir bono/costos/gerencia/finanzas/ICEO (A4), cerrar sesión avisa con pendientes y sin ellos borra todo (A5), pantalla nunca abierta (A6), preventivas del planificador (D) |
| `promesas-sin-senal-taller.spec.ts` | Lo prometido del **taller** en el panel: se ven Mis OTs, listado, detalle, plan, Gantt y NC (B2-B7); repuesto y horómetro suben una vez, rechazo visible en Pendientes (B10-B11, A3); lo que exige señal (B12); mover en el plan (B13); NO OK con foto en /m/taller (C) |
| `pantalla-taller.spec.ts` | **Televisor del taller** (MIG773): con token dibuja solo con la respuesta recortada (sin fotos, URL, notas, motivos, tecnico_id, certificados), sin Google Fonts y con `referrer=no-referrer`; token inválido → «ya no es válido»; arranca sin señal → últimos datos guardados con «SIN CONEXIÓN — datos de las HH:MM» (no cae en /offline) |
| `actualizacion.spec.ts` | **Versión nueva** con pendientes en el teléfono: se aplica (sola al abrir o con «Actualizar»), no pierde nada y sigue abriendo sin señal. Va sola al final: cambia `public/sw.js` y lo restaura |

## Agregar una prueba

- El simulador contesta `[]` / `null` a lo que no conoce y lo lista al final
  («sin respuesta preparada»). Prepare en la prueba lo que la pantalla necesita:
  `fake.tablas.<tabla> = [...]` o `fake.rpcs.<rpc> = (args, db) => ...`.
- `fake.perderRespuesta.add('<rpc>')`: el servidor procesa pero el teléfono no recibe respuesta.
- `fake.caido = true`: todo responde 503.
- `modoAvion(true)`: modo avión. Corta la página **y** el service worker (el `setOffline` de Playwright no corta lo que pide el service worker).
- `subirHastaTerminar(page)`: en Pendientes aprieta «Subir ahora» hasta «Todo subido».
