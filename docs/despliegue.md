# Activar el portal de Black Mountain Research

## Portal colaborativo

El Worker sirve la interfaz y la API en el mismo origen. GitHub Issues conserva las tareas y comentarios. El repositorio es público.

1. En Cloudflare Workers, importa este repositorio como Worker con activos estáticos y usa `npx wrangler deploy` como comando de despliegue, o ejecuta `npx wrangler deploy` desde un terminal autenticado. Usa el dominio HTTPS que asigne Cloudflare.
2. Crea una GitHub App en la cuenta personal. Configura su URL de inicio con el dominio del Worker y su callback con ese dominio seguido de `/api/callback`. Deja desactivado el webhook, habilita la expiración de tokens de usuario y concede exclusivamente **Issues: Read and write** y **Metadata: Read**. Instala la App solo en este repositorio.
3. Guarda `GITHUB_CLIENT_ID`, `GITHUB_CLIENT_SECRET` y `SESSION_KEY` en las variables secretas del Worker. Genera la clave de sesión con `node -p "require('node:crypto').randomBytes(32).toString('base64url')"`. Incluye los valores directamente en la configuración de Cloudflare.
4. Abre el dominio del Worker y entra en **Configuración → Iniciar sesión con GitHub**. Para incorporar a un integrante, invítalo como colaborador con permiso de escritura en el repositorio. Cuando acepte, podrá iniciar sesión y recibir asignaciones.

El portal admite enlaces HTTPS como evidencias. El acceso a cada documento se configura en el proveedor que lo aloja. Las subtareas se registran en el cuerpo del Issue.

## Consulta en GitHub Pages

En **Settings → Pages → Deploy from a branch**, selecciona `main` y `/docs`. Esta publicación consulta los Issues públicos. El dominio del Worker es la entrada para editar, comentar y cambiar estados.

## Pruebas

Ejecutar `node --test tests/*.test.mjs`. Después de configurar el Worker, autorizar dos cuentas con acceso y verificar las escrituras mediante la interfaz con una sola tarea técnica identificada para esa prueba.
