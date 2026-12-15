# Pendientes del ERP

Revisado el 22-oct-2026 contra el código (V80), Supabase y Vercel. Ordenado por prioridad. Al cerrar un punto, bórralo de aquí y anótalo en `HISTORIAL.md`.

## 0. 🔴 Contabilidad e impuestos (V125)

- **IVA mensual desde enero (REDEME)** — pasos en `docs/SII.md`: Nico presenta el **036**, Peri pone el certificado en Vercel (✅ SQL V127 ejecutado el 10-dic), y se prueba el SII en el entorno de pruebas en diciembre. El administrador tiene que presentar el **modelo 036** pidiendo el alta en el Registro de Devolución Mensual **antes del 30 de noviembre** para que valga desde el 1-ene-2027. Obliga a llevar el **SII** (libros de IVA enviados a la AEAT en 4 días): decidir con la gestoría quién lo envía. Con el alta, poner en Contabilidad → Impuestos «IVA mensual desde 2027-01».
- **Patrimonio neto**: ✅ acta de la junta universal firmada por los tres socios el 12-dic y registrada en el ERP ese día (asiento `ACTA-2026-12-12`: 551 → 118, 4.190 € por socio, 12.570 €); el patrimonio neto queda en 3.809,65 € (por encima de 3.000 €). La fianza que devolvió el arrendador (700 €) se queda en la sociedad. Falta: que la asesoría lo contabilice (el acta firmada va en el correo a Marina) y meter el acta en el libro de actas, que se legaliza en el Registro Mercantil con los demás libros antes del 30-abr-2027.
- **NIF**: ✅ (V126) proveedores rellenados desde sus facturas salvo AliExpress. Falta el cliente **Tequendama** (tiene factura): pedírselo y rellenarlo en Clientes. Albahaca Ecotienda no lo ha dado: su F-2026-0003 (50,39 €) va al libro como factura simplificada (V139). La factura de MBlanco (Supra, honorarios) lleva mal nuestro CIF y no la van a corregir: se queda como está. La de IKEA (marzo) está a nombre de Nico: su IVA no se deduce.
- **Proveedores de la UE** (MP Seeds en Polonia, Anthropic en Irlanda): darse de alta en el ROI (NIF-IVA intracomunitario), pedir facturas sin IVA y autoliquidar (303 casillas 10-13 y 36-37 + modelo 349). Hoy su IVA está como deducible y no lo es.
- **22 gastos con IVA sin factura adjunta** (240 € de IVA): adjuntarlas o no deducir ese IVA.
- **Gastos → 💸 Deuda Socios** enseña de más lo que la empresa debe a cada socio: el pendiente no descuenta la capitalización del acta (4.190 € por socio, asiento `ACTA-2026-12-12`). Lo que se debe de verdad es el saldo de la 551 por socio: el 15-dic, Nico 1.488,45 €, Peri 1.612,56 € y Guzmán 3,23 €. Hasta que se arregle, al reembolsar a un socio hay que cambiar a mano el importe que propone «Pagar». El reembolso tampoco crea asiento: lo contabiliza «Contabilizar el banco» (551).
- Marcar en Impuestos los 303 / 111 / 115 ya presentados (1T-3T 2026) con su NRC.
- **Facturas de Ayuda T que faltan (14-dic)**: ya están en el ERP la FAC2026-50114 (cuota de diciembre, 231,90 €: la cuota sube a 231,90 €/mes) y la FAC2026-50113 (recobro, 21,78 €), pagadas a cuenta con la transferencia del 11-dic (asientos A564-A566), y la FAC2026-20133 (uno de los dos recobros del 19-may: su IVA de 3,78 € se deduce en el 4T con el gasto 237 y la regularización del 238, A567-A568, sin tocar el 2T ni el banco). Faltan: las de los pagos a cuenta que siguen en la 410 (254,04 €: 36,30 € del 16-jun y 217,74 € del 2-oct), la del otro recobro del 19-may (21,78 €, sigue como gasto sin IVA dentro del de 43,56 €) y saber qué mes cubre cada una de las FAC2026-37313 y 37314 (las dos del 30-sep). Cuando lleguen las de la 410: gasto 623 + IVA 472 pagado por «caja» y un `AJ-` 570 / 410 (como A564-A566). El resto se cerró en la V139 (ver `HISTORIAL.md`); ALHAM VENTURE (60,50 €) se queda en la 629 sin IVA.
- El **Excel mensual para la asesoría** (`exportarMesParaAsesoria`) lee en la hoja de gastos columnas que no existen (`iva`, `iva_porcentaje`, `cif_proveedor`): el IVA soportado sale a 0 y la base es el total cuando falta `base_imponible`. Rehacer esa hoja con `desgloseGasto(g)` (la V139 solo arregló la hoja TPV).

## 0b. 🟠 Supabase: plan y copias de seguridad (aviso «Disk IO Budget» del 9-dic)

- ✅ (10-dic) SQL V131 ejecutado (último acceso, historial limpio, `ajustes_sistema.created_at`, tabla `cliente_contactos`).
- El proyecto está en el **plan gratuito** con el servidor más pequeño (Nano, 0,5 GB) y **sin copias de seguridad** (solo existen desde el plan Pro, 25 $/mes, con 7 días de copias diarias). Si el aviso vuelve a salir o el ERP va lento: pasar la organización a **Pro** y después, a mano, Settings → Compute and Disk → **Nano → Micro** (no se cambia solo; ~2 min sin servicio). El otro proyecto de la organización («Hunt Trip Colorado») está en pausa y no cuesta; reactivado con Pro serían 10 $/mes más.
- 30 tablas que el ERP lee con `useRealtime` no estaban en la publicación `supabase_realtime`: el SQL V134 las añadió el 10-dic (ver 7). La V134 quita además la carga que más pesaba (la ZPL de las etiquetas, 2,9 MB cada vez que se abría el ERP) y agrupa las relecturas del tiempo real.

## 1. 🟠 Seguridad: lo que queda tras la V104

- ✅ (V104) Las tablas ya solo se leen y modifican con sesión iniciada.
- **V141, cuenta de solo lectura para Instinct**: desplegada el 15-dic (SQL, 7 funciones y web). Falta que Peri dé de alta la cuenta: usuario en Supabase Auth y rol «Solo lectura (Instinct)» en Ajustes → Usuarios. La contraseña solo va al almacén de secretos de Instinct. Pasos en `docs/INSTINCT-CUENTA-LECTURA.md` §3.
- **Las Edge Functions aceptan a un usuario `@rootflow.es` desactivado** (ya pasaba antes de la V141). `acceso.js` mantiene la regla «email del dominio confirmado» para no cambiar los permisos de las demás cuentas.
  - Arreglo: exigir también `user_profiles.activo` en `quienLlama` (tipo `erp`).
  - `api/sii.js` sí mira `activo`, pero no comprueba `email_confirmed_at`.
- **`user_profiles` se lee entero con cualquier sesión**: la política SELECT es `USING (true)` para `authenticated`. Con el registro abierto (ver más abajo), cualquiera que se cree una cuenta ve los emails, nombres y roles de todos los usuarios.
  - Arreglo: limitarla a `usuario_activo()` o al propio perfil.
  - La cuenta de solo lectura (V141) solo ve el suyo.
- **Funciones antiguas que siguen publicadas en Supabase y no se usan**:
  - `send-mail`, `swift-handler` y `supabase-functions-deploy-send-email`: plantillas «Hello …» sin efecto;
  - `banco-diag`: responde 410.

  Peri dio el OK el 15-dic. Hay que borrarlas a mano en Supabase → Edge Functions → la función → Delete, porque la herramienta de Claude no puede borrar funciones. No se puede deshacer.
- **`facturas-gastos` sigue siendo público** (V140; también para la cuenta de solo lectura de la V141: las URLs de `gastos.factura_url` se abren sin sesión): ya no se puede listar sin sesión, pero quien tenga el enlace de una factura, extracto o justificante lo descarga sin sesión y el enlace no caduca. Pasarlo a privado como Documentos (V140: guardar la ruta, abrir con `createSignedUrl`) en todos los sitios que lo usan:
  - las 6 subidas de `App.jsx` (`.from('facturas-gastos')`), que hoy guardan `getPublicUrl`;
  - los enlaces `<a href>` a `factura_url` / `archivo_url` de gastos, facturas recibidas, extractos, recibos TPV y socios;
  - las descargas con `fetch` (el zip para la asesoría y los extractos);
  - `supabase/functions/leer-factura`, que lee la factura con `fetch(url)`: hay que pasarla a `storage.download()` con la service role y desplegarla.
- En Supabase → Authentication → Sign In / Providers, **desactivar «Allow new users to sign up»**: hoy cualquiera puede crearse una cuenta (el límite al dominio `rootflow.es` solo se comprueba en el navegador) y, con sesión, vería todo.
- Valorar poner el repositorio de GitHub en **privado**. Si se hace, instalar la Claude GitHub App en el repo para que Claude Code en la web lo siga viendo.

## 2. 🟠 El aviso diario de siembra a Guzmán (V71) no está funcionando

- El SQL V71 no se ejecutó: no existen la tabla `siembra_notif_log`, las columnas `notificaciones_config.notif_siembra_pedidos` / `email_siembra`, ni las extensiones `pg_cron` / `pg_net`.
- La Edge Function `siembra-diaria` no está desplegada. Su código ya está en `supabase/functions/siembra-diaria/index.ts`, y ahora usa el secret `SLACK_WEBHOOK_URL` si `notificaciones_config` no tiene webhook (hoy esa tabla está vacía).
- Pasos: desplegar la función (`supabase functions deploy siembra-diaria --no-verify-jwt`), revisar los secrets `RESEND_API_KEY` y `SLACK_WEBHOOK_URL`, ejecutar `supabase/sql/historico/ROOTFLOW-SQL-V71-SIEMBRA-DIARIA.sql` (ya lleva el project ref puesto) y probar con `?force=1`.
- El email ya puede salir: Resend funciona desde el 27-oct.

## 2b. 🟠 Prospección (V142): ponerla en marcha

- Ejecutar el SQL V142 (`supabase/sql/ROOTFLOW-SQL-V142-PROSPECCION.sql`) y subir la V142 a producción (falta el OK de Peri). El paso 8 del SQL añade «Prospección» a quien ya ve Leads con una lista de secciones propia (Nico y Guzmán); la cuenta de Instinct la puede consultar (`lector_habilitar`).
- Importar el Excel de los 5.000 bares y restaurantes (Prospección → Importar listado). Con el conector de Drive no se encuentra en la carpeta compartida: subirlo desde el ordenador. Se sitúan en el mapa solos con CartoCiudad: unos 15-20 minutos con el ERP abierto (se puede pausar y seguir otro día).
- Siguiente paso del CRM pedido por Peri («cosas de ARM»): salud de cada cliente (frecuencia y caída de pedidos, días sin pedir), aviso de clientes en riesgo y próxima acción por cliente.

## 2c. 🟠 Órdenes de producción (V143): ponerlas en marcha

- Ejecutar el SQL V143 (`supabase/sql/ROOTFLOW-SQL-V143-ORDENES-PRODUCCION.sql`) y subir la V143 a producción (falta el OK de Peri). El SQL pone la fase de los 55 lotes según su estado (todos estaban en «siembra») y libera los 15 huecos que seguían ocupando L-56, L-57 y L-58, ya cosechados. Cada uno queda apuntado como movimiento con origen `v143`.
- **Rack GC** («RACK METAL GRANDE»): en el ERP es de luz (crecimiento). Si en realidad es de germinación, hay que cambiarle el tipo en Producción → Racks. Si en germinación se apilan bandejas, también hay que poner cuántas caben por hueco («Bandejas por hueco»), en ese rack y en GA y GB. Preguntarlo a Guzmán.
- **Días de cada variedad**: la Planificación y el aviso de siembra (`calcularSiembraHoy`) cuentan el ciclo como `dias_germinacion + dias_luz`, pero los lotes usan `dias_crecimiento` como ciclo total. Además, `dias_luz` vale 10 por defecto en muchas variedades (en el Rábano Red, 3 + 10 = 13 días frente a los 6 de su ciclo). Hay que revisar con Guzmán los días de cada variedad en Productos → Variedades y dejar una sola regla.
- Darle a Muse las instrucciones de `docs/GUIA-MUSE-PRODUCCION.md` §7 (también en la última página del PDF `public/guia-muse-produccion.pdf`): que use Producción → Órdenes (o el enlace `?orden=`), lea la propuesta, pulse «Confirmar y apuntar» y devuelva el texto de la respuesta. Hasta entonces sigue creando los lotes por el formulario, que ahora también apunta el movimiento de siembra.

## 3. 🟠 Líneas de negocio (V84): ponerlas en marcha

- Hecho (27-oct): SQL V84 ejecutado. 7 clientes en distribución y 5 en restaurantes (uno de ellos sin nombre).
- Revisar en Clientes la línea de los que no encajan por tipo: p. ej. "Tatin catering" y "La Fresquera del Gourmet" están como restaurante; "Gold Gourmet" y las fruterías como tienda (→ distribución).
- Rellenar en Tarifas → "Precio base por línea" los precios de restaurantes (hoy solo hay precio general, pensado para distribución).
- Ideas: separar ventas por línea en contabilidad (subcuentas 700x) y en el export de asesoría; zonas calientes y reparto por riders para restaurantes.

## 4. 🟠 Facturas de gasto automáticas (V85): ponerlas en marcha

- ✅ (27/10) SQL V85 y V85b ejecutados, `leer-factura` desplegada, token en `config_privada`, alquileres de Bellbro corregidos en la tabla `gastos`.
- ✅ (27/10) Secret `ANTHROPIC_API_KEY` puesto: probado con dos facturas de Bellbro ya registradas (las leyó perfectas y las marcó como duplicadas).
- Tarea programada diaria "Facturas del correo al ERP" (8:33, revisa el Gmail de Peri) creada, pero **sin conectores**: hay que añadirle Gmail y Supabase desde claude.ai (Rutinas / tareas programadas) o no podrá leer el correo.
- Tras desplegar V86 (merge a `main`), pulsar "Rehacer asientos" en Gastos para regenerar los asientos de los alquileres corregidos.
- Modelo 115: no consta en el ERP ningún pago de retenciones. Confirmar con la gestoría que se presentaron el 2T y 3T. El pago del modelo debe saldar la 4751 (asiento manual), no registrarse como gasto.
- Los gastos de Claude de abril–julio están como "exento"; la factura de octubre lleva IVA español del 21 %. Revisar con la gestoría si las anteriores también.

## 4b. 🟠 Numeración de facturas y aprovisionamientos (V87–V88): lo que falta

- ✅ (28/10) SQL V87 y V88 ejecutados y PR #5 en producción. Huecos 0004–0008, 0012, 0013 y 0017 registrados como números anulados; borrados los 8 asientos de ventas de facturas que ya no existían (363,70 €); rehechos los asientos de F-0001, 0002, 0003 y 0010 y el cobro de la F-0001 (644,38 €). Borrado el gasto #152 (proforma duplicada de la #162; queda en audit_log). Serie F-2026 correlativa y contabilidad de ventas cuadrada.
- Revisar a mano el cobro A139 (`COB-F-2026-0005`, 87,36 € de Frutas Vázquez) de una factura borrada: si el dinero entró, tiene que ir contra la factura que la sustituyó (la F-0009 de Frutas Félix Vázquez tiene su propio cobro).
- **Gasto #116** (17-jun, 147,77 €, HYDRO/MP Seeds): lleva adjunto el PDF de la factura de mayo (FV/B2B 92/5/2026, gasto #92). Mirar en el banco si hubo dos cargos de 147,77 € (20-may y 17-jun): si solo hubo uno, borrarlo; si hubo dos, pedir y adjuntar la factura de junio.
- **F-2026-0023** (Café El Padrino, 9,15 €) se creó 4 segundos después de la F-2026-0022 (mismo cliente e importe, pedido #60) y su pedido ya no existe: parece un doble clic. Si es duplicada, bórrala con 🗑️ en Facturación **antes de crear otra factura** (mientras sea la última de la serie se puede borrar sin dejar hueco; después habría que anularla con rectificativa).
- Avisar a la asesoría de los números anulados y de que el IVA repercutido del 3T cambia al quitar las ventas de facturas borradas (si ya presentó el 303 con esos importes).
- **IVA de las semillas de Polonia** (HYDRO / MP Seeds, #92, #117, #162): llevan IVA polaco (5–8 %, 23 % el envío) y están registradas con IVA español del 21 %. El IVA polaco no es deducible en España; lo correcto es pedirles factura intracomunitaria sin IVA (con el NIF-IVA dado de alta en el ROI/VIES) y declarar la adquisición intracomunitaria. Consultarlo con la asesoría.
- Pesar y apuntar los **gramos de semilla por bandeja** de las variedades marcadas "estimado" (Rentabilidad → Aprovisionamientos) y hacer un **recuento** de sacos de sustrato (fija los litros por bandeja), semillas (pesar bolsas) y tarrinas/etiquetas.
- Revisar en "Envase y etiquetas de cada producto" que el envase por formato es el bueno (por defecto: 30 g y mezclas → tarrina 750 cc; 15 g → oval 250 cc; 5 g → oval 150 cc).

## 4c. 🟠 Banco, recordatorios y Stripe (V91–V92): ponerlos en marcha

- **Stripe (pruebas)**: poner en Supabase → Edge Functions → Secrets `STRIPE_SECRET_KEY` (sk_test_… del Stripe sandbox) y `STRIPE_WEBHOOK_SECRET` (Stripe → Developers → Webhooks → endpoint `…/functions/v1/stripe` → Signing secret). Probar con un cliente de prueba y la tarjeta 4242 4242 4242 4242. Pasos en `docs/STRIPE.md`.
- **Stripe (real)**: activar la cuenta (Nico, administrador único, con su DNI), crear el mismo webhook en modo real y cambiar las dos claves por las `sk_live_…` / `whsec_…` reales. Después mandar el enlace de domiciliación a los restaurantes.
- **Banco**: hasta que se dé de alta Enable Banking (`docs/BANCO.md`), subir el extracto del BBVA al menos 2 veces por semana: sin movimientos de los últimos 3 días los recordatorios no salen (avisa en Slack).
- 🟠 **Plazo legal (V99)**: facturas ya enviadas que vencen más de 30 días después de la primera entrega: F-2026-0020 (25-nov; entrega 22-oct), F-2026-0025 (3-dic; entregas desde el 6-oct) y F-2026-0026 (3-dic; desde el 15-oct). No se han tocado porque el cliente ya las tiene. Con facturación **mensual** el límite de 30 días desde la primera entrega deja muy poco plazo: mejor semanal o quincenal para los clientes agrupados. El PDF de `portal-cliente` sigue diciendo «N días desde la fecha de factura»: cambiarlo al mismo texto que la factura del ERP la próxima vez que se despliegue.
- Primeras facturas que vencen: F-2026-0018 (Soto del Lugar) y F-2026-0021 (Frutas Félix Vázquez) el 8-nov → 1.er recordatorio el lunes 9-nov si el banco está al día.
- Revisar con la asesoría: cuenta 5721 (saldo en Stripe pendiente de transferir) y comisiones de Stripe en la 626.
- ✅ F-2026-0001 (La Huerta, junio): el primer mes fue gratis. Los albaranes A-0001 a A-0004 van al 100 % de descuento y solo se cobra el A-0005 (37,02 €), casado con la transferencia del 15-jul «FACTURA F2026-1».

## 4d. 🟠 Tesorería (V107): lo que ha sacado a la luz

- **La caja está al límite**: saldo ~400 € el 5-nov y, sin nuevas aportaciones, la previsión a 30–60 días sale negativa. El negocio se sostiene con aportaciones de socios (~887 €/mes de media) y la tarjeta de crédito.
- **Recibo de luz de Iberdrola (191,26 €) devuelto** el 3-nov por falta de saldo: hay que pagarlo.
- ✅ (V138, 12-dic) **La 572 cuadra con el BBVA** al céntimo salvo un cargo de Amazon de 8,65 € (gasto 214) que el banco aún no ha pasado, y **la tarjeta (5201) cuadra con su extracto**. Lo que quedó abierto está en el punto 0.
- **Pago a Bellbro del 15-jul (29,38 €, luz)** contabilizado sin factura (628, IVA no deducido): si llega la factura, pestaña «Sin factura» → «Registrar con factura».
- Remesas del TPV de 4–18 € sin factura: ¿ventas de mostrador / muestras? Se proponen como ticket (701 + IVA 4 %).
- Revisar los pagos fijos detectados (Envases y Organik son compras, no cuotas fijas) y desmarcar los que no sean fijos.

## 4e. 🟠 Gastos (auditoría V112)

- ✅ Duplicados borrados en la V113 (173, 185 y 165).
- ✅ (V138) «Rehacer asientos» ya no encuentra ningún asiento de gasto desactualizado (notaría 72–76 con su retención y los de tarjeta contra la 5201).
- ✅ 119 Brotes Baby Green → mercaderías (600) y 181 Amazon → hongos beneficiosos en sustratos (V113).

## 5. 🟡 Rentabilidad (V86): mejorar la precisión

- Rellenar en Producción las fichas de coste de cada variedad (gramos y €/kg de semilla, sustrato) y en Productos el coste de envase y etiqueta: permitirá comparar el coste real (compras) con el estándar y ver la merma.
- Registrar todos los lotes sembrados: sin ellos el reparto por variedad usa bandejas estimadas a partir de los kg vendidos.
- Las compras de semilla y envases cuentan el mes en que se compran (no hay control de existencias): para márgenes mensuales finos haría falta valorar el stock de semilla y envases.
- No hay nóminas ni Seguridad Social registradas: si los socios cobran, el EBITDA real será menor.

## 6. 🟡 Facturas: unificar la plantilla (en parte hecho en la V101: imprimir y descargar ya usan el PDF de portal-cliente)

"Dependiendo de dónde pulse las genera de una forma u otra y es un caos; algunas salen sin el detalle de importes."
- Hoy hay al menos tres caminos distintos:
  - `FacturaPreview` → `handlePrint`: plantilla propia (Segoe UI, verde `#2D6A4F`, logo en imagen). Solo lista los productos del pedido, sin portes ni descuentos por albarán.
  - `generarPDFFacturaAgrupada`: otra plantilla (Helvetica, naranja).
  - El email (mailto): un texto distinto.
- Objetivo: una única función que genere el HTML de la factura a partir de `calcularImportesAlbaran` (líneas, descuento, portes, base, IVA 4 %, RE, total, vencimiento, IBAN de `EMPRESA`). Que la usen la vista previa, la impresión o PDF, la factura agrupada y el email, y que el resultado salga igual pulses donde pulses.

## 7. 🟡 Rendimiento y limpieza (propuesto el 10-dic con la V133)

- ✅ (V134) **Carga inicial**: el código de arranque baja de 2,7 MB a 1,74 MB (Excel, ZIP y gráficos se descargan al usarlos) y las etiquetas ya no traen su ZPL (2,9 MB menos de datos al entrar). Queda por hacer, si hiciera falta: que cada sección lea sus tablas al abrirla (hoy se leen las 69 al entrar, ~1,2 MB).
- ✅ (10-dic) **30 tablas sin tiempo real**: SQL `ROOTFLOW-SQL-V134-REALTIME.sql` ejecutado con la V134 ya en producción; las 69 tablas del ERP están en `supabase_realtime`. Queda comprobar en el uso diario que lo que guarda uno le aparece a los demás en unos segundos.
- ✅ (V135) **Pantalla de carga**: el mínimo baja de 5 s (V112) a 2 s; sigue el botón «Entrar ya».
- **Bloques plegables (V133)**: ver en el uso diario si algún recuadro debería empezar abierto y marcarlo con `data-rf-abierto`.

## 8. Ideas aparcadas (no pedidas todavía)

- Remesas SEPA en formato pain.008 para el banco.
- Flujo de prepago para clientes nuevos.
- Cierre estricto de periodos contables (bloquear la edición de meses cerrados).
