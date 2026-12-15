# Cuenta de solo lectura para Instinct (V141)

Es una cuenta normal del ERP: email y contraseña, y el mismo inicio de sesión que la web. Su perfil tiene el rol **«Solo lectura (Instinct)»**.

Con ese rol, el servidor solo le deja **consultar, descargar y exportar**. Eso incluye la base de datos, las Edge Functions, el SII y los archivos. Cualquier otra cosa la rechaza, también si se intenta saltándose la web.

Todo lo de esta guía está probado en un entorno de pruebas con una copia del esquema de producción.

---

## 1. Qué puede y qué no

| Puede | No puede (lo rechaza el servidor) |
|---|---|
| Leer las **70 tablas de negocio** de todos los módulos (lista abajo) | Crear, cambiar o borrar nada, ni en tablas ni en archivos |
| PDF de facturas y albaranes | Enviar emails, Slack, facturas, recordatorios o el SII |
| Listar y descargar archivos con su sesión: documentos corporativos y facturas de gasto | Cobrar o pagar (Stripe), conectar o sincronizar el banco, leer facturas con IA (cuesta dinero y escribe) |
| Exportar: Excel desde la web; JSON o CSV por la API | Ajustes, usuarios y permisos, historial de cambios (`audit_log`) |
| Ver el estado del banco, de Stripe, de los envíos de facturas, de los recordatorios y de la IA de facturas | Ver credenciales (ver la lista de abajo) |
| Recibir los avisos en vivo de las tablas que puede leer | Crear enlaces firmados de archivos: se descargarían sin sesión y seguirían valiendo después de desactivarla |

**Credenciales que nunca ve:**
- `config_privada`: claves del banco y de Stripe, y el secreto de las tareas.
- Los webhooks de Slack.
- Los tokens del área de cliente.
- Los identificadores de Stripe.
- Los logs de emails, Slack y Stripe.

**Datos personales que sí ve** (lo decidió Peri el 15-dic-2026; para cerrarlos, §8):
- El IBAN de los clientes (`clientes.iban` y `sepa_iban`) y de las remesas SEPA (`remesas_sepa_items.iban_deudor`).
- El DNI de los vendedores y firmantes de las compras a particulares.
- Los documentos corporativos: escrituras, contratos y copias del DNI de los socios.

**Tablas que lee, por módulo** (las da `lector_columnas()`):

| Módulo | Tablas |
|---|---|
| Ventas | pedidos, albaranes, facturas, clientes, tarifas, cobros y recordatorios, recurrentes, presupuestos, muestras, solicitudes del área de cliente |
| Compras y gastos | gastos, facturas recibidas, proveedores, pagos, materiales, compras de material, compras a particulares |
| Contabilidad | diario (`asientos_contables` y `asiento_lineas`), envíos al SII, impuestos presentados (ajuste `fiscal_presentados`) |
| Banco | movimientos, extractos, remesas SEPA, mandatos, alias |
| Producción | lotes (siembras), bandejas, movimientos, mermas, recetas, planes, variedades, racks, ambiente, insumos, stock, etiquetas |
| Comercial y equipo | leads, desarrollo, calendario, tareas, turnos, socios y sus aportaciones y reembolsos, documentos corporativos |

Las 9 tablas que **no** lee: `config_privada`, `config_slack`, `configuracion`, `notificaciones_config`, `audit_log`, `email_log`, `slack_log`, `stripe_eventos` y `usuarios`.

De `ajustes_sistema` solo lee 19 claves de configuración, sin secretos. De `user_profiles`, solo su propio perfil.

---

## 2. Puesta en marcha (una sola vez, en este orden)

1. **SQL** `supabase/sql/ROOTFLOW-SQL-V141-INSTINCT-SOLO-LECTURA.sql` en Supabase → SQL Editor. Tiene que terminar con:
   `V141 OK — solo lectura: 70 tablas legibles · alertas de lector_revision(): 0 (debe ser 0) · tareas programadas con cabecera: 6 de 6 · secreto de las tareas: creado`
2. **Edge Functions V141**: hay que publicar las 7 que están desplegadas, cada una con su `acceso.js`:
   - portal-cliente, banco, stripe, leer-factura y aviso-cobros, con «Verify JWT» **desactivado**, como ahora;
   - send-email y send-slack, con «Verify JWT» **activado**, como ahora.

   `siembra-diaria` no está desplegada. Lo puede hacer Claude con el conector de Supabase.
3. **Web V141**: fusionar la rama en `main`. Vercel la publica, incluida la función `api/sii.js`.
4. **Dar de alta la cuenta** (§3).

**Por qué en este orden:**
- El SQL añade una cabecera secreta a las 6 tareas programadas (envío de facturas, recordatorios, control de facturas, banco, Stripe, aviso de cobros). Las funciones V141 la exigen.
- Con el SQL ya ejecutado, las funciones antiguas siguen funcionando igual.
- Al revés no: si las funciones nuevas se publicaran antes que el SQL, los envíos automáticos fallarían hasta ejecutarlo.

---

## 3. Dar de alta la cuenta

1. **Supabase → Authentication → Users → Add user → Create new user**:
   - Email: `instinct@rootflow.es`. Tiene que ser `@rootflow.es` para poder entrar por la web.
   - Contraseña: larga y aleatoria, generada con un gestor de contraseñas. Guárdala **solo** en la configuración secreta de Instinct: nunca en WhatsApp, en un chat, en un correo ni en el código.
   - Marca **«Auto Confirm User»**.

   Al crearla aparece sola en el ERP como usuario **desactivado**, sin acceso a nada.
2. **ERP → Ajustes → Usuarios → instinct@rootflow.es**: elige el rol **«Solo lectura (Instinct)»** y pulsa **«✓ Activar»**.
3. Compruébalo en el SQL Editor:
   ```sql
   SELECT * FROM lector_revision() WHERE tipo IN ('ALERTA', 'cuenta');
   ```
   Tiene que salir una sola fila: `cuenta · instinct@rootflow.es · rol en la sesión: lector_erp · perfil lector (activa)`. Ninguna fila `ALERTA`.
4. Instinct inicia sesión. Si había entrado antes del paso 2, que cierre sesión y vuelva a entrar.

En Ajustes → Usuarios, «Secciones que ve» permite quitarle secciones de la web. Eso solo oculta menús: lo que puede leer lo decide la base de datos (§8).

---

## 4. Cómo la usa Instinct

### En la web

En https://rootflow-erp.vercel.app entra con el mismo formulario que los demás. Arriba sale el aviso azul «Cuenta de solo lectura…».

Ve las 26 secciones del ERP; no ve Ajustes. Puede buscar, filtrar, abrir los PDF, abrir documentos (se descargan con su sesión) y exportar a Excel.

Si intenta guardar o enviar algo, el ERP responde «Cuenta de solo lectura: puede consultar, descargar y exportar, pero no crear, cambiar, borrar ni enviar nada».

### Por la API (lo más práctico para un asistente)

- `URL` = `https://deebnsbrvtmstakchxan.supabase.co`
- `ANON` = la clave pública del proyecto (Supabase → Project Settings → API Keys: *anon* / *publishable*). Es la misma que lleva la web y sin la sesión de la cuenta no abre nada. **Nunca la clave `service_role` / *secret*.**
- La contraseña, en una variable de entorno o en el almacén de secretos de Instinct (`INSTINCT_PASSWORD`). Nunca escrita en el comando.

**Iniciar sesión.** Devuelve un `access_token`, que vale 1 hora, y un `refresh_token` para renovarlo:

```bash
curl -s "$URL/auth/v1/token?grant_type=password" -H "apikey: $ANON" -H "Content-Type: application/json" \
  -d "{\"email\":\"instinct@rootflow.es\",\"password\":\"$INSTINCT_PASSWORD\"}"
# Renovar (antes de que caduque la hora):
curl -s "$URL/auth/v1/token?grant_type=refresh_token" -H "apikey: $ANON" -H "Content-Type: application/json" \
  -d "{\"refresh_token\":\"$REFRESH\"}"
```

Todas las demás peticiones llevan estas dos cabeceras:

```bash
-H "apikey: $ANON" -H "Authorization: Bearer $TOKEN"
```

**Consultas.** Todas probadas con esta cuenta:

```bash
# Qué tablas y columnas puede leer
curl -s -X POST "$URL/rest/v1/rpc/lector_columnas" -H "apikey: $ANON" -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" -d '{}'

# Facturas de 2026
curl -s "$URL/rest/v1/facturas?select=id,fecha,cliente_id,base_imponible,iva,total,estado&fecha=gte.2026-01-01&fecha=lt.2027-01-01&order=fecha.desc" \
  -H "apikey: $ANON" -H "Authorization: Bearer $TOKEN"

# Diario contable con sus líneas
curl -s "$URL/rest/v1/asientos_contables?select=id,fecha,numero,concepto,referencia,asiento_lineas(cuenta,concepto,debe,haber)&order=fecha,numero" \
  -H "apikey: $ANON" -H "Authorization: Bearer $TOKEN"

# Siembras
curl -s "$URL/rest/v1/lotes?select=codigo,fecha_siembra,bandejas,estado,fase,variedad_id&order=fecha_siembra.desc" \
  -H "apikey: $ANON" -H "Authorization: Bearer $TOKEN"

# Exportar a CSV: cualquier consulta con la cabecera Accept
curl -s "$URL/rest/v1/gastos?select=fecha,proveedor,concepto,categoria,importe&order=fecha" \
  -H "apikey: $ANON" -H "Authorization: Bearer $TOKEN" -H "Accept: text/csv" -o gastos.csv

# Contar filas (respuesta en la cabecera Content-Range: 0-49/1234)
curl -s -I "$URL/rest/v1/facturas?select=id" -H "apikey: $ANON" -H "Authorization: Bearer $TOKEN" -H "Prefer: count=exact"
```

Cómo afinar las consultas:
- **Filtros**: `eq.`, `neq.`, `gt.`, `gte.`, `lt.`, `lte.`, `ilike.*texto*`, `in.(a,b)`, `is.null`. Orden con `order=columna.desc`. Es la sintaxis de PostgREST.
- **Paginación**: como mucho 1.000 filas por petición. Para más, `&limit=1000&offset=1000` o la cabecera `Range: 1000-1999`.
- **`clientes`** tiene columnas cerradas (el token del área de cliente y los identificadores de Stripe): `select=*` da el error `42501`. Hay que pedir las columnas que devuelve `lector_columnas`.
- Cada consulta tiene como mucho **20 s**.

**PDF de una factura o un albarán** (con `"tipo":"albaran"` para albaranes):

```bash
curl -s -X POST "$URL/functions/v1/portal-cliente" -H "apikey: $ANON" -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" \
  -d '{"accion":"admin_pdf","tipo":"factura","id":"F-2026-0001"}'
# → {"filename":"Factura-F-2026-0001.pdf","base64":"…"}   (el PDF en base64)
```

Otras consultas de las funciones (cuerpo `{"accion": …}`):
- `portal-cliente`: `admin_estado_envios` y `admin_estado_recordatorios`.
- `banco`: `admin_estado`.
- `stripe`: `admin_estado`.
- `leer-factura`: `estado`.

**Archivos.** Hay dos *buckets*:
- `documentos-corporativos`: escrituras, contratos, DNI de los socios…
- `facturas-gastos`: facturas de proveedor, extractos y justificantes.

```bash
# Listar una carpeta
curl -s -X POST "$URL/storage/v1/object/list/documentos-corporativos" -H "apikey: $ANON" -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" -d '{"prefix":"","limit":100}'
# Descargar. La ruta sale de documentos_corporativos.archivo_url o de gastos.factura_url:
# es lo que va detrás de "/documentos-corporativos/" o de "/facturas-gastos/".
curl -s "$URL/storage/v1/object/authenticated/documentos-corporativos/<ruta>" -H "apikey: $ANON" -H "Authorization: Bearer $TOKEN" -o documento.pdf
```

**Respuestas cuando algo no se le permite:**
- Base de datos: `403` con `"code":"42501"`.
- Funciones: `403` con `"solo_lectura":true`.
- Sin sesión, sesión revocada o cuenta desactivada: `401`, o resultados vacíos en la base de datos y en los archivos.

---

## 5. Desactivarla (lo normal para cortarle el acceso)

**ERP → Ajustes → Usuarios → instinct@rootflow.es → Desactivar.**

Hace efecto **al momento**, aunque tenga la sesión abierta:
- no lee tablas ni archivos;
- las funciones la rechazan;
- deja de recibir avisos en vivo.

Para devolverle el acceso: «✓ Activar».

Lo mismo por SQL: `UPDATE user_profiles SET activo = false WHERE email = 'instinct@rootflow.es';`

## 6. Revocar sus sesiones

En el SQL Editor:

```sql
DELETE FROM auth.sessions WHERE user_id = (SELECT id FROM auth.users WHERE email = 'instinct@rootflow.es');
```

Cierra **todas** sus sesiones a la vez:
- el token que esté usando deja de valer en ese momento, en la base de datos, los archivos, las funciones y los avisos en vivo, sin esperar a que caduque;
- no se puede renovar.

Puede volver a entrar con la contraseña. Si la contraseña ha podido filtrarse, haz también el §7.

## 7. Bloquear el inicio de sesión (contraseña filtrada o dejar de usar Instinct)

```sql
UPDATE auth.users SET banned_until = now() + interval '100 years' WHERE email = 'instinct@rootflow.es';
DELETE FROM auth.sessions WHERE user_id = (SELECT id FROM auth.users WHERE email = 'instinct@rootflow.es');
```

Ya no puede iniciar sesión ni renovarla («User is banned»).
- **Desbloquear**: `UPDATE auth.users SET banned_until = NULL WHERE email = 'instinct@rootflow.es';`
- **Contraseña nueva**: borra el usuario en Supabase (Authentication → Users → ⋯ → Delete user; su perfil se borra con él) y vuelve a darlo de alta como en el §3, con otra contraseña.
- **Baja definitiva**: borrar el usuario.

---

## 8. Abrirle algo nuevo (para el desarrollo del ERP)

**Nada nuevo se le abre solo.** Supabase da permisos a las tablas nuevas solo para `anon` y `authenticated`, y la cuenta usa su propio rol (`lector_erp`). Para abrirle algo hay que hacerlo a propósito:

| Qué | Cómo |
|---|---|
| Tabla nueva | `SELECT lector_habilitar('tabla');`. Sin algunas columnas: `SELECT lector_habilitar('tabla', ARRAY['col1','col2']);`. Exige RLS y se niega con las tablas de credenciales o administración. Para cerrarla: `SELECT lector_deshabilitar('tabla');` |
| Columna nueva en `clientes` (la única tabla con columnas cerradas) | No la ve hasta repetir `SELECT lector_habilitar('clientes', ARRAY['portal_token','stripe_customer_id','stripe_payment_method_id','stripe_mandate_id']);` |
| Cerrar otra vez el IBAN de los clientes | `SELECT lector_habilitar('clientes', ARRAY['portal_token','stripe_customer_id','stripe_payment_method_id','stripe_mandate_id','iban','sepa_iban']);` |
| Cerrar el DNI de las compras a particulares / el IBAN de las remesas | `SELECT lector_habilitar('compras_particulares', ARRAY['vendedor_dni','firmante_dni']);` / `SELECT lector_habilitar('remesas_sepa_items', ARRAY['iban_deudor']);` |
| Cerrar los documentos corporativos | `SELECT lector_deshabilitar('documentos_corporativos');` y quitar `'documentos-corporativos'` de las políticas `lector_leer_archivos` y `lector_ver_buckets` (sección 4 del SQL V141) |
| Sección nueva de la web | Añadirla a `SECCIONES_ERP` y, si la debe ver, a `ROLES_ERP.lector.secciones` (`src/App.jsx`) |
| Consulta nueva de una Edge Function | Añadir la acción a `REGLAS.lector` de la función y a `FUNCIONES_LECTOR` (`src/soloLectura.js`), y ejecutar `node scripts/comprobar-acceso-funciones.cjs`. Solo acciones que no escriban, envíen, cobren ni gasten dinero |
| Edge Function nueva | Usar `quienLlama` / `permitido` / `rechazo` de `acceso.js` con sus `REGLAS` (sin `lector`, cerrada para la cuenta); copiar `acceso.js` con `node scripts/comprobar-acceso-funciones.cjs --copiar` |
| Función RPC nueva para la cuenta | `GRANT EXECUTE … TO lector_erp` y añadirla a `RPC_LECTOR` (`src/soloLectura.js`). Nunca una `SECURITY DEFINER` que escriba |
| Bucket nuevo | Añadirlo a las políticas `lector_leer_archivos` y `lector_ver_buckets` (sección 4 del SQL V141) |

Después de cualquier cambio, `SELECT * FROM lector_revision() WHERE tipo = 'ALERTA';` tiene que dar **0 filas**.

---

## 9. A tener en cuenta

- **`facturas-gastos` sigue siendo público por enlace, para todas las cuentas** (pendiente desde la V140). Quien tenga la URL de una factura de gasto (`gastos.factura_url`) la descarga sin sesión. La cuenta descarga con su sesión, pero esas URLs funcionan también sin ella. Pasarlo a privado está en `PENDIENTES.md`.
- La cuenta puede cambiar su propia contraseña y su nombre en Auth. No puede cambiar su rol, sus permisos ni si está activa.
- Si se suscribe a los avisos en vivo de una tabla cerrada, solo recibe un aviso vacío, sin datos.
- **Tareas programadas**: desde la V141 llevan la cabecera secreta `x-rootflow-cron`. El secreto está en `config_privada.cron_secret`, que nadie lee desde la web. Una tarea nueva que llame a una función tiene que copiar el formato de las `rootflow-*`, que leen el secreto con una subconsulta; nunca se escribe en el texto de la tarea.
- **send-email y send-slack**: desde la V141 exigen una sesión del ERP. Antes bastaba la clave pública que lleva la web.

## 10. Cómo está hecho

- **Base de datos**:
  - Rol `lector_erp`: sin login, no hereda de `authenticated`.
  - Un trigger pone `auth.users.role = 'lector_erp'` cuando el perfil tiene el rol `lector`, y el token de la cuenta lleva ese rol.
  - Solo tiene `SELECT`, tabla a tabla, con la política `lector_leer`. Esa política llama a `lector_activo()`: el perfil tiene que ser `lector` y estar activo, y la sesión del token tiene que seguir abierta.
  - `usuario_activo()` da `false` para un perfil `lector`, así que las políticas de las demás cuentas no le sirven nunca.
  - Para las demás cuentas no cambia nada.
- **Edge Functions**: `acceso.js` (copia idéntica en cada función) distingue tarea programada, cuenta de solo lectura, usuario del ERP y anónimo, y aplica las `REGLAS` de cada función.
- **SII** (`api/sii.js`, en Vercel): la cuenta ve el estado, pero no envía.
- **Web**:
  - `src/soloLectura.js`, en el `fetch` del cliente de Supabase: pide solo las columnas que puede leer y no deja salir escrituras, envíos ni enlaces firmados.
  - En `MainApp`, `esLector`: el aviso de arriba, sin Ajustes y sin las tareas automáticas que escriben (recurrentes, envíos, último acceso, aviso de siembra, corrección de facturas).
- **Pruebas** (entorno local con Supabase, las funciones en Deno y la web en Chromium): BD 96/96, revocación y bloqueo 16/16, tiempo real ✔, funciones 81/81, SII 10/10, filtro de la web 70/70, navegador 44/44, ejemplos de esta guía 19/19 y `lector_revision()` sin alertas.
