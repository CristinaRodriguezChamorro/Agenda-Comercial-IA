# Agenda-Comercial-IA

Agenda que organiza productos comerciales utilizando la IA. La primera versión (v0.1.2) es una agenda manual de pedidos para una carnicería: prueba el proceso real antes de conectar voz e IA.

## Qué funciona

- Alta manual, edición y borrado de pedidos con uno o varios productos.
- Cliente, fecha de recogida, franja (mañana, tarde o **No se sabe**), cantidad, preparación y observaciones.
- Lista inicial de todos los pedidos pendientes, agrupados por fecha de recogida (más antiguos primero), buscador de cliente/producto y avisos de pedidos atrasados. No hay filtro diario ni botones duplicados de alta.
- Alta con fecha de recogida explícita y estado pendiente; botón directo para marcar como entregado, historial de entregados y opción de volver a pendientes. Se conservan los estados previamente guardados.
- Avisos de hoy, mañana y fechas atrasadas solo para pendientes. Tras confirmar una entrega o borrado, se actualizan de inmediato la lista y los contadores; el historial no muestra avisos.
- En pantallas pequeñas, fecha y franja de recogida se muestran en filas separadas para evitar solapamientos.
- Datos persistentes y compartidos entre dispositivos mediante SQLite. La interfaz se actualiza al volver a la pestaña y cada 30 segundos.
- Contraseña compartida de acceso; sesiones de 12 horas con cookie HttpOnly. No se almacenan contraseñas ni tokens en el repositorio.

Las cantidades se guardan como texto (por ejemplo, "medio kilo" o "3 unidades"); no se infieren ni suman automáticamente. Los pedidos muestran el nombre del cliente y sus cantidades y preparaciones originales; todavía no hay una ficha de cliente independiente.

## Arquitectura

```text
Navegador (HTML + CSS + JavaScript)
        | HTTPS / JSON
        v
FastAPI (API REST y autenticación)
        |
        v
SQLite (orders, order_items, sessions)
```

```text
app/
  main.py             API, acceso y configuración
  db.py               esquema y operaciones SQLite
  models.py           modelos y validación de datos
  static/
    index.html        interfaz de la agenda
    styles.css        estilos adaptados a móvil y ordenador
    app.js            lógica de la interfaz
tests/
  test_api.py         pruebas de API y persistencia
Dockerfile            despliegue en Railway
railway.toml          healthcheck y una réplica
requirements.txt      dependencias
requirements-dev.txt  dependencias de pruebas
.env.example          variables de ejemplo (sin secretos)
```

## Ejecutar en local

Requiere Python 3.12. Desde la raíz:

```bash
python3 -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt
cp .env.example .env
```

Edita `.env` y establece `APP_PASSWORD` con una contraseña **única, aleatoria y de al menos 16 caracteres**. Puedes generar una con `python3 -c "import secrets; print(secrets.token_urlsafe(24))"`. Guárdala fuera del repositorio. Después:

```bash
set -a
source .env
set +a
uvicorn app.main:app --host 127.0.0.1 --port 8000
```

Abre http://127.0.0.1:8000. La base de datos se crea automáticamente en `data/agenda.sqlite3`. Reiniciar no borra los pedidos. No se cargan pedidos de ejemplo.

## Desplegar en Railway

1. Crea un servicio nuevo desde este repositorio, rama `main`. El Dockerfile construye el servidor y escucha el puerto `PORT` inyectado por Railway.
2. **Antes de utilizar pedidos reales**, añade un volumen persistente al servicio con mount path `/data`. SQLite necesita que la base de datos y sus archivos auxiliares estén en ese volumen. Sin él, los datos pueden desaparecer en un redespliegue.
3. En **Variables** establece:
   - `APP_PASSWORD`: contraseña aleatoria y única de al menos 16 caracteres. No la pongas en GitHub ni en el frontend.
   - `DATABASE_PATH=/data/agenda.sqlite3`
   - `APP_ENV=production`
4. Despliega y comprueba que `/health` responde. En Networking, genera un dominio público HTTPS para acceder a la aplicación. La cookie de sesión se marca Secure en producción.
5. Comprueba que puedes iniciar sesión, crear un pedido de prueba, recargar y redesplegar sin perderlo. Mantén una réplica y activa copias de seguridad del volumen antes de almacenar datos reales.

La base de datos es un archivo en el volumen del mismo servicio, por lo que no hace falta levantar PostgreSQL ahora. Railway cobra según el plan y el uso de recursos, incluido el volumen. No hay costes de una API de IA en esta versión.

Documentación: https://docs.railway.com/volumes y https://docs.railway.com/builds/dockerfiles

## API

| Método | Ruta | Uso |
| --- | --- | --- |
| GET | /health | Estado del servicio (sin datos de pedidos) |
| GET | /api/session | Estado de la sesión |
| POST | /api/login | Iniciar sesión |
| POST | /api/logout | Cerrar sesión |
| GET | /api/orders | Consultar pedidos |
| GET | /api/orders/{id} | Consultar un pedido |
| POST | /api/orders | Crear |
| PUT | /api/orders/{id} | Editar |
| PATCH | /api/orders/{id}/status | Cambiar estado |
| DELETE | /api/orders/{id} | Borrar definitivamente |

Las rutas de pedidos requieren una sesión válida. Las rutas que escriben requieren también la cabecera `X-Agenda-Request: 1`. Las consultas son parametrizadas. Los tokens de sesión son aleatorios y solo se conserva su hash en SQLite; caducan a las 12 horas y rotar APP_PASSWORD invalida las sesiones. Para un entorno real con varias cuentas será necesario sustituir el acceso compartido por usuarios individuales y añadir auditoría, copias de seguridad verificadas y una política de conservación de datos.

## Pruebas

```bash
pip install -r requirements-dev.txt
python -m unittest discover -s tests -v
# Opcional: con Node.js instalado, prueba de lógica de la lista y formulario.
node tests/test_frontend.cjs
```

## Siguientes etapas

1. Validar la agenda con pedidos ficticios y después con la carnicería (una vez protegido el despliegue).
2. Añadir entrada de audio y transcripción editable.
3. Conectar un modelo de IA que estructure únicamente la información expresada por la persona, sin completar datos ausentes.
4. Revisar y confirmar los datos antes de crear el pedido a través de la misma API. Si falta fecha, cliente, cantidad o producto, se solicitará confirmación; franja desconocida por defecto.

En esta versión todavía no hay audio, agente ni llamadas a modelos de IA. Tampoco existe gestión individual de usuarios, clientes con ID propio ni control de ediciones simultáneas: la última actualización de un pedido prevalece.
