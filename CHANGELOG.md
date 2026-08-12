# Changelog: PureChat Plugin (v1.1.0 ➔ v1.1.5)

## Cambios Principales

### 1. Interceptación y Formato Auténtico en Tiempo Real
- **Requisito de Beta APIs (`"2.10.0-beta"`)**: El módulo Bedrock dependiente en el manifiesto fue subido de `"2.9.0"` a `"2.10.0-beta"`. Ahora es estrictamente obligatorio activar el interruptor de experimentos del mundo llamado **Beta APIs** en la pantalla del juego.
- **Cancelación Nativa (`event.cancel = true`)**: PureChat ahora hace uso legítimo y asíncrono del evento `world.beforeEvents.chatSend`. Cualquier mensaje enviado por el jugador es primero evaluado, procesado por los motores de sintaxis de grupo y luego **cancelado** para que Minecraft Vanilla no lo transmita y duplique. En su lugar, PureChat retransmite autoritativamente el mensaje unificado al aire con los colores correspondientes.

### 2. Sincronización Extremadamente Veloz y Caché en RAM
- **Resolución Constante 0ms (Latency-Free)**: Antiguamente dependía de callbacks desde el motor IPC del Core. Ahora implementa un espejo en memoria (`purePermsCache`) que se alimenta y auto-corrige inmediatamente si PurePerms despacha el evento global `pureperms.data_changed`.
- **Ausencia de Interrupciones**: Cuando un jugador habla en un mundo masivo, la resolución de su grupo, sufijo y prefijo es inmediata, asegurando que el motor asíncrono de chat detenga el evento en el límite de procesamiento requerido por el Motor Bedrock, evitando cierres inesperados.

### 3. Estructura y Limpieza
- **Logs Nativos en Inglés**: Mensajes de depuración y conexión (`Chat interception enabled`, `SUCCESSFUL CONNECTION`) completamente internacionalizados.
- **Licencias y Documentación Indepedientes**: Los manuales HTML para CurseForge y el Markdown de GitHub fueron encapsulados en la propia carpeta del proyecto (`docs/PURECHAT_DOCUMENTATION.md`, `LICENSE.md`, `README.md`).
